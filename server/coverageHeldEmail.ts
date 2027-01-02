// ASK-held-email (D-060, D-047): the hourly sweep that emails a seeker whose waiting referral request became held
// for credit because an available verified employee can see it now and the seeker had no credit at that moment.
// One durable outbox row per request is the only dedupe; a lease keeps one sender on a row at a time; at most one
// pending-action email per person per UTC day (this outbox + askReconfirmEmailOutbox + preAcceptQuestionOutbox);
// a provider failure records failed/unknown with a bounded backoff and one retry. The email carries the D-047
// words and the signed-in /requests link only — never request text, documents, a tokenized URL, the seeker's
// email address or any personal detail in logs.
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, lt, lte, or } from "drizzle-orm";
import { askReconfirmEmailOutbox, canonicalPeople, coverageHeldEmailOutbox, jobs, preAcceptQuestionOutbox, profiles, referralRequests, users } from "../drizzle/schema";
import {
  COVERAGE_HELD_EMAIL_BATCH, COVERAGE_HELD_EMAIL_LEASE_MS, COVERAGE_HELD_EMAIL_MAX_ATTEMPTS,
  coverageHeldEmailDay, coverageHeldEmailMessage, coverageHeldEmailRetryAt, decideCoverageHeldEmail,
} from "../shared/coverageHeldEmail";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const COVERAGE_HELD_EMAIL_JOB = "coverage-held-email";
const DEFAULT_PUBLIC_ORIGIN = "https://skipwait.me";

export type CoverageHeldEmailDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type CoverageHeldEmailSweepResult = { claimed: number; sent: number; skipped: number; deferred: number; failed: number };
export type CoverageHeldEmailSweepDeps = {
  clock?: () => Date;
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  newLeaseOwner?: () => string;
  publicOrigin?: () => string | null | undefined;
  levelCost?: () => boolean;
};

type OutboxRow = typeof coverageHeldEmailOutbox.$inferSelect;

/** One hourly sweep: lease due rows, re-check the request and seeker, then send at most one email per row. */
export function createCoverageHeldEmailSweep(db: CoverageHeldEmailDb, deps: CoverageHeldEmailSweepDeps = {}) {
  const sendEmail = deps.sendEmail ?? sendTransactionalEmail;
  const levelCost = deps.levelCost ?? (() => process.env.ASK_LEVEL_COST === "true");

  async function finish(id: number, leaseOwner: string, set: Partial<OutboxRow>) {
    await db.update(coverageHeldEmailOutbox).set(set).where(and(eq(coverageHeldEmailOutbox.id, id), eq(coverageHeldEmailOutbox.leaseOwner, leaseOwner)));
  }

  return async function sweep(input: { now?: Date; leaseOwner?: string; leaseMs?: number; limit?: number } = {}): Promise<CoverageHeldEmailSweepResult> {
    const result: CoverageHeldEmailSweepResult = { claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 };
    const now = input.now ?? (deps.clock?.() ?? new Date());
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return result;
    const leaseOwner = input.leaseOwner ?? deps.newLeaseOwner?.() ?? randomUUID();
    const leaseMs = Math.max(1_000, Math.min(input.leaseMs ?? COVERAGE_HELD_EMAIL_LEASE_MS, 3_600_000));
    const limit = Math.max(1, Math.min(input.limit ?? COVERAGE_HELD_EMAIL_BATCH, 100));
    const { dayStart, nextDay } = coverageHeldEmailDay(now);

    const candidates = await db.select().from(coverageHeldEmailOutbox).where(and(
      lte(coverageHeldEmailOutbox.nextAttemptAt, now),
      lt(coverageHeldEmailOutbox.attemptCount, COVERAGE_HELD_EMAIL_MAX_ATTEMPTS),
      or(
        inArray(coverageHeldEmailOutbox.status, ["pending", "failed", "unknown"]),
        and(eq(coverageHeldEmailOutbox.status, "leased"), lte(coverageHeldEmailOutbox.leaseExpiresAt, now)),
      ),
    )).orderBy(asc(coverageHeldEmailOutbox.nextAttemptAt), asc(coverageHeldEmailOutbox.id)).limit(limit);

    for (const candidate of candidates) {
      const leaseExpiresAt = new Date(nowMs + leaseMs);
      // A row whose row lock shows a different status, due time or lease is another sender's claim.
      const claim = await db.update(coverageHeldEmailOutbox).set({
        status: "leased", leaseOwner, leaseExpiresAt, attemptCount: candidate.attemptCount + 1, updatedAt: now,
      }).where(and(
        eq(coverageHeldEmailOutbox.id, candidate.id),
        eq(coverageHeldEmailOutbox.status, candidate.status),
        eq(coverageHeldEmailOutbox.nextAttemptAt, candidate.nextAttemptAt),
        ...(candidate.status === "leased" ? [eq(coverageHeldEmailOutbox.leaseExpiresAt, candidate.leaseExpiresAt as Date)] : []),
      ));
      if (Number((claim as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== 1) continue;
      result.claimed += 1;
      const attemptCount = candidate.attemptCount + 1;
      const clearLease = { leaseOwner: null, leaseExpiresAt: null, updatedAt: now };
      const retryAt = coverageHeldEmailRetryAt(now, attemptCount);

      try {
        const [request] = await db.select({
          status: referralRequests.status, waitingForCoverage: referralRequests.waitingForCoverage,
          coverageHeldAt: referralRequests.coverageHeldAt, jobSeekerId: referralRequests.jobSeekerId,
          company: jobs.company,
        }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId)).where(eq(referralRequests.id, candidate.requestId)).limit(1);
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
        // Re-read the recipient's current preferences on every attempt, because the switches can change between
        // the hold and the hourly sweep. A missing profile keeps today's defaults (not paused, email on).
        const [profile] = await db.select({ paused: profiles.paused, notifyNewAsk: profiles.notifyNewAsk })
          .from(profiles).where(eq(profiles.userId, candidate.recipientUserId)).limit(1);
        const email = account?.email?.trim() ?? "";
        const samePersonEmailedToday = await readSamePersonEmailedToday(db, candidate, account?.canonicalPersonId ?? null, dayStart);
        const decision = decideCoverageHeldEmail({
          status: request.status,
          waitingForCoverage: request.waitingForCoverage === true,
          held: request.coverageHeldAt !== null,
          recipientIsSeeker: request.jobSeekerId === candidate.recipientUserId,
          withdrawn: request.status === "withdrawn",
          closed: request.status === "closed",
          alreadySent: candidate.status === "sent",
          suspended: Boolean(account?.suspended) || person?.suspended === true,
          // Erasure nulls the account address and suspends it; a null address is recorded as erased (suspended is
          // checked first in the decision), and an empty address as no_email.
          erased: Boolean(account && account.email === null),
          paused: profile?.paused === true,
          notifyNewAsk: profile?.notifyNewAsk !== false,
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
        if (!account) {
          await finish(candidate.id, leaseOwner, { status: "skipped", failureCode: "no_email", sentAt: null, providerMessageId: null, ...clearLease });
          result.skipped += 1;
          continue;
        }
        const origin = deps.publicOrigin?.() ?? configuredPublicOrigin() ?? DEFAULT_PUBLIC_ORIGIN;
        const message = coverageHeldEmailMessage({ origin, company: request.company, levelCost: levelCost() });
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
        try { await finish(candidate.id, leaseOwner, { status: "unknown", failureCode: "sweep_error", nextAttemptAt: retryAt, sentAt: null, providerMessageId: null, ...clearLease }); }
        catch { /* the lease expires and the next sweep recovers this row */ }
        result.failed += 1;
      }
    }
    return result;
  };
}

/** True when the same person already had a pending-action email claimed/sent/uncertain today from any D-060 outbox. */
async function readSamePersonEmailedToday(
  db: CoverageHeldEmailDb,
  candidate: OutboxRow,
  canonicalPersonId: number | null,
  dayStart: Date,
): Promise<boolean> {
  const counted = new Set(["sent", "unknown", "leased"]);
  const personUserIds = canonicalPersonId !== null
    ? (await db.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, canonicalPersonId))).map(row => row.id)
    : [];
  const userIds = personUserIds.includes(candidate.recipientUserId) ? personUserIds : [...personUserIds, candidate.recipientUserId];
  const sameOutbox = await db.select({ id: coverageHeldEmailOutbox.id, status: coverageHeldEmailOutbox.status, createdAt: coverageHeldEmailOutbox.createdAt })
    .from(coverageHeldEmailOutbox).where(and(inArray(coverageHeldEmailOutbox.recipientUserId, userIds), gte(coverageHeldEmailOutbox.createdAt, dayStart)));
  if (sameOutbox.some(row => row.id !== candidate.id && counted.has(row.status))) return true;
  const reconfirm = await db.select({ id: askReconfirmEmailOutbox.id, status: askReconfirmEmailOutbox.status })
    .from(askReconfirmEmailOutbox).where(and(inArray(askReconfirmEmailOutbox.recipientUserId, userIds), gte(askReconfirmEmailOutbox.createdAt, dayStart)));
  if (reconfirm.some(row => counted.has(row.status))) return true;
  if (canonicalPersonId === null) return false;
  const preAccept = await db.select({ id: preAcceptQuestionOutbox.id, status: preAcceptQuestionOutbox.status })
    .from(preAcceptQuestionOutbox).where(and(eq(preAcceptQuestionOutbox.recipientCanonicalPersonId, canonicalPersonId), gte(preAcceptQuestionOutbox.createdAt, dayStart)));
  return preAccept.some(row => counted.has(row.status));
}

export type CoverageHeldEmailJobDeps = CoverageHeldEmailSweepDeps & { db?: () => Promise<CoverageHeldEmailDb | null> };

/** Scheduled hourly runner entry: bounded batch; failures reported, never thrown. */
export function createCoverageHeldEmailJob(overrides: CoverageHeldEmailJobDeps = {}) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const db = overrides.db ? await overrides.db() : await getDb();
    if (!db) return { processed: 0, failed: 0 };
    try {
      const now = new Date(nowMs);
      const result = await createCoverageHeldEmailSweep(db, { ...overrides, clock: () => now })({ now });
      return { processed: result.sent + result.skipped + result.deferred + result.failed, failed: result.failed };
    } catch (error) {
      return { processed: 0, failed: 1, firstError: error instanceof Error ? error : new Error(String(error)) };
    }
  };
}
