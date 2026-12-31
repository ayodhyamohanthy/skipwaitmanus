// NOTIFY-referrer-request (D-1115): the hourly sweep that emails a verified referrer whose queue has a new
// referral request. Until this existed the write path made an in-app row and a web push and nothing else, so the
// one person who could answer a request was never told by email, and web push needs a subscription a newly
// verified referrer does not have.
//
// One durable outbox row per request is the only dedupe (unique requestId), a lease keeps one sender on a row at a
// time, and a provider failure records failed/unknown with a bounded backoff and one retry. The email carries the
// role, the company and the signed-in referrer link only - never the candidate, never a tokenized URL, never a
// document, and nothing personal in the logs.
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, lt, lte, or } from "drizzle-orm";
import { canonicalPeople, jobs, profiles, referralRequests, referrerRequestEmailOutbox, users } from "../drizzle/schema";
import {
  REFERRER_REQUEST_EMAIL_BATCH, REFERRER_REQUEST_EMAIL_LEASE_MS, REFERRER_REQUEST_EMAIL_MAX_ATTEMPTS,
  REFERRER_REQUEST_EMAIL_MAX_RETRY_DELAY_MS, REFERRER_REQUEST_EMAIL_RETRY_DELAY_MS,
  decideReferrerRequestEmail, referrerRequestEmailMessage,
} from "../shared/referrerRequestEmail";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";

export const REFERRER_REQUEST_EMAIL_JOB = "referrer-request-email";
const DEFAULT_PUBLIC_ORIGIN = "https://skipwait.me";

export type ReferrerRequestEmailDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type ReferrerRequestEmailSweepResult = { claimed: number; sent: number; skipped: number; failed: number };
export type ReferrerRequestEmailSweepDeps = {
  clock?: () => Date;
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  newLeaseOwner?: () => string;
  publicOrigin?: () => string | null | undefined;
};

type OutboxRow = typeof referrerRequestEmailOutbox.$inferSelect;

/** The retry time for a failed attempt: bounded, and longer for a second attempt than the first. */
export function referrerRequestEmailRetryAt(now: Date, attemptCount: number): Date {
  const delay = Math.min(REFERRER_REQUEST_EMAIL_MAX_RETRY_DELAY_MS, REFERRER_REQUEST_EMAIL_RETRY_DELAY_MS * Math.max(1, Math.trunc(attemptCount)));
  return new Date(now.getTime() + delay);
}

/** One hourly sweep: lease due rows, re-check the request and the referrer, then send at most one email per row. */
export function createReferrerRequestEmailSweep(db: ReferrerRequestEmailDb, deps: ReferrerRequestEmailSweepDeps = {}) {
  const sendEmail = deps.sendEmail ?? sendTransactionalEmail;

  async function finish(id: number, leaseOwner: string, set: Partial<OutboxRow>) {
    await db.update(referrerRequestEmailOutbox).set(set).where(and(eq(referrerRequestEmailOutbox.id, id), eq(referrerRequestEmailOutbox.leaseOwner, leaseOwner)));
  }

  return async function sweep(input: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number } = {}): Promise<ReferrerRequestEmailSweepResult> {
    const result: ReferrerRequestEmailSweepResult = { claimed: 0, sent: 0, skipped: 0, failed: 0 };
    const now = input.now ?? (deps.clock?.() ?? new Date());
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return result;
    const leaseOwner = input.leaseOwner ?? deps.newLeaseOwner?.() ?? randomUUID();
    const leaseMs = Math.max(1_000, Math.min(input.leaseMs ?? REFERRER_REQUEST_EMAIL_LEASE_MS, 3_600_000));
    const limit = Math.max(1, Math.min(input.limit ?? REFERRER_REQUEST_EMAIL_BATCH, 100));

    const candidates = await db.select().from(referrerRequestEmailOutbox).where(and(
      lte(referrerRequestEmailOutbox.nextAttemptAt, now),
      lt(referrerRequestEmailOutbox.attemptCount, REFERRER_REQUEST_EMAIL_MAX_ATTEMPTS),
      or(
        inArray(referrerRequestEmailOutbox.status, ["pending", "failed", "unknown"]),
        and(eq(referrerRequestEmailOutbox.status, "leased"), lte(referrerRequestEmailOutbox.leaseExpiresAt, now)),
      ),
    )).orderBy(asc(referrerRequestEmailOutbox.nextAttemptAt), asc(referrerRequestEmailOutbox.id)).limit(limit);

    for (const candidate of candidates) {
      const leaseExpiresAt = new Date(nowMs + leaseMs);
      // A row whose status, due time or lease has moved is another sender's claim.
      const claim = await db.update(referrerRequestEmailOutbox).set({
        status: "leased", leaseOwner, leaseExpiresAt, attemptCount: candidate.attemptCount + 1, updatedAt: now,
      }).where(and(
        eq(referrerRequestEmailOutbox.id, candidate.id),
        eq(referrerRequestEmailOutbox.status, candidate.status),
        eq(referrerRequestEmailOutbox.nextAttemptAt, candidate.nextAttemptAt),
        ...(candidate.status === "leased" ? [eq(referrerRequestEmailOutbox.leaseExpiresAt, candidate.leaseExpiresAt as Date)] : []),
      ));
      if (Number((claim as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== 1) continue;
      result.claimed += 1;
      const attemptCount = candidate.attemptCount + 1;
      const clearLease = { leaseOwner: null, leaseExpiresAt: null, updatedAt: now };
      const retryAt = referrerRequestEmailRetryAt(now, attemptCount);

      try {
        // The role and the company come from the job the request is about; the request row carries neither.
        const [request] = await db.select({
          id: referralRequests.id, status: referralRequests.status, referrerId: referralRequests.referrerId,
          roleTitle: jobs.title, company: jobs.company,
        }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId)).where(eq(referralRequests.id, candidate.requestId)).limit(1);
        if (!request) {
          await finish(candidate.id, leaseOwner, { status: "failed", failureCode: "request_missing", nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease });
          result.failed += 1;
          continue;
        }
        const [account] = await db.select({
          id: users.id, email: users.email, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId,
        }).from(users).where(eq(users.id, candidate.recipientUserId)).limit(1);
        const [person] = account?.canonicalPersonId != null
          ? await db.select({ suspended: canonicalPeople.suspended }).from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(1)
          : [undefined];
        // REFER-new-request-email-preferences (D-1000000000000000000): re-read the recipient's current preferences on
        // every attempt, because either switch can change between delivery and the hourly sweep. A missing profile
        // keeps today's defaults (not paused, email on).
        const [profile] = await db.select({
          paused: profiles.paused, notifyNewAsk: profiles.notifyNewAsk,
        }).from(profiles).where(eq(profiles.userId, candidate.recipientUserId)).limit(1);
        const email = account?.email?.trim() ?? "";
        const decision = decideReferrerRequestEmail({
          status: request.status,
          // The row is only worth an email while this referrer is the one the request is waiting for.
          // "pending" is the only status in which the request is still waiting for this referrer to answer.
          waitingForThisReferrer: request.referrerId === candidate.recipientUserId && request.status === "pending",
          withdrawn: request.status === "withdrawn",
          closed: request.status === "closed",
          alreadySent: candidate.status === "sent",
          paused: profile?.paused === true,
          notifyNewAsk: profile?.notifyNewAsk !== false,
          suspended: Boolean(account?.suspended) || person?.suspended === true,
          erased: Boolean(account && account.email === null),
          hasEmail: email !== "",
        });

        if (decision.action === "skip") {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: decision.reason, sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
          continue;
        }
        if (!account) {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: "no_email", sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
          continue;
        }
        const origin = deps.publicOrigin?.() ?? configuredPublicOrigin() ?? DEFAULT_PUBLIC_ORIGIN;
        const message = referrerRequestEmailMessage({ origin, role: request.roleTitle ?? null, company: request.company, requestId: request.id });
        let delivery: TransactionalEmailResult;
        try { delivery = await sendEmail({ to: email, subject: message.subject, text: message.text }); }
        catch { delivery = { sent: false, reason: "delivery_failed" }; }
        if (delivery.sent) {
          await finish(candidate.id, leaseOwner, { status: "sent", sentAt: now, providerMessageId: delivery.requestId ?? null, failureCode: null, ...clearLease });
          result.sent += 1;
        } else if (delivery.reason === "suppressed") {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: "suppressed", sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
        } else {
          await finish(candidate.id, leaseOwner, {
            status: attemptCount >= REFERRER_REQUEST_EMAIL_MAX_ATTEMPTS ? "failed" : "unknown",
            failureCode: delivery.reason ?? "delivery_failed", nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease,
          });
          result.failed += 1;
        }
      } catch {
        // A thrown read or write is retried on the next sweep rather than losing the obligation.
        await finish(candidate.id, leaseOwner, { status: "unknown", failureCode: "sweep_error", nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease }).catch(() => undefined);
        result.failed += 1;
      }
    }
    return result;
  };
}

export type ReferrerRequestEmailJobDeps = ReferrerRequestEmailSweepDeps & { db?: () => Promise<ReferrerRequestEmailDb | null> };

/** The hourly job the registry runs: one bounded sweep, and a thrown error is reported rather than lost. */
export function createReferrerRequestEmailJob(overrides: ReferrerRequestEmailJobDeps = {}) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const db = overrides.db ? await overrides.db() : await getDb();
    if (!db) return { processed: 0, failed: 0 };
    try {
      const now = new Date(nowMs);
      const result = await createReferrerRequestEmailSweep(db, { ...overrides, clock: () => now })({ now });
      return { processed: result.sent + result.skipped + result.failed, failed: result.failed };
    } catch (error) {
      return { processed: 0, failed: 1, firstError: error instanceof Error ? error : new Error(String(error)) };
    }
  };
}
