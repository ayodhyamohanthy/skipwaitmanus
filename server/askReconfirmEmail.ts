// WAIT-reconfirm-email (D-060, D-061, D-631): the hourly sweep that emails a seeker whose old waiting request
// is at the reconfirm step. One durable outbox row per request is the only dedupe; a lease keeps one sender on
// a row at a time; at most one pending-action email per person per UTC day (this outbox + preAcceptQuestionOutbox);
// a provider failure records failed/unknown with a bounded backoff and one retry. Inert while ASK_RECONFIRM_ENABLED
// is false. The email carries the shared copy and the signed-in /requests link only — never request text, documents,
// a tokenized URL, the seeker's email address or any personal detail in logs.
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, lt, lte, or } from "drizzle-orm";
import { askReconfirmEmailOutbox, canonicalPeople, preAcceptQuestionOutbox, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import { ASK_RECONFIRM_ENABLED } from "../shared/askReconfirm";
import {
  ASK_RECONFIRM_EMAIL_BATCH, ASK_RECONFIRM_EMAIL_LEASE_MS, ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS,
  askReconfirmEmailDay, askReconfirmEmailMessage, askReconfirmEmailRetryAt, decideAskReconfirmEmail,
} from "../shared/askReconfirmEmail";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const ASK_RECONFIRM_EMAIL_JOB = "ask-reconfirm-email";
const DEFAULT_PUBLIC_ORIGIN = "https://skipwait.me";

export type AskReconfirmEmailDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type AskReconfirmEmailSweepResult = { claimed: number; sent: number; skipped: number; deferred: number; failed: number };
export type AskReconfirmEmailSweepDeps = {
  clock?: () => Date;
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  newLeaseOwner?: () => string;
  enabled?: () => boolean;
  publicOrigin?: () => string | null | undefined;
};

type OutboxRow = typeof askReconfirmEmailOutbox.$inferSelect;

/** One hourly sweep: lease due rows, re-check the request and seeker, then send at most one email per row. */
export function createAskReconfirmEmailSweep(db: AskReconfirmEmailDb, deps: AskReconfirmEmailSweepDeps = {}) {
  const enabled = deps.enabled ?? (() => ASK_RECONFIRM_ENABLED);
  const sendEmail = deps.sendEmail ?? sendTransactionalEmail;

  async function finish(id: number, leaseOwner: string, set: Partial<OutboxRow>) {
    await db.update(askReconfirmEmailOutbox).set(set).where(and(eq(askReconfirmEmailOutbox.id, id), eq(askReconfirmEmailOutbox.leaseOwner, leaseOwner)));
  }

  return async function sweep(input: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number } = {}): Promise<AskReconfirmEmailSweepResult> {
    const result: AskReconfirmEmailSweepResult = { claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 };
    if (!enabled()) return result;
    const now = input.now ?? (deps.clock?.() ?? new Date());
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return result;
    const leaseOwner = input.leaseOwner ?? deps.newLeaseOwner?.() ?? randomUUID();
    const leaseMs = Math.max(1_000, Math.min(input.leaseMs ?? ASK_RECONFIRM_EMAIL_LEASE_MS, 3_600_000));
    const limit = Math.max(1, Math.min(input.limit ?? ASK_RECONFIRM_EMAIL_BATCH, 100));
    const { dayStart, nextDay } = askReconfirmEmailDay(now);

    const candidates = await db.select().from(askReconfirmEmailOutbox).where(and(
      lte(askReconfirmEmailOutbox.nextAttemptAt, now),
      lt(askReconfirmEmailOutbox.attemptCount, ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS),
      or(
        inArray(askReconfirmEmailOutbox.status, ["pending", "failed", "unknown"]),
        and(eq(askReconfirmEmailOutbox.status, "leased"), lte(askReconfirmEmailOutbox.leaseExpiresAt, now)),
      ),
    )).orderBy(asc(askReconfirmEmailOutbox.nextAttemptAt), asc(askReconfirmEmailOutbox.id)).limit(limit);

    for (const candidate of candidates) {
      const leaseExpiresAt = new Date(nowMs + leaseMs);
      // A row whose row lock shows a different status, due time or lease is another sender's claim.
      const claim = await db.update(askReconfirmEmailOutbox).set({
        status: "leased", leaseOwner, leaseExpiresAt, attemptCount: candidate.attemptCount + 1, updatedAt: now,
      }).where(and(
        eq(askReconfirmEmailOutbox.id, candidate.id),
        eq(askReconfirmEmailOutbox.status, candidate.status),
        eq(askReconfirmEmailOutbox.nextAttemptAt, candidate.nextAttemptAt),
        ...(candidate.status === "leased" ? [eq(askReconfirmEmailOutbox.leaseExpiresAt, candidate.leaseExpiresAt as Date)] : []),
      ));
      if (Number((claim as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== 1) continue;
      result.claimed += 1;
      const attemptCount = candidate.attemptCount + 1;
      const clearLease = { leaseOwner: null, leaseExpiresAt: null, updatedAt: now };
      const retryAt = askReconfirmEmailRetryAt(now, attemptCount);

      try {
        const [request] = await db.select().from(referralRequests).where(eq(referralRequests.id, candidate.requestId)).limit(1);
        if (!request) {
          await finish(candidate.id, leaseOwner, { status: "failed", failureCode: "request_missing", nextAttemptAt: nextDay, sentAt: null, providerMessageId: null, ...clearLease });
          result.failed += 1;
          continue;
        }
        const [account] = await db.select({
          id: users.id, email: users.email, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId,
        }).from(users).where(eq(users.id, candidate.recipientUserId)).limit(1);
        const [person] = account?.canonicalPersonId != null
          ? await db.select({ suspended: canonicalPeople.suspended }).from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(1)
          : [undefined];
        const events = await db.select({ action: referralTransitionEvents.action }).from(referralTransitionEvents)
          .where(and(eq(referralTransitionEvents.referralRequestId, candidate.requestId), inArray(referralTransitionEvents.action, ["reconfirmed", "withdraw"])));
        const actions = new Set(events.map(event => event.action));
        const email = account?.email?.trim() ?? "";
        const samePersonEmailedToday = await readSamePersonEmailedToday(db, candidate, account?.canonicalPersonId ?? null, dayStart);
        const decision = decideAskReconfirmEmail({
          status: request.status,
          waitingForCoverage: request.waitingForCoverage === true,
          reconfirmed: actions.has("reconfirmed"),
          withdrawn: actions.has("withdraw") || request.status === "withdrawn",
          closed: request.status === "closed",
          alreadySent: candidate.status === "sent",
          suspended: Boolean(account?.suspended) || person?.suspended === true,
          // Erasure nulls the account address and suspends it (privacyErasureSteps); a null address is recorded as
          // erased (suspended is checked first in the decision), and an empty address as no_email.
          erased: Boolean(account && account.email === null),
          hasEmail: email !== "",
          samePersonEmailedToday,
        });

        if (decision.action === "skip") {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: decision.reason, sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
          continue;
        }
        if (decision.action === "defer") {
          await finish(candidate.id, leaseOwner, { status: "failed", failureCode: "daily_cap", nextAttemptAt: nextDay, sentAt: null, providerMessageId: null, ...clearLease });
          result.deferred += 1;
          continue;
        }
        if (request.jobSeekerId !== candidate.recipientUserId || !account) {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: "no_longer_waiting", sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
          continue;
        }
        const origin = deps.publicOrigin?.() ?? configuredPublicOrigin() ?? DEFAULT_PUBLIC_ORIGIN;
        const message = askReconfirmEmailMessage(origin);
        let delivery: TransactionalEmailResult;
        let threw = false;
        try { delivery = await sendEmail({ to: email, subject: message.subject, text: message.text }); }
        catch { threw = true; delivery = { sent: false, reason: "delivery_failed" }; }
        if (delivery.sent) {
          await finish(candidate.id, leaseOwner, {
            status: "sent", sentAt: now, providerMessageId: delivery.requestId ?? null, failureCode: null, ...clearLease,
          });
          result.sent += 1;
        } else if (delivery.reason === "suppressed") {
          await finish(candidate.id, leaseOwner, { status: "failed", failureCode: "suppressed", nextAttemptAt: nextDay, sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
        } else {
          const failureCode = threw ? "delivery_error" : delivery.reason === "not_configured" ? "not_configured" : delivery.reason === "delivery_failed" ? "delivery_failed" : "delivery_unknown";
          const status: "failed" | "unknown" = threw || (delivery.reason !== "not_configured" && delivery.reason !== "delivery_failed") ? "unknown" : "failed";
          await finish(candidate.id, leaseOwner, { status, failureCode, nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease });
          result.failed += 1;
        }
      } catch {
        try { await finish(candidate.id, leaseOwner, { status: "unknown", failureCode: "delivery_error", nextAttemptAt: retryAt, sentAt: null, ...clearLease }); }
        catch { /* the lease expires and the next sweep recovers this row */ }
        result.failed += 1;
      }
    }
    return result;
  };
}

/** True when the same person already had a pending-action email claimed/sent/uncertain today from either outbox. */
async function readSamePersonEmailedToday(
  db: AskReconfirmEmailDb,
  candidate: OutboxRow,
  canonicalPersonId: number | null,
  dayStart: Date,
): Promise<boolean> {
  const personUserIds = canonicalPersonId !== null
    ? (await db.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, canonicalPersonId))).map(row => row.id)
    : [];
  const userIds = personUserIds.includes(candidate.recipientUserId) ? personUserIds : [...personUserIds, candidate.recipientUserId];
  const sameOutbox = await db.select({ id: askReconfirmEmailOutbox.id, status: askReconfirmEmailOutbox.status, createdAt: askReconfirmEmailOutbox.createdAt })
    .from(askReconfirmEmailOutbox).where(and(inArray(askReconfirmEmailOutbox.recipientUserId, userIds), gte(askReconfirmEmailOutbox.createdAt, dayStart)));
  if (sameOutbox.some(row => row.id !== candidate.id && (row.status === "sent" || row.status === "unknown" || row.status === "leased"))) return true;
  if (canonicalPersonId === null) return false;
  const preAccept = await db.select({ id: preAcceptQuestionOutbox.id, status: preAcceptQuestionOutbox.status, createdAt: preAcceptQuestionOutbox.createdAt })
    .from(preAcceptQuestionOutbox).where(and(eq(preAcceptQuestionOutbox.recipientCanonicalPersonId, canonicalPersonId), gte(preAcceptQuestionOutbox.createdAt, dayStart)));
  return preAccept.some(row => row.status === "sent" || row.status === "unknown" || row.status === "leased");
}

export type AskReconfirmEmailJobDeps = AskReconfirmEmailSweepDeps & {
  db?: () => Promise<AskReconfirmEmailDb | null>;
};

/** Scheduled hourly runner entry: inert while the reconfirm switch is off; bounded batch; failures reported, never thrown. */
export function createAskReconfirmEmailJob(overrides: AskReconfirmEmailJobDeps = {}) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    if (!(overrides.enabled?.() ?? ASK_RECONFIRM_ENABLED)) return { processed: 0, failed: 0 };
    const db = overrides.db ? await overrides.db() : await getDb();
    if (!db) return { processed: 0, failed: 0 };
    try {
      const now = new Date(nowMs);
      const result = await createAskReconfirmEmailSweep(db, { ...overrides, clock: () => now })({ now });
      return { processed: result.sent + result.skipped + result.deferred + result.failed, failed: result.failed };
    } catch (error) {
      return { processed: 0, failed: 1, firstError: error instanceof Error ? error : new Error(String(error)) };
    }
  };
}
