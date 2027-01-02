import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { JOBS_CRON, JOBS_TICK_HEADER, JOBS_TICK_PATH, unixMinute } from "../shared/jobsTick";
import { JobRunStoreUnavailableError, type JobRunRecord, type JobRunStore } from "./jobRunStore";
import type { ScheduledJobDefinition } from "./scheduledJobRunner";
import { registerScheduledJobsRoutes } from "./scheduledJobsRoutes";
import {
  SCHEDULED_JOBS_MONITOR_CONFIG,
  SCHEDULED_JOBS_MONITOR_SLUG,
  SCHEDULED_JOBS_SWEEPS_MONITOR_CONFIG,
  SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG,
  createTickHeartbeat,
  tickHeartbeatOutcome,
  type TickHeartbeatCheckIn,
} from "./scheduledJobHeartbeat";

const SECRET = "heartbeat-test-secret";
const NOW = Date.parse("2026-10-14T10:15:00.300Z");
const MINUTE = 60_000;
const token = (minute = unixMinute(NOW), secret = SECRET) => createHmac("sha256", secret).update(`jobs-tick:${minute}`).digest("hex");

function memoryStore(seed: JobRunRecord[] = []): JobRunStore {
  const rows = [...seed];
  return {
    async insertRunning(claim) {
      if (rows.some(row => row.jobName === claim.jobName && row.windowKey === claim.windowKey)) return "duplicate";
      rows.push({ id: rows.length + 1, ...claim, status: "running", attempt: 1, finishedAt: null, processedCount: 0, failedCount: 0, error: null, position: null });
      return "inserted";
    },
    async find(jobName, windowKey) { return rows.find(row => row.jobName === jobName && row.windowKey === windowKey); },
    async takeOver() { return false; },
    async complete(done) {
      const row = rows.find(item => item.jobName === done.jobName && item.windowKey === done.windowKey && item.leaseOwner === done.leaseOwner && item.status === "running");
      if (!row) return false;
      Object.assign(row, { status: done.status, finishedAt: done.finishedAt, processedCount: done.processedCount, failedCount: done.failedCount, error: done.error });
      return true;
    },
    async latest(jobName, status) { return rows.filter(row => row.jobName === jobName && (!status || row.status === status)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0]; },
  };
}

function tickApp(options: { run?: () => Promise<{ processed: number; failed: number; firstError?: unknown }>; store?: JobRunStore; capture?: ReturnType<typeof vi.fn>; active?: () => boolean } = {}) {
  const app = express();
  app.use(express.json());
  const run = vi.fn(options.run ?? (async () => ({ processed: 1, failed: 0 })));
  const jobs: ScheduledJobDefinition[] = [{ name: "ask-expiry-sweep", description: "test", windowMs: 15 * MINUTE, leaseMs: 5 * MINUTE, run }];
  const capture = options.capture ?? vi.fn((_checkIn: TickHeartbeatCheckIn) => "check-in-1");
  registerScheduledJobsRoutes(app, {
    resolveIdentity: async () => undefined,
    tickSecret: () => SECRET,
    now: () => NOW,
    processStartMs: NOW - 48 * 60 * MINUTE,
    store: options.store ?? memoryStore(),
    jobs,
    capture: vi.fn(),
    heartbeat: () => createTickHeartbeat({ active: options.active ?? (() => true), capture, now: () => NOW }),
  });
  return { app, run, capture };
}

describe("Sentry Crons monitor definition (documented in FINAL-open-all §4.3)", () => {
  it("checks in to the scheduled-jobs-tick monitor with the hourly UTC schedule and its alert thresholds", () => {
    expect(SCHEDULED_JOBS_MONITOR_SLUG).toBe("scheduled-jobs-tick");
    expect(SCHEDULED_JOBS_MONITOR_CONFIG).toEqual({
      schedule: { type: "crontab", value: "0 * * * *" },
      timezone: "UTC",
      checkinMargin: 5,
      maxRuntime: 15,
      failureIssueThreshold: 1,
      recoveryThreshold: 1,
    });
    // The monitor schedule and the Worker cron must never drift apart.
    expect(SCHEDULED_JOBS_MONITOR_CONFIG.schedule).toEqual({ type: "crontab", value: JOBS_CRON });
  });
});

describe("tick check-in lifecycle", () => {
  it("skips check-ins without a Sentry DSN and leaves everything else untouched", () => {
    const capture = vi.fn(() => "check-in-1");
    const heartbeat = createTickHeartbeat({ active: () => false, capture, now: () => NOW });
    expect(heartbeat.start()).toBeNull();
    heartbeat.finish("ok");
    heartbeat.finish("error");
    expect(capture).not.toHaveBeenCalled();
  });

  it("sends in_progress, then ok or error with the same check-in id and its duration", () => {
    let now = NOW;
    const capture = vi.fn((_checkIn: TickHeartbeatCheckIn, _config?: unknown) => "check-in-1");
    const heartbeat = createTickHeartbeat({ active: () => true, capture, now: () => now });
    expect(heartbeat.start()).toBe("check-in-1");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(
      { monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG, status: "in_progress" },
      SCHEDULED_JOBS_MONITOR_CONFIG,
    );
    now += 2500;
    heartbeat.finish("error");
    expect(capture).toHaveBeenLastCalledWith({
      monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG,
      status: "error",
      checkInId: "check-in-1",
      duration: 2.5,
    });
  });

  it("never breaks the tick when the check-in call throws", () => {
    const capture = vi.fn(() => { throw new Error("sentry unavailable"); });
    const heartbeat = createTickHeartbeat({ active: () => true, capture, now: () => NOW });
    expect(() => heartbeat.start()).not.toThrow();
    expect(() => heartbeat.finish("ok")).not.toThrow();
  });

  it("reports error when any job failed or exhausted its attempts and ok when nothing was due", () => {
    expect(tickHeartbeatOutcome([])).toBe("ok");
    expect(tickHeartbeatOutcome([{ outcome: "already_ran" }, { outcome: "leased" }])).toBe("ok");
    expect(tickHeartbeatOutcome([{ outcome: "ran" }, { outcome: "failed" }])).toBe("error");
    expect(tickHeartbeatOutcome([{ outcome: "failed" }])).toBe("error");
    expect(tickHeartbeatOutcome([{ outcome: "attempts_exhausted" }])).toBe("error");
  });
});

describe("POST /api/internal/jobs/tick sends the Sentry Crons check-in", () => {
  it("reports error for a failed job tick", async () => {
    const { app, capture } = tickApp({ run: async () => ({ processed: 1, failed: 1, firstError: new Error("boom") }) });
    const response = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(200);
    expect(response.body.results[0].outcome).toBe("failed");
    expect(capture).toHaveBeenNthCalledWith(1, { monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG, status: "in_progress" }, SCHEDULED_JOBS_MONITOR_CONFIG);
    expect(capture).toHaveBeenNthCalledWith(2, expect.objectContaining({ monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG, status: "error", checkInId: "check-in-1" }));
  });

  it("checks in with ok when a tick has nothing due", async () => {
    const { app, capture, run } = tickApp();
    await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    const replay = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(replay.status).toBe(200);
    expect(replay.body.results[0].outcome).toBe("already_ran");
    expect(run).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(4);
    expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({ monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG, status: "ok", checkInId: "check-in-1" }));
  });

  it("reports error when the tick itself fails with an unavailable store", async () => {
    const store = memoryStore();
    store.insertRunning = async () => { throw new JobRunStoreUnavailableError("down"); };
    const { app, capture } = tickApp({ store });
    const response = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(response.status).toBe(503);
    expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error", checkInId: "check-in-1" }));
  });

  it("still answers the tick and runs its jobs when Sentry is inactive or its check-in throws", async () => {
    const inactive = vi.fn();
    const inactiveApp = tickApp({ capture: inactive, active: () => false });
    const first = await request(inactiveApp.app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(first.status).toBe(200);
    expect(inactive).not.toHaveBeenCalled();

    const throwing = tickApp({ capture: vi.fn(() => { throw new Error("sentry transport failed"); }), active: () => true });
    const second = await request(throwing.app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, token());
    expect(second.status).toBe(200);
    expect(throwing.run).toHaveBeenCalledTimes(1);
  });

  it("does not send a check-in for a rejected tick token", async () => {
    const { app, capture, run } = tickApp();
    const response = await request(app).post(JOBS_TICK_PATH).set(JOBS_TICK_HEADER, "not-a-token");
    expect(response.status).toBe(401);
    expect(capture).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("sweeps tick monitor (P0-jobs-sweeps-overdue)", () => {
  it("checks the sweeps tick in to its own monitor on the :30 schedule", () => {
    expect(SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG).toBe("scheduled-jobs-sweeps-tick");
    expect(SCHEDULED_JOBS_SWEEPS_MONITOR_CONFIG).toEqual({
      schedule: { type: "crontab", value: "30 * * * *" },
      timezone: "UTC",
      checkinMargin: 5,
      maxRuntime: 15,
      failureIssueThreshold: 1,
      recoveryThreshold: 1,
    });
  });

  it("sends the sweeps tick's check-ins to the sweeps monitor and the main tick's to the hourly monitor", async () => {
    const capture = vi.fn((_checkIn: TickHeartbeatCheckIn) => "check-in-1");
    const app = express();
    app.use(express.json());
    const jobs: ScheduledJobDefinition[] = [
      { name: "ask-expiry-sweep", description: "other", windowMs: 60 * MINUTE, leaseMs: 5 * MINUTE, run: async () => ({ processed: 0, failed: 0 }) },
      { name: "board-discovery-sweep", description: "sweep", windowMs: 60 * MINUTE, leaseMs: 10 * MINUTE, run: async () => ({ processed: 0, failed: 0 }) },
      { name: "jobs-index-sweep", description: "sweep", windowMs: 60 * MINUTE, leaseMs: 10 * MINUTE, run: async () => ({ processed: 0, failed: 0 }) },
    ];
    registerScheduledJobsRoutes(app, {
      resolveIdentity: async () => undefined,
      tickSecret: () => SECRET,
      now: () => NOW,
      processStartMs: NOW - 48 * 60 * MINUTE,
      store: memoryStore(),
      jobs,
      capture: vi.fn(),
      heartbeat: scope => createTickHeartbeat({ active: () => true, capture, now: () => NOW, monitor: scope }),
    });
    await request(app).post(`${JOBS_TICK_PATH}?scope=sweeps`).set(JOBS_TICK_HEADER, token());
    expect(capture).toHaveBeenNthCalledWith(1, { monitorSlug: SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG, status: "in_progress" }, SCHEDULED_JOBS_SWEEPS_MONITOR_CONFIG);
    expect(capture).toHaveBeenNthCalledWith(2, expect.objectContaining({ monitorSlug: SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG, status: "ok", checkInId: "check-in-1" }));
    capture.mockClear();
    await request(app).post(`${JOBS_TICK_PATH}?scope=main`).set(JOBS_TICK_HEADER, token());
    expect(capture).toHaveBeenNthCalledWith(1, { monitorSlug: SCHEDULED_JOBS_MONITOR_SLUG, status: "in_progress" }, SCHEDULED_JOBS_MONITOR_CONFIG);
  });
});
