// Scheduled job "work-email-reverify-sweep" (queue task 6). Dry run by default.
// It lists verified referrers whose 30-day window has lapsed (D-494; grandfathered to
// shared/reverify.ts REVERIFY_EPOCH_MS) and logs how many would be affected.
// With REVERIFY_ENFORCE="true" (FIRSTVISIT-reverify-enforce) it sends each due
// referrer one code-link notice (at most once per lapsed window) and db.ts stops
// routing new requests to them until their work email is verified again.
import { and, asc, eq, isNotNull, lt } from "drizzle-orm";
import { profiles, users } from "../drizzle/schema";
import { REVERIFY_DAYS, REVERIFY_EPOCH_MS, effectiveVerifiedMs, reverifyDueCutoff } from "../shared/reverify";
import { getDb, listDay25WorkEmailConfirmCandidates, markWorkEmailConfirmSent, reverifyEnforceEnabled, workEmailConfirmSentSince } from "./db";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { passwordEveryoneOn } from "./_core/referrerPassword";
import { workEmailOtpService } from "./workEmailOtp";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const REVERIFY_SWEEP_BATCH = 500;

export type DueReferrer = {
  userId: number;
  email?: string;
  company?: string;
  workEmailVerifiedAt?: Date | string | number | null;
  /** profiles.workEmailConfirmSentAt: the last code-link email (day-25 or re-verification) sent to this person. */
  noticeSentAt?: Date | string | null;
};
export type ReverifySweepDeps = {
  listDue: (cutoff: Date, limit: number) => Promise<DueReferrer[]>;
  log: (message: string, detail: Record<string, unknown>) => void;
  /** D-494: runs the day-25 one-click confirm emails only while the password-everyone switch is on. */
  passwordEveryone?: () => boolean;
  runDay25?: (nowMs: number) => Promise<{ processed: number; failed: number }>;
  /** FIRSTVISIT-reverify-enforce: REVERIFY_ENFORCE="true" sends the notice; off keeps the dry run. */
  enforce?: () => boolean;
  sendNotice?: (candidate: DueReferrer) => Promise<{ sent: boolean }>;
  markNotified?: (candidate: DueReferrer, nowMs: number) => Promise<void>;
};

export async function listDueReferrers(cutoff: Date, limit: number): Promise<DueReferrer[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  const rows = await db.select({ userId: profiles.userId, openId: users.openId, email: users.email, workEmailDomain: profiles.workEmailDomain, company: profiles.company, workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailConfirmSentAt: profiles.workEmailConfirmSentAt })
    .from(profiles).innerJoin(users, eq(users.id, profiles.userId))
    .where(and(isNotNull(profiles.workEmailVerifiedAt), lt(profiles.workEmailVerifiedAt, cutoff)))
    .orderBy(asc(profiles.workEmailVerifiedAt))
    .limit(limit);
  const due: DueReferrer[] = [];
  for (const row of rows) {
    const rawEmail = row.openId?.startsWith("workemail_") ? row.openId.slice("workemail_".length) : row.email ?? "";
    const email = rawEmail.trim().toLowerCase();
    const domain = (row.workEmailDomain ?? "").trim().toLowerCase();
    if (!domain || email.split("@")[1] !== domain) continue;
    due.push({ userId: row.userId, email, company: row.company?.trim() || domain, workEmailVerifiedAt: row.workEmailVerifiedAt, noticeSentAt: row.workEmailConfirmSentAt });
  }
  return due;
}

/** One notice per lapsed window: a code-link email already sent since the window lapsed (or at day 25, which is
 *  still inside the window) does not count; one sent after the due date is the notice for this window. */
export function reverifyNoticeAlreadySent(candidate: DueReferrer): boolean {
  const effective = effectiveVerifiedMs(candidate.workEmailVerifiedAt);
  const sentAt = candidate.noticeSentAt instanceof Date ? candidate.noticeSentAt.getTime()
    : typeof candidate.noticeSentAt === "number" ? candidate.noticeSentAt
      : typeof candidate.noticeSentAt === "string" ? Date.parse(candidate.noticeSentAt)
        : Number.NaN;
  return effective !== null && Number.isFinite(sentAt) && sentAt >= effective + REVERIFY_DAYS * 86_400_000;
}

export function createWorkEmailReverifySweep(deps: Partial<ReverifySweepDeps> = {}) {
  const resolved: ReverifySweepDeps = {
    listDue: listDueReferrers,
    log: (message, detail) => console.info(message, detail),
    passwordEveryone: passwordEveryoneOn,
    runDay25: nowMs => runDay25WorkEmailConfirmations(nowMs, productionDay25Deps()),
    enforce: reverifyEnforceEnabled,
    sendNotice: candidate => workEmailOtpService.sendCode(candidate.email ?? "", { plane: "r", confirmCompany: candidate.company ?? candidate.email?.split("@")[1] }),
    markNotified: (candidate, nowMs) => markWorkEmailConfirmSent(candidate.userId, nowMs),
    ...deps,
  };
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    let processed = 0;
    let failed = 0;
    // D-060: at most one work-email email per person per day. The day-25 confirm runs first, so a person it
    // emails today is not also sent the re-verification notice in the same window.
    if (resolved.passwordEveryone?.() && resolved.runDay25) {
      const day25 = await resolved.runDay25(nowMs);
      processed += day25.processed;
      failed += day25.failed;
    }
    // Before the epoch plus the window nobody can be due, whatever their stored date says.
    if (reverifyDueCutoff(nowMs).getTime() <= REVERIFY_EPOCH_MS) {
      resolved.log("[reverify-sweep] dry run: grandfathering window still open", { dueCount: 0 });
    } else {
      const due = await resolved.listDue(reverifyDueCutoff(nowMs), REVERIFY_SWEEP_BATCH);
      if (resolved.enforce?.() !== true) {
        resolved.log("[reverify-sweep] dry run: would require re-verification", { dueCount: due.length, enforced: false });
      } else {
        let notified = 0;
        for (const candidate of due) {
          try {
            if (reverifyNoticeAlreadySent(candidate)) continue;
            if (!candidate.email || !resolved.sendNotice || !resolved.markNotified) { failed += 1; continue; }
            const result = await resolved.sendNotice(candidate);
            if (result.sent) { await resolved.markNotified(candidate, nowMs); processed += 1; notified += 1; }
            else failed += 1;
          } catch {
            failed += 1;
          }
        }
        resolved.log("[reverify-sweep] enforced: re-verification notice", { dueCount: due.length, notified, failed, enforced: true });
      }
    }
    return { processed, failed };
  };
}

/** D-494: the day-25 one-click work-email confirm. One email per person per day at most (D-060). */
export const WORK_EMAIL_CONFIRM_DAY_MS = 25 * 86_400_000;
export type Day25ConfirmCandidate = { userId: number; email: string; company?: string };
export type Day25ConfirmDeps = {
  listDue: (cutoff: Date, limit: number) => Promise<Day25ConfirmCandidate[]>;
  hasSentToday: (candidate: Day25ConfirmCandidate, nowMs: number) => Promise<boolean>;
  markSent: (candidate: Day25ConfirmCandidate, nowMs: number) => Promise<void>;
  send: (candidate: Day25ConfirmCandidate) => Promise<{ sent: boolean }>;
};

export function productionDay25Deps(): Day25ConfirmDeps {
  return {
    listDue: listDay25WorkEmailConfirmCandidates,
    hasSentToday: (candidate, nowMs) => workEmailConfirmSentSince(candidate.userId, nowMs - 86_400_000),
    markSent: (candidate, nowMs) => markWorkEmailConfirmSent(candidate.userId, nowMs),
    send: candidate => workEmailOtpService.sendCode(candidate.email, { plane: "r", confirmCompany: candidate.company ?? candidate.email.split("@")[1] }),
  };
}

export async function runDay25WorkEmailConfirmations(nowMs: number, deps: Day25ConfirmDeps, limit = REVERIFY_SWEEP_BATCH): Promise<{ processed: number; failed: number }> {
  const due = await deps.listDue(new Date(nowMs - WORK_EMAIL_CONFIRM_DAY_MS), limit);
  let processed = 0;
  let failed = 0;
  for (const candidate of due) {
    try {
      if (await deps.hasSentToday(candidate, nowMs)) continue;
      const result = await deps.send(candidate);
      if (result.sent) { await deps.markSent(candidate, nowMs); processed += 1; }
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  return { processed, failed };
}
