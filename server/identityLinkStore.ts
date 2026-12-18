import { and, eq, gt } from "drizzle-orm";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents, verifiedLoginAliases } from "../drizzle/schema";
import {
  continuityDigestSchema, continuityEmailSchema, continuityIntentIdSchema, continuityResultSchema, continuityStateSchema,
  type ContinuityIntent, type ContinuitySourceBinding,
} from "../shared/referrerContinuity";
import { isAdministratorEmail } from "./_core/adminIdentity";
import { resolveWorkosOpenId } from "./_core/workosSession";
import { claimVerifiedIdentityEmailTx, continuityOwnerSnapshot, type ContinuityTx } from "./identityEmailOwnership";
import { PASSWORD_WITNESS_PROVIDER } from "./passwordWitness";
import { decodeContinuityIntent } from "./referrerContinuityRows";
import { commitContinuityIntentTx, readContinuityIntentTx, type ContinuityContext } from "./referrerContinuityStore";
import { ContinuityRefusalError, lockContinuityUserTx, personalLoginLinkedTx, readContinuityEmploymentTx, readContinuityHistoryTx } from "./referrerContinuityState";

/**
 * D-057 personal-login linking storage. Transaction-taking helpers only: the caller opens the transaction and
 * never performs provider/network work inside it. Common lock order (storage packet): verified-email ownership key
 * → canonical person → canonical user → source intent → employment/version → exact provider alias. Discovery reads
 * before the ordered locks are nonlocking and every decision is rechecked under the locks. Nothing here merges,
 * reparents, freezes or demotes anyone, issues a session, or touches wallets, requests, referrals, roles or names.
 */
export const PERSONAL_LINK_STARTS_PER_HOUR = 5;
const HOUR_MS = 3_600_000;
const WORKOS_PROVIDER = "workos";
/** Same openId shape as server/passwordWitness.ts writes for an inbox-proven password. */
const witnessOpenId = (workosUserId: string) => `workospw_${workosUserId}`.slice(0, 64);
type AliasRow = typeof verifiedLoginAliases.$inferSelect;
const refuse = (code: ConstructorParameters<typeof ContinuityRefusalError>[0]): never => { throw new ContinuityRefusalError(code); };
const live = (alias: AliasRow) => alias.retiredAt === null && alias.retiredEmploymentVersion === null && alias.retirementReason === null;
const samePair = (alias: Pick<AliasRow, "canonicalPersonId" | "canonicalUserId">, source: ContinuitySourceBinding) =>
  alias.canonicalPersonId === source.sourcePersonId && alias.canonicalUserId === source.sourceUserId;
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);
const withinDomain = (domain: string, root: string) => domain === root || domain.endsWith(`.${root}`);

function sourcePredicate(source: ContinuitySourceBinding) {
  return and(eq(referrerContinuityIntents.sourcePersonId, source.sourcePersonId), eq(referrerContinuityIntents.sourceUserId, source.sourceUserId),
    eq(referrerContinuityIntents.sessionKeyDigest, source.sessionKeyDigest), eq(referrerContinuityIntents.sourceRevocationEpoch, BigInt(source.sourceRevocationEpoch)));
}

/** Nonlocking discovery of the caller's own intent (by id or by the Google state digest). Not authorization:
 * every use is followed by readContinuityIntentTx, which authorizes and locks under the common order. */
export async function findOwnedIntentTx(tx: ContinuityTx, source: ContinuitySourceBinding, selector: { intentId: string } | { stateDigest: string }): Promise<ContinuityIntent | null> {
  const selected = "intentId" in selector
    ? eq(referrerContinuityIntents.intentId, continuityIntentIdSchema.parse(selector.intentId))
    : eq(referrerContinuityIntents.stateDigest, continuityDigestSchema.parse(selector.stateDigest));
  const row = (await tx.select().from(referrerContinuityIntents).where(and(sourcePredicate(source), selected)).limit(1))[0];
  return row ? decodeContinuityIntent(row) : null;
}

/** Durable per-person start limit, read under the canonical-person lock the caller already holds. */
export async function assertPersonalLinkStartLimitTx(tx: ContinuityTx, context: ContinuityContext): Promise<void> {
  const recent = await tx.select({ intentId: referrerContinuityIntents.intentId }).from(referrerContinuityIntents).where(and(
    eq(referrerContinuityIntents.sourcePersonId, context.source.sourcePersonId),
    gt(referrerContinuityIntents.createdAt, new Date(context.now.getTime() - HOUR_MS)))).limit(PERSONAL_LINK_STARTS_PER_HOUR);
  if (recent.length >= PERSONAL_LINK_STARTS_PER_HOUR) refuse("rate_limited");
}

/** D-400: the founder's canonical person is never changed by self-service linking. */
export async function assertPersonalLinkSourceTx(tx: ContinuityTx, context: ContinuityContext): Promise<void> {
  const owner = await lockContinuityUserTx(tx, context.source.sourceUserId, context.source.sourcePersonId);
  const aliases = await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, owner.person.id), eq(verifiedLoginAliases.canonicalUserId, owner.user.id)));
  const snapshot = continuityOwnerSnapshot({ personId: owner.person.id, userId: owner.user.id }, owner.person, [owner.user], aliases);
  if (snapshot.founderProtected) refuse("identity_review_required");
}

/** A personal address only: never an administrator address, a work domain of this person, a retired credential,
 * or an address another person or canonical user already owns (including an apparently empty account). */
export async function assertPersonalEmailAvailableTx(tx: ContinuityTx, context: ContinuityContext, value: string): Promise<void> {
  const email = continuityEmailSchema.parse(value), { source } = context;
  if (isAdministratorEmail(email)) refuse("identity_review_required");
  const owner = (await tx.select({ canonicalPersonId: identityEmailOwners.canonicalPersonId, canonicalUserId: identityEmailOwners.canonicalUserId })
    .from(identityEmailOwners).where(eq(identityEmailOwners.normalizedVerifiedEmail, email)).limit(1))[0];
  if (owner && !samePair(owner, source)) refuse("alias_conflict");
  const anchors = await tx.select({ id: canonicalPeople.id }).from(canonicalPeople).where(eq(canonicalPeople.normalizedVerifiedEmail, email)).limit(2);
  if (anchors.some(anchor => anchor.id !== source.sourcePersonId)) refuse("alias_conflict");
  const holders = await tx.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.normalizedVerifiedEmail, email)).limit(20);
  if (holders.some(alias => !samePair(alias, source))) refuse("alias_conflict");
  if (holders.some(alias => !live(alias))) refuse("identity_review_required");
  const own = await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, source.sourcePersonId), eq(verifiedLoginAliases.canonicalUserId, source.sourceUserId)));
  const profile = await tx.select({ workEmailDomain: profiles.workEmailDomain }).from(profiles).where(eq(profiles.userId, source.sourceUserId)).limit(2);
  const workDomains = [...own.filter(alias => alias.provider === "work_email_otp" && alias.normalizedVerifiedEmail !== null).map(alias => domainOf(alias.normalizedVerifiedEmail ?? "")),
    ...profile.map(row => row.workEmailDomain).filter((domain): domain is string => domain !== null)];
  if (workDomains.some(root => root.length > 0 && withinDomain(domainOf(email), root))) refuse("proof_invalid");
}

/** The exact WorkOS subject is free or already this pair's live login for this same address. */
export async function assertWorkosSubjectAvailableTx(tx: ContinuityTx, context: ContinuityContext, input: { workosUserId: string; email: string }): Promise<void> {
  const email = continuityEmailSchema.parse(input.email);
  const held = await tx.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.subject, input.workosUserId)).limit(20);
  for (const alias of held.filter(candidate => candidate.provider === WORKOS_PROVIDER || candidate.provider === PASSWORD_WITNESS_PROVIDER)) {
    if (!samePair(alias, context.source)) refuse("alias_conflict");
    if (!live(alias)) refuse("identity_review_required");
    if (alias.provider === WORKOS_PROVIDER && alias.normalizedVerifiedEmail !== email) refuse("alias_conflict");
  }
}

async function lockedAlias(tx: ContinuityTx, provider: string, subject: string): Promise<AliasRow | undefined> {
  return (await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, provider), eq(verifiedLoginAliases.subject, subject))).limit(1).for("update"))[0];
}

/**
 * Attach a proven personal login to the source's own canonical user, atomically: claim the exact verified email,
 * recheck the source/session/revocation/expiry under lock, insert the ordinary `workos` alias (plus the inbox setter
 * witness for a password), one audit row and the committed receipt. Any failure escapes and rolls everything back.
 * A committed intent returns its original immutable result to the same source/session only.
 */
export async function attachPersonalLoginTx(tx: ContinuityTx, context: ContinuityContext, intentId: string): Promise<{ intent: ContinuityIntent; changed: boolean }> {
  const discovered = await findOwnedIntentTx(tx, context.source, { intentId });
  if (!discovered || (discovered.target.kind !== "google" && discovered.target.kind !== "password")) return refuse("proof_invalid");
  if (discovered.state === "committed") {
    const committed = await readContinuityIntentTx(tx, context, { intentId });
    return committed?.state === "committed" ? { intent: committed, changed: false } : refuse("proof_invalid");
  }
  const target = discovered.target, early = discovered.proof;
  if (discovered.state !== "proven" || (early?.kind !== "google" && early?.kind !== "password") || early.email !== target.email || early.emailVerified !== true) return refuse("proof_invalid");
  const claim = await claimVerifiedIdentityEmailTx(tx, { personId: context.source.sourcePersonId, userId: context.source.sourceUserId,
    normalizedEmail: target.email, now: context.now, evidence: { kind: "provider_verified", email: target.email, verified: true } });
  if (claim.status !== "own") refuse("alias_conflict");
  const intent = await readContinuityIntentTx(tx, context, { intentId });
  if (!intent) return refuse("proof_invalid");
  if (intent.state === "committed") return { intent, changed: false };
  const proof = intent.proof;
  if (intent.state !== "proven" || intent.target.kind !== target.kind || (proof?.kind !== "google" && proof?.kind !== "password")
    || proof.kind !== target.kind || proof.email !== target.email || proof.workosUserId !== intent.target.expectedWorkosUserId) return refuse("proof_invalid");
  await assertPersonalLinkSourceTx(tx, context);
  await assertPersonalEmailAvailableTx(tx, context, target.email);
  await assertWorkosSubjectAvailableTx(tx, context, { workosUserId: proof.workosUserId, email: target.email });
  const provedAt = new Date(proof.provedAt);
  const alias = await lockedAlias(tx, WORKOS_PROVIDER, proof.workosUserId);
  if (!alias) await tx.insert(verifiedLoginAliases).values({ provider: WORKOS_PROVIDER, subject: proof.workosUserId, openId: resolveWorkosOpenId(proof.workosUserId),
    canonicalPersonId: context.source.sourcePersonId, canonicalUserId: context.source.sourceUserId, normalizedVerifiedEmail: target.email,
    verifiedAt: provedAt, createdAt: context.now, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null });
  if (proof.kind === "password" && !(await lockedAlias(tx, PASSWORD_WITNESS_PROVIDER, proof.workosUserId))) {
    await tx.insert(verifiedLoginAliases).values({ provider: PASSWORD_WITNESS_PROVIDER, subject: proof.workosUserId, openId: witnessOpenId(proof.workosUserId),
      canonicalPersonId: context.source.sourcePersonId, canonicalUserId: context.source.sourceUserId, normalizedVerifiedEmail: null,
      verifiedAt: new Date(proof.setterWitness.setAt), createdAt: context.now, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null });
  }
  await tx.insert(identityLinkAudits).values({ canonicalPersonId: context.source.sourcePersonId, canonicalUserId: context.source.sourceUserId,
    provider: WORKOS_PROVIDER, subject: proof.workosUserId, action: "personal_login.linked",
    evidence: JSON.stringify({ operationId: intent.operationId, intentId: intent.intentId, method: proof.kind }), createdAt: context.now });
  const employment = await readContinuityEmploymentTx(tx, context.source.sourcePersonId, context.source.sourceUserId, context.now);
  const history = await readContinuityHistoryTx(tx, context.source.sourceUserId);
  const state = continuityStateSchema.parse({ version: 1, personalLogin: "linked", employment: employment.employment, companyDomain: employment.companyDomain,
    companyName: null, companyInitials: null, employmentVersion: employment.employmentVersion, canChangeEmployment: true, history });
  const committed = await commitContinuityIntentTx(tx, context, intent.intentId, continuityResultSchema.parse({ version: 1, kind: "personal_linked", state }));
  // The stored record must now read as linked by the same rule every private reader uses; otherwise roll back.
  if (!(await personalLoginLinkedTx(tx, context.source.sourcePersonId, context.source.sourceUserId))) refuse("identity_review_required");
  return { intent: committed, changed: true };
}
