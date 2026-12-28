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
//
// JOBS-watchdog-retired (owner, 28 Dec 2026): a source whose board host is refused on the employer's own terms is
// RETIRED, not failing. Wipro and HCLTech were withdrawn on 28 Dec, their syncs are refused by design, and the
// watchdog paged about both on three consecutive "failed" syncs - a watchdog that cries about the things we chose to
// do is one nobody reads. A retired source never counts toward the failure threshold and never appears in a failure
// alert; it is named on one separate line at most. The inverse is the alert that matters: a refused source that is
// publishing rows again, or one whose refusal no longer covers it while its rows stay in the catalog, means a
// decision was reversed without withdrawing the rows or the guard has a hole, and that pages.
//
// JOBS-empty-admission (owner, 22 Dec 2026): a source can also be admitted, read, and publish nothing, which no
// alert covered - a zero-posting read is a success, so it is never "failing", and the page then serves an empty
// company with nothing to distinguish it from one whose wiring never worked. A third condition alerts on a
// verified source that has returned zero postings on JOB_FRESHNESS_EMPTY_SYNCS consecutive hourly checks and has
// never written a single catalog row.
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogJobs, companies, companyJobSources, operationalActivityLogs } from "../drizzle/schema";
import { JOB_CATALOG_ENABLED } from "../shared/jobCatalog";
import { getDb } from "./db";
import { sendAdminAlertEmail } from "./errorAlerting";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";
import { isPerOrgCatalogProvider } from "./jobSources/cadence";
import { refusedSourceHost } from "./jobSources/sourceAdmission";

export const JOB_FRESHNESS_WATCHDOG_JOB = "jobs-freshness-watchdog";
/** The newest open catalog job may be at most this old before the catalog counts as stale. */
export const JOB_FRESHNESS_STALE_MS = 3 * 60 * 60_000;
/** Consecutive hourly checks seeing a source failing before it alerts. */
export const JOB_FRESHNESS_FAILED_SYNCS = 3;
/**
 * Consecutive hourly checks seeing a verified source return zero postings with no catalog row ever written before
 * it alerts. Three, the same streak the failing condition uses, because the sync and this job both run hourly: three
 * checks are three real reads, and that is longer than the sync's 50-minute refresh plus one missed or throttled
 * sweep, so a single skipped run cannot raise it. A source that has published before is not counted: its board
 * closing its roles is the employer's quiet week, not a wiring fault, and its old rows are already closed by the sync.
 */
export const JOB_FRESHNESS_EMPTY_SYNCS = 3;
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

export const JOB_FRESHNESS_CONDITIONS = ["stale_catalog", "failing_sources", "empty_sources", "retired_rows"] as const;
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

/** A verified source that has returned zero postings and has never written a catalog row. */
export type EmptyJobSource = {
  id: number;
  companyId: number;
  companyName: string | null;
  provider: string;
  boardToken: string;
  lastCount: number | null;
  lastFetchedAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date | null;
};
export type EmptyJobSourceWithStreak = EmptyJobSource & { emptySyncs: number };

/**
 * A source that still holds open catalog rows while the refusal is supposed to stop it publishing. `refused` is the
 * guard not holding; `withdrawn` is a refusal that stopped covering the host - a decision reversed in the code while
 * the rows stayed in the catalog.
 */
export type RetiredSourceWithRows = {
  id: number; companyId: number; companyName: string | null; provider: string; boardToken: string; openRows: number;
  reason: "refused" | "withdrawn";
};

/** Source id (string) → consecutive failed syncs seen so far, and → consecutive empty checks seen so far. */
export type WatchdogStreakState = { failing: Record<string, number>; empty?: Record<string, number>;
  /** Per-org sources only: the last read each empty streak was counted on, so a sweep that did not read cannot count. */
  emptyReadAt?: Record<string, string>;
  /** Source id (string) → board token, for every source refused on its host's terms at the last check. */
  retired?: Record<string, string> };
export type WatchdogStateRecord = { at: Date; state: WatchdogStreakState };
export type JobFreshnessAlertNote =
  | { newestPostedAt: string | null }
  | { sources: ReadonlyArray<{ id: number; provider: string; boardToken: string; failedSyncs: number; lastFetchedAt: string | null }> }
  | { emptySources: ReadonlyArray<{ id: number; provider: string; boardToken: string; emptySyncs: number; lastCount: number | null; lastFetchedAt: string | null; verifiedAt: string | null }> }
  | { retiredRows: ReadonlyArray<{ id: number; provider: string; boardToken: string; openRows: number; reason: "refused" | "withdrawn" }> };

export type JobFreshnessWatchdogStore = {
  /** The newest open catalog job's board posting time (publishedAt), or null when there is none. */
  newestOpenJobPostedAt(): Promise<Date | null>;
  listFailingSources(): Promise<FailingJobSource[]>;
  /**
   * Verified sources that have returned zero postings and have never written a catalog row. Optional so a harness
   * written before this condition still satisfies the type; a store that cannot answer reports none.
   */
  listEmptySources?(): Promise<EmptyJobSource[]>;
  /**
   * Sources that still hold open catalog rows, with how many. Optional so a harness written before the retired-source
   * condition still satisfies the type; a store that cannot answer reports none.
   */
  listSourcesWithOpenRows?(): Promise<Array<Omit<RetiredSourceWithRows, "reason">>>;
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
  // Optional: state rows written before the empty-source condition carry no `empty` key and must still parse.
  empty: z.record(z.string().regex(/^\d+$/), z.number().int().min(1).max(1_000_000)).optional(),
  // Optional: state rows written before the per-org cadence carry no `emptyReadAt` key and must still parse.
  emptyReadAt: z.record(z.string().regex(/^\d+$/), z.string()).optional(),
  // Optional: state rows written before the retired-source condition carry no `retired` key and must still parse.
  retired: z.record(z.string().regex(/^\d+$/), z.string()).optional(),
});

/** The UTC day [start, end) a moment falls in; computed in JS, never from the database clock. */
export function utcDayStart(nowMs: number): Date {
  const start = new Date(nowMs);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

/** Advances each failing source's streak from the previous check: +1 while consecutive, else 1. */
export function nextFailingStreaks(previous: WatchdogStateRecord | null, sources: readonly FailingJobSource[], nowMs: number, maxGapMs: number = JOB_FRESHNESS_STREAK_MAX_GAP_MS): Record<string, number> {
  return advanceStreaks(previous?.state.failing, previous, sources.map(source => source.id), nowMs, maxGapMs);
}

/** Advances each verified-but-empty source's streak on the same rules as the failing streak. */
export function nextEmptyStreaks(previous: WatchdogStateRecord | null, sources: readonly EmptyJobSource[], nowMs: number, maxGapMs: number = JOB_FRESHNESS_STREAK_MAX_GAP_MS): Record<string, number> {
  // JOBS-per-org-cadence: a per-org board is read every six hours, not hourly, so its streak counts READS. Counting
  // its hourly checks would alert "verified source that has never published a job" three hours after one real read,
  // which is worse than no alert: it teaches us to ignore the watchdog. A cycle whose read did not move neither
  // advances nor forgives it, and a cycle whose read did move counts as consecutive whatever the gap. Every hourly
  // source keeps the rule above unchanged, so this narrows one board's behaviour rather than loosening the alert.
  const readCounted = sources.filter(source => isPerOrgCatalogProvider(source.provider) && source.lastFetchedAt !== null);
  const readIds = new Set(readCounted.map(source => source.id));
  const checkCounted = sources.filter(source => !readIds.has(source.id));
  const next = advanceStreaks(previous?.state.empty, previous, checkCounted.map(source => source.id), nowMs, maxGapMs);
  const marks = previous?.state.emptyReadAt ?? {};
  for (const source of readCounted) {
    const key = String(source.id);
    const prior = previous?.state.empty?.[key];
    if (readMoved(source, marks[key])) {
      next[key] = typeof prior === "number" && prior > 0 ? Math.min(prior + 1, 1_000_000) : 1;
    } else if (typeof prior === "number" && prior > 0) {
      next[key] = Math.min(prior, 1_000_000);
    }
  }
  return next;
}

/** True when a per-org source's last read is newer than the read its empty streak was last counted on. */
function readMoved(source: EmptyJobSource, markedAt: string | undefined): boolean {
  const readAt = source.lastFetchedAt?.getTime();
  if (readAt === undefined) return false;
  if (markedAt === undefined) return true;
  const marked = Date.parse(markedAt);
  return !Number.isFinite(marked) || readAt > marked;
}

/**
 * The read mark each per-org empty source's next check compares against: the read this cycle was counted on, or the
 * one it is still waiting for. Only per-org sources carry one; hourly sources keep their check-based streak.
 */
export function nextEmptyReadMarks(previous: WatchdogStateRecord | null, sources: readonly EmptyJobSource[]): Record<string, string> {
  const marks: Record<string, string> = {};
  const prior = previous?.state.emptyReadAt ?? {};
  for (const source of sources) {
    if (!isPerOrgCatalogProvider(source.provider) || source.lastFetchedAt === null) continue;
    const key = String(source.id);
    const kept = readMoved(source, prior[key]) ? source.lastFetchedAt.toISOString() : prior[key];
    if (kept !== undefined) marks[key] = kept;
  }
  return marks;
}

/**
 * The one streak rule both conditions use: a retry inside the same hourly cycle keeps the count, a consecutive cycle
 * advances it, a gap longer than two hours starts again at 1, and a source that left the list drops out.
 */
function advanceStreaks(
  held: Record<string, number> | undefined,
  previous: WatchdogStateRecord | null,
  ids: readonly number[],
  nowMs: number,
  maxGapMs: number,
): Record<string, number> {
  const gap = previous === null ? Number.POSITIVE_INFINITY : nowMs - previous.at.getTime();
  const sameCycle = previous !== null && gap >= 0 && gap < JOB_FRESHNESS_MIN_STEP_MS;
  const consecutive = previous !== null && gap >= JOB_FRESHNESS_MIN_STEP_MS && gap <= maxGapMs;
  const prior = previous !== null && (sameCycle || consecutive) ? held ?? {} : {};
  const next: Record<string, number> = {};
  for (const id of ids) {
    const key = String(id);
    const priorCount = prior[key];
    if (typeof priorCount === "number" && Number.isSafeInteger(priorCount) && priorCount > 0) {
      // A retry inside the same cycle keeps the count; a consecutive cycle advances it.
      next[key] = sameCycle ? Math.min(priorCount, 1_000_000) : consecutive ? Math.min(priorCount + 1, 1_000_000) : 1;
    } else {
      next[key] = 1;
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
  /** Verified sources that have never published; empty when the store cannot answer or there are none. */
  empty?: readonly EmptyJobSourceWithStreak[];
  /** The newest successful source read, when the store can answer; null or absent prints "unknown". */
  lastSuccessfulSyncAt?: Date | null;
  /** Sources refused on their host's terms at this check: named on one line, never counted as failing. */
  retired?: readonly { id: number; companyName: string | null; provider: string; boardToken: string }[];
  /** Retired sources that are publishing rows anyway. Empty when the guard is doing its job. */
  retiredRows?: readonly RetiredSourceWithRows[];
}): { subject: string; text: string } {
  const { conditions, newestPostedAt, nowMs, failing } = input;
  const broken = failing.filter(source => source.failedSyncs >= JOB_FRESHNESS_FAILED_SYNCS);
  const empty = (input.empty ?? []).filter(source => source.emptySyncs >= JOB_FRESHNESS_EMPTY_SYNCS);
  const parts: string[] = [];
  if (conditions.includes("stale_catalog")) parts.push("catalog stale");
  if (conditions.includes("failing_sources")) parts.push(`${broken.length} source${broken.length === 1 ? "" : "s"} failing`);
  if (conditions.includes("empty_sources")) parts.push(`${empty.length} source${empty.length === 1 ? "" : "s"} verified and empty`);
  if (conditions.includes("retired_rows")) parts.push(`${(input.retiredRows ?? []).length} retired source${(input.retiredRows ?? []).length === 1 ? "" : "s"} publishing rows`);
  const subject = `skipwait.me jobs freshness watchdog · ${parts.join(", ")}`;
  const lines: string[] = ["The hourly jobs freshness watchdog found a problem.", ""];
  // Which condition fired, in words, so a posting-age alert is never read as a broken pipeline (19 Dec 2026: a
  // 3.9-hour posting age on a quiet Saturday evening looked like a stalled ingestion until the sources were read).
  const fired = [
    ...(conditions.includes("stale_catalog") ? ["catalog freshness: no board has posted in over 3 hours"] : []),
    ...(conditions.includes("failing_sources") ? [`${broken.length} source${broken.length === 1 ? "" : "s"} failing 3 syncs in a row`] : []),
    ...(conditions.includes("empty_sources") ? [`${empty.length} verified source${empty.length === 1 ? "" : "s"} that has never published a job`] : []),
    ...(conditions.includes("retired_rows") ? [`${(input.retiredRows ?? []).length} source(s) we chose not to read are publishing rows`] : []),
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
    const retired = input.retired ?? [];
    if (retired.length > 0) {
      // JOBS-watchdog-retired: the count above is honest without paging about our own decision. These are refused on
      // the employer's terms, so their failed syncs are the refusal working, not a broken board.
      const names = retired.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES).map(source => `${source.companyName?.trim() || `company #${source.id}`} (${source.provider} ${source.boardToken})`);
      lines.push(`Not counted above: ${retired.length} source${retired.length === 1 ? "" : "s"} refused on the employer's terms - ${names.join(", ")}.`);
    }
    lines.push("Check those boards and the hourly job-catalog-sync run.", "");
  }
  if (conditions.includes("empty_sources")) {
    lines.push(`Sources verified and never publishing (zero postings on ${JOB_FRESHNESS_EMPTY_SYNCS} consecutive hourly checks, no job row ever written):`);
    for (const source of empty.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES)) {
      const name = source.companyName?.trim() || `company #${source.companyId}`;
      const admitted = source.verifiedAt ?? source.createdAt;
      const lastRead = source.lastFetchedAt === null ? "never read" : `last read ${source.lastFetchedAt.toISOString()}`;
      lines.push(`- ${name} (${source.provider} ${source.boardToken}, source #${source.id}): admitted ${admitted === null ? "at an unknown time" : admitted.toISOString()}, ${lastRead}, board count ${source.lastCount ?? "never recorded"}; ${source.emptySyncs} consecutive empty checks`);
    }
    const more = empty.length - Math.min(empty.length, JOB_FRESHNESS_ALERT_SOURCE_LINES);
    if (more > 0) lines.push(`...and ${more} more verified-empty source(s) not shown.`);
    lines.push("Read one of those boards by hand: if it lists roles, our reader is not parsing them and the company page is empty for a wiring reason; if it lists none, the employer is quiet and the source should be left unverified or removed rather than served as wired.", "");
  }
  if (conditions.includes("retired_rows")) {
    const publishing = input.retiredRows ?? [];
    lines.push("Sources we chose not to read that are publishing rows anyway:");
    for (const source of publishing.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES)) {
      const name = source.companyName?.trim() || `company #${source.companyId}`;
      const why = source.reason === "refused"
        ? "its host is refused and these rows are still open"
        : "the refusal no longer covers its host and the rows were never withdrawn";
      lines.push(`- ${name} (${source.provider} ${source.boardToken}, source #${source.id}): ${source.openRows} open row(s); ${why}`);
    }
    const more = publishing.length - Math.min(publishing.length, JOB_FRESHNESS_ALERT_SOURCE_LINES);
    if (more > 0) lines.push(`...and ${more} more retired source(s) with rows not shown.`);
    lines.push("Either a decision was reversed without withdrawing the rows, or the refusal guard has a hole. Check server/jobSources/sourceAdmission.ts against the open rows in the catalog.", "");
  }
  lines.push(`Checked at ${new Date(nowMs).toISOString()}. One alert per condition per UTC day.`);
  return { subject, text: `${lines.join("\n").trimEnd()}\n` };
}

/** One hourly run: record streaks, alert on a stale catalog, a source failing 3 checks in a row, or a verified source that never publishes. */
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
      const [newestPostedAt, allSources, previous, lastSuccessfulSyncAt, allEmptySources, sourcesWithRows] = await Promise.all([
        store.newestOpenJobPostedAt(),
        store.listFailingSources(),
        store.readLastState(),
        store.latestSourceSyncAt ? store.latestSourceSyncAt() : Promise.resolve(null),
        store.listEmptySources ? store.listEmptySources() : Promise.resolve([] as EmptyJobSource[]),
        store.listSourcesWithOpenRows ? store.listSourcesWithOpenRows() : Promise.resolve([]),
      ]);
      // JOBS-watchdog-retired: a source refused on its host's terms is retired. Its syncs are refused by design, so it
      // is kept out of every streak and every count, and named on one line of an alert only if something else fires.
      const isRetired = (boardToken: string) => refusedSourceHost(boardToken) !== null;
      const sources = allSources.filter(source => !isRetired(source.boardToken));
      const retiredFailing = allSources.filter(source => isRetired(source.boardToken));
      const emptySources = allEmptySources.filter(source => !isRetired(source.boardToken));
      const retiredEmpty = allEmptySources.filter(source => isRetired(source.boardToken));
      // The inverse, which is the alert that matters: rows that should not be published are still in the catalog.
      const retiredRows: RetiredSourceWithRows[] = [
        ...sourcesWithRows.filter(row => isRetired(row.boardToken)).map(row => ({ ...row, reason: "refused" as const })),
        ...sourcesWithRows.filter(row => !isRetired(row.boardToken) && previous?.state.retired?.[String(row.id)] !== undefined)
          .map(row => ({ ...row, reason: "withdrawn" as const })),
      ];
      const retiredSeen: Record<string, string> = {};
      for (const source of [...allSources, ...allEmptySources, ...sourcesWithRows]) {
        if (isRetired(source.boardToken)) retiredSeen[String(source.id)] = source.boardToken;
      }
      const streaks = nextFailingStreaks(previous, sources, nowMs);
      const failing = sources.map(source => ({ ...source, failedSyncs: streaks[String(source.id)] ?? 1 }));
      const broken = failing.filter(source => source.failedSyncs >= JOB_FRESHNESS_FAILED_SYNCS);
      const emptyStreaks = nextEmptyStreaks(previous, emptySources, nowMs);
      const emptyReadMarks = nextEmptyReadMarks(previous, emptySources);
      // A per-org source whose read has not moved since its last count is on 0 reads, not 1 check: it cannot reach
      // the threshold without three real reads.
      const emptySyncsOf = (source: EmptyJobSource) => emptyStreaks[String(source.id)]
        ?? (isPerOrgCatalogProvider(source.provider) && source.lastFetchedAt !== null ? 0 : 1);
      const empty = emptySources.map(source => ({ ...source, emptySyncs: emptySyncsOf(source) }));
      const neverPublished = empty.filter(source => source.emptySyncs >= JOB_FRESHNESS_EMPTY_SYNCS);
      const stale = newestPostedAt === null || nowMs - newestPostedAt.getTime() > JOB_FRESHNESS_STALE_MS;
      const triggered: JobFreshnessCondition[] = [];
      if (stale) triggered.push("stale_catalog");
      if (broken.length > 0) triggered.push("failing_sources");
      if (neverPublished.length > 0) triggered.push("empty_sources");
      if (retiredRows.length > 0) triggered.push("retired_rows");

      let failed = 0;
      let firstError: unknown;
      if (triggered.length > 0) {
        const alreadyAlerted = await store.listAlertedToday(utcDayStart(nowMs), triggered);
        const due = triggered.filter(condition => !alreadyAlerted.has(condition));
        if (due.length > 0) {
          const message = formatJobFreshnessAlert({
          lastSuccessfulSyncAt, conditions: due, newestPostedAt, nowMs, failing, empty,
          retired: [...retiredFailing, ...retiredEmpty], retiredRows });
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
              : condition === "retired_rows"
                ? {
                  retiredRows: retiredRows.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES).map(row => ({
                    id: row.id, provider: row.provider, boardToken: row.boardToken, openRows: row.openRows, reason: row.reason,
                  })),
                }
                : condition === "empty_sources"
                ? {
                  emptySources: neverPublished.slice(0, JOB_FRESHNESS_ALERT_SOURCE_LINES).map(source => ({
                    id: source.id, provider: source.provider, boardToken: source.boardToken, emptySyncs: source.emptySyncs,
                    lastCount: source.lastCount, lastFetchedAt: source.lastFetchedAt === null ? null : source.lastFetchedAt.toISOString(),
                    verifiedAt: source.verifiedAt === null ? null : source.verifiedAt.toISOString(),
                  })),
                }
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
      // The empty map is written only when it holds a streak, so a state row keeps the shape it had before this
      // condition existed whenever nothing is verified-and-empty.
      await store.recordState({ failing: streaks, ...(Object.keys(emptyStreaks).length > 0 ? { empty: emptyStreaks } : {}),
        ...(Object.keys(emptyReadMarks).length > 0 ? { emptyReadAt: emptyReadMarks } : {}),
        // Written whenever anything is retired: a refusal that stops covering a host is recognised on the next check
        // by finding the source here, so the map has to outlive the run that first saw it.
        ...(Object.keys(retiredSeen).length > 0 ? { retired: retiredSeen } : {}) }, now);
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
    async listEmptySources() {
      const db = await requireDb();
      // Never written a row: no catalogJobs row carries this source id. The count is the last read's answer, so a
      // source the sync has not read yet (lastCount null) is included too - either way nothing was published.
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId, companyName: companies.name,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        lastCount: companyJobSources.lastCount, lastFetchedAt: companyJobSources.lastFetchedAt,
        verifiedAt: companyJobSources.verifiedAt, createdAt: companyJobSources.createdAt,
      }).from(companyJobSources)
        .leftJoin(companies, eq(companies.id, companyJobSources.companyId))
        .where(and(
          eq(companyJobSources.status, "verified"),
          or(eq(companyJobSources.lastCount, 0), isNull(companyJobSources.lastCount)),
          sql`NOT EXISTS (SELECT 1 FROM ${catalogJobs} WHERE ${catalogJobs.sourceId} = ${companyJobSources.id})`,
        ))
        .orderBy(asc(companyJobSources.id))
        .limit(JOB_FRESHNESS_SOURCE_READ_LIMIT);
      return rows.map(row => ({
        ...row,
        lastFetchedAt: toDate(row.lastFetchedAt),
        verifiedAt: toDate(row.verifiedAt),
        createdAt: toDate(row.createdAt),
      }));
    },
    async listSourcesWithOpenRows() {
      const db = await requireDb();
      // JOBS-watchdog-retired: one read of the sources that still hold open rows. The refusal list is code, not data,
      // so the classification happens in the run; this answers only what is in the catalog.
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId, companyName: companies.name,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        openRows: sql<number>`COUNT(${catalogJobs.id})`,
      }).from(companyJobSources)
        .innerJoin(catalogJobs, and(eq(catalogJobs.sourceId, companyJobSources.id), isNull(catalogJobs.closedAt)))
        .leftJoin(companies, eq(companies.id, companyJobSources.companyId))
        .groupBy(companyJobSources.id, companyJobSources.companyId, companies.name, companyJobSources.provider, companyJobSources.boardToken)
        .orderBy(asc(companyJobSources.id))
        .limit(JOB_FRESHNESS_SOURCE_READ_LIMIT);
      return rows.map(row => ({ ...row, openRows: Number(row.openRows) }));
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
