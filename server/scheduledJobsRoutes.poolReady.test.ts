import { describe, expect, it, vi } from "vitest";
import type { PoolReadinessOutcome } from "./poolReadiness";
import { JOBS_TICK_HEADER, JOBS_TICK_PATH } from "../shared/jobsTick";
import request from "supertest";

// The route-level half of POOL-READY-GATE (2 Jan 2027). server/poolReadiness.test.ts proves the wait itself; these
// prove the tick uses it, on both scopes, before a single job runs, and that it never turns a late pool into a failed
// tick. The Worker throws on a non-2xx answer and the trigger fires twice an hour, so a tick that does not answer is
// both jobs parked for an hour.
//
// The helpers are the ones server/scheduledJobsRoutes.test.ts already uses; that file's `appWith` is local to it, so
// this file carries the same setup rather than reaching into it.
import { createHmac } from "node:crypto";
import express from "express";
import { JOBS_CRON, unixMinute } from "../shared/jobsTick";
import type { JobRunRecord, JobRunStore } from "./jobRunStore";
import type { ScheduledJobDefinition } from "./scheduledJobRunner";
import { registerScheduledJobsRoutes, type ScheduledJobsRouteDeps } from "./scheduledJobsRoutes";

const SECRET = "pool-ready-test-secret";
const NOW = Date.parse("2026-10-14T10:15:00.300Z");
const MINUTE = 60_000;
const token = (minute = unixMinute(NOW), secret = SECRET) => createHmac("sha256", secret).update(`jobs-tick:${minute}`).digest("hex");

function memoryStore(): JobRunStore {
  const rows: JobRunRecord[] = [];
  return {
    async insertRunning(claim) { rows.push({ id: rows.length + 1, ...claim, status: "running", attempt: 1, finishedAt: null, processedCount: 0, failedCount: 0, error: null, position: null }); return "inserted"; },
    async find(jobName, windowKey) { return rows.find(row => row.jobName === jobName && row.windowKey === windowKey); },
    async takeOver() { return false; },
    async complete(done) { const row = rows.find(item => item.jobName === done.jobName && item.windowKey === done.windowKey && item.leaseOwner === done.leaseOwner && item.status === "running"); if (!row) return false; Object.assign(row, { status: done.status, finishedAt: done.finishedAt, processedCount: done.processedCount, failedCount: done.failedCount, error: done.error }); return true; },
    async latest(jobName, status) { return rows.filter(row => row.jobName === jobName && (!status || row.status === status)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0]; },
  };
}

function appWith(deps: Partial<ScheduledJobsRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const capture = vi.fn();
  registerScheduledJobsRoutes(app, {
    resolveIdentity: async () => undefined,
    recordActivity: () => undefined,
    tickSecret: () => SECRET,
    now: () => NOW,
    processStartMs: NOW - 48 * 60 * MINUTE,
    store: memoryStore(),
    jobs: [{ name: "ask-expiry-sweep", description: "Closes stale asks", windowMs: 15 * MINUTE, leaseMs: 5 * MINUTE, run: vi.fn(async () => ({ processed: 1, failed: 0 })) }],
    capture,
    ...deps,
  });
  return { app, capture };
}

const ready: PoolReadinessOutcome = { outcome: "ready", waitedMs: 240, checks: 2, headroom: { free: 1, total: 3, queued: 0 } };

describe("POST /api/internal/jobs/tick pool readiness gate (POOL-READY-GATE, 2 Jan 2027)", () => {
  it("waits for the pool before the first job runs, on the hourly tick", async () => {
    const order: string[] = [];
    const run = vi.fn(async () => { order.push("run"); return { processed: 1, failed: 0 }; });
    const jobs: ScheduledJobDefinition[] = [{ name: "ask-expiry-sweep", description: "Closes stale asks", windowMs: 15 * MINUTE, leaseMs: 5 * MINUTE, run }];
    const awaitPoolReady = vi.fn(async () => { order.push("gate"); return ready; });
    const { app } = appWith({ jobs, awaitPoolReady });
    const response = await request(app).post(`${JOBS_TICK_PATH}?scope=main`).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(200);
    expect(awaitPoolReady).toHaveBeenCalledTimes(1);
    expect(awaitPoolReady.mock.calls[0]![0]).toEqual({ scope: "main", nowMs: NOW });
    expect(order).toEqual(["gate", "run"]);
  });

  it("waits on the sweeps tick too, where the SEO refresh runs: the gate is not on the hourly facts cadence", async () => {
    const awaitPoolReady = vi.fn(async () => ready);
    const { app } = appWith({ awaitPoolReady });
    const response = await request(app).post(`${JOBS_TICK_PATH}?scope=sweeps`).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(200);
    expect(awaitPoolReady).toHaveBeenCalledTimes(1);
    expect(awaitPoolReady.mock.calls[0]![0]).toMatchObject({ scope: "sweeps" });
  });

  it("runs the jobs anyway when the wait times out, and answers 200 so the Worker does not park both jobs", async () => {
    const run = vi.fn(async () => ({ processed: 1, failed: 0 }));
    const jobs: ScheduledJobDefinition[] = [{ name: "ask-expiry-sweep", description: "Closes stale asks", windowMs: 15 * MINUTE, leaseMs: 5 * MINUTE, run }];
    const awaitPoolReady = vi.fn(async (): Promise<PoolReadinessOutcome> => ({ outcome: "timeout", waitedMs: 30_000, checks: 120, headroom: { free: 0, total: 3, queued: 0 } }));
    const { app } = appWith({ jobs, awaitPoolReady });
    const response = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("still answers the tick when the gate itself throws, and captures nothing for it", async () => {
    const { app, capture } = appWith({ awaitPoolReady: async () => { throw new Error("pool internals moved"); } });
    const response = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(200);
    expect(response.body.results[0]).toMatchObject({ outcome: "ran" });
    expect(capture).not.toHaveBeenCalled();
  });
});
