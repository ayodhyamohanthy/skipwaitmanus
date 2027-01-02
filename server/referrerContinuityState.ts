import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  canonicalPeople, companies, companyDomains, profiles, referralRequests, referralTransitionEvents,
  referrerContinuityIntents, referrerEmploymentEvents, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { companyDomainSchema } from "../shared/companies";
import {
  continuityEmailSchema, continuityIntentIdSchema, continuityOperationIdSchema,
  continuityStateSchema, continuityTimeSchema, type ContinuityRefusal, type ContinuityState,
} from "../shared/referrerContinuity";
import { getDb } from "./db";
import type { ContinuityTx } from "./identityEmailOwnership";
import { ContinuityStorageError, decodeContinuityIntent } from "./referrerContinuityRows";
import { workEmailStorageKeys } from "./workEmailKey";

export class ContinuityRefusalError extends Error {
  constructor(readonly code: ContinuityRefusal) { super("Continuity operation refused"); this.name = "ContinuityRefusalError"; }
}
const identityId = z.number().int().positive().max(2_147_483_647);
const version = z.number().int().min(1).max(4_294_967_295);
const date = z.date().refine(value => continuityTimeSchema.safeParse(value.toISOString()).success);
const fingerprint = z.string().regex(/^h:[a-f0-9]{64}$/);
const eventSchema = z.strictObject({
  canonicalPersonId: identityId, canonicalUserId: identityId, employmentVersion: version,
  operationId: continuityOperationIdSchema, intentId: continuityIntentIdSchema, version: z.literal(1),
  kind: z.enum(["verified", "moved", "gap"]), previousCompanyDomain: companyDomainSchema.nullable(), nextCompanyDomain: companyDomainSchema.nullable(),
  previousWorkEmailFingerprint: fingerprint.nullable(), nextWorkEmailFingerprint: fingerprint.nullable(),
  previousVerifiedAt: date.nullable(), verifiedAt: date.nullable(), endedAt: date.nullable(), createdAt: date,
}).superRefine((event, ctx) => {
  const previous = [event.previousCompanyDomain, event.previousWorkEmailFingerprint, event.previousVerifiedAt];
  const next = [event.nextCompanyDomain, event.nextWorkEmailFingerprint, event.verifiedAt];
  if ((previous.some(value => value === null) && previous.some(value => value !== null))
    || (next.some(value => value === null) && next.some(value => value !== null))
    || (event.kind === "verified" && (event.previousCompanyDomain !== null || event.nextCompanyDomain === null || event.endedAt !== null))
    || (event.kind === "moved" && (event.previousCompanyDomain === null || event.nextCompanyDomain === null))
    || (event.kind === "gap" && event.nextCompanyDomain !== null)
    || ((event.previousCompanyDomain !== null) !== (event.endedAt !== null))
    || (event.endedAt !== null && event.endedAt.getTime() !== event.createdAt.getTime())
    || (event.previousVerifiedAt !== null && event.previousVerifiedAt > event.createdAt)
    || (event.verifiedAt !== null && event.verifiedAt > event.createdAt)) ctx.addIssue({ code: "custom", message: "Invalid employment event" });
});

/** Discover user->person without locks, then revalidate under the shared order.
 * No canonical-user consolidation, even for apparently empty sibling accounts.
 * `lock: false` (BUG-7847) reads the same rows in a consistent snapshot without FOR UPDATE, for read-only checks
 * such as the referrer session gate's employment guard: taking exclusive row locks on every parallel gated request
 * serialised them and could deadlock with a concurrent writer; write paths keep the locks (the default). */
export async function lockContinuityUserTx(tx: ContinuityTx, userId: number, expectedPersonId?: number, options: { lock?: boolean } = {}) {
  const lock = options.lock !== false;
  if (!identityId.safeParse(userId).success || (expectedPersonId !== undefined && !identityId.safeParse(expectedPersonId).success)) throw new ContinuityRefusalError("identity_review_required");
  const discovered = (await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1))[0];
  if (!discovered?.canonicalPersonId || (expectedPersonId !== undefined && discovered.canonicalPersonId !== expectedPersonId)) throw new ContinuityRefusalError("identity_review_required");
  const personRow = tx.select().from(canonicalPeople).where(eq(canonicalPeople.id, discovered.canonicalPersonId)).limit(1);
  const person = (await (lock ? personRow.for("update") : personRow))[0];
  const userRow = tx.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = (await (lock ? userRow.for("update") : userRow))[0];
  const siblings = await tx.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, discovered.canonicalPersonId)).limit(2);
  if (!person || !user || user.canonicalPersonId !== person.id || siblings.length !== 1 || siblings[0]?.id !== user.id || person.reviewReason) throw new ContinuityRefusalError("identity_review_required");
  if (person.suspended || user.suspended) throw new ContinuityRefusalError("reauth_required");
  if (!date.safeParse(person.sessionsValidAfter).success || !date.safeParse(user.sessionsValidAfter).success) throw new ContinuityStorageError();
  return { person, user };
}

/** Call under the canonical person/user locks and, for an operation, intent lock.
 * Historical fingerprints are never recomputed after key rotation. */
export async function readContinuityEmploymentTx(tx: ContinuityTx, personId: number, userId: number, now: Date, options: { lock?: boolean } = {}) {
  if (!identityId.safeParse(personId).success || !identityId.safeParse(userId).success || !date.safeParse(now).success) throw new ContinuityStorageError();
  const profileRows = await tx.select().from(profiles).where(eq(profiles.userId, userId)).limit(2);
  if (profileRows.length > 1) throw new ContinuityRefusalError("identity_review_required");
  const profile = profileRows[0];
  const eventsRow = tx.select().from(referrerEmploymentEvents).where(eq(referrerEmploymentEvents.canonicalPersonId, personId))
    .orderBy(desc(referrerEmploymentEvents.employmentVersion)).limit(1);
  const rows = await (options.lock !== false ? eventsRow.for("update") : eventsRow);
  const parsed = rows[0] ? eventSchema.safeParse(rows[0]) : null;
  if (parsed !== null && !parsed.success) throw new ContinuityStorageError();
  const event = parsed?.data ?? null;
  if (event && (event.canonicalUserId !== userId || event.canonicalPersonId !== personId || event.createdAt > now)) throw new ContinuityRefusalError("identity_review_required");
  const domain = profile?.workEmailDomain ?? null, verifiedAt = profile?.workEmailVerifiedAt ?? null;
  if ((domain === null) !== (verifiedAt === null) || (domain !== null && (!companyDomainSchema.safeParse(domain).success || companyDomainSchema.parse(domain) !== domain))
    || (verifiedAt !== null && (!date.safeParse(verifiedAt).success || verifiedAt > now))) throw new ContinuityRefusalError("identity_review_required");
  if (event) {
    const receiptRow = (await tx.select().from(referrerContinuityIntents).where(and(eq(referrerContinuityIntents.intentId, event.intentId),
      eq(referrerContinuityIntents.sourcePersonId, personId), eq(referrerContinuityIntents.sourceUserId, userId))).limit(1))[0];
    if (!receiptRow) throw new ContinuityStorageError();
    const receipt = decodeContinuityIntent(receiptRow);
    if (receipt.state !== "committed" || receipt.operationId !== event.operationId || receipt.consumedAt !== event.createdAt.toISOString()
      || receipt.source.expectedEmploymentVersion + 1 !== event.employmentVersion || receipt.result?.state.employmentVersion !== event.employmentVersion
      || receipt.result.state.companyDomain !== event.nextCompanyDomain || domain !== event.nextCompanyDomain
      || (event.kind === "gap" ? receipt.proof?.kind !== "gap" : receipt.proof?.kind !== "work_email_otp"
        || receipt.proof.workEmailFingerprint !== event.nextWorkEmailFingerprint || receipt.proof.provedAt !== event.verifiedAt?.toISOString())
      || (verifiedAt === null ? event.verifiedAt !== null : event.verifiedAt === null || Math.floor(verifiedAt.getTime() / 1000) !== Math.floor(event.verifiedAt.getTime() / 1000))) throw new ContinuityStorageError();
    return { employmentVersion: event.employmentVersion, companyDomain: event.nextCompanyDomain,
      workEmailFingerprint: event.nextWorkEmailFingerprint, verifiedAt: event.verifiedAt, employment: event.kind === "gap" ? "gap" as const : "verified" as const };
  }
  if (domain === null) return { employmentVersion: 0, companyDomain: null, workEmailFingerprint: null, verifiedAt: null, employment: "unverified" as const };
  if (profile?.accountType !== "referrer") throw new ContinuityRefusalError("identity_review_required");
  const aliases = await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, personId),
    eq(verifiedLoginAliases.canonicalUserId, userId), eq(verifiedLoginAliases.provider, "work_email_otp")));
  const matching = aliases.filter(alias => alias.retiredAt === null && alias.retiredEmploymentVersion === null && alias.retirementReason === null
    && alias.normalizedVerifiedEmail !== null && continuityEmailSchema.safeParse(alias.normalizedVerifiedEmail).success
    && alias.normalizedVerifiedEmail === continuityEmailSchema.parse(alias.normalizedVerifiedEmail)
    && alias.normalizedVerifiedEmail.split("@")[1] === domain && alias.subject === alias.normalizedVerifiedEmail);
  const emails = new Set(matching.map(alias => alias.normalizedVerifiedEmail));
  if (emails.size !== 1 || !matching[0]?.normalizedVerifiedEmail) throw new ContinuityRefusalError("identity_review_required");
  return { employmentVersion: 0, companyDomain: domain, workEmailFingerprint: workEmailStorageKeys(matching[0].normalizedVerifiedEmail).write,
    verifiedAt, employment: "verified" as const };
}

/** Batched history read: one realistic own-history page per pass, still bounded for MySQL's parameter limit. */
const HISTORY_READ_CHUNK = 2_000;

/** Same-user history, reduced in acceptance-epoch order. A seeker's later
 * confirmation must not credit every previous acceptor of a reopened request. */
export async function readContinuityHistoryTx(tx: ContinuityTx, userId: number): Promise<ContinuityState["history"]> {
  await lockContinuityUserTx(tx, userId);
  const own = await tx.select({ requestId: referralTransitionEvents.referralRequestId }).from(referralTransitionEvents).where(and(
    eq(referralTransitionEvents.actorUserId, userId), eq(referralTransitionEvents.fromStatus, "pending"),
    eq(referralTransitionEvents.resultingStatus, "approved"), inArray(referralTransitionEvents.action, ["approve", "review"])));
  const requests = Array.from(new Set(own.map(row => identityId.parse(row.requestId)))), referred = new Set<number>();
  // Both lookups below are per pass, so the pass size is what decides the round-trip count: at 200 a 450-referral
  // account read seven times inside the user lock (Sentry N+1, /api/account/referrer-continuity).
  for (let offset = 0; offset < requests.length; offset += HISTORY_READ_CHUNK) {
    const chunk = requests.slice(offset, offset + HISTORY_READ_CHUNK);
    const owners = await tx.select({ id: referralRequests.id, seeker: referralRequests.jobSeekerId }).from(referralRequests).where(inArray(referralRequests.id, chunk));
    const seekers = new Map(owners.map(row => [identityId.parse(row.id), identityId.parse(row.seeker)]));
    const events = await tx.select({ requestId: referralTransitionEvents.referralRequestId, revision: referralTransitionEvents.resultingRevision,
      actor: referralTransitionEvents.actorUserId, action: referralTransitionEvents.action,
      from: referralTransitionEvents.fromStatus, status: referralTransitionEvents.resultingStatus }).from(referralTransitionEvents)
      .where(inArray(referralTransitionEvents.referralRequestId, chunk));
    events.sort((left, right) => left.requestId - right.requestId || left.revision - right.revision);
    const active = new Map<number, number>();
    for (const event of events) {
      if (!identityId.safeParse(event.requestId).success || !identityId.safeParse(event.actor).success
        || !z.number().int().nonnegative().safeParse(event.revision).success) throw new ContinuityStorageError();
      if (event.from === "pending" && event.status === "approved" && (event.action === "approve" || event.action === "review")) active.set(event.requestId, event.actor);
      const acceptor = active.get(event.requestId);
      if (acceptor === userId && ((event.action === "progress" && event.actor === userId && ["intro_made", "interview", "offer"].includes(event.status))
        || (event.action === "seeker_confirmed_referred" && event.actor === seekers.get(event.requestId) && event.status === "intro_made"))) referred.add(event.requestId);
      if (["referred_lapse", "step_back", "employment_change"].includes(event.action)
        || event.status === "pending" || ["declined", "withdrawn", "closed"].includes(event.status)) active.delete(event.requestId);
    }
  }
  return continuityStateSchema.shape.history.parse({ acceptedCount: requests.length, referredCount: referred.size });
}

export async function readEndedContinuityCredentialTx(tx: ContinuityTx, input: { userId: number; personId: number; provider: string; subject: string }) {
  await lockContinuityUserTx(tx, input.userId, input.personId);
  const alias = (await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.provider, input.provider),
    eq(verifiedLoginAliases.subject, input.subject), eq(verifiedLoginAliases.canonicalPersonId, input.personId), eq(verifiedLoginAliases.canonicalUserId, input.userId)))
    .limit(1).for("update"))[0];
  if (!alias) return null;
  if (alias.retiredAt === null && alias.retiredEmploymentVersion === null && alias.retirementReason === null) return { retired: false as const };
  if (!date.safeParse(alias.retiredAt).success || !version.safeParse(alias.retiredEmploymentVersion).success
    || (alias.retirementReason !== "moved" && alias.retirementReason !== "gap")) throw new ContinuityStorageError();
  // The event precedes the alias in the shared lock order: this is a nonlocking
  // historical validation read; both records are immutable under the owner lock.
  const event = (await tx.select().from(referrerEmploymentEvents).where(and(eq(referrerEmploymentEvents.canonicalPersonId, input.personId),
    eq(referrerEmploymentEvents.employmentVersion, alias.retiredEmploymentVersion ?? 0))).limit(1))[0];
  if (!event || event.canonicalUserId !== input.userId || event.kind !== alias.retirementReason || event.endedAt?.getTime() !== alias.retiredAt?.getTime()) throw new ContinuityStorageError();
  return { retired: true as const, employmentVersion: alias.retiredEmploymentVersion, reason: alias.retirementReason, retiredAt: alias.retiredAt?.toISOString() };
}

export async function personalLoginLinkedTx(tx: ContinuityTx, personId: number, userId: number): Promise<boolean> {
  const aliases = await tx.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalPersonId, personId), eq(verifiedLoginAliases.canonicalUserId, userId)));
  const workDomains = new Set(aliases.filter(alias => alias.provider === "work_email_otp" && alias.normalizedVerifiedEmail !== null)
    .map(alias => alias.normalizedVerifiedEmail?.split("@")[1]));
  const usable = aliases.filter(alias => alias.retiredAt === null && alias.retiredEmploymentVersion === null && alias.retirementReason === null
    && (alias.normalizedVerifiedEmail === null || !workDomains.has(alias.normalizedVerifiedEmail.split("@")[1])));
  if (usable.some(alias => alias.provider === "workos" && usable.some(witness => witness.provider === "workos_password" && witness.subject === alias.subject))) return true;
  const rows = await tx.select().from(referrerContinuityIntents).where(and(eq(referrerContinuityIntents.sourcePersonId, personId),
    eq(referrerContinuityIntents.sourceUserId, userId), eq(referrerContinuityIntents.state, "committed"), eq(referrerContinuityIntents.purpose, "personal_login")));
  return rows.some(row => {
    const receipt = decodeContinuityIntent(row);
    const proof = receipt.proof;
    return proof?.kind === "google" && usable.some(alias => alias.provider === "workos" && alias.subject === proof.workosUserId && alias.normalizedVerifiedEmail === proof.email);
  });
}

/** userId comes from the authenticated account, never an API owner parameter.
 * This read is independent of current work-session company privileges and flags. */
export async function readContinuityState(userId: number, now = new Date()): Promise<ContinuityState> {
  if (!date.safeParse(now).success) throw new ContinuityStorageError();
  const db = await getDb();
  if (!db) throw new ContinuityRefusalError("provider_unavailable");
  return db.transaction(async tx => {
    const owner = await lockContinuityUserTx(tx, userId);
    const employment = await readContinuityEmploymentTx(tx, owner.person.id, owner.user.id, now);
    const linked = await personalLoginLinkedTx(tx, owner.person.id, owner.user.id);
    const history = await readContinuityHistoryTx(tx, owner.user.id);
    const company = employment.companyDomain === null ? undefined : (await tx.select({ name: companies.name, initials: companies.initials })
      .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId)).where(eq(companyDomains.domain, employment.companyDomain)).limit(1))[0];
    const state = continuityStateSchema.safeParse({ version: 1, personalLogin: linked ? "linked" : "absent", employment: employment.employment,
      companyDomain: employment.companyDomain, companyName: company?.name ?? null, companyInitials: company?.initials ?? null,
      employmentVersion: employment.employmentVersion, canChangeEmployment: linked, history });
    if (!state.success) throw new ContinuityStorageError();
    return state.data;
  });
}
