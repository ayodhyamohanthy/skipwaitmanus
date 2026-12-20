// JOBS-freshness-watchdog (D-611, JOBS-engine §3.19): the hourly correctness watchdog for the job catalog.
//
// The hourly job-catalog-sync refreshes every proven board. Each board's companyJobSources row keeps its status
// ("failing" when a sync could not read it) and lastFetchedAt (its last good sync). Nothing alerted anyone when
// the catalog stopped refreshing or a source kept failing: a failing board keeps its last good list for a day,
// then search hides its jobs, silently (D-611 (2)). This job runs hourly after the catalog sync, reads the newest
// open catalog job's board posting time (catalogJobs.publishedAt) and each failing source, and sends one alert to
// both administrator addresses through the existing operational-alert path (sendAdminAlertEmail, the one
// reviewDeliveryRetry uses) when the newest open job is over 3 hours old (or no dated open job exists), or a
// source has failed 3 syncs in a row (failing at 3 consecutive hourly checks; a streak resets once the source
// reads verified again). Each condition alerts at most once per UTC day, and nothing runs while the catalog is
// switched off (JOB_CATALOG_ENABLED false). Streaks and alerts are durable operationalActivityLogs rows.
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogJobs, companies, companyJobSources, operationalActivityLogs } from "../drizzle/schema";
import { JOB_CATALOG_ENABLED } from "../shared/jobCatalog";
import { getDb } from "./db";
import { sendAdminAlertEmail } from "./errorAlerting";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const JOB_FRESHNESS_WATCHDOG_JOB = "jobs-freshness-watchdog";
/** The newest open catalog job may be at most this old before the catalog counts as stale. */
export const JOB_FRESHNESS_STALE_MS = 3 * 60 * 60_000;
/** Consecutive hourly checks seeing a source failing before it alerts. */
export const JOB_FRESHNESS_FAILED_SYNCS = 3;
/** Two checks are consecutive while the previous recorded check is at most this old. */
export const JOB_FRESHNESS_STREAK_MAX_GAP_MS = 2 * 60 * 60_000;
/** A check this soon after the previous one is the same hourly cycle (a retry) and does not advance a streak. */
export const JOB_FRESHNESS_MIN_STEP_MS = 30 * 60_000;
/** Failing sources one run reads and keeps streaks for. */
export const JOB_FRESHNESS_SOURCE_READ_LIMIT = 500;
/** Failing sources one alert email names; the rest are counted. */
export const JOB_FRESHNESS_ALERT_SOURCE_LINES = 50;
export const JOB_FRESHNESS_STATE_ACTION = "jobs_freshness.state";
export const JOB_FRESHNESS_ALERT_ACTION = "jobs_freshness.alert";

export const JOB_FRESHNESS_CONDITIONS = ["stale_catalog", "failing_sources"] as const;
export type JobFreshnessCondition = (typeof JOB_FRESHNESS_CONDITIONS)[number];
const conditionSchema = z.enum(JOB_FRESHNESS_CONDITIONS);

export type FailingJobSource = {
  id: number;
  companyId: number;
  companyName: string | null;
  provider: string;
  boardToken: string;
  lastFetchedAt: Date | null;
};
export type FailingJobSourceWithStreak = FailingJobSource & { failedSyncs: number };

/** Source id (string) → consecutive failed syncs seen so far. */
export type WatchdogStreakState = { failing: Record<string, number> };
export type WatchdogStateRecord = { at: Date; state: WatchdogStreakState };
export type JobFreshnessAlertNote =
  | { newestPostedAt: string | null }
  | { sources: ReadonlyArray<{ id: number; provider: string; boardToken: string; failedSyncs: number; lastFetchedAt: string | null }> };

export type JobFreshnessWatchdogStore = {
  /** The newest open catalog job's board posting time (publishedAt), or null when there is none. */
  newestOpenJobPostedAt(): Promise<Date | null>;
  listFailingSources(): Promise<FailingJobSource[]>;
  readLastState(): Promise<WatchdogStateRecord | null>;
  recordState(state: WatchdogStreakState, now: Date): Promise<void>;
  /**
   * When any source last completed a successful read (the newest `lastFetchedAt`). Read-only, and optional so a
   * harness without it still alerts. It exists so the email can say whether ingestion is alive, which is the one
   * thing a posting-age alert cannot answer on its own.
   */
  latestSourceSyncAt?(): Promise<Date | null>;
  /** Conditions that already sent an alert since this UTC day's start. */
  listAlertedToday(dayStart: Date, conditions: readonly JobFreshnessCondition[]): Promise<Set<JobFreshnessCondition>>;
  recordAlert(condition: JobFreshnessCondition, sent: boolean, now: Date, note: JobFreshnessAlertNote): Promise<void>;
};

export type JobFreshnessWatchdogDeps = {
  enabled?: () => boolean;
  store?: JobFreshnessWatchdogStore;
  sendAlert?: (input: { subject: string; text: string }) => Promise<{ sent: boolean }>;
};

const stateSchema = z.strictObject({
  failing: z.record(z.string().regex(/^\d+$/), z.number().int().min(1).max(1_000_000)),
});

/** The UTC day [start, end) a moment falls in; computed in JS, never from the database clock. */
export function utcDayStart(nowMs: number): Date {
  const start = new Date(nowMs);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

/** Advances each failing source's streak from the previous check: +1 while consecutive, else 1. */
export function nextFailingStreaks(previous: WatchdogStateRecord | null, sources: readonly FailingJobSource[], nowMs: number, maxGapMs: number = JOB_FRESHNESS_STREAK_MAX_GAP_MS): Record<string, number> {
  const gap = previous === null ? Number.POSITIVE_INFINITY : nowMs - previous.at.getTime();
  const sameCycle = previous !== null && gap >= 0 && gap < JOB_FRESHNESS_MIN_STEP_MS;
  const consecutive = previous !== null && gap >= JOB_FRESHNESS_MIN_STEP_MS && gap <= maxGapMs;
  const prior = previous !== null && (sameCycle || consecutive) ? previous.state.failing : {};
  const next: Record<string, number> = {};
  for (const source of sources) {
    const id = String(source.id);
    const held = prior[id];
    if (typeof held === "number" && Number.isSafeInteger(held) && held > 0) {
      // A retry inside the same cycle keeps the count; a consecutive cycle advances it.
      next[id] = sameCycle ? Math.min(held, 1_000_000) : consecutive ? Math.min(held + 1, 1_000_000) : 1;
    } else {
      next[id] = 1;
    }
  }
  return next;
}

/** The one alert email: clean, truthful, names every stale/failing source and its last good sync time. */
export function formatJobFreshnessAlert(input: {
  conditions: readonly JobFreshnessCondition[];
  newestPostedAt: Date | null;
  nowMs: number;
  failing: readonly FailingJobSourceWithStreak[];
  /** The newest successful source read, when the store can answer; null or absent prints "unknown". */
  lastSuccessfulSyncAt?: Date | null;
}): { subject: string; text: string } {
  const { conditions, newestPostedAt, nowMs, failing } = input;
  const broken = failing.filter(source => source.failedSyncs >= JOB_FRESHNESS_FAILED_SYNCS);
  const parts: string[] = [];
  if (conditions.includes("stale_catalog")) parts.push("catalog stale");
  if (conditions.includes("failing_sources")) parts.push(`${broken.length} source${broken.length === 1 ? "" : "s"} failing`);
  const subject = `skipwait.me jobs freshness watchdog · ${parts.join(", ")}`;
  const lines: string[] = ["The hourly jobs freshness watchdog found a problem.", ""];
  // Which condition fired, in words, so a posting-age alert is never read as a broken pipeline (19 Dec 2026: a
  // 3.9-hour posting age on a quiet Saturday evening looked like a stalled ingestion until the sources were read).
  const fired = [
    ...(conditions.includes("stale_catalog") ? ["catalog freshness: no board has posted in over 3 hours"] : []),
    ...(conditions.includes("failing_sources") ? [`${broken.length} source${broken.length === 1 ? "" : "s"} failing 3 syncs in a row`] : []),
  ];
  lines.push(`Condition that fired: ${fired.join("; ")}.`);
  lines.push("A posting-age alert means boards have not published; it does not by itself mean ingestion stopped.");
  const lastSync = input.lastSuccessfulSyncAt ?? null;
  lines.push(lastSync === null
    ? "Last successful source sync: unknown."
    : `Last successful source sync: ${lastSync.toISOString()}, ${(Math.max(0, nowMs - lastSync.getTime()) / 3_600_000).toFixed(1)} hours before this check.`);
  lines.push("");
  if (conditions.includes("stale_catalog")) {
    lines.push("Catalog freshness:");
    if (newestPostedAt === null) {
      lines.push("- There is no open catalog job with a board posting date; the newest posting should be under 3 hours old.");
    } else {
      const age = Math.max(0, nowMs - newestPostedAt.getTime());
      lines.push(`- The newest open catalog job was posted at ${newestPostedAt.toISOString()}, ${(age / 3_600_000).toFixed(1)} hours ago (the alert threshold is 3 hours).`);
    }
    lines.push("Check the hourly job-catalog-sync run and its sources.", "");
  }
  if (conditions.includes("failing_sources")) {
    lines.push(`Sources failing ${JOB_FRESHNESS_FAILED_SYNCS} syncs in a row:`);
    for (const source of broken.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES)) {
      const name = source.companyName?.trim() || `company #${source.companyId}`;
      const lastGood = source.lastFetchedAt === null ? "never" : source.lastFetchedAt.toISOString();
      lines.push(`- ${name} (${source.provider} ${source.boardToken}, source #${source.id}): ${source.failedSyncs} failed syncs in a row; last good sync: ${lastGood}`);
    }
    const more = broken.length - Math.min(broken.length, JOB_FRESHNESS_ALERT_SOURCE_LINES);
    if (more > 0) lines.push(`...and ${more} more failing source(s) not shown.`);
    lines.push("Check those boards and the hourly job-catalog-sync run.", "");
  }
  lines.push(`Checked at ${new Date(nowMs).toISOString()}. One alert per condition per UTC day.`);
  return { subject, text: `${lines.join("\n").trimEnd()}\n` };
}

/** One hourly run: record streaks, alert on a stale catalog or a source failing 3 checks in a row. */
export function createJobFreshnessWatchdog(deps: JobFreshnessWatchdogDeps = {}) {
  const enabled = deps.enabled ?? (() => JOB_CATALOG_ENABLED);
  const sendAlert = deps.sendAlert ?? (input => sendAdminAlertEmail(undefined, input));
  let lazyStore: Promise<JobFreshnessWatchdogStore> | undefined;
  const storeOf = () => (lazyStore ??= deps.store ? Promise.resolve(deps.store) : createDrizzleJobFreshnessWatchdogStore());

  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "flag_off" };
    try {
      const store = await storeOf();
      const now = new Date(nowMs);
      const [newestPostedAt, sources, previous, lastSuccessfulSyncAt] = await Promise.all([
        store.newestOpenJobPostedAt(),
        store.listFailingSources(),
        store.readLastState(),
        store.latestSourceSyncAt ? store.latestSourceSyncAt() : Promise.resolve(null),
      ]);
      const streaks = nextFailingStreaks(previous, sources, nowMs);
      const failing = sources.map(source => ({ ...source, failedSyncs: streaks[String(source.id)] ?? 1 }));
      const broken = failing.filter(source => source.failedSyncs >= JOB_FRESHNESS_FAILED_SYNCS);
      const stale = newestPostedAt === null || nowMs - newestPostedAt.getTime() > JOB_FRESHNESS_STALE_MS;
      const triggered: JobFreshnessCondition[] = [];
      if (stale) triggered.push("stale_catalog");
      if (broken.length > 0) triggered.push("failing_sources");

      let failed = 0;
      let firstError: unknown;
      if (triggered.length > 0) {
        const alreadyAlerted = await store.listAlertedToday(utcDayStart(nowMs), triggered);
        const due = triggered.filter(condition => !alreadyAlerted.has(condition));
        if (due.length > 0) {
          const message = formatJobFreshnessAlert({
          lastSuccessfulSyncAt, conditions: due, newestPostedAt, nowMs, failing });
          let sent = false;
          try {
            sent = (await sendAlert(message)).sent === true;
            if (!sent) firstError = new Error(`Jobs freshness alert was not sent: ${message.subject}`);
          } catch (error) {
            firstError = error instanceof Error ? error : new Error(String(error));
          }
          if (!sent) failed = 1;
          for (const condition of due) {
            const note: JobFreshnessAlertNote = condition === "stale_catalog"
              ? { newestPostedAt: newestPostedAt === null ? null : newestPostedAt.toISOString() }
              : {
                sources: broken.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES).map(source => ({
                  id: source.id, provider: source.provider, boardToken: source.boardToken,
                  failedSyncs: source.failedSyncs, lastFetchedAt: source.lastFetchedAt === null ? null : source.lastFetchedAt.toISOString(),
                })),
              };
            await store.recordAlert(condition, sent, now, note);
          }
        }
      }
      await store.recordState({ failing: streaks }, now);
      return { processed: 1, failed, ...(firstError === undefined ? {} : { firstError }) };
    } catch (error) {
      // A store failure is a visible failed run, never a silent pass.
      return { processed: 0, failed: 1, firstError: error };
    }
  };
}

// ---------------------------------------------------------------- MySQL store

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** MySQL timestamps arrive as Date (drizzle) or as a "YYYY-MM-DD HH:MM:SS[.fff]" string in raw selects. */
function toDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Whole seconds, the precision TIMESTAMP columns keep, from the JS clock (never the database clock). */
const activityTime = (now: Date) => new Date(Math.floor(now.getTime() / 1000) * 1000);

export async function createDrizzleJobFreshnessWatchdogStore(resolveDb: () => Promise<Db | null> = getDb): Promise<JobFreshnessWatchdogStore> {
  const requireDb = async () => {
    const db = await resolveDb();
    if (!db) throw new JobRunStoreUnavailableError();
    return db;
  };
  return {
    async newestOpenJobPostedAt() {
      const db = await requireDb();
      const [row] = await db.select({ newest: sql<Date | string | null>`MAX(${catalogJobs.publishedAt})` })
        .from(catalogJobs).where(isNull(catalogJobs.closedAt));
      return toDate(row?.newest);
    },
    async latestSourceSyncAt() {
      const db = await requireDb();
      const [row] = await db.select({ newest: sql<Date | string | null>`MAX(${companyJobSources.lastFetchedAt})` }).from(companyJobSources);
      return toDate(row?.newest);
    },
    async listFailingSources() {
      const db = await requireDb();
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId, companyName: companies.name,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        lastFetchedAt: companyJobSources.lastFetchedAt,
      }).from(companyJobSources)
        .leftJoin(companies, eq(companies.id, companyJobSources.companyId))
        .where(eq(companyJobSources.status, "failing"))
        .orderBy(asc(companyJobSources.id))
        .limit(JOB_FRESHNESS_SOURCE_READ_LIMIT);
      return rows.map(row => ({ ...row, lastFetchedAt: toDate(row.lastFetchedAt) }));
    },
    async readLastState() {
      const db = await requireDb();
      const [row] = await db.select({ metadata: operationalActivityLogs.metadata, createdAt: operationalActivityLogs.createdAt })
        .from(operationalActivityLogs)
        .where(eq(operationalActivityLogs.action, JOB_FRESHNESS_STATE_ACTION))
        .orderBy(desc(operationalActivityLogs.id)).limit(1);
      if (!row) return null;
      let raw: unknown;
      try { raw = JSON.parse(row.metadata ?? ""); } catch { return null; }
      const parsed = stateSchema.safeParse(raw);
      const at = toDate(row.createdAt);
      return parsed.success && at !== null ? { at, state: parsed.data } : null;
    },
    async recordState(state, now) {
      const db = await requireDb();
      const value = stateSchema.parse(state);
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: JOB_FRESHNESS_STATE_ACTION, outcome: "success",
        resourceType: "scheduled_job", resourceId: JOB_FRESHNESS_WATCHDOG_JOB,
        metadata: JSON.stringify(value), createdAt: activityTime(now),
      });
    },
    async listAlertedToday(dayStart, conditions) {
      if (conditions.length === 0) return new Set<JobFreshnessCondition>();
      const db = await requireDb();
      const rows = await db.select({ condition: operationalActivityLogs.resourceId })
        .from(operationalActivityLogs)
        .where(and(
          eq(operationalActivityLogs.action, JOB_FRESHNESS_ALERT_ACTION),
          eq(operationalActivityLogs.outcome, "success"),
          gte(operationalActivityLogs.createdAt, dayStart),
          inArray(operationalActivityLogs.resourceId, [...conditions]),
        ));
      const found = new Set<JobFreshnessCondition>();
      for (const row of rows) {
        const parsed = conditionSchema.safeParse(row.condition);
        if (parsed.success) found.add(parsed.data);
      }
      return found;
    },
    async recordAlert(condition, sent, now, note) {
      const db = await requireDb();
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: JOB_FRESHNESS_ALERT_ACTION, outcome: sent ? "success" : "failure",
        resourceType: "scheduled_job", resourceId: conditionSchema.parse(condition),
        metadata: JSON.stringify(note), createdAt: activityTime(now),
      });
    },
  };
}
