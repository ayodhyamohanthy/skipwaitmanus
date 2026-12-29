import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { identityLinkAudits, profiles, referrerContinuityIntents, referrerEmploymentEvents, verifiedLoginAliases, webPushEvents, workEmailOtpReceipts } from "../drizzle/schema";
import { revokePushBindingsTx, withPushRecipientGate } from "./pushNotificationStore";
import { continuityResultSchema, continuityStateSchema, employmentDispositionSchema, type ContinuityState, type EmploymentDisposition } from "../shared/referrerContinuity";
import { claimVerifiedIdentityEmailTx, continuityOwnerSnapshot, type ContinuityTx } from "./identityEmailOwnership";
import { commitContinuityIntentTx, readContinuityEmploymentTx, readContinuityIntentTx, type ContinuityContext } from "./referrerContinuityStore";
import { ContinuityRefusalError, lockContinuityUserTx, personalLoginLinkedTx, readContinuityHistoryTx } from "./referrerContinuityState";
import { workEmailStorageKeys } from "./workEmailKey";

export type EmploymentHandBack = (tx: ContinuityTx, input: {
  userId: number; personId: number; companyDomain: string; employmentVersion: number;
  nextEmploymentVersion: number; operationId: string; now: Date; reason: "employment_change";
}) => Promise<EmploymentDisposition>;
const noOldWork: EmploymentDisposition = { releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0, revokedGrants: 0, closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0 };
export const employmentReceiptDigest = (receipt: string) => createHash("sha256").update(receipt).digest("hex");

/** Called after source-intent authorization, under the canonical-person lock.
 * Provider aliases come last in the common lock order. */
export async function readEmploymentSnapshotTx(tx: ContinuityTx, context: ContinuityContext) {
  const owner = await lockContinuityUserTx(tx, context.source.sourceUserId, context.source.sourcePersonId);
  const current = await readContinuityEmploymentTx(tx, owner.person.id, owner.user.id, context.now);
  if (current.employmentVersion !== context.source.expectedEmploymentVersion) throw new ContinuityRefusalError("stale_employment");
  if (current.employmentVersion === 4_294_967_295) throw new ContinuityRefusalError("identity_review_required");
  const linked = await personalLoginLinkedTx(tx, owner.person.id, owner.user.id);
  const aliases = await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, owner.person.id), eq(verifiedLoginAliases.canonicalUserId, owner.user.id))).for("update");
  const protectedOwner = continuityOwnerSnapshot({ personId: owner.person.id, userId: owner.user.id }, owner.person, [owner.user], aliases);
  if (protectedOwner.founderProtected) throw new ContinuityRefusalError("identity_review_required");
  return { owner, current, linked, aliases };
}

export async function requireEmploymentRecoveryTx(tx: ContinuityTx, context: ContinuityContext, gap: boolean) {
  const snapshot = await readEmploymentSnapshotTx(tx, context);
  if ((gap || snapshot.current.employment !== "unverified") && !snapshot.linked) throw new ContinuityRefusalError("personal_login_required");
  return snapshot;
}

/** Durable canonical-person rate limit; serialized by the already held person lock. */
export async function assertEmploymentStartLimitTx(tx: ContinuityTx, context: ContinuityContext) {
  const recent = await tx.select({ intentId: referrerContinuityIntents.intentId }).from(referrerContinuityIntents).where(and(
    eq(referrerContinuityIntents.sourcePersonId, context.source.sourcePersonId),
    gt(referrerContinuityIntents.createdAt, new Date(context.now.getTime() - 3_600_000)))).limit(5);
  if (recent.length >= 5) throw new ContinuityRefusalError("rate_limited");
}

function receiptPredicate(context: ContinuityContext, digest: string, fingerprint: string) {
  return and(eq(workEmailOtpReceipts.receiptHash, digest), eq(workEmailOtpReceipts.email, fingerprint),
    eq(workEmailOtpReceipts.userId, context.source.sourceUserId), eq(workEmailOtpReceipts.purpose, "work_email_enrollment"),
    isNull(workEmailOtpReceipts.usedAt), gt(workEmailOtpReceipts.expiresAt, context.now));
}

/** Prove the existing in-portal receipt before taking a verified-email ownership
 * key. Recheck/consume it only after intent/version/alias locks. Never accept a
 * plaintext legacy receipt or a caller-supplied proof as attestation. */
export async function commitEmploymentChangeTx(tx: ContinuityTx, context: ContinuityContext,
  input: { intentId: string; email: string; receipt: string } | { intentId: string; email: string; receiptDigest: string } | { intentId: string }, handBack: EmploymentHandBack) {
  // PUSH-integration: the recipient gate is the first lock in this transaction,
  // so the employment change serializes against dispatch before hand-back and
  // the other session/business locks below.
  return withPushRecipientGate(tx as never, [context.source.sourcePersonId], async () => {
  const work = "email" in input ? { email: input.email, digest: "receipt" in input ? employmentReceiptDigest(input.receipt) : input.receiptDigest, fingerprint: workEmailStorageKeys(input.email).write } : null;
  if (work) {
    const receipt = (await tx.select().from(workEmailOtpReceipts).where(receiptPredicate(context, work.digest, work.fingerprint)).limit(1))[0];
    if (!receipt || !(receipt.createdAt instanceof Date) || receipt.createdAt > context.now) throw new ContinuityRefusalError("proof_invalid");
    const claim = await claimVerifiedIdentityEmailTx(tx, { personId: context.source.sourcePersonId, userId: context.source.sourceUserId,
      normalizedEmail: work.email, now: context.now, evidence: { kind: "provider_verified", email: work.email, verified: true } });
    if (claim.status !== "own") throw new ContinuityRefusalError("alias_conflict");
  }
  const intent = await readContinuityIntentTx(tx, context, { intentId: input.intentId });
  if (!intent) throw new ContinuityRefusalError("proof_invalid");
  if (intent.state === "committed") return { intent, changed: false, disposition: null as EmploymentDisposition | null, handedBackCompanyDomain: null as string | null };
  if (intent.state !== "proven" || (work ? intent.proof?.kind !== "work_email_otp" || intent.proof.workEmailFingerprint !== work.fingerprint
    || intent.proof.receiptDigest !== work.digest || intent.proof.workEmailDomain !== work.email.split("@")[1] : intent.proof?.kind !== "gap")) throw new ContinuityRefusalError("proof_invalid");
  const snapshot = await requireEmploymentRecoveryTx(tx, context, !work);
  const version = snapshot.current.employmentVersion + 1;
  if (snapshot.current.companyDomain === null && snapshot.aliases.some(candidate => candidate.provider === "work_email_otp"
    && candidate.retiredAt === null && candidate.subject !== work?.email)) throw new ContinuityRefusalError("identity_review_required");
  let alias: typeof verifiedLoginAliases.$inferSelect | undefined;
  if (work) {
    alias = (await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, "work_email_otp"), eq(verifiedLoginAliases.subject, work.email))).limit(1).for("update"))[0];
    if (alias && (alias.canonicalPersonId !== context.source.sourcePersonId || alias.canonicalUserId !== context.source.sourceUserId
      || alias.normalizedVerifiedEmail !== work.email || alias.retiredAt !== null || alias.retiredEmploymentVersion !== null || alias.retirementReason !== null)) throw new ContinuityRefusalError("alias_conflict");
    const used = await tx.update(workEmailOtpReceipts).set({ usedAt: context.now }).where(receiptPredicate(context, work.digest, work.fingerprint));
    if (used[0].affectedRows !== 1) throw new ContinuityRefusalError("proof_invalid");
  }
  const disposition = snapshot.current.companyDomain === null ? { ...noOldWork } : employmentDispositionSchema.parse(await handBack(tx, {
    userId: context.source.sourceUserId, personId: context.source.sourcePersonId, companyDomain: snapshot.current.companyDomain,
    employmentVersion: snapshot.current.employmentVersion, nextEmploymentVersion: version, operationId: intent.operationId, now: context.now, reason: "employment_change",
  }));
  // Old-company device bindings and pending push events are cancelled atomically
  // with the hand-back; an already handed-off provider message is not recalled.
  await revokePushBindingsTx(tx as never, { canonicalPersonId: context.source.sourcePersonId, now: context.now });
  await tx.update(webPushEvents).set({ state: "suppressed", outcome: "suppressed", admittedAt: null })
    .where(and(eq(webPushEvents.canonicalPersonId, context.source.sourcePersonId), eq(webPushEvents.state, "pending")));
  const history = await readContinuityHistoryTx(tx, context.source.sourceUserId);
  const state: ContinuityState = continuityStateSchema.parse({ version: 1, personalLogin: snapshot.linked ? "linked" : "absent",
    employment: work ? "verified" : "gap", companyDomain: work ? work.email.split("@")[1] : null, companyName: null, companyInitials: null,
    employmentVersion: version, canChangeEmployment: snapshot.linked, history });
  const result = continuityResultSchema.parse({ version: 1, kind: work ? "employment_verified" : "employment_gap", state, disposition });
  // Receipt commit must precede the event FK; every subsequent failure escapes
  // the transaction, rolling back hand-back, proof consumption and ownership too.
  const committed = await commitContinuityIntentTx(tx, context, intent.intentId, result);
  const verifiedAt = intent.proof?.kind === "work_email_otp" ? new Date(intent.proof.provedAt) : null;
  const kind = work ? snapshot.current.companyDomain === null ? "verified" : "moved" : "gap";
  await tx.insert(referrerEmploymentEvents).values({ canonicalPersonId: context.source.sourcePersonId, canonicalUserId: context.source.sourceUserId,
    employmentVersion: version, operationId: intent.operationId, intentId: intent.intentId, version: 1, kind,
    previousCompanyDomain: snapshot.current.companyDomain, nextCompanyDomain: state.companyDomain,
    previousWorkEmailFingerprint: snapshot.current.workEmailFingerprint, nextWorkEmailFingerprint: work?.fingerprint ?? null,
    previousVerifiedAt: snapshot.current.verifiedAt, verifiedAt, endedAt: snapshot.current.companyDomain === null ? null : context.now, createdAt: context.now });
  const endingWorkosSubjects = new Set(snapshot.aliases.filter(candidate => candidate.provider === "workos"
    && snapshot.current.companyDomain !== null && candidate.normalizedVerifiedEmail?.split("@")[1] === snapshot.current.companyDomain).map(candidate => candidate.subject));
  for (const former of snapshot.aliases) {
    const oldCompanyEmail = snapshot.current.companyDomain !== null && former.normalizedVerifiedEmail?.split("@")[1] === snapshot.current.companyDomain;
    const formerWork = (former.provider === "work_email_otp" && former.subject !== work?.email) || oldCompanyEmail
      || (former.provider === "workos_password" && endingWorkosSubjects.has(former.subject));
    if (!formerWork || former.retiredAt !== null || former.subject === work?.email) continue;
    await tx.update(verifiedLoginAliases).set({ retiredAt: context.now, retiredEmploymentVersion: version, retirementReason: work ? "moved" : "gap" }).where(and(
      eq(verifiedLoginAliases.id, former.id), eq(verifiedLoginAliases.canonicalPersonId, context.source.sourcePersonId),
      eq(verifiedLoginAliases.canonicalUserId, context.source.sourceUserId), isNull(verifiedLoginAliases.retiredAt)));
  }
  if (work && !alias) await tx.insert(verifiedLoginAliases).values({ provider: "work_email_otp", subject: work.email,
    openId: createHash("sha256").update(`work_email_otp:${work.email}`).digest("hex"), canonicalPersonId: context.source.sourcePersonId,
    canonicalUserId: context.source.sourceUserId, normalizedVerifiedEmail: work.email, verifiedAt: verifiedAt ?? context.now, createdAt: context.now,
    retiredAt: null, retiredEmploymentVersion: null, retirementReason: null });
  const profileRows = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.userId, context.source.sourceUserId)).limit(2);
  if (profileRows.length > 1) throw new ContinuityRefusalError("identity_review_required");
  const patch = { workEmailDomain: state.companyDomain, workEmailVerifiedAt: verifiedAt, workEmailBouncedAt: null, workEmailConfirmSentAt: null, ...(work ? { accountType: "referrer" as const } : {}) };
  if (profileRows[0]) await tx.update(profiles).set(patch).where(and(eq(profiles.id, profileRows[0].id), eq(profiles.userId, context.source.sourceUserId)));
  else await tx.insert(profiles).values({ userId: context.source.sourceUserId, ...patch });
  await tx.insert(identityLinkAudits).values({ canonicalPersonId: context.source.sourcePersonId, canonicalUserId: context.source.sourceUserId,
    action: work ? "employment.changed" : "employment.gap", evidence: JSON.stringify({ operationId: intent.operationId, employmentVersion: version, disposition }), createdAt: context.now });
  return { intent: committed, changed: true, disposition, handedBackCompanyDomain: snapshot.current.companyDomain };
  }, context.now);
}

/** Existing referrer action/delivery callers acquire this before request locks.
 * A gap, stale version, or ended company never grants current access. */
export async function assertCurrentEmploymentTx(tx: ContinuityTx, input: { userId: number; personId: number; employmentVersion: number; companyDomain: string; now: Date }): Promise<void> {
  await lockContinuityUserTx(tx, input.userId, input.personId);
  const current = await readContinuityEmploymentTx(tx, input.personId, input.userId, input.now);
  if (current.employment !== "verified" || current.employmentVersion !== input.employmentVersion || current.companyDomain !== input.companyDomain) throw new ContinuityRefusalError("stale_employment");
}
