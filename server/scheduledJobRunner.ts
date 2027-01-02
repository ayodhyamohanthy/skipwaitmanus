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

export type JobRunContext = { nowMs: number; windowKey: string;
  /** A resumable job's position recorded by its last successful run (jobRuns.position), when that run left one. */
  resumeFrom?: string };
/** `firstError` is the first per-item failure, kept so Sentry sees the real cause. `skipped`
 * names steps a job deliberately did not run (a switched-off money path), which is not a failure.
 * `itemFailures` (P0-catalog-sync-overdue) counts items that failed on their own while the run worked: the job keeps
 * each one on the item's own row and retries it on its own schedule (a catalog board marked failing). They add to the
 * run's failedCount and never decide its verdict; `failed` still does. */
export type JobRunOutput = { processed: number; failed: number; itemFailures?: number; firstError?: unknown; skipped?: string;
  /** D-707: informational lines a run wants recorded without treating them as failures or findings. */
  notes?: string[];
  /**
   * JOBS-tick-budget (2 Jan 2027): a resumable job's position for the next slice, recorded on this run's row. Absent
   * clears it, which is how a job says its cycle is finished and the next run starts from the beginning.
   */
  cursor?: string;
  /** True when the run stopped with work left over; the next tick continues from `cursor`. */
  hasMore?: boolean };

export type ScheduledJobDefinition = {
  name: ScheduledJobName;
  description: string;
  windowMs: number;
  leaseMs: number;
  /**
   * JOBS-tick-budget (2 Jan 2027): the worst case of one run, used only to decide whether the tick has room to start
   * it. A job that declares nothing is assumed to take JOB_DEFAULT_EXPECTED_MS.
   */
  expectedMs?: number;
  /** A job that can stop mid-cycle, record a `cursor`, and continue from it on a later tick. */
  resumable?: boolean;
  run: (context: JobRunContext) => Promise<JobRunOutput>;
};

export type JobCapture = (error: unknown, context: Record<string, unknown>) => void;

export type JobRunnerDeps = {
  store: JobRunStore;
  now: () => number;
  newLeaseOwner?: () => string;
  capture?: JobCapture;
  /** JOBS-tick-budget: the wall-clock one tick may spend on jobs. Default JOBS_TICK_BUDGET_MS. */
  budgetMs?: number;
  /** Called once per tick with every job the budget left unstarted, so a person can see why the tail did not run. */
  onDefer?: (deferrals: readonly JobTickDeferral[]) => void;
};

/** A job a tick did not start because its expected cost no longer fit the remaining budget. */
export type JobTickDeferral = { job: ScheduledJobName; remainingMs: number; expectedMs: number };

/**
 * JOBS-tick-budget (2 Jan 2027): one wall-clock budget for the whole tick, spent down as jobs run, instead of each job
 * taking what it wants. The Worker gives a cron invocation 15 minutes (src/worker.ts, shared/jobsTick.ts) and the
 * container has to answer inside it, so the budget stops short of that: 12 minutes of job work, 3 minutes for the
 * response, the heartbeat and the container round trip. A job that overruns is killed with no outcome recorded at all
 * (scheduledJobRunner.ts records a throw, not a kill), so the budget is the only protection an unconverted job has.
 */
export const JOBS_TICK_BUDGET_MS = 12 * 60_000;
/** A job that declares no expectedMs is assumed to take this long when the tick decides whether to start it. */
export const JOB_DEFAULT_EXPECTED_MS = 60_000;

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
  // JOBS-tick-budget (2 Jan 2027): a resumable job picks up from the position its last successful run recorded. A run
  // that was killed recorded nothing, so it resumes from the last slice that finished - the work it had in flight is
  // redone, never the slices before it. Read outside the try: a missing database is a bookkeeping failure, not a verdict.
  let resumeFrom: string | undefined;
  if (job.resumable) resumeFrom = (await deps.store.latest(job.name, "succeeded"))?.position ?? undefined;
  try {
    output = await job.run({ nowMs, windowKey, ...(resumeFrom === undefined ? {} : { resumeFrom }) });
    if (output.failed > 0) error = failureText(output);
  } catch (caught) {
    thrown = caught;
    error = safeJobError(caught);
  }
  const status = error === null ? "succeeded" : "failed";
  const itemFailures = Number.isSafeInteger(output.itemFailures) && (output.itemFailures ?? 0) > 0 ? output.itemFailures ?? 0 : 0;
  const failedCount = output.failed + itemFailures;
  const context = { job: job.name, windowKey, attempt, processed: output.processed, failed: failedCount };
  if (status === "failed") deps.capture?.(thrown ?? output.firstError ?? new Error(`Scheduled job ${job.name} failed: ${error}`), context);

  const recorded = await deps.store.complete({ jobName: job.name, windowKey, leaseOwner: claim.leaseOwner, status, finishedAt: new Date(deps.now()), processedCount: output.processed, failedCount, error, position: output.cursor ?? null });
  if (!recorded) deps.capture?.(new Error(`Scheduled job ${job.name} lost its lease before recording window ${windowKey}`), context);
  const notes = jobRunNotes(output.hasMore && output.cursor ? [...(output.notes ?? []), `more work left: the next tick continues from position ${output.cursor}`] : output.notes);
  return { job: job.name, windowKey, outcome: status === "succeeded" ? "ran" : "failed", attempt, processed: output.processed, failed: failedCount, ...(notes.length > 0 ? { notes } : {}) };
}

/** Runs every job in order; one job's bookkeeping failure never stops the next. */
export async function runScheduledJobs(jobs: readonly ScheduledJobDefinition[], deps: JobRunnerDeps): Promise<JobTickResult[]> {
  // JOBS-tick-budget (2 Jan 2027): the clock starts before the bookkeeping, because that work is inside the same
  // invocation and the same 15-minute limit as the jobs.
  const budgetMs = deps.budgetMs ?? JOBS_TICK_BUDGET_MS;
  const tickStartedMs = deps.now();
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
  const deferrals: JobTickDeferral[] = [];
  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    // JOBS-tick-budget: stop starting new jobs once the next one's worst case no longer fits. The jobs left over are not
    // marked, failed or counted as skipped - they simply do not run in this window, and the next tick's fresh budget
    // picks them up. This is what unsticks a registry tail that a slow job ahead of it used to starve every hour.
    const remainingMs = budgetMs - (deps.now() - tickStartedMs);
    const expectedMs = job.expectedMs ?? JOB_DEFAULT_EXPECTED_MS;
    if (remainingMs < expectedMs) {
      for (const rest of jobs.slice(index)) deferrals.push({ job: rest.name, remainingMs: Math.max(0, remainingMs), expectedMs: rest.expectedMs ?? JOB_DEFAULT_EXPECTED_MS });
      break;
    }
    try {
      results.push(await runScheduledJob(job, deps));
    } catch (error) {
      if (error instanceof JobRunStoreUnavailableError) throw error;
      deps.capture?.(error, { job: job.name, stage: "bookkeeping" });
      results.push({ job: job.name, windowKey: jobWindowKey(deps.now() + JOB_WINDOW_OPEN_EARLY_MS, job.windowMs), outcome: "failed", attempt: null, processed: 0, failed: 0 });
    }
  }
  if (deferrals.length > 0) deps.onDefer?.(deferrals);
  return results;
}
