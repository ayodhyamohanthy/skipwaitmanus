// JOBS-source-visibility (owner, 31 Dec 2026): every monitor we had read the sweep's results, and
// SYNCABLE_SOURCE_STATUSES excludes `dead` and `unverified`. A row in either state is never read, so it produces no
// failure, no error line and no alert - "nothing to report" and "nothing is looking" were the same signal. Magic
// Patterns is the proof: seventeen consecutive failures, marked dead, and the next morning's alert reported a
// successful sync because the run succeeded while the source was never attempted. It was only caught by reading the
// board directly.
//
// This monitor answers the question the row needs rather than the one the sweep can answer: it enumerates every
// companyJobSources row by STATUS, independently of any read, and asks of each one when it was last attempted and
// when it is next due. Nothing here performs a read, so a row cannot hide by not being selected.
//
// Two distinctions the row exists for:
//   - a source that is legitimately empty is not a source nobody is looking at. A verified row whose last read
//     returned zero postings is counted as `empty`, never as a problem: the employer has no open roles, the board
//     said so, and the page says so. Eight employers are in that state today.
//   - `dead` and `unverified` are not "healthy by default". Each has its own clock below: a dead row is due a weekly
//     re-probe (and before that patch ships, the monitor still says so), and an unverified row is due a first read.
//     A row past its own clock is `overdue`, and the job fails rather than notes it.
import { companyJobSources } from "../../drizzle/schema";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { jobRuns } from "../../drizzle/schema";
import { getDb } from "../db";
import { captureServerError } from "../sentry";
import { JOB_CATALOG_PER_ORG_REFRESH_MS, isPerOrgCatalogProvider } from "./cadence";
import { refusedSourceHost } from "./sourceAdmission";
import { JOB_CATALOG_FAILING_RETRY_MS, JOB_SOURCE_NOT_FOUND_DEAD_AFTER, JOB_CATALOG_REFRESH_MS } from "./catalogSyncStore";
import type { JobRunContext, JobRunOutput } from "../scheduledJobRunner";

export const JOB_SOURCE_VISIBILITY_JOB = "job-source-visibility";
/**
 * A dead row is due a re-probe this long after its last attempt. The weekly re-probe is its own change; until that
 * ships nothing reads a dead row at all, and this clock is what turns that silence into a visible, failing state
 * instead of a quiet one. A row still inside its week is reported, a row past it fails the run.
 */
export const SOURCE_VISIBILITY_DEAD_REVIEW_MS = 7 * 24 * 60 * 60_000;
/** An unverified row is due its first read this long after it was created. */
export const SOURCE_VISIBILITY_FIRST_READ_MS = 7 * 24 * 60 * 60_000;
/** Slack on every clock, so a sweep that is one run late is not an alarm. */
export const SOURCE_VISIBILITY_GRACE_MS = 30 * 60_000;
/**
 * How long a verified source may go unread before this job calls it overdue. Deliberately not the sweep's nominal
 * 50-minute interval: the sweep has a four-minute budget and ~875 boards, so the interval it actually achieves is far
 * longer than the one it nominally aims at. Measured on 31 Dec 2026 at 05:00Z over the 746 verified sources that
 * carry a company page: p50 and p95 both 3.0 h, p99 5.0 h, and a single outlier at 21 h. A clock set to the nominal
 * interval would have flagged 747 of 774 sources and been muted within a day - the same "answers a narrower question"
 * failure this row exists to fix, one level down. Twelve hours is more than twice the measured p99, so it fires on a
 * source that has genuinely dropped out of the rotation rather than on one waiting its turn.
 */
export const SOURCE_VISIBILITY_VERIFIED_STALE_MS = 12 * 60 * 60_000;
/** Names one run prints before it counts the rest. */
export const SOURCE_VISIBILITY_MAX_NAMES = 25;
/**
 * JOBS-page-refresh-observability (owner, 31 Dec 2026): the job that records a page-open refresh. The refresh runs
 * fire-and-forget after the response has been sent, so a refresh the runtime drops leaves no trace anywhere - a
 * dropped refresh, a failed refresh and no refresh at all used to look identical. Every attempt is now a jobRuns row
 * claimed under this name, and a row still unfinished past its lease is the case that was invisible.
 */
export const JOB_CATALOG_PAGE_REFRESH_JOB = "job-catalog-page-refresh";
/** Dropped refreshes one run names before it counts the rest. */
export const SOURCE_VISIBILITY_MAX_DROPPED_REFRESHES = 50;

/** One page-open refresh that was claimed and never finished. */
export type DroppedPageRefresh = {
  windowKey: string;
  /** The source the refresh was for, or null when the key is not one of ours to read. */
  sourceId: number | null;
  startedAtMs: number;
  leaseExpiresAtMs: number;
  attempt: number;
};

/**
 * The source id out of a page-open refresh window key, shaped `source-<id>-<minuteOfEpoch>`. Null for anything else:
 * another job's window key must never be read as a source id, and a row this job cannot name is still reported.
 */
export function sourceIdFromRefreshWindow(windowKey: string): number | null {
  const match = /^source-(\d+)-(\d+)$/.exec(String(windowKey).trim());
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export type SourceVisibilityRow = {
  id: number;
  companyId: number;
  provider: string;
  boardToken: string;
  status: "verified" | "unverified" | "failing" | "dead";
  lastFetchedAt: Date | null;
  updatedAt: Date;
  lastCount: number | null;
  consecutiveNotFound: number | null;
};

export type SourceVisibilityEntry = {
  id: number;
  provider: string;
  boardToken: string;
  status: SourceVisibilityRow["status"];
  lastAttemptAtMs: number | null;
  nextProbeAtMs: number | null;
  /** True for a verified row whose last read returned no postings: empty on purpose, not unlooked-at. */
  empty: boolean;
  /** True for a source whose host is refused on the employer's own terms: retired by decision, never late. */
  retired: boolean;
  /**
   * SOURCE-CLOCK-served-from (owner, 1 Jan 2027): the company's other sources that are actually carrying postings.
   * A dead row on a company served from elsewhere is a stale row, not a coverage hole - four of the five dead rows
   * read on 1 Jan 2027 were exactly that, and the list they were printed in read as a coverage list.
   */
  servedBy: Array<{ provider: string; boardToken: string; count: number }>;
  /**
   * Carried from the row (SOURCE-CLOCK-served-from): the stored not-found streak, so the line can say how the row
   * died. Without it here the entry reads undefined and the 404 arm of the sentence can never fire, whatever the row
   * holds - which is what CI caught on the first run.
   */
  consecutiveNotFound: number | null;
  overdue: boolean;
};

export type SourceVisibilityReport = {
  total: number;
  byStatus: Record<SourceVisibilityRow["status"], number>;
  /** Verified rows whose last read said zero postings. Counted, never a problem. */
  empty: number;
  /** Rows inside their own clock. */
  scheduled: number;
  /** Sources refused on the employer's own terms: named, never counted late (JOBS-watchdog-retired, 28 Dec 2026). */
  retired: SourceVisibilityEntry[];
  /** Rows past their own clock: the run fails and names them. */
  overdue: SourceVisibilityEntry[];
  entries: SourceVisibilityEntry[];
};

const ms = (value: Date | null): number | null => {
  if (value === null) return null;
  const at = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(at) ? at : null;
};

/** The interval a status nominally aims at, printed in the report so a reader can see the intent. */
export function sourceCadenceMs(row: Pick<SourceVisibilityRow, "status" | "provider">): number {
  switch (row.status) {
    case "verified": return isPerOrgCatalogProvider(row.provider) ? JOB_CATALOG_PER_ORG_REFRESH_MS : JOB_CATALOG_REFRESH_MS;
    case "failing": return JOB_CATALOG_FAILING_RETRY_MS;
    case "dead": return SOURCE_VISIBILITY_DEAD_REVIEW_MS;
    case "unverified": return SOURCE_VISIBILITY_FIRST_READ_MS;
  }
}

/**
 * The age at which a row is genuinely late, which is not the same as its nominal interval for a verified source: see
 * SOURCE_VISIBILITY_VERIFIED_STALE_MS for the measurement. Every other status is judged on its own configured clock.
 */
export function sourceOverdueAfterMs(row: Pick<SourceVisibilityRow, "status" | "provider">): number {
  return row.status === "verified" ? SOURCE_VISIBILITY_VERIFIED_STALE_MS : sourceCadenceMs(row);
}

/**
 * Pure classifier: every row gets a last attempt and a next due time, and is overdue when the clock has passed. A
 * row's last attempt is the later of its last successful read and its own updatedAt, because every failure and every
 * probe writes updatedAt - so a board that is being tried and failing is not mistaken for one nobody touches.
 */
export function classifySourceVisibility(
  rows: readonly SourceVisibilityRow[],
  nowMs: number,
  graceMs: number = SOURCE_VISIBILITY_GRACE_MS,
): SourceVisibilityReport {
  const byStatus: Record<SourceVisibilityRow["status"], number> = { verified: 0, unverified: 0, failing: 0, dead: 0 };
  const entries: SourceVisibilityEntry[] = [];
  let empty = 0;
  // A source is "live" when it reads and carries at least one posting: that is what a company page is served from.
  const liveByCompany = new Map<number, Array<{ provider: string; boardToken: string; count: number }>>();
  for (const row of rows) {
    if (row.status !== "verified" || (row.lastCount ?? 0) <= 0) continue;
    const list = liveByCompany.get(row.companyId) ?? [];
    list.push({ provider: row.provider, boardToken: row.boardToken, count: row.lastCount ?? 0 });
    liveByCompany.set(row.companyId, list);
  }
  for (const row of rows) {
    byStatus[row.status] += 1;
    const fetched = ms(row.lastFetchedAt);
    const touched = ms(row.updatedAt);
    const lastAttemptAtMs = fetched === null ? touched : touched === null ? fetched : Math.max(fetched, touched);
    const nextProbeAtMs = lastAttemptAtMs === null ? null : lastAttemptAtMs + sourceOverdueAfterMs(row);
    const isEmpty = row.status === "verified" && (row.lastCount ?? 0) === 0;
    if (isEmpty) empty += 1;
    // JOBS-watchdog-retired (owner, 28 Dec 2026): a source refused on the employer's own terms is retired by
    // decision. It is never late and never a failure - a monitor that pages about the things we chose to do is one
    // nobody reads - but it is still named, so a retirement cannot become another silent row.
    const retired = refusedSourceHost(row.boardToken) !== null;
    const overdue = !retired && (nextProbeAtMs === null || nextProbeAtMs + graceMs < nowMs);
    entries.push({
      id: row.id, provider: row.provider, boardToken: row.boardToken, status: row.status,
      lastAttemptAtMs, nextProbeAtMs, empty: isEmpty, retired, overdue,
      servedBy: liveByCompany.get(row.companyId) ?? [],
      consecutiveNotFound: row.consecutiveNotFound,
    });
  }
  const overdue = entries.filter(entry => entry.overdue);
  const retired = entries.filter(entry => entry.retired);
  return { total: entries.length, byStatus, empty, retired, scheduled: entries.length - overdue.length - retired.length, overdue, entries };
}

/**
 * One line per named row: status, when it was last attempted, when it is next due.
 *
 * SOURCE-CLOCK-wording (owner, 1 Jan 2027): the sentence has to agree with the count. This used to call anything at or
 * past its due time "overdue", while the classifier that fails the run requires the grace to have passed as well - so
 * a read printed three rows as overdue beside a count of zero, and the printout is what a person acts on.
 */
export function describeSourceVisibility(entry: SourceVisibilityEntry, nowMs: number, graceMs: number = SOURCE_VISIBILITY_GRACE_MS): string {
  const when = (at: number | null) => at === null ? "never" : `${Math.round((nowMs - at) / 3_600_000)}h ago`;
  const due = (at: number | null) => at === null
    ? "no probe scheduled"
    : at + graceMs <= nowMs
      ? "overdue"
      : at <= nowMs
        ? `due, inside the ${Math.round(graceMs / 60_000)}-minute grace`
        : `due in ${Math.round((at - nowMs) / 3_600_000)}h`;
  // The row's own board is not "somewhere else": a live source is the place the company is served from, so it says
  // nothing, and only a row that is not itself carrying postings has to say who is.
  const others = entry.servedBy.filter(source => !(source.provider === entry.provider && source.boardToken === entry.boardToken));
  const served = others.length > 0
    ? ` - company served from ${others.map(source => `${source.provider} ${source.boardToken}, ${source.count} posting${source.count === 1 ? "" : "s"}`).join("; ")}`
    : entry.servedBy.length === 0
      ? " - company served from nowhere"
      : "";
  // A dead row was killed either by the not-found streak (the board answers 404: the company closed it) or by a
  // person (the board still answers: the company moved and left an empty one behind). Those are different facts and
  // a reader should not have to open the board to tell them apart.
  const cause = entry.status !== "dead"
    ? ""
    : (entry.consecutiveNotFound ?? 0) >= JOB_SOURCE_NOT_FOUND_DEAD_AFTER
      ? "; board answered 404, closed by the not-found streak"
      : "; board still answers, nothing on it";
  return `${entry.provider} ${entry.boardToken} (${entry.status}): last attempt ${when(entry.lastAttemptAtMs)}, ${due(entry.nextProbeAtMs)}${served}${cause}`;
}

export type SourceVisibilityDeps = {
  listRows?: () => Promise<SourceVisibilityRow[]>;
  /** JOBS-page-refresh-observability: the page-open refreshes claimed and left unfinished past their lease. */
  listDroppedRefreshes?: (nowMs: number) => Promise<DroppedPageRefresh[]>;
  now?: () => number;
};

/**
 * The job. It reads the source table, never the sweep's result, so a row cannot be invisible by not being selected.
 * It fails when any row is past its own clock, and it names every non-syncable row it sees on every run - dead and
 * unverified rows are printed even when they are inside their window, because the whole defect was that they were
 * not printed at all.
 */
export function createSourceVisibilityJob(deps: SourceVisibilityDeps = {}) {
  const nowFn = deps.now ?? (() => Date.now());
  const listRows = deps.listRows ?? (async (): Promise<SourceVisibilityRow[]> => {
    const db = await getDb();
    if (!db) throw new Error("database unavailable");
    const rows = await db.select({
      id: companyJobSources.id, companyId: companyJobSources.companyId,
      provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
      status: companyJobSources.status, lastFetchedAt: companyJobSources.lastFetchedAt,
      updatedAt: companyJobSources.updatedAt, lastCount: companyJobSources.lastCount,
      consecutiveNotFound: companyJobSources.consecutiveNotFound,
    }).from(companyJobSources);
    return rows as SourceVisibilityRow[];
  });
  const listDroppedRefreshes = deps.listDroppedRefreshes ?? (async (nowMs: number): Promise<DroppedPageRefresh[]> => {
    const db = await getDb();
    if (!db) throw new Error("database unavailable");
    const rows = await db.select({
      windowKey: jobRuns.windowKey, startedAt: jobRuns.startedAt,
      leaseExpiresAt: jobRuns.leaseExpiresAt, attempt: jobRuns.attempt,
    }).from(jobRuns).where(and(
      eq(jobRuns.jobName, JOB_CATALOG_PAGE_REFRESH_JOB),
      // Claimed and never finished. A refresh that completed is not this check's business whatever it said.
      isNull(jobRuns.finishedAt),
      lt(jobRuns.leaseExpiresAt, new Date(nowMs)),
    )).orderBy(asc(jobRuns.leaseExpiresAt)).limit(SOURCE_VISIBILITY_MAX_DROPPED_REFRESHES);
    return rows.map(row => ({
      windowKey: row.windowKey, sourceId: sourceIdFromRefreshWindow(row.windowKey),
      startedAtMs: ms(row.startedAt) ?? 0, leaseExpiresAtMs: ms(row.leaseExpiresAt) ?? 0,
      attempt: Number(row.attempt ?? 1),
    }));
  });

  return async (_context?: JobRunContext): Promise<JobRunOutput> => {
    if (!JOB_CATALOG_ENABLED) return { processed: 0, failed: 0, skipped: "flag_off" };
    const nowMs = nowFn();
    let rows: SourceVisibilityRow[];
    try {
      rows = await listRows();
    } catch (error) {
      captureServerError(error, { lane: "job-source-visibility" });
      return { processed: 0, failed: 1, firstError: error };
    }
    const report = classifySourceVisibility(rows, nowMs);
    // JOBS-page-refresh-observability: a refresh that was claimed and never finished is a fault, and it is the only
    // one of the three silent cases that can be seen. A store that cannot answer fails the run rather than reporting
    // "none", because "the query broke" and "nothing was dropped" must not look the same.
    let dropped: DroppedPageRefresh[];
    try {
      dropped = await listDroppedRefreshes(nowMs);
    } catch (error) {
      captureServerError(error, { lane: "job-source-visibility-refresh" });
      return { processed: report.total, failed: 1, firstError: error };
    }
    const notes: string[] = [
      `sources by status: verified ${report.byStatus.verified}, failing ${report.byStatus.failing}, dead ${report.byStatus.dead}, unverified ${report.byStatus.unverified} (${report.total} rows)`,
      `legitimately empty: ${report.empty} verified source${report.empty === 1 ? "" : "s"} whose last read returned no postings - not a problem`,
    ];
    if (report.retired.length > 0) {
      notes.push(`retired on the employer's terms, never late (${report.retired.length}): `
        + `${report.retired.slice(0, SOURCE_VISIBILITY_MAX_NAMES).map(entry => `${entry.provider} ${entry.boardToken}`).join("; ")}`);
    }
    const unreadable = report.entries.filter(entry => entry.status === "dead" || entry.status === "unverified");
    if (unreadable.length > 0) {
      notes.push(`not swept by design (${unreadable.length}): `
        + `${unreadable.slice(0, SOURCE_VISIBILITY_MAX_NAMES).map(entry => describeSourceVisibility(entry, nowMs)).join("; ")}`
        + `${unreadable.length > SOURCE_VISIBILITY_MAX_NAMES ? `; ${unreadable.length - SOURCE_VISIBILITY_MAX_NAMES} more` : ""}`);
    }
    if (report.overdue.length > 0) {
      notes.push(`overdue past their own clock (${report.overdue.length}): `
        + `${report.overdue.slice(0, SOURCE_VISIBILITY_MAX_NAMES).map(entry => describeSourceVisibility(entry, nowMs)).join("; ")}`
        + `${report.overdue.length > SOURCE_VISIBILITY_MAX_NAMES ? `; ${report.overdue.length - SOURCE_VISIBILITY_MAX_NAMES} more` : ""}`);
    }
    if (dropped.length > 0) {
      notes.push(`page-open refreshes claimed and never finished (${dropped.length}): `
        + `${dropped.slice(0, SOURCE_VISIBILITY_MAX_NAMES).map(entry => {
          const who = entry.sourceId === null ? `window ${entry.windowKey}` : `source ${entry.sourceId}`;
          const late = Math.max(0, Math.round((nowMs - entry.leaseExpiresAtMs) / 60_000));
          return `${who} claimed ${Math.round((nowMs - entry.startedAtMs) / 60_000)}m ago, ${late}m past its lease (attempt ${entry.attempt})`;
        }).join("; ")}`
        + `${dropped.length > SOURCE_VISIBILITY_MAX_NAMES ? `; ${dropped.length - SOURCE_VISIBILITY_MAX_NAMES} more` : ""}`);
    } else {
      notes.push("page-open refreshes: none claimed and left unfinished (a source nobody opened owes no refresh, so absence is not a fault)");
    }
    const failed = report.overdue.length + dropped.length;
    return {
      processed: report.total,
      failed,
      ...(failed > 0 ? { firstError: new Error(`job-source-visibility: ${report.overdue.length} source(s) past their own clock, ${dropped.length} page-open refresh(es) claimed and never finished`) } : {}),
      notes,
    };
  };
}
