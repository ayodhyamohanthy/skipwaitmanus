// JOBS-tick-budget (2 Jan 2027): the tick shares one wall-clock budget, and a resumable job continues from the position
// its last successful run recorded.
//
// The bug these pin: the hourly tick ran every job in registry order inside one 15-minute Worker invocation, and
// company-seo-refresh (18 minutes worst case, registry position 26 of 42) ate the whole invocation, so the fifteen jobs
// after it never completed a run and the slow job itself was killed before it could record an outcome.
import { describe, expect, it, vi } from "vitest";
import type { JobRunClaim, JobRunCompletion, JobRunRecord, JobRunStore } from "./jobRunStore";
import { JOB_DEFAULT_EXPECTED_MS, JOBS_TICK_BUDGET_MS, runScheduledJobs, type JobTickDeferral, type ScheduledJobDefinition } from "./scheduledJobRunner";

const MINUTE = 60_000;
const T0 = Date.parse("2027-01-02T08:00:00.050Z");

/** A clock the fake jobs move, so "how long did this tick spend" is deterministic. */
function clock(startMs = T0) {
  let now = startMs;
  return { now: () => now, advance: (ms: number) => { now += ms; }, set: (ms: number) => { now = ms; } };
}

/** Faithful in-memory jobRuns: unique (jobName, windowKey), CAS takeover, owner-checked completion, a position column. */
function memoryStore() {
  const rows: JobRunRecord[] = [];
  const key = (jobName: string, windowKey: string) => rows.find(row => row.jobName === jobName && row.windowKey === windowKey);
  const store: JobRunStore = {
    async insertRunning(claim: JobRunClaim) {
      if (key(claim.jobName, claim.windowKey)) return "duplicate";
      rows.push({ id: rows.length + 1, ...claim, status: "running", attempt: 1, finishedAt: null, processedCount: 0, failedCount: 0, error: null, position: null });
      return "inserted";
    },
    async find(jobName, windowKey) { const row = key(jobName, windowKey); return row && { ...row }; },
    async takeOver(id, fromAttempt, claim) {
      const row = rows.find(item => item.id === id && item.jobName === claim.jobName && item.windowKey === claim.windowKey);
      const free = row && row.attempt === fromAttempt && (row.status === "failed" || (row.status === "running" && row.leaseExpiresAt.getTime() < claim.startedAt.getTime()));
      if (!row || !free) return false;
      Object.assign(row, { status: "running", attempt: fromAttempt + 1, leaseOwner: claim.leaseOwner, startedAt: claim.startedAt, leaseExpiresAt: claim.leaseExpiresAt, finishedAt: null, processedCount: 0, failedCount: 0, error: null });
      return true;
    },
    async complete(done: JobRunCompletion) {
      const row = key(done.jobName, done.windowKey);
      if (!row || row.leaseOwner !== done.leaseOwner || row.status !== "running") return false;
      Object.assign(row, { status: done.status, finishedAt: done.finishedAt, processedCount: done.processedCount, failedCount: done.failedCount, error: done.error, position: done.position });
      return true;
    },
    async latest(jobName, status) {
      const matching = rows.filter(row => row.jobName === jobName && (status === undefined || row.status === status));
      matching.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || b.id - a.id);
      return matching[0] && { ...matching[0] };
    },
    async abandonExpired(now) {
      const abandoned = rows.filter(row => row.status === "running" && row.leaseExpiresAt.getTime() < now.getTime());
      for (const row of abandoned) Object.assign(row, { status: "failed", finishedAt: now, error: "abandoned: lease expired" });
      return abandoned.map(row => ({ id: row.id, jobName: row.jobName, windowKey: row.windowKey, attempt: row.attempt, processedCount: row.processedCount, failedCount: row.failedCount, leaseOwner: row.leaseOwner, leaseExpiresAt: row.leaseExpiresAt }));
    },
  };
  return { store, rows };
}

function job(name: string, run: ScheduledJobDefinition["run"], extra: Partial<ScheduledJobDefinition> = {}): ScheduledJobDefinition {
  return { name: name as ScheduledJobDefinition["name"], description: name, windowMs: 60 * MINUTE, leaseMs: 5 * MINUTE, run, ...extra };
}

describe("runScheduledJobs: one wall-clock budget for the whole tick", () => {
  it("runs the jobs in registry order and stops starting new ones when the next expected cost no longer fits", async () => {
    const time = clock();
    const { store } = memoryStore();
    const deferrals: JobTickDeferral[] = [];
    const calls: string[] = [];
    const jobs = [
      job("ask-expiry-sweep", async () => { calls.push("ask-expiry-sweep"); return { processed: 1, failed: 0 }; }),
      // The slow job: 11 minutes of the 12-minute budget, exactly as company-seo-refresh does in the registry.
      job("company-seo-refresh", async () => { calls.push("company-seo-refresh"); time.advance(11.5 * MINUTE); return { processed: 180, failed: 0 }; }, { expectedMs: 4 * MINUTE, resumable: true }),
      job("seeker-alerts-digest", async () => { calls.push("seeker-alerts-digest"); return { processed: 1, failed: 0 }; }),
      job("open-referrals-sweep", async () => { calls.push("open-referrals-sweep"); return { processed: 1, failed: 0 }; }),
    ];

    const results = await runScheduledJobs(jobs, { store, now: time.now, onDefer: list => deferrals.push(...list) });

    expect(calls).toEqual(["ask-expiry-sweep", "company-seo-refresh"]);
    expect(results.map(result => result.job)).toEqual(["ask-expiry-sweep", "company-seo-refresh"]);
    // 12 minutes budget - 11.5 minutes spent = 30 s left, which is under the 60 s default a job that declares no cost
    // gets, so the tail is deferred rather than started and killed.
    expect(deferrals.map(entry => entry.job)).toEqual(["seeker-alerts-digest", "open-referrals-sweep"]);
    expect(deferrals[0].remainingMs).toBe(30_000);
    expect(deferrals[0].expectedMs).toBe(JOB_DEFAULT_EXPECTED_MS);
  });

  it("leaves the deferred jobs to the next tick, which runs them with a fresh budget", async () => {
    const time = clock();
    const { store, rows } = memoryStore();
    const calls: string[] = [];
    const jobs = [
      job("company-seo-refresh", async () => { calls.push("company-seo-refresh"); time.advance(11.5 * MINUTE); return { processed: 180, failed: 0 }; }, { expectedMs: 4 * MINUTE, resumable: true }),
      job("seeker-alerts-digest", async () => { calls.push("seeker-alerts-digest"); return { processed: 3, failed: 0 }; }),
      job("open-referrals-sweep", async () => { calls.push("open-referrals-sweep"); return { processed: 2, failed: 0 }; }),
    ];

    await runScheduledJobs(jobs, { store, now: time.now });
    // The tail did not run, and it left no run row behind: it was never started, not failed.
    expect(rows.map(row => row.jobName)).toEqual(["company-seo-refresh"]);

    time.advance(1 * MINUTE);
    const second = await runScheduledJobs(jobs, { store, now: time.now });

    expect(calls).toEqual(["company-seo-refresh", "seeker-alerts-digest", "open-referrals-sweep"]);
    expect(second.map(result => [result.job, result.outcome])).toEqual([
      ["company-seo-refresh", "already_ran"],
      ["seeker-alerts-digest", "ran"],
      ["open-referrals-sweep", "ran"],
    ]);
  });

  it("does not start a job whose declared worst case does not fit, even when cheaper jobs are left", async () => {
    const time = clock();
    const { store } = memoryStore();
    const calls: string[] = [];
    const jobs = [
      job("job-catalog-sync", async () => { calls.push("job-catalog-sync"); time.advance(10 * MINUTE); return { processed: 1, failed: 0 }; }),
      job("company-seo-refresh", async () => { calls.push("company-seo-refresh"); return { processed: 1, failed: 0 }; }, { expectedMs: 5 * MINUTE }),
    ];

    const results = await runScheduledJobs(jobs, { store, now: time.now });

    // 12 minutes budget - 10 spent = 2 left; the next job says it needs 5, so it waits instead of overrunning the Worker.
    expect(calls).toEqual(["job-catalog-sync"]);
    expect(results.map(result => result.job)).toEqual(["job-catalog-sync"]);
  });

  it("uses 12 minutes of job work inside the Worker's 15-minute invocation", () => {
    expect(JOBS_TICK_BUDGET_MS).toBe(12 * MINUTE);
    expect(JOBS_TICK_BUDGET_MS).toBeLessThan(15 * MINUTE);
  });
});

describe("runScheduledJobs: a resumable job continues from its recorded position", () => {
  it("passes the position the last successful run recorded, and never restarts from the beginning", async () => {
    const time = clock();
    const { store, rows } = memoryStore();
    const seen: Array<string | undefined> = [];
    let itemsDone = 0;
    const resumable = job("company-seo-refresh", async context => {
      seen.push(context.resumeFrom);
      const start = context.resumeFrom === undefined ? 0 : Number(context.resumeFrom);
      const slice = Array.from({ length: 5 }, (_, index) => start + index);
      itemsDone = slice.at(-1)! + 1;
      return { processed: slice.length, failed: 0, cursor: String(itemsDone), hasMore: true };
    }, { resumable: true, expectedMs: MINUTE });

    await runScheduledJobs([resumable], { store, now: time.now });
    time.advance(61 * MINUTE);
    await runScheduledJobs([resumable], { store, now: time.now });

    expect(seen).toEqual([undefined, "5"]);
    expect(rows.map(row => row.position)).toEqual(["5", "10"]);
  });

  it("resumes from the last completed slice after an invocation is killed mid-pass", async () => {
    const time = clock();
    const { store, rows } = memoryStore();
    const seen: Array<string | undefined> = [];
    const captures: unknown[] = [];
    const resumable = job("company-seo-refresh", async context => {
      seen.push(context.resumeFrom);
      return { processed: 5, failed: 0, cursor: "5", hasMore: true };
    }, { resumable: true, expectedMs: MINUTE });

    await runScheduledJobs([resumable], { store, now: time.now });
    expect(rows[0].position).toBe("5");

    // A killed invocation runs no code at all, so its completion never lands: the row stays running, the lease expires,
    // and the next tick finds it. The job's own return value is irrelevant here, which is the point.
    time.advance(61 * MINUTE);
    const storeThatLostTheCompletion: JobRunStore = { ...store, complete: async () => false };
    await runScheduledJobs([resumable], { store: storeThatLostTheCompletion, now: time.now });
    expect(rows[1].status).toBe("running");
    expect(rows[1].position).toBeNull();

    // Past the lease: abandonExpired settles the dead run, the next claim takes the window over, and the job continues
    // from the last slice that actually finished - "5" - instead of restarting the pass at zero.
    time.advance(61 * MINUTE);
    await runScheduledJobs([resumable], { store, now: time.now, capture: error => captures.push(error) });

    expect(seen).toEqual([undefined, "5", "5"]);
    expect(captures.some(error => String(error).includes("lease expired before an outcome was recorded"))).toBe(true);
  });

  it("clears the position when the cycle is finished, so the next cycle starts from the top", async () => {
    const time = clock();
    const { store, rows } = memoryStore();
    const seen: Array<string | undefined> = [];
    let remaining = 2;
    const resumable = job("company-seo-refresh", async context => {
      seen.push(context.resumeFrom);
      if (remaining > 0) { remaining -= 1; return { processed: 1, failed: 0, cursor: String(2 - remaining), hasMore: true }; }
      return { processed: 1, failed: 0 };
    }, { resumable: true, expectedMs: MINUTE });

    for (let tick = 0; tick < 4; tick += 1) {
      await runScheduledJobs([resumable], { store, now: time.now });
      time.advance(61 * MINUTE);
    }

    expect(seen).toEqual([undefined, "1", "2", undefined]);
    expect(rows.at(-1)!.position).toBeNull();
  });
});

describe("runScheduledJobs: a job that throws still cannot stop the tick", () => {
  it("records the failure and runs the next job", async () => {
    const time = clock();
    const { store, rows } = memoryStore();
    const capture = vi.fn();
    const jobs = [
      job("job-source-visibility", async () => { throw new Error("5 sources past the ..."); }),
      job("review-delivery-retry", async () => ({ processed: 2, failed: 0 })),
    ];

    const results = await runScheduledJobs(jobs, { store, now: time.now, capture });

    expect(results.map(result => [result.job, result.outcome])).toEqual([["job-source-visibility", "failed"], ["review-delivery-retry", "ran"]]);
    expect(rows.find(row => row.jobName === "job-source-visibility")?.error).toContain("5 sources past the ...");
    expect(capture).toHaveBeenCalled();
  });
});
