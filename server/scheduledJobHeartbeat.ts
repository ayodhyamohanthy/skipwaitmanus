// Sentry Crons heartbeat for the scheduled-jobs tick (OPS-tick-heartbeat, FINAL-open-all §4.3).
//
// The Worker cron (src/worker.ts scheduled()) POSTs the tick to the container once an hour.
// This module reports that tick to Sentry as a Cron Monitor check-in:
//   - in_progress when the tick starts, with the monitor config so the first check-in creates
//     the monitor (never by hand: a monitor with no check-ins would alert every hour),
//   - ok or error when it ends, with the same check-in id and its duration.
// Without a Sentry DSN (no initialised client) nothing is sent and the tick is unchanged.
// A failing check-in never fails the tick: it is best-effort observability.
import * as Sentry from "@sentry/node";
import { JOBS_CRON, JOBS_SWEEPS_CRON, type JobsTickScope } from "../shared/jobsTick";
import { isServerSentryActive } from "./sentry";

/** The monitor slug in the skipwait-backend Sentry project (D-482 (3)(c), packet §4.3). */
export const SCHEDULED_JOBS_MONITOR_SLUG = "scheduled-jobs-tick";

/** Monitor schedule and alert thresholds; upserted with the in_progress check-in. */
export const SCHEDULED_JOBS_MONITOR_CONFIG = {
  schedule: { type: "crontab", value: JOBS_CRON },
  timezone: "UTC",
  checkinMargin: 5,
  maxRuntime: 15,
  failureIssueThreshold: 1,
  recoveryThreshold: 1,
} as const;

/** P0-jobs-sweeps-overdue: the :30 sweeps tick has its own monitor so each cron has one check-in per hour. */
export const SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG = "scheduled-jobs-sweeps-tick";
export const SCHEDULED_JOBS_SWEEPS_MONITOR_CONFIG = {
  schedule: { type: "crontab", value: JOBS_SWEEPS_CRON },
  timezone: "UTC",
  checkinMargin: 5,
  maxRuntime: 15,
  failureIssueThreshold: 1,
  recoveryThreshold: 1,
} as const;

/** Structurally the Sentry SDK's CheckIn; typed locally because @sentry/node does not re-export it. */
export type TickHeartbeatCheckIn =
  | { readonly monitorSlug: string; readonly status: "in_progress" }
  | { readonly monitorSlug: string; readonly status: "ok" | "error"; readonly checkInId: string; readonly duration?: number };

export type TickMonitorConfig = {
  readonly schedule: { readonly type: "crontab"; readonly value: string };
  readonly timezone: string;
  readonly checkinMargin: number;
  readonly maxRuntime: number;
  readonly failureIssueThreshold: number;
  readonly recoveryThreshold: number;
};

export type TickCheckInCapture = (checkIn: TickHeartbeatCheckIn, config?: TickMonitorConfig) => string;

export type TickHeartbeatDeps = {
  /** Whether Sentry is initialised (a DSN is configured). Defaults to the server Sentry state. */
  active?: () => boolean;
  /** Sends one check-in and returns its id. Defaults to Sentry.captureCheckIn. */
  capture?: TickCheckInCapture;
  now?: () => number;
  /** Which tick's monitor to check in to: the hourly main tick (default) or the :30 sweeps tick. */
  monitor?: JobsTickScope;
};

export type TickHeartbeat = {
  /** Sends the in_progress check-in; returns its id, or null when Sentry is inactive or the send failed. */
  start: () => string | null;
  /** Sends the ok or error check-in; a no-op when start sent nothing. */
  finish: (status: "ok" | "error") => void;
};

const defaultCapture: TickCheckInCapture = (checkIn, config) => Sentry.captureCheckIn(checkIn, config);

export function createTickHeartbeat(deps: TickHeartbeatDeps = {}): TickHeartbeat {
  const active = deps.active ?? isServerSentryActive;
  const capture = deps.capture ?? defaultCapture;
  const now = deps.now ?? Date.now;
  const sweeps = deps.monitor === "sweeps";
  const monitorSlug = sweeps ? SCHEDULED_JOBS_SWEEPS_MONITOR_SLUG : SCHEDULED_JOBS_MONITOR_SLUG;
  const monitorConfig = sweeps ? SCHEDULED_JOBS_SWEEPS_MONITOR_CONFIG : SCHEDULED_JOBS_MONITOR_CONFIG;
  let checkInId: string | null = null;
  let startedAtMs = 0;

  const start = (): string | null => {
    if (!active()) return null;
    try {
      startedAtMs = now();
      checkInId = capture({ monitorSlug, status: "in_progress" }, monitorConfig);
      return checkInId;
    } catch {
      checkInId = null;
      return null;
    }
  };

  const finish = (status: "ok" | "error"): void => {
    if (!checkInId) return;
    const duration = Math.max(0, (now() - startedAtMs) / 1000);
    try {
      capture({ monitorSlug, status, checkInId, duration });
    } catch {
      // best-effort: a Sentry outage never fails the tick
    }
  };

  return { start, finish };
}

/**
 * A tick that ran with every job already done or leased is healthy (ok). A job outcome of
 * "failed" means a job failed in this run; "attempts_exhausted" means it failed its retries
 * and gave up in this window. Both keep the monitor in error; skips (already_ran, leased)
 * are healthy.
 */
export function tickHeartbeatOutcome(results: readonly { readonly outcome: string }[]): "ok" | "error" {
  return results.some(result => result.outcome === "failed" || result.outcome === "attempts_exhausted") ? "error" : "ok";
}
