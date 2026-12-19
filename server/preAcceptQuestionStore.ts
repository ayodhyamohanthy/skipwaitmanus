// CLARIFY-backend (D-475): the anonymous pre-accept one-question/one-reply store.
// Authorization re-runs on every read, write and receipt replay: the request row is locked first,
// then the exchange, and the current claim, company, both canonical participants, blocks and
// own-employer guard are rechecked before any state is read or written. No credit, document,
// lifecycle or D-038 timer is touched here. Telemetry carries closed codes only.
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import {
  canonicalPeople, jobs, notifications, preAcceptQuestionOutbox, preAcceptQuestions, profiles,
  referralRequests, referralTransitionEvents, userBlocks, users,
} from "../drizzle/schema";
import {
  PRE_ACCEPT_QUESTION_ERRORS, preAcceptQuestionAskSchema, preAcceptQuestionExchangeSchema,
  preAcceptQuestionReplySchema, type PreAcceptQuestionAsk, type PreAcceptQuestionErrorCode,
  type PreAcceptQuestionExchange, type PreAcceptQuestionMutation, type PreAcceptQuestionRead,
  type PreAcceptQuestionReply,
} from "../shared/preAcceptQuestion";
import { claimLapseAtMs } from "../shared/referral";
import { isOwnEmployer, type PersonWorkEmail } from "../shared/ownEmployer";
import { isSandboxAccount, isSandboxReferrer, isSandboxSeeker } from "../shared/sandboxRequests";
import { getDb, readReferrerCallerEmploymentTx } from "./db";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { referrerEmploymentAllowsDomains } from "./coverageDelivery";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import { selectBlockedCounterparts } from "./blockedPairs";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";

export type PreAcceptQuestionDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<PreAcceptQuestionDb["transaction"]>[0]>[0];
type QuestionRow = typeof preAcceptQuestions.$inferSelect;
type OutboxRow = typeof preAcceptQuestionOutbox.$inferSelect;

const MAX_ID = 2_147_483_647;
const signedId = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= MAX_ID;
const CLAIM_RELEASE_ACTIONS = ["claim", "claim_lapse", "referred_lapse", "step_back"] as const;
const OUTBOX_LEASE_MS = 2 * 60_000;
const OUTBOX_BATCH = 25;
const OUTBOX_MAX_DELAY_MS = 3_600_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type PreAcceptQuestionStoreFailure = { ok: false; error: PreAcceptQuestionErrorCode | "work_email_code_required" };
export type PreAcceptQuestionReadStoreResult = { ok: true; state: PreAcceptQuestionRead } | { ok: false; error: "invalid_input" | "work_email_code_required" | "temporarily_unavailable" };
export type PreAcceptQuestionMutationStoreResult = { ok: true; result: PreAcceptQuestionMutation } | PreAcceptQuestionStoreFailure;

export type PreAcceptQuestionStoreDeps = {
  clock?: () => Date;
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  newQuestionId?: () => string;
  newLeaseOwner?: () => string;
};

export type PreAcceptQuestionStore = {
  read(input: { requestId: number; actorUserId: number; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionReadStoreResult>;
  ask(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionAsk; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult>;
  reply(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionReply; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult>;
  sweepOutbox(input?: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number; questionId?: string }): Promise<PreAcceptQuestionSweepResult>;
};

export type PreAcceptQuestionSweepResult = { claimed: number; sent: number; skipped: number; failed: number };
export type PreAcceptQuestionOutboxOperation = "ask" | "reply";

/** Lowercase SHA-256 hex binding owner, request, claim, operation and the normalized body. */
export function preAcceptQuestionFingerprint(operation: PreAcceptQuestionOutboxOperation, parts: { ownerPersonId: number; requestId: number; claimEventId: number; body: string }): string {
  return createHash("sha256").update(JSON.stringify({ operation, owner: parts.ownerPersonId, request: parts.requestId, claim: parts.claimEventId, body: parts.body }), "utf8").digest("hex");
}

const isoDate = (value: Date | string): string => {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("pre_accept_question_invalid_timestamp");
  return date.toISOString();
};

/** Decodes one stored exchange strictly; a half-written reply fails closed. */
export function decodePreAcceptQuestionExchange(row: QuestionRow): PreAcceptQuestionExchange {
  const fields = { questionId: row.questionId, question: row.questionText, askedAt: isoDate(row.askedAt), replyDeadlineAt: isoDate(row.replyDeadlineAt) };
  const replySet = [row.replyText, row.repliedAt, row.replyIdempotencyKey, row.replyFingerprint].filter(value => value !== null && value !== undefined).length;
  if (replySet === 0) return preAcceptQuestionExchangeSchema.parse({ state: "awaiting_reply", ...fields });
  if (replySet !== 4 || row.replyText === null || row.repliedAt === null) throw new Error("pre_accept_question_corrupt_reply");
  return preAcceptQuestionExchangeSchema.parse({ state: "answered", ...fields, reply: row.replyText, repliedAt: isoDate(row.repliedAt) });
}

export function isPreAcceptQuestionRetryableConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current !== "object") return false;
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (value.code === "ER_DUP_ENTRY" || value.errno === 1062
      || value.code === "ER_LOCK_DEADLOCK" || value.errno === 1213
      || value.code === "ER_LOCK_WAIT_TIMEOUT" || value.errno === 1205) return true;
    current = value.cause;
  }
  return false;
}

const noticeKey = (operation: PreAcceptQuestionOutboxOperation, questionId: string) => `pre-accept-question:${operation}:${questionId}`;

type AccountFact = { id: number; canonicalPersonId: number | null; suspended: boolean; email: string | null };
type PersonFact = { id: number; suspended: boolean; reviewReason: string | null };
type ClaimFact = { id: number; actorUserId: number; createdAtMs: number; deadlineMs: number };
type PairContext = {
  request: typeof referralRequests.$inferSelect;
  companyDomain: string;
  domains: readonly string[];
  seekerAccount: AccountFact;
  referrerAccount: AccountFact;
  seekerPersonId: number;
  referrerPersonId: number;
  claim: ClaimFact;
  deadlineMs: number;
};

const accountColumns = { id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email };
const personColumns = { id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason };

async function accountOf(tx: Tx, userId: number): Promise<AccountFact | null> {
  if (!signedId(userId)) return null;
  const [row] = await tx.select(accountColumns).from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

async function personOf(tx: Tx, personId: number | null): Promise<PersonFact | null> {
  if (personId === null || !signedId(personId)) return null;
  const [row] = await tx.select(personColumns).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1);
  return row ?? null;
}

/** Latest claim/release event decides the current claim; no row order dependence. */
async function currentClaimOf(tx: Tx, requestId: number): Promise<ClaimFact | null> {
  const events = await tx.select({
    id: referralTransitionEvents.id, action: referralTransitionEvents.action,
    actorUserId: referralTransitionEvents.actorUserId, createdAt: referralTransitionEvents.createdAt,
    resultingStatus: referralTransitionEvents.resultingStatus,
  }).from(referralTransitionEvents).where(and(
    eq(referralTransitionEvents.referralRequestId, requestId),
    inArray(referralTransitionEvents.action, [...CLAIM_RELEASE_ACTIONS]),
  ));
  let latest: (typeof events)[number] | null = null;
  for (const event of events) if (latest === null || Number(event.id) > Number(latest.id)) latest = event;
  if (!latest || latest.action !== "claim" || latest.resultingStatus !== "pending") return null;
  const actorUserId = Number(latest.actorUserId);
  const createdAtMs = latest.createdAt instanceof Date ? latest.createdAt.getTime() : Date.parse(String(latest.createdAt));
  if (!signedId(actorUserId) || !Number.isFinite(createdAtMs)) return null;
  return { id: Number(latest.id), actorUserId, createdAtMs, deadlineMs: claimLapseAtMs(createdAtMs) };
}

/**
 * Rechecks both participants, their canonical people, two-way blocks, own-employer exclusion,
 * sandbox isolation, the company domains and the claiming employee's current work-email proof.
 * The caller holds the referral request row lock.
 */
async function loadPair(tx: Tx, input: { request: typeof referralRequests.$inferSelect; companyDomain: string; now: Date }): Promise<{ ok: true; ctx: PairContext } | { ok: false; error: "not_found" | "claim_changed" | "claim_ended"; likely?: boolean }> {
  const { request, companyDomain, now } = input;
  const referrerUserId = request.referrerId;
  const seekerUserId = request.jobSeekerId;
  if (referrerUserId === null || !signedId(referrerUserId) || !signedId(seekerUserId)) return { ok: false, error: "claim_changed" };
  const [seekerAccount, referrerAccount] = await Promise.all([accountOf(tx, seekerUserId), accountOf(tx, referrerUserId)]);
  if (!seekerAccount || !referrerAccount) return { ok: false, error: "not_found" };
  if (seekerAccount.suspended || referrerAccount.suspended) return { ok: false, error: "not_found" };
  const seekerPerson = await personOf(tx, seekerAccount.canonicalPersonId);
  const referrerPerson = await personOf(tx, referrerAccount.canonicalPersonId);
  if (!seekerPerson || !referrerPerson || seekerPerson.suspended || referrerPerson.suspended) return { ok: false, error: "not_found" };
  if (seekerPerson.reviewReason !== null || referrerPerson.reviewReason !== null) return { ok: false, error: "not_found" };
  const seekerPersonId = seekerPerson.id;
  const referrerPersonId = referrerPerson.id;
  if (seekerPersonId === referrerPersonId) return { ok: false, error: "not_found" };

  // D-393 sandbox isolation: a sandbox request is paired only with the sandbox referrer, and vice versa.
  const sandbox = isSandboxAccount(seekerAccount.email) || isSandboxAccount(referrerAccount.email);
  const sandboxPair = isSandboxSeeker(seekerAccount.email) && isSandboxReferrer(referrerAccount.email);
  if (sandbox && !sandboxPair) return { ok: false, error: "not_found" };

  // Two-way blocks across every account of both canonical people.
  const peopleAccounts = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users)
    .where(inArray(users.canonicalPersonId, [seekerPersonId, referrerPersonId]));
  const seekerAccounts = peopleAccounts.filter(row => row.canonicalPersonId === seekerPersonId).map(row => row.id);
  const referrerAccounts = peopleAccounts.filter(row => row.canonicalPersonId === referrerPersonId).map(row => row.id);
  if (seekerAccounts.length && referrerAccounts.length) {
    const [block] = await tx.select({ id: userBlocks.id }).from(userBlocks).where(or(
      and(inArray(userBlocks.blockerUserId, seekerAccounts), inArray(userBlocks.blockedUserId, referrerAccounts)),
      and(inArray(userBlocks.blockerUserId, referrerAccounts), inArray(userBlocks.blockedUserId, seekerAccounts)),
    )).limit(1);
    if (block) return { ok: false, error: "not_found" };
    for (const seekerAccountId of seekerAccounts) {
      if ((await selectBlockedCounterparts(tx, seekerAccountId, referrerAccounts)).size > 0) return { ok: false, error: "not_found" };
    }
  }

  const { domains } = await resolveListedCompanyDomainFamily(tx, companyDomain);
  const companyDomains = Array.from(new Set([companyDomain.trim().toLowerCase(), ...domains.map(domain => domain.trim().toLowerCase()).filter(Boolean)]));

  // PRIVACY-own-employer guard: the seeker's verified work email at this employer never reaches this exchange.
  const seekerWorkEmails = seekerAccounts.length
    ? await tx.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt }).from(profiles)
      .where(inArray(profiles.userId, seekerAccounts))
    : [];
  const verifiedEmails: PersonWorkEmail[] = seekerWorkEmails.filter(row => row.workEmailVerifiedAt !== null).map(row => ({ workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt }));
  if (isOwnEmployer(verifiedEmails, companyDomains)) return { ok: false, error: "not_found" };

  // The claiming employee's work-email proof and current employment must still hold.
  const [profile] = await tx.select({ accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt }).from(profiles).where(eq(profiles.userId, referrerUserId)).limit(1);
  if (!profile || !profile.workEmailDomain || !profile.workEmailVerifiedAt || !isVerifiedEmployeeOfCompany(profile, domains)) return { ok: false, error: "not_found" };
  try {
    const employment = await readReferrerCallerEmploymentTx(tx as never, { userId: referrerUserId, now });
    if (!referrerEmploymentAllowsDomains(employment, domains)) return { ok: false, error: "not_found" };
  } catch (error) {
    if (error instanceof Error && (error.name === "ReferrerEmploymentAuthorityError" || error.name === "ContinuityRefusalError")) return { ok: false, error: "not_found" };
    throw error;
  }

  const claim = await currentClaimOf(tx, request.id);
  if (!claim || claim.actorUserId !== referrerUserId) return { ok: false, error: "claim_changed" };
  if (now.getTime() >= claim.deadlineMs) return { ok: false, error: "claim_ended" };
  return {
    ok: true,
    ctx: { request, companyDomain, domains: companyDomains, seekerAccount, referrerAccount, seekerPersonId, referrerPersonId, claim, deadlineMs: claim.deadlineMs },
  };
}

async function lockRequest(tx: Tx, requestId: number): Promise<{ request: typeof referralRequests.$inferSelect; companyDomain: string } | undefined> {
  const [row] = await tx.select({ request: referralRequests, companyDomain: jobs.company }).from(referralRequests)
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId)).where(eq(referralRequests.id, requestId)).limit(1).for("update");
  return row ? { request: row.request, companyDomain: row.companyDomain } : undefined;
}

const failure = (error: PreAcceptQuestionErrorCode | "work_email_code_required"): PreAcceptQuestionStoreFailure => ({ ok: false, error });

function replyAlreadySent(row: QuestionRow, input: PreAcceptQuestionReply, fingerprint: string): PreAcceptQuestionMutationStoreResult | null {
  if (row.replyText === null || row.repliedAt === null) return null;
  if (row.replyIdempotencyKey === input.idempotencyKey && row.replyFingerprint === fingerprint) {
    return { ok: true, result: { replayed: true, clarification: decodePreAcceptQuestionExchange(row) } };
  }
  if (row.replyIdempotencyKey === input.idempotencyKey) return failure("idempotency_conflict");
  return failure("reply_already_sent");
}

export function createPreAcceptQuestionStore(db: PreAcceptQuestionDb, deps: PreAcceptQuestionStoreDeps = {}): PreAcceptQuestionStore {
  const clock = () => {
    const value = deps.clock?.() ?? new Date();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("pre_accept_question_invalid_clock");
    return value;
  };
  const newQuestionId = () => deps.newQuestionId?.() ?? randomUUID();

  async function withRetry<T>(run: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { return await run(); }
      catch (error) {
        lastError = error;
        if (!isPreAcceptQuestionRetryableConflict(error)) throw error;
      }
    }
    throw lastError;
  }

  async function read(input: { requestId: number; actorUserId: number; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionReadStoreResult> {
    if (!signedId(input.requestId) || !signedId(input.actorUserId)) return { ok: false, error: "invalid_input" };
    try {
      return await db.transaction(async tx => {
        const now = clock();
        const [row] = await tx.select({ request: referralRequests, companyDomain: jobs.company }).from(referralRequests)
          .innerJoin(jobs, eq(jobs.id, referralRequests.jobId)).where(eq(referralRequests.id, input.requestId)).limit(1);
        if (!row) return { ok: true, state: { state: "unavailable" } };
        const request = row.request;
        if (request.status !== "pending" || request.waitingForCoverage) return { ok: true, state: { state: "unavailable" } };
        const actor = await accountOf(tx, input.actorUserId);
        if (!actor || actor.suspended || actor.canonicalPersonId === null) return { ok: true, state: { state: "unavailable" } };
        // The claiming referrer reads can_ask/latest exchange only in a verified work-code session.
        if (request.referrerId === input.actorUserId) {
          if (input.referrerSessionFresh !== true) return { ok: false, error: "work_email_code_required" };
          const pair = await loadPair(tx, { request, companyDomain: row.companyDomain, now });
          if (!pair.ok) return { ok: true, state: { state: "unavailable" } };
          const [exchange] = await tx.select().from(preAcceptQuestions).where(and(
            eq(preAcceptQuestions.referralRequestId, request.id), eq(preAcceptQuestions.claimEventId, pair.ctx.claim.id),
          )).limit(1);
          if (exchange) return { ok: true, state: decodePreAcceptQuestionExchange(exchange) };
          return { ok: true, state: { state: "can_ask", claimEventId: pair.ctx.claim.id, replyDeadlineAt: new Date(pair.ctx.deadlineMs).toISOString() } };
        }
        const pair = await loadPair(tx, { request, companyDomain: row.companyDomain, now });
        if (!pair.ok || pair.ctx.seekerPersonId !== actor.canonicalPersonId) return { ok: true, state: { state: "unavailable" } };
        const [exchange] = await tx.select().from(preAcceptQuestions).where(and(
          eq(preAcceptQuestions.referralRequestId, request.id), eq(preAcceptQuestions.claimEventId, pair.ctx.claim.id),
        )).limit(1);
        if (!exchange || exchange.seekerCanonicalPersonId !== pair.ctx.seekerPersonId || exchange.referrerCanonicalPersonId !== pair.ctx.referrerPersonId) {
          return { ok: true, state: { state: "unavailable" } };
        }
        return { ok: true, state: decodePreAcceptQuestionExchange(exchange) };
      });
    } catch (error) {
      if (isPreAcceptQuestionRetryableConflict(error)) return { ok: false, error: "temporarily_unavailable" };
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  async function ask(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionAsk; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult> {
    if (!signedId(input.requestId) || !signedId(input.actorUserId)) return failure("invalid_input");
    const parsed = preAcceptQuestionAskSchema.safeParse(input.input);
    if (!parsed.success) return failure("invalid_input");
    const askInput = parsed.data;
    try {
      return await withRetry(() => db.transaction(async tx => {
        const now = clock();
        // D-057 employment-access.callers: assert current employment before locking the request row.
        try { await readReferrerCallerEmploymentTx(tx as never, { userId: input.actorUserId, now }); }
        catch (error) {
          if (error instanceof Error && (error.name === "ReferrerEmploymentAuthorityError" || error.name === "ContinuityRefusalError")) return failure("not_found");
          throw error;
        }
        const locked = await lockRequest(tx, input.requestId);
        if (!locked) return failure("not_found");
        const { request, companyDomain } = locked;
        if (request.referrerId !== input.actorUserId) return failure("not_found");
        if (request.status !== "pending" || request.waitingForCoverage) return failure("claim_ended");
        const pair = await loadPair(tx, { request, companyDomain, now });
        if (!pair.ok) return failure(pair.error);
        if (askInput.claimEventId !== pair.ctx.claim.id) return failure("claim_changed");
        if (input.referrerSessionFresh !== true) return failure("work_email_code_required");

        const ownerPersonId = pair.ctx.referrerPersonId;
        const fingerprint = preAcceptQuestionFingerprint("ask", {
          ownerPersonId, requestId: request.id, claimEventId: pair.ctx.claim.id, body: askInput.question,
        });
        const [replayRow] = await tx.select().from(preAcceptQuestions).where(and(
          eq(preAcceptQuestions.referrerCanonicalPersonId, ownerPersonId),
          eq(preAcceptQuestions.questionIdempotencyKey, askInput.idempotencyKey),
        )).limit(1);
        if (replayRow) {
          if (replayRow.referralRequestId !== request.id || replayRow.claimEventId !== pair.ctx.claim.id || replayRow.questionFingerprint !== fingerprint) {
            return failure("idempotency_conflict");
          }
          return { ok: true, result: { replayed: true, clarification: decodePreAcceptQuestionExchange(replayRow) } };
        }
        const [existing] = await tx.select().from(preAcceptQuestions).where(and(
          eq(preAcceptQuestions.referralRequestId, request.id),
          eq(preAcceptQuestions.claimEventId, pair.ctx.claim.id),
        )).limit(1);
        if (existing) {
          if (existing.questionIdempotencyKey === askInput.idempotencyKey && existing.questionFingerprint === fingerprint) {
            return { ok: true, result: { replayed: true, clarification: decodePreAcceptQuestionExchange(existing) } };
          }
          if (existing.questionIdempotencyKey === askInput.idempotencyKey) return failure("idempotency_conflict");
          return failure("question_already_sent");
        }

        const questionId = newQuestionId();
        if (!preAcceptQuestionAskSchema.safeParse({ ...askInput, claimEventId: pair.ctx.claim.id }).success) return failure("temporarily_unavailable");
        const row: typeof preAcceptQuestions.$inferInsert = {
          questionId, referralRequestId: request.id, claimEventId: pair.ctx.claim.id,
          referrerCanonicalPersonId: ownerPersonId, seekerCanonicalPersonId: pair.ctx.seekerPersonId,
          questionText: askInput.question, askedAt: now, replyDeadlineAt: new Date(pair.ctx.deadlineMs),
          questionIdempotencyKey: askInput.idempotencyKey, questionFingerprint: fingerprint,
          replyText: null, repliedAt: null, replyIdempotencyKey: null, replyFingerprint: null,
        };
        await tx.insert(preAcceptQuestions).values(row);
        await tx.insert(notifications).values({
          userId: request.jobSeekerId, category: "referral", kind: "pre_accept_question", refId: request.id,
          title: "A verified employee asked a question about your request",
          body: "Answer one anonymous question before they decide. Your name, work email and documents stay private until you accept.",
          eventKey: noticeKey("ask", questionId), createdAt: now,
        }).onDuplicateKeyUpdate({ set: { eventKey: noticeKey("ask", questionId) } });
        await tx.insert(preAcceptQuestionOutbox).values({
          questionId, operation: "ask", recipientCanonicalPersonId: pair.ctx.seekerPersonId,
          status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null,
          nextAttemptAt: now, sentAt: null, providerMessageId: null, failureCode: null,
          createdAt: now, updatedAt: now,
        });
        return { ok: true, result: { replayed: false, clarification: decodePreAcceptQuestionExchange(row as QuestionRow) } };
      }));
    } catch (error) {
      return failure("temporarily_unavailable");
    }
  }

  async function reply(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionReply; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult> {
    if (!signedId(input.requestId) || !signedId(input.actorUserId)) return failure("invalid_input");
    const parsed = preAcceptQuestionReplySchema.safeParse(input.input);
    if (!parsed.success) return failure("invalid_input");
    const replyInput = parsed.data;
    try {
      return await withRetry(() => db.transaction(async tx => {
        const now = clock();
        const locked = await lockRequest(tx, input.requestId);
        if (!locked) return failure("not_found");
        const { request, companyDomain } = locked;
        const [exchange] = await tx.select().from(preAcceptQuestions).where(and(
          eq(preAcceptQuestions.questionId, replyInput.questionId),
          eq(preAcceptQuestions.referralRequestId, request.id),
        )).limit(1).for("update");
        if (!exchange) return failure("not_found");
        const actor = await accountOf(tx, input.actorUserId);
        if (!actor || actor.suspended || actor.canonicalPersonId === null) return failure("not_found");
        if (exchange.seekerCanonicalPersonId !== actor.canonicalPersonId) return failure("not_found");
        if (request.status !== "pending" || request.waitingForCoverage) return failure("claim_ended");
        const pair = await loadPair(tx, { request, companyDomain, now });
        if (!pair.ok) return failure(pair.error);
        if (pair.ctx.seekerPersonId !== actor.canonicalPersonId) return failure("not_found");
        if (exchange.claimEventId !== pair.ctx.claim.id || exchange.referrerCanonicalPersonId !== pair.ctx.referrerPersonId || exchange.seekerCanonicalPersonId !== pair.ctx.seekerPersonId) {
          return failure("claim_changed");
        }
        if (exchange.replyDeadlineAt.getTime() !== pair.ctx.deadlineMs) return failure("claim_changed");
        if (now.getTime() >= pair.ctx.deadlineMs) return failure("claim_ended");

        const fingerprint = preAcceptQuestionFingerprint("reply", {
          ownerPersonId: actor.canonicalPersonId, requestId: request.id, claimEventId: pair.ctx.claim.id, body: replyInput.reply,
        });
        const existingResult = replyAlreadySent(exchange, replyInput, fingerprint);
        if (existingResult) return existingResult;
        if (exchange.replyIdempotencyKey !== null && exchange.replyIdempotencyKey !== replyInput.idempotencyKey) return failure("reply_already_sent");

        const [keyCollision] = await tx.select().from(preAcceptQuestions).where(and(
          eq(preAcceptQuestions.seekerCanonicalPersonId, actor.canonicalPersonId),
          eq(preAcceptQuestions.replyIdempotencyKey, replyInput.idempotencyKey),
        )).limit(1);
        if (keyCollision && keyCollision.questionId === exchange.questionId) {
          const same = replyAlreadySent(keyCollision, replyInput, fingerprint);
          return same ?? failure("idempotency_conflict");
        }
        if (keyCollision) return failure("idempotency_conflict");

        const updated = await tx.update(preAcceptQuestions).set({
          replyText: replyInput.reply, repliedAt: now, replyIdempotencyKey: replyInput.idempotencyKey, replyFingerprint: fingerprint,
        }).where(and(eq(preAcceptQuestions.questionId, exchange.questionId), isNull(preAcceptQuestions.replyText), isNull(preAcceptQuestions.repliedAt)));
        if (Number((updated as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== 1) {
          const [fresh] = await tx.select().from(preAcceptQuestions).where(eq(preAcceptQuestions.questionId, exchange.questionId)).limit(1);
          if (fresh) {
            const resolved = replyAlreadySent(fresh, replyInput, fingerprint);
            if (resolved) return resolved;
          }
          return failure("reply_already_sent");
        }
        const updatedRow: QuestionRow = { ...exchange, replyText: replyInput.reply, repliedAt: now, replyIdempotencyKey: replyInput.idempotencyKey, replyFingerprint: fingerprint };
        await tx.insert(notifications).values({
          userId: request.referrerId as number, category: "referral", kind: "pre_accept_question_reply", refId: request.id,
          title: "Your anonymous question was answered",
          body: "A candidate answered your one question. Review the request and choose Accept or Pass.",
          eventKey: noticeKey("reply", exchange.questionId), createdAt: now,
        }).onDuplicateKeyUpdate({ set: { eventKey: noticeKey("reply", exchange.questionId) } });
        await tx.insert(preAcceptQuestionOutbox).values({
          questionId: exchange.questionId, operation: "reply", recipientCanonicalPersonId: pair.ctx.referrerPersonId,
          status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null,
          nextAttemptAt: now, sentAt: null, providerMessageId: null, failureCode: null,
          createdAt: now, updatedAt: now,
        });
        return { ok: true, result: { replayed: false, clarification: decodePreAcceptQuestionExchange(updatedRow) } };
      }));
    } catch (error) {
      return failure("temporarily_unavailable");
    }
  }

  async function sweepOutbox(input: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number; questionId?: string } = {}): Promise<PreAcceptQuestionSweepResult> {
    const now = input.now ?? clock();
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return { claimed: 0, sent: 0, skipped: 0, failed: 0 };
    const leaseOwner = input.leaseOwner ?? deps.newLeaseOwner?.() ?? randomUUID();
    const leaseMs = Math.max(1_000, Math.min(input.leaseMs ?? OUTBOX_LEASE_MS, HOUR_MS));
    const limit = Math.max(1, Math.min(input.limit ?? OUTBOX_BATCH, 100));
    const sendEmail = deps.sendEmail ?? sendTransactionalEmail;
    const result: PreAcceptQuestionSweepResult = { claimed: 0, sent: 0, skipped: 0, failed: 0 };
    const candidates = await db.select().from(preAcceptQuestionOutbox).where(and(
      lte(preAcceptQuestionOutbox.nextAttemptAt, now),
      or(
        inArray(preAcceptQuestionOutbox.status, ["pending", "failed", "unknown"]),
        and(eq(preAcceptQuestionOutbox.status, "leased"), lte(preAcceptQuestionOutbox.leaseExpiresAt, now)),
      ),
      ...(input.questionId ? [eq(preAcceptQuestionOutbox.questionId, input.questionId)] : []),
    )).orderBy(asc(preAcceptQuestionOutbox.nextAttemptAt), asc(preAcceptQuestionOutbox.id)).limit(limit);

    for (const candidate of candidates) {
      const leaseExpiresAt = new Date(nowMs + leaseMs);
      const claim = await db.update(preAcceptQuestionOutbox).set({
        status: "leased", leaseOwner, leaseExpiresAt, attemptCount: candidate.attemptCount + 1, updatedAt: now,
      }).where(and(
        eq(preAcceptQuestionOutbox.id, candidate.id),
        eq(preAcceptQuestionOutbox.status, candidate.status),
        eq(preAcceptQuestionOutbox.nextAttemptAt, candidate.nextAttemptAt),
        ...(candidate.status === "leased" ? [eq(preAcceptQuestionOutbox.leaseExpiresAt, candidate.leaseExpiresAt as Date)] : []),
      ));
      if (Number((claim as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== 1) continue;
      result.claimed += 1;
      const attemptCount = candidate.attemptCount + 1;
      const clearLease = { leaseOwner: null, leaseExpiresAt: null, updatedAt: now };
      const retryAt = new Date(nowMs + Math.min(OUTBOX_MAX_DELAY_MS, 5 * 60_000 * Math.max(1, attemptCount)));

      try {
        const [question] = await db.select().from(preAcceptQuestions).where(eq(preAcceptQuestions.questionId, candidate.questionId)).limit(1);
        if (!question) {
          await db.update(preAcceptQuestionOutbox).set({ status: "failed", failureCode: "question_missing", nextAttemptAt: retryAt, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.failed += 1;
          continue;
        }
        const [recipientAccount] = await db.select({ id: users.id, email: users.email }).from(users)
          .where(eq(users.canonicalPersonId, candidate.recipientCanonicalPersonId)).orderBy(asc(users.id)).limit(1);
        const email = recipientAccount?.email?.trim();
        if (!recipientAccount || !email) {
          await db.update(preAcceptQuestionOutbox).set({ status: "failed", failureCode: "no_recipient_email", nextAttemptAt: retryAt, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.skipped += 1;
          continue;
        }
        if (candidate.operation === "reply") {
          const [profile] = await db.select({ notifyNewAsk: profiles.notifyNewAsk }).from(profiles).where(eq(profiles.userId, recipientAccount.id)).limit(1);
          if (profile && profile.notifyNewAsk === false) {
            const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
            await db.update(preAcceptQuestionOutbox).set({ status: "failed", failureCode: "recipient_preference_off", nextAttemptAt: nextDay, ...clearLease })
              .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
            result.skipped += 1;
            continue;
          }
        }
        const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const sameDay = await db.select({ id: preAcceptQuestionOutbox.id, status: preAcceptQuestionOutbox.status, createdAt: preAcceptQuestionOutbox.createdAt }).from(preAcceptQuestionOutbox)
          .where(and(eq(preAcceptQuestionOutbox.recipientCanonicalPersonId, candidate.recipientCanonicalPersonId), gte(preAcceptQuestionOutbox.createdAt, dayStart)));
        const alreadyEmailed = sameDay.some(row => row.id !== candidate.id && (row.status === "sent" || row.status === "unknown" || row.status === "leased"));
        if (alreadyEmailed) {
          const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
          await db.update(preAcceptQuestionOutbox).set({ status: "failed", failureCode: "daily_cap", nextAttemptAt: nextDay, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.skipped += 1;
          continue;
        }
        const origin = configuredPublicOrigin() ?? "https://skipwait.me";
        const link = `${origin}/conversation/${question.referralRequestId}`;
        const message = candidate.operation === "ask"
          ? { subject: "A verified employee asked a question about your referral request", text: `A verified employee reviewing your referral request asked one anonymous question. Open your request to read it and reply once:\n${link}\n\nNo names, contact details or documents are shared before acceptance.` }
          : { subject: "Your anonymous question was answered", text: `A candidate answered your anonymous question. Open the request to review it and choose Accept or Pass:\n${link}\n\nYour identity stays private until you accept.` };
        let delivery: TransactionalEmailResult;
        let threw = false;
        try { delivery = await sendEmail({ to: email, subject: message.subject, text: message.text }); }
        catch { threw = true; delivery = { sent: false, reason: "delivery_failed" }; }
        if (delivery.sent) {
          await db.update(preAcceptQuestionOutbox).set({
            status: "sent", sentAt: now, providerMessageId: delivery.requestId ?? null, failureCode: null, ...clearLease,
          }).where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.sent += 1;
        } else if (delivery.reason === "suppressed") {
          const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
          await db.update(preAcceptQuestionOutbox).set({ status: "failed", failureCode: "suppressed", nextAttemptAt: nextDay, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.skipped += 1;
        } else {
          const failureCode = threw ? "delivery_error" : delivery.reason === "not_configured" ? "not_configured" : delivery.reason === "delivery_failed" ? "delivery_failed" : "delivery_unknown";
          const status: "failed" | "unknown" = threw || (delivery.reason !== "not_configured" && delivery.reason !== "delivery_failed") ? "unknown" : "failed";
          await db.update(preAcceptQuestionOutbox).set({ status, failureCode, nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
          result.failed += 1;
        }
      } catch {
        const retryAt = new Date(nowMs + Math.min(OUTBOX_MAX_DELAY_MS, 5 * 60_000 * Math.max(1, attemptCount)));
        try {
          await db.update(preAcceptQuestionOutbox).set({ status: "unknown", failureCode: "delivery_error", nextAttemptAt: retryAt, sentAt: null, ...clearLease })
            .where(and(eq(preAcceptQuestionOutbox.id, candidate.id), eq(preAcceptQuestionOutbox.leaseOwner, leaseOwner)));
        } catch { /* lease expires and the next sweep recovers this row */ }
        result.failed += 1;
      }
    }
    return result;
  }

  return { read, ask, reply, sweepOutbox };
}

async function defaultStore(deps: PreAcceptQuestionStoreDeps = {}): Promise<PreAcceptQuestionStore | undefined> {
  const db = await getDb();
  return db ? createPreAcceptQuestionStore(db as PreAcceptQuestionDb, deps) : undefined;
}

export async function readPreAcceptQuestion(input: { requestId: number; actorUserId: number; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionReadStoreResult> {
  try {
    const store = await defaultStore();
    return store ? await store.read(input) : { ok: false, error: "temporarily_unavailable" };
  } catch { return { ok: false, error: "temporarily_unavailable" }; }
}

export async function askPreAcceptQuestion(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionAsk; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult> {
  try {
    const store = await defaultStore();
    return store ? await store.ask(input) : failure("temporarily_unavailable");
  } catch { return failure("temporarily_unavailable"); }
}

export async function replyPreAcceptQuestion(input: { requestId: number; actorUserId: number; input: PreAcceptQuestionReply; referrerSessionFresh?: boolean }): Promise<PreAcceptQuestionMutationStoreResult> {
  try {
    const store = await defaultStore();
    return store ? await store.reply(input) : failure("temporarily_unavailable");
  } catch { return failure("temporarily_unavailable"); }
}

export const PRE_ACCEPT_QUESTION_SWEEP_BATCH = OUTBOX_BATCH;
export const PRE_ACCEPT_QUESTION_LEASE_MS = OUTBOX_LEASE_MS;
export const PRE_ACCEPT_QUESTION_NOTICE_KEY = noticeKey;

export async function sweepPreAcceptQuestionOutbox(input: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number; questionId?: string } = {}): Promise<PreAcceptQuestionSweepResult> {
  try {
    const store = await defaultStore();
    return store ? await store.sweepOutbox(input) : { claimed: 0, sent: 0, skipped: 0, failed: 0 };
  } catch { return { claimed: 0, sent: 0, skipped: 0, failed: 0 }; }
}
