import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { jobRuns } from "../drizzle/schema";
import { deriveJobsTickToken, isInternalApiPath, JOBS_TICK_HEADER, JOBS_TICK_PATH, JOBS_TICK_TOKEN_PATTERN, unixMinute, withoutJobsTickHeader } from "../shared/jobsTick";
import {
  JOB_RUN_MAX_ATTEMPTS,
  JOB_RUN_STATUSES,
  SCHEDULED_JOB_NAMES,
  adminScheduledJobsResponseSchema,
  jobRunSummarySchema,
  jobTickResultSchema,
  jobWindowKey,
  jobsTickResponseSchema,
} from "../shared/scheduledJobs";
import { DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const migration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0078_job_runs.sql"), "utf8");
const MINUTE = 60_000;

describe("jobs tick protocol", () => {
  it("derives HMAC-SHA256(secret, 'jobs-tick:' + minute) as lowercase hex, identical to node:crypto", async () => {
    const minute = unixMinute(Date.parse("2026-10-14T10:15:00.000Z"));
    const token = await deriveJobsTickToken("test-secret", minute);
    expect(token).toMatch(JOBS_TICK_TOKEN_PATTERN);
    expect(token).toBe(createHmac("sha256", "test-secret").update(`jobs-tick:${minute}`).digest("hex"));
    expect(await deriveJobsTickToken("test-secret", minute + 1)).not.toBe(token);
    expect(await deriveJobsTickToken("other-secret", minute)).not.toBe(token);
  });

  it("refuses an empty secret or a malformed minute", async () => {
    await expect(deriveJobsTickToken("", 1)).rejects.toThrow();
    await expect(deriveJobsTickToken("s", -1)).rejects.toThrow();
    await expect(deriveJobsTickToken("s", 1.5)).rejects.toThrow();
  });

  it("floors milliseconds to the unix minute", () => {
    expect(unixMinute(0)).toBe(0);
    expect(unixMinute(MINUTE - 1)).toBe(0);
    expect(unixMinute(MINUTE)).toBe(1);
  });

  it("strips the tick header from a public request and leaves other requests untouched", async () => {
    const plain = new Request("https://skipwait.me/api/health");
    expect(withoutJobsTickHeader(plain)).toBe(plain);
    const forged = new Request("https://skipwait.me/api/referrals", { method: "POST", headers: { [JOBS_TICK_HEADER]: "a".repeat(64), "X-Skipwait-Jobs-Tick": "b".repeat(64), "content-type": "application/json" }, body: JSON.stringify({ ok: true }) });
    const stripped = withoutJobsTickHeader(forged);
    expect(stripped.headers.has(JOBS_TICK_HEADER)).toBe(false);
    expect(stripped.headers.get("content-type")).toBe("application/json");
    expect(stripped.method).toBe("POST");
    expect(await stripped.json()).toEqual({ ok: true });
  });

  it("recognises every internal path and nothing else", () => {
    expect(isInternalApiPath(JOBS_TICK_PATH)).toBe(true);
    expect(isInternalApiPath("/api/internal")).toBe(true);
    expect(isInternalApiPath("/api/internal/anything")).toBe(true);
    expect(isInternalApiPath("/api/Internal/Jobs/Tick")).toBe(true);
    expect(isInternalApiPath("/api/internalize")).toBe(false);
    expect(isInternalApiPath("/api/admin/jobs")).toBe(false);
  });
});

describe("scheduled jobs contract", () => {
  it("names each job once, within the column width", () => {
    // GO-LIVE-1b added chargebee-subscription-reconcile (pending pass checkout safety net);
    // the D-067 recovery adds billing-review-retry (durable retired-plan review transport);
    // D-038 adds referral-timers (48 h claim and allocation lapses; referred deadline behind its switch).
    // D-384 adds pool-review-email (one review email per pool delivery, one per referrer per day; off with POOL_NUDGES_ENABLED).
    // ADMIN-activity-log (D-393) adds auth-activity-retention (sign-in rows kept 90 days).
    // REACH-backend (D-429) adds reach-telemetry-retention (bounded minimization of reach rows, runs while off).
    // SEARCH-careers-site-detect (D-432) adds careers-site-refresh (re-checks recently viewed careers sites).
    // SEARCH-jobs-index (D-432 (3)) adds jobs-index-sweep, last so it never delays another job.
    // PUSH-backend (D-427/D-435) adds push-notification-sweep before the last two search sweeps.
    // SEO-company-backend (D-430/D-537) adds company-seo-refresh after careers-site-refresh (nothing while COMPANY_SEO_ENABLED is false).
    // RSEARCH-api (D-460/D-475) adds referrer-search-weekly-note and referrer-search-expiry (inert while off).
    // ALERTS-backend (D-455/D-475) adds seeker-alerts-digest before the push sweep and the last two search sweeps.
    // PRIVACY-erasure-recovery (D-436/D-481) adds privacy-erasure-recovery-tick before the last two search sweeps.
    // FIRSTVISIT-seeker-email-steps adds dm-notification-digest (one daily digest per recipient; on: wrangler.jsonc:152).
    // OPEN-release (D-425) adds open-referrals-sweep before the last two search sweeps.
    // WAIT-reconfirm-email (D-060, D-061, D-631) adds ask-reconfirm-email before the last two search sweeps.
    // OUTCOME-referrer-notify-wire (D-556) adds outcome-referrer-notify-reconcile before the last two search sweeps.
    // JOBS-freshness-watchdog (D-611) adds jobs-freshness-watchdog right after job-catalog-sync.
    // JOBS-source-visibility (31 Dec 2026) adds job-source-visibility right after jobs-freshness-watchdog: the
    // monitor that reads the source table by status, so a dead or unverified row is not silent.
    // GROUP-api (D-413, §6.7) adds group-plan-reconcile, group-plan-activation and group-plan-email before open-referrals-sweep.
    // OUTCOME-capture-wire (D-558, D-985) adds outcome-capture-sweep before the last two search sweeps.
    // NO-SHOW-ban (D-1141) adds no-show-hold-lapse before the two search sweeps, which stay last.
    // PAY-invoice-reconcile (D-1068) adds billing-review-reconcile right after billing-review-retry: the sweep that
    // re-answers a parked unmatched invoice, so it sits with the queue it reads rather than among the search sweeps.
    // ASK-held-email (D-060, D-047) adds coverage-held-email right after referrer-request-email: the seeker
    // pending-action email for a request held for credit, on the same D-060 one-a-day cap.
    expect(SCHEDULED_JOB_NAMES).toEqual(["ask-expiry-sweep", "ask-invite-expiry", "first-look-release", "plan-credit-cycles", "chargebee-pending-reconcile", "chargebee-subscription-reconcile", "work-email-reverify-sweep", "data-export-sweep", "work-email-otp-purge", "coverage-delivery-retry", "referral-timers", "daily-money-check", "daily-ops-check", "billing-review-retry", "billing-review-reconcile", "job-source-seed", "job-catalog-sync", "jobs-freshness-watchdog", "job-source-visibility", "review-delivery-retry", "agent-auto-send-digest", "dm-notification-digest", "pool-review-email", "auth-activity-retention", "reach-telemetry-retention", "careers-site-refresh", "company-seo-refresh", "referrer-search-weekly-note", "referrer-search-expiry", "seeker-alerts-digest", "push-notification-sweep", "privacy-erasure-recovery-tick", "outcome-referrer-notify-reconcile", "ask-reconfirm-email", "referrer-request-email", "coverage-held-email", "group-plan-reconcile", "group-plan-activation", "group-plan-email", "outcome-capture-sweep", "no-show-hold-lapse", "open-referrals-sweep", "board-discovery-sweep", "jobs-index-sweep"]);
    expect(new Set(SCHEDULED_JOB_NAMES).size).toBe(SCHEDULED_JOB_NAMES.length);
    expect(Math.max(...SCHEDULED_JOB_NAMES.map(name => name.length))).toBeLessThanOrEqual(64);
  });

  it("keys windows by their epoch-aligned UTC start", () => {
    const fifteen = 15 * MINUTE;
    expect(jobWindowKey(Date.parse("2026-10-14T10:15:00.000Z"), fifteen)).toBe("2026-10-14T10:15Z");
    expect(jobWindowKey(Date.parse("2026-10-14T10:29:59.999Z"), fifteen)).toBe("2026-10-14T10:15Z");
    expect(jobWindowKey(Date.parse("2026-10-14T10:30:00.000Z"), fifteen)).toBe("2026-10-14T10:30Z");
    expect(() => jobWindowKey(0, 90_000)).toThrow();
    expect(() => jobWindowKey(0, 0)).toThrow();
  });

  it("parses tick results strictly", () => {
    const result = { job: "ask-expiry-sweep", windowKey: "2026-10-14T10:15Z", outcome: "ran", attempt: 1, processed: 3, failed: 0 };
    expect(jobTickResultSchema.parse(result)).toEqual(result);
    expect(jobsTickResponseSchema.safeParse({ tickedAt: "2026-10-14T10:15:01.000Z", results: [result] }).success).toBe(true);
    for (const bad of [
      { ...result, job: "unknown-job" },
      { ...result, windowKey: "2026-10-14 10:15" },
      { ...result, outcome: "skipped" },
      { ...result, attempt: JOB_RUN_MAX_ATTEMPTS + 1 },
      { ...result, processed: -1 },
      { ...result, extra: true },
    ]) expect(jobTickResultSchema.safeParse(bad).success).toBe(false);
  });

  it("parses the admin status read strictly", () => {
    const lastRun = { windowKey: "2026-10-14T10:15Z", status: "failed", attempt: 2, startedAt: "2026-10-14T10:15:01.000Z", finishedAt: "2026-10-14T10:15:03.000Z", processed: 1, failed: 1, error: "1 item(s) failed" };
    expect(jobRunSummarySchema.parse(lastRun)).toEqual(lastRun);
    const body = { cron: "*/15 * * * *", checkedAt: "2026-10-14T10:20:00.000Z", jobs: [{ name: "ask-expiry-sweep", description: "Expires stale asks", windowMinutes: 15, lastRun, lastSucceededAt: null, overdue: true }] };
    expect(adminScheduledJobsResponseSchema.parse(body)).toEqual(body);
    expect(adminScheduledJobsResponseSchema.safeParse({ ...body, jobs: [{ ...body.jobs[0], lastRun: { ...lastRun, status: "queued" } }] }).success).toBe(false);
    expect(adminScheduledJobsResponseSchema.safeParse({ ...body, secret: "x" }).success).toBe(false);
  });
});

describe("jobRuns table and migration 0078", () => {
  it("declares the lock key, statuses and widths the contract assumes", () => {
    const config = getTableConfig(jobRuns);
    expect(jobRuns.status.enumValues).toEqual([...JOB_RUN_STATUSES]);
    const unique = config.indexes.find(index => index.config.name === "job_runs_job_window_unique");
    expect(unique?.config.unique).toBe(true);
    expect(unique?.config.columns.map(column => ("name" in column ? column.name : ""))).toEqual(["jobName", "windowKey"]);
    expect(jobRuns.jobName.length).toBe(64);
    expect(jobRuns.windowKey.length).toBe(32);
    expect(jobRuns.error.length).toBe(500);
    expect(jobRuns.finishedAt.notNull).toBe(false);
  });

  it("creates the table additively and idempotently", () => {
    const body = migration.replace(/--.*$/gm, "");
    expect(body).toMatch(/CREATE TABLE IF NOT EXISTS `jobRuns`/);
    expect(body).toContain("UNIQUE INDEX `job_runs_job_window_unique`(`jobName`,`windowKey`)");
    expect(body).toContain("INDEX `job_runs_job_started_idx`(`jobName`,`startedAt`)");
    expect(body).not.toMatch(/\b(ALTER|UPDATE|INSERT|DELETE|DROP|RENAME|TRUNCATE)\b/i);
  });

  it("is required by boot validation exactly as the migration creates it", () => {
    const desired = DESIRED_TABLES.find(item => item.table === "jobRuns");
    const normalise = (sql: string) => sql.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").replace(/;\s*$/, "").trim();
    expect(desired && normalise(desired.createSql)).toBe(normalise(migration.replace(/--.*$/gm, "")));
    expect(DESIRED_INDEXES).toContainEqual({ table: "jobRuns", name: "job_runs_job_window_unique", columns: "`jobName`,`windowKey`" });
    expect(DESIRED_INDEXES).toContainEqual({ table: "jobRuns", name: "job_runs_job_started_idx", columns: "`jobName`,`startedAt`", nonUnique: true });
  });
});
