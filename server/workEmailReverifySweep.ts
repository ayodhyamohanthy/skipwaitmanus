// Scheduled job "work-email-reverify-sweep" (queue task 6). PR 1: DRY RUN ONLY.
// It lists verified referrers whose 90-day window has lapsed (grandfathered to
// shared/reverify.ts REVERIFY_EPOCH_MS) and logs how many would be affected.
// It changes nothing: no badge removal, no ask release, no messages. Enforcement
// is a separate PR, enabled only on the founder's explicit say-so.
import { and, asc, isNotNull, lt } from "drizzle-orm";
import { profiles } from "../drizzle/schema";
import { REVERIFY_EPOCH_MS, reverifyDueCutoff } from "../shared/reverify";
import { getDb, listDay25WorkEmailConfirmCandidates, markWorkEmailConfirmSent, workEmailConfirmSentSince } from "./db";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { passwordEveryoneOn } from "./_core/referrerPassword";
import { workEmailOtpService } from "./workEmailOtp";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const REVERIFY_SWEEP_BATCH = 500;

export type DueReferrer = { userId: number };
export type ReverifySweepDeps = {
  listDue: (cutoff: Date, limit: number) => Promise<DueReferrer[]>;
  log: (message: string, detail: Record<string, unknown>) => void;
  /** D-494: runs the day-25 one-click confirm emails only while the password-everyone switch is on. */
  passwordEveryone?: () => boolean;
  runDay25?: (nowMs: number) => Promise<{ processed: number; failed: number }>;
};

export async function listDueReferrers(cutoff: Date, limit: number): Promise<DueReferrer[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  return db.select({ userId: profiles.userId }).from(profiles)
    .where(and(isNotNull(profiles.workEmailVerifiedAt), lt(profiles.workEmailVerifiedAt, cutoff)))
    .orderBy(asc(profiles.workEmailVerifiedAt))
    .limit(limit);
}

export function createWorkEmailReverifySweep(deps: Partial<ReverifySweepDeps> = {}) {
  const resolved: ReverifySweepDeps = {
    listDue: listDueReferrers,
    log: (message, detail) => console.info(message, detail),
    passwordEveryone: passwordEveryoneOn,
    runDay25: nowMs => runDay25WorkEmailConfirmations(nowMs, productionDay25Deps()),
    ...deps,
  };
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    // Before the epoch plus the window nobody can be due, whatever their stored date says.
    let processed = 0;
    let failed = 0;
    if (reverifyDueCutoff(nowMs).getTime() <= REVERIFY_EPOCH_MS) {
      resolved.log("[reverify-sweep] dry run: grandfathering window still open", { dueCount: 0 });
    } else {
      const due = await resolved.listDue(reverifyDueCutoff(nowMs), REVERIFY_SWEEP_BATCH);
      resolved.log("[reverify-sweep] dry run: would require re-verification", { dueCount: due.length, enforced: false });
    }
    if (resolved.passwordEveryone?.() && resolved.runDay25) {
      const day25 = await resolved.runDay25(nowMs);
      processed += day25.processed;
      failed += day25.failed;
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
