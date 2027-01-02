// Runs registered scheduled jobs at most once per window.
//
// A tick claims each job's current window in jobRuns (server/jobRunStore.ts):
// a fresh window is inserted, a succeeded window is skipped, a live lease is
// skipped, and a failed or abandoned window is taken over by compare-and-set
// until JOB_RUN_MAX_ATTEMPTS. The lease stops routine overlap, not a hung
// runner, so every job must also be idempotent per item. Failures go to
// Sentry with the job, window and attempt; stored errors are redacted.
import { randomBytes } from "node:crypto";
import { JOB_RUN_ERROR_MAX, JOB_RUN_MAX_ATTEMPTS, jobWindowKey, type JobTickOutcome, type JobTickResult, type ScheduledJobName } from "../shared/scheduledJobs";
import { JobRunStoreUnavailableError, type JobRunStore } from "./jobRunStore";
import { redactReconcileLogText } from "./schemaReconcile";

export type JobRunContext = {
  nowMs: number;
  windowKey: string;
  /**
   * How far the run has got, reported by the job as it works (JOBS-lease-heartbeat, 1 Jan 2027). The runner renews the
   * lease only when this has advanced since the last renewal, so the lease is earned by progress rather than by a
   * timer: a hung run stops renewing, its lease expires on schedule, and the next tick reclaims it exactly as before.
   */
  reportProgress?: (processed: number) => void;
};

/** How often a run may renew its lease, and the floor on that interval for a job with a short lease. */
export const JOB_LEASE_HEARTBEAT_MS = 60_000;
/** `firstError` is the first per-item failure, kept so Sentry sees the real cause. `skipped`
 * names steps a job deliberately did not run (a switched-off money path), which is not a failure.
 * `itemFailures` (P0-catalog-sync-overdue) counts items that failed on their own while the run worked: the job keeps
 * each one on the item's own row and retries it on its own schedule (a catalog board marked failing). They add to the
 * run's failedCount and never decide its verdict; `failed` still does. */
export type JobRunOutput = { processed: number; failed: number; itemFailures?: number; firstError?: unknown; skipped?: string;
  /** D-707: informational lines a run wants recorded without treating them as failures or findings. */
  notes?: string[] };

export type ScheduledJobDefinition = {
  name: ScheduledJobName;
  description: string;
  windowMs: number;
  leaseMs: number;
  run: (context: JobRunContext) => Promise<JobRunOutput>;
};

export type JobCapture = (error: unknown, context: Record<string, unknown>) => void;

export type JobRunnerDeps = {
  store: JobRunStore;
  now: () => number;
  newLeaseOwner?: () => string;
  capture?: JobCapture;
};

/**
 * Windows open a minute early: the cron fires exactly on a window boundary, so
 * a container clock a little behind the Worker's still lands in the window the
 * cron meant instead of finding the previous one already done.
 */
export const JOB_WINDOW_OPEN_EARLY_MS = 60_000;

const defaultLeaseOwner = () => randomBytes(16).toString("hex");

export function safeJobError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactReconcileLogText(message).slice(0, JOB_RUN_ERROR_MAX);
}

function failureText(output: JobRunOutput): string {
  const summary = `${output.failed} item(s) failed`;
  return output.firstError === undefined ? summary : `${summary}: ${safeJobError(output.firstError)}`.slice(0, JOB_RUN_ERROR_MAX);
}

/** D-707: the tick result's contract keeps notes trimmed, non-blank, at most 20 lines of 300 characters. */
export function jobRunNotes(notes: unknown): string[] {
  if (!Array.isArray(notes)) return [];
  return notes
    .filter((line): line is string => typeof line === "string")
    .map(line => line.trim().slice(0, 300).trim())
    .filter(line => line.length > 0)
    .slice(0, 20);
}

export async function runScheduledJob(job: ScheduledJobDefinition, deps: JobRunnerDeps): Promise<JobTickResult> {
  const nowMs = deps.now();
  const windowKey = jobWindowKey(nowMs + JOB_WINDOW_OPEN_EARLY_MS, job.windowMs);
  const claim = { jobName: job.name, windowKey, leaseOwner: (deps.newLeaseOwner ?? defaultLeaseOwner)(), startedAt: new Date(nowMs), leaseExpiresAt: new Date(nowMs + job.leaseMs) };
  const skipped = (outcome: JobTickOutcome): JobTickResult => ({ job: job.name, windowKey, outcome, attempt: null, processed: 0, failed: 0 });

  let attempt = 1;
  if ((await deps.store.insertRunning(claim)) === "duplicate") {
    const row = await deps.store.find(job.name, windowKey);
    if (!row) throw new Error(`jobRuns reported a duplicate ${job.name} window ${windowKey} but has no row for it`);
    if (row.status === "succeeded") return skipped("already_ran");
    if (row.status === "running" && row.leaseExpiresAt.getTime() > nowMs) return skipped("leased");
    if (row.attempt >= JOB_RUN_MAX_ATTEMPTS) return skipped("attempts_exhausted");
    if (!(await deps.store.takeOver(row.id, row.attempt, claim))) return skipped("leased");
    attempt = row.attempt + 1;
  }

  let output: JobRunOutput = { processed: 0, failed: 0 };
  let thrown: unknown;
  let error: string | null = null;
  // JOBS-lease-heartbeat: progress is reported by the job, renewed only when it advances, and written with the new
  // expiry in one statement. No progress means no renewal, which is what keeps a hung run reclaimable.
  let reportedProgress = 0;
  let renewedProgress = 0;
  let renewing = false;
  const context: JobRunContext = {
    nowMs,
    windowKey,
    reportProgress: (processed: number) => {
      if (Number.isSafeInteger(processed) && processed > reportedProgress) reportedProgress = processed;
    },
  };
  const heartbeat = deps.store.renew === undefined ? null : setInterval(() => {
    if (renewing || reportedProgress <= renewedProgress) return;
    const progress = reportedProgress;
    renewing = true;
    void Promise.resolve()
      .then(() => deps.store.renew!({ jobName: job.name, windowKey, leaseOwner: claim.leaseOwner, leaseExpiresAt: new Date(deps.now() + job.leaseMs), processedCount: progress }))
      .then((renewed) => { if (renewed) renewedProgress = progress; })
      .catch((caught) => deps.capture?.(caught, { job: job.name, windowKey, attempt, stage: "lease-heartbeat" }))
      .finally(() => { renewing = false; });
  }, Math.max(1_000, Math.min(JOB_LEASE_HEARTBEAT_MS, Math.floor(job.leaseMs / 3))));
  heartbeat?.unref?.();
  try {
    output = await job.run(context);
    if (output.failed > 0) error = failureText(output);
  } catch (caught) {
    thrown = caught;
    error = safeJobError(caught);
  } finally {
    if (heartbeat !== null) clearInterval(heartbeat);
  }
  const status = error === null ? "succeeded" : "failed";
  const itemFailures = Number.isSafeInteger(output.itemFailures) && (output.itemFailures ?? 0) > 0 ? output.itemFailures ?? 0 : 0;
  const failedCount = output.failed + itemFailures;
  // Named apart from the JobRunContext above: the two are different objects and the same name shadowed the first.
  const captureContext = { job: job.name, windowKey, attempt, processed: output.processed, failed: failedCount };
  if (status === "failed") deps.capture?.(thrown ?? output.firstError ?? new Error(`Scheduled job ${job.name} failed: ${error}`), captureContext);

  const recorded = await deps.store.complete({ jobName: job.name, windowKey, leaseOwner: claim.leaseOwner, status, finishedAt: new Date(deps.now()), processedCount: output.processed, failedCount, error });
  if (!recorded) {
    // JOBS-lease-heartbeat: losing the row is not a silent no-op. The work was done and the result is being dropped, so
    // the record says what was dropped - the counts, the attempt and the window - rather than only that the write failed.
    const lost = new Error(`Scheduled job ${job.name} lost its lease before recording window ${windowKey}: dropping processed=${output.processed} failed=${failedCount} attempt=${attempt}`);
    deps.capture?.(lost, { ...captureContext, stage: "lease-lost", attempt });
    console.error(lost.message);
  }
  const notes = jobRunNotes(output.notes);
  return { job: job.name, windowKey, outcome: status === "succeeded" ? "ran" : "failed", attempt, processed: output.processed, failed: failedCount, ...(notes.length > 0 ? { notes } : {}) };
}

/** Runs every job in order; one job's bookkeeping failure never stops the next. */
export async function runScheduledJobs(jobs: readonly ScheduledJobDefinition[], deps: JobRunnerDeps): Promise<JobTickResult[]> {
  // OPS-run-record-honest: settle runs whose process died and left their lease expired, before this tick's jobs run.
  // A bookkeeping failure here is captured and never blocks the tick; a missing database still surfaces.
  try {
    const abandoned = await deps.store.abandonExpired?.(new Date(deps.now()));
    for (const row of abandoned ?? []) {
      deps.capture?.(new Error(`Scheduled job ${row.jobName} abandoned window ${row.windowKey}: lease expired before an outcome was recorded`), { job: row.jobName, windowKey: row.windowKey, stage: "abandoned", attempt: row.attempt, processed: row.processedCount });
    }
  } catch (error) {
    if (error instanceof JobRunStoreUnavailableError) throw error;
    deps.capture?.(error, { stage: "bookkeeping" });
  }
  const results: JobTickResult[] = [];
  for (const job of jobs) {
    try {
      results.push(await runScheduledJob(job, deps));
    } catch (error) {
      if (error instanceof JobRunStoreUnavailableError) throw error;
      deps.capture?.(error, { job: job.name, stage: "bookkeeping" });
      results.push({ job: job.name, windowKey: jobWindowKey(deps.now() + JOB_WINDOW_OPEN_EARLY_MS, job.windowMs), outcome: "failed", attempt: null, processed: 0, failed: 0 });
    }
  }
  return results;
}
