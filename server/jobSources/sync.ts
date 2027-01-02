// Catalog refresh (D-174-job-catalog, packet section 5.5). Upserts a
// successful full fetch on (sourceId, externalId): a job missing from it gets
// closedAt. A failed fetch changes no job and marks a verified source
// failing; an unverified source stays unverified (a 404 board never reads as
// "0 jobs"). While JOB_CATALOG_ENABLED is false the job does nothing (D-097).
//
// SEARCH-jobs-index (D-432 (3), D-452 (8)) adds verified boards every day, and every proven board is re-read
// hourly so a closed job leaves search on the next read. The job runs hourly and reads boards that are due
// (never fetched, or last fetched 50 minutes ago; a failing board 20 hours after its failure), oldest first,
// within its budget, so boards left over are read first in the next run. JOBS-sync-busy-first (D-614): a board
// that gained a job in the last 48 hours is read before other due boards, and a board with jobs but none new in
// 14 days waits 3 hours between reads, so fresher busy boards cost the hosts no extra reads. The board's evidence URL
// travels with it, so a Lever board on jobs.eu.lever.co is read from the EU API.
//
// JOBS-catalog-sync-scale (D-503 (5)): boards of different providers are read side by side, one lane a
// provider, so no host is ever asked twice at once (D-452 (4)); requests to one host keep a short gap and
// Lever keeps its one-second crawl delay. A read is published while the lane's next read is in flight, at most
// three publications at a time. A 429 ends that provider's reads for the run, and so do two refusals (403) in
// a row; neither marks a board failing. A read that fails for a passing reason (network, 5xx, a damaged
// body) keeps the board's last good list for a day before the source is marked failing: one timeout must not
// take a company's jobs out of search for 20 hours.
//
// The store operations are injectable so the refresh semantics are testable
// without a database; the transaction boundary lives in catalogSyncStore.ts.

import { clampCatalogLocations, JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { catalogJobLevel } from "../../shared/jobLevel";
import { classifyJobFunction } from "../../shared/jobFunctionClassifier";
import { computeJobDedupeKey } from "../../shared/jobDedupe";
import { isPlaceholderLocation } from "../jobPlaces";
import { captureServerError } from "../sentry";
import type { JobRunContext, JobRunOutput } from "../scheduledJobRunner";
import { fetchJobBoard, type CatalogEmploymentType, type CatalogSalaryPeriod, type FetchJobBoardResult, type NormalizedCatalogJob } from "./greenhouse";
import { admissionProbeDue, noteAdmissionProbeSuccess, refusalClassFor } from "./sourceAdmission";
import { createDrizzleCatalogSyncStore, JOB_CATALOG_SYNC_BUDGET_MS, QUIET_SOURCE_RETIRE_MS } from "./catalogSyncStore";
import { fitCatalogFields, fitsCatalogIdentity } from "./catalogText";
import { robotsCrawlDelayMs } from "./careerRobots";
import { fetchGuardedText } from "./fetch";

export {
  createDrizzleCatalogSyncStore, dueOldestFirst, dueBusyFirst, statusAfterSuccessfulFetch, planCatalogDedupe,
  JOB_CATALOG_REFRESH_MS, JOB_CATALOG_FAILING_RETRY_MS, JOB_CATALOG_SYNC_BUDGET_MS,
  JOB_CATALOG_SYNC_BATCH, JOB_CATALOG_WRITE_CHUNK, JOB_CATALOG_CLOSE_CHUNK, SYNCABLE_SOURCE_STATUSES,
  NO_PASS, planCatalogPublication, type CatalogPublicationPlan, type StoredCatalogJob,
  type CatalogDuplicateRow, type CatalogDedupePlan,
} from "./catalogSyncStore";

/** A read that fails for a passing reason keeps the board's last good list this long before the source is marked failing. */
export const JOB_CATALOG_FAILING_GRACE_MS = 24 * 60 * 60_000;
/** The least time between two requests one run sends to the same provider. */
export const JOB_CATALOG_HOST_GAP_MS = 250;
/**
 * JOBS-crawl-delay: the floor above is our own number, and it is not the only one that applies. A
 * host that states a crawl-delay in robots.txt has said how often it is willing to be asked, and one lane is one
 * provider, so the lane is paced at the slower of the two. Measured 2 Jan 2027: api.lever.co answers
 * `User-agent: * / Allow: / / Crawl-delay: 1` (38 bytes) and this sync was sending it four requests a second, because
 * nothing on this path read robots at all while careerRobots.ts:40 already treated a stated delay as binding for
 * careers pages. That is not a rate-limit optimisation: it is doing what the provider asked.
 *
 * Only the API lanes have one host to ask. A per-org lane (careers_page) spans one host per employer, so it keeps the
 * floor and each read checks its own host's robots through the career reader. A host whose robots cannot be read keeps
 * the floor: api.ashbyhq.com answers 401 to /robots.txt, which is the absence of a stated rule, not a rule in our
 * favour, and it is recorded here so the next reader does not mistake it for a limit we chose.
 */
export const CATALOG_LANE_ROBOTS_HOST: Readonly<Record<string, string>> = {
  lever: "api.lever.co",
  ashby: "api.ashbyhq.com",
  greenhouse: "boards-api.greenhouse.io",
  workable: "apply.workable.com",
  rippling: "ats.rippling.com",
};
/** The largest robots.txt a lane's delay read will take; the same cap the careers reader uses. */
export const CATALOG_ROBOTS_MAX_BYTES = 512 * 1024;
/** The pace one lane runs at: never faster than our floor, never faster than the host's stated delay. */
export function catalogLaneGapMs(floorMs: number, statedDelayMs: number | null): number {
  return Math.max(floorMs, statedDelayMs ?? 0);
}
/** Publications (database transactions) one run holds open at a time; the pool keeps the rest for visitors. */
export const JOB_CATALOG_SYNC_WRITERS = 3;
/** The most pages one board may read in a single sweep, whatever its share of the pot works out to. */
export const JOB_CATALOG_MAX_SHARED_PAGES = 20;

/**
 * DEAD-reprobe (owner, 30 Dec 2026): a dead row is not swept, but it is not forgotten either. A board can come back,
 * and a dead mark can be wrong: on 30 Dec seven of eleven dead rows still answered, one of them with three live jobs,
 * and because `dead` is excluded from SYNCABLE_SOURCE_STATUSES nothing would ever have read them again. Each dead row
 * is re-probed one week after its last probe. A board that answers returns to `verified` and the next sweep publishes
 * its postings; a board that is gone again keeps the dead mark, advances the not-found streak and waits another week.
 * This does not weaken "dead is final for sweeping": the weekly probe is one read per dead row per week, not a pass.
 */
export const JOB_CATALOG_DEAD_REPROBE_AFTER_MS = 7 * 24 * 60 * 60_000;
/**
 * Dead rows probed in one run. The weekly clock keeps the queue at one read per dead row per week - 11 dead rows is 11
 * reads a week against roughly 147,000 board reads the hourly sweep makes - and this cap only stops a large backlog
 * from landing on a single run. Oldest probe first, so a backlog drains in order.
 */
export const JOB_CATALOG_DEAD_REPROBE_PER_RUN = 5;

export type CatalogSourceRow = {
  id: number;
  companyId: number;
  provider: string;
  boardToken: string;
  status: "verified" | "unverified" | "failing" | "dead";
  /** The board page that proved the source; names the Lever region (jobs.eu.lever.co). */
  evidenceUrl?: string | null;
  lastFetchedAt?: Date | null;
  etag?: string | null;
  /**
   * JOBS-refusal-record (31 Dec 2026): attempt metadata, not board state. `lastAttemptAt` is when the sweep last asked
   * this board whatever the answer was, and `consecutiveRefusals` counts throttles and refusals in a row, reset by any
   * read that publishes. Optional because a harness written before the columns still satisfies the type; the store
   * reads them off the locked row.
   */
  lastAttemptAt?: Date | null;
  consecutiveRefusals?: number;
  /**
   * JOBS-full-read (owner, 25 Dec 2026): this board has postings whose last full read is older than the window, or has
   * never had one. The sweep then reads it without the conditional request, so the board answers with its real listing
   * and the full-read stamp is written. Without this a stable board answers 304 for ever, never writes the stamp, and
   * its pages would carry no validThrough for ever; it also bounds how long a 304 that lies can keep a posting alive.
   */
  fullReadDue?: boolean;
  lastCount?: number | null;
  /** JOBS-not-found-streak: consecutive not-found reads this row has answered; absent reads as 0. */
  consecutiveNotFound?: number;
};

export type CatalogJobUpsert = {
  companyId: number;
  sourceId: number;
  externalId: string;
  title: string;
  rawLocation: string | null;
  locations: string[];
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
  department: string | null;
  jobFunction: string | null;
  level: number;
  applyUrl: string;
  snippet: string;
  publishedAt: string | null;
  /** JOBS-search-scale (0155): the reader's structured fields, null when the reader has none, and the dedupe key. */
  employmentType: CatalogEmploymentType | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: CatalogSalaryPeriod | null;
  dedupeKey: string | null;
};

export type CatalogFetchPublication =
  | { notModified: true }
  | { notModified: false; jobs: CatalogJobUpsert[]; etag: string | null; whole?: boolean; passComplete?: boolean | BoardPassEnd };

export type CatalogFetchOutcome =
  | { applied: true; closed: number; count: number }
  | { applied: false; closed: 0; count: 0 };

export type CatalogSyncStore = {
  /** Due boards: never fetched, then busy, then the rest, oldest first inside each; quiet boards every 3 hours (D-614). */
  loadSources(now?: Date): Promise<CatalogSourceRow[]>;
  /**
   * JOBS-per-org-cadence: the per-org boards this sweep left out because their six-hour interval had not come round.
   * Optional so a harness written before the cadence still satisfies the type; a store that cannot answer holds none.
   */
  heldForCadence?(now?: Date): Promise<CatalogCadenceHeld[]>;
  /** Lock and compare the pre-fetch source, then publish the complete response atomically. */
  applyFetch(expected: CatalogSourceRow, publication: CatalogFetchPublication, now: Date): Promise<CatalogFetchOutcome>;
  /** A late failed read must not degrade a newer publication or changed source. */
  markFetchFailed(source: CatalogSourceRow, now?: Date, failure?: string, boardGone?: boolean): Promise<void>;
  /**
   * OPS-source-failure-record: a read we could not use, where the row's status must not change. A throttle or a
   * refusal is the host's answer to us, not the board's state, so the row records what was said and keeps its status.
   * Optional so a harness written before this still satisfies the type.
   */
  noteFetchFailure?(source: CatalogSourceRow, failure: string, now?: Date): Promise<void>;
  /**
   * BUG-7814: a verified board whose read failed for a passing reason inside the grace day keeps its last good list,
   * and this records only that the sweep asked and what it was told - never the status, lastFetchedAt, lastCount, etag
   * or either streak. job-source-visibility reads a row's last attempt from updatedAt on the premise that every
   * failure writes it; without this note a board tried every hour looked untouched for the whole grace day.
   * Optional so a harness written before this still satisfies the type.
   */
  notePassingFailure?(source: CatalogSourceRow, failure: string, now?: Date): Promise<void>;
  /**
   * JOBS-full-read: whether this board holds an open posting whose last full read is missing or older than the window,
   * so its read has to be unconditional. The sweep answers this for every board it loads; a read outside the sweep (a
   * company page's re-read, an admin read) asks here, so a board cannot be dated only when the hourly window happens
   * to reach it. Optional so a harness written before this still satisfies the type; a store that cannot answer reads
   * conditionally, exactly as every reader did before the stamp existed.
   */
  needsFullRead?(sourceId: number, now?: Date): Promise<boolean>;
  /**
   * JOBS-quiet-source: close the postings of boards nobody has read for two full passes. Optional so a harness written
   * before this still satisfies the type; a store that cannot answer retires nothing and the sweep still reads.
   */
  retireQuietSources?(now?: Date): Promise<{ sources: number; postings: number; retired: CatalogQuietSource[] }>;
  /**
   * DEAD-reprobe: dead rows whose last probe is older than the weekly clock, oldest probe first. Optional so a harness
   * written before this still satisfies the type; a store that cannot answer probes nothing and the sweep is unchanged.
   */
  listDeadDue?(now: Date, limit: number): Promise<CatalogSourceRow[]>;
  /**
   * DEAD-reprobe: record one probe of a dead row. `alive` means the board answered this time, so the row returns to
   * `verified` and the next sweep reads it normally; anything else keeps the dead mark and restarts the week. Only a
   * row that is still dead is written, so a person reviving it mid-probe always wins.
   */
  reprobeDead?(expected: CatalogSourceRow, now: Date, probe: { alive: boolean; failure?: string }): Promise<void>;
};

/** A board a sweep closed postings for because nothing had read it (JOBS-quiet-source). */
export type CatalogQuietSource = { provider: string; boardToken: string; lastFetchedAt: Date | null; postings: number };

/** A per-org board a sweep deliberately did not read, with the read it is waiting on (cadence.ts). */
export type CatalogCadenceHeld = { provider: string; boardToken: string; lastFetchedAt: Date; nextDueAt: Date };

/**
 * The one place a provider row becomes a catalog row, for every adapter. P0-catalog-field-clamp (JOBS-engine §3.5):
 * the title, location and department are fitted to their columns here, so one long field can no longer make MySQL
 * refuse the board. The places, work mode, level and function were read from the provider's full text before the cut.
 */
export function toUpsert(source: CatalogSourceRow, job: NormalizedCatalogJob): CatalogJobUpsert {
  const level = catalogJobLevel(job);
  const fitted = fitCatalogFields(job);
  // "LOCATION", "TBD": a board's placeholder is no place to filter by (FIRSTVISIT-location-facets).
  // D-761: the places are capped to the public contract maximum, so one oversized row cannot fail a results page.
  const locations = clampCatalogLocations(job.locations.filter(location => !isPlaceholderLocation(location)));
  return {
    companyId: source.companyId,
    sourceId: source.id,
    externalId: job.externalId,
    title: fitted.title,
    rawLocation: fitted.rawLocation,
    locations,
    workMode: job.workMode,
    department: fitted.department,
    jobFunction: classifyJobFunction(`${job.title} ${job.department ?? ""}`),
    level,
    applyUrl: job.applyUrl,
    snippet: job.snippet,
    publishedAt: job.publishedAt,
    employmentType: job.employmentType ?? null,
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryCurrency: job.salaryCurrency ?? null,
    salaryPeriod: job.salaryPeriod ?? null,
    dedupeKey: computeJobDedupeKey({
      companyId: source.companyId, title: fitted.title, locations, rawLocation: fitted.rawLocation, applyUrl: job.applyUrl,
    }),
  };
}

type FailedBoardRead = Extract<FetchJobBoardResult, { ok: false }>;
export type CatalogFailureKind = "throttled" | "refused" | "passing" | "lasting";

/**
 * What a failed read says about the board. `throttled` (429) and `refused` (403) are the host's answer to us,
 * not the board's state, so nothing is written (D-452 (4)). `passing` (network, timeout, 5xx, a body that is
 * cut short or not the board's shape) may clear by itself. Everything else is `lasting`: the board is gone or
 * cannot be read as asked.
 */
/**
 * JOBS-refusal-record (31 Dec 2026): how many distinct hosts must refuse us in a row before a provider lane stops.
 *
 * A refusal is one board's HTTP answer, so it is host-scoped - for a per-org provider like radancy, two boards refusing
 * is two employers' own sites refusing, and stopping there starves every employer behind them. But a lane that never
 * stops, against a provider that is turning us away, spends its whole four-minute budget sending refused requests as
 * fast as it can, every hour, indefinitely: a 429 is the provider asking us to slow down, and answering it with hundreds
 * more requests is how a soft block becomes a hard ban, which is the one failure we cannot fix in code.
 *
 * Three distinct hosts is the chosen heuristic for "the provider is turning us away" rather than "three employers
 * decided independently". It is a judgement, not a measurement, and it is a constant so the next person can argue with
 * it in one place. The streak is per run and resets on any board that answers.
 */
export const JOB_CATALOG_REFUSAL_BREAK_HOSTS = 3;

export function catalogFailureKind(result: FailedBoardRead): CatalogFailureKind {
  const status = "status" in result ? result.status : undefined;
  if (result.reason === "http_error") {
    if (status === 429) return "throttled";
    if (status === 403) return "refused";
    // The raw career readers report a failed feed without an HTTP status; like a 5xx it may clear by itself.
    return status === undefined || status >= 500 || status === 408 || status === 425 ? "passing" : "lasting";
  }
  // A per-sweep page budget stop is temporary by construction: the next sweep has a fresh budget.
  return result.reason === "network_error" || result.reason === "invalid_json" || result.reason === "invalid_payload" || result.reason === "budget_exhausted" ? "passing" : "lasting";
}

/**
 * JOBS-not-found-streak (29 Dec 2026): whether a failed read says the board itself is gone, rather than that the host
 * had a bad hour. Only 404 and 410 from the provider's own API count. A throttle (429), a refusal (403), a 5xx, a
 * timeout and a body that is not the board's shape are all conditions that may clear, and they never close anything.
 */
export function boardGone(result: FailedBoardRead): boolean {
  return "status" in result && (result.status === 404 || result.status === 410);
}

/** OPS-source-failure-record: the sentence a failed read leaves on its row. Truncated to the column (500). */
/**
 * JOBS-refusal-record: the host a board is read from, so a throttle can back off that host alone. The evidence URL is
 * the host the reader asks (a Workday token is a host plus a site, a careers page is its own host); a board without one
 * falls back to the leading host in its token. Only used to group boards within one run.
 */
export function hostOfBoard(source: { boardToken?: string | null; evidenceUrl?: string | null }): string {
  const evidence = typeof source.evidenceUrl === "string" ? source.evidenceUrl : "";
  try {
    const host = new URL(evidence).hostname;
    if (host) return host.toLowerCase();
  } catch { /* not a URL: fall through to the token */ }
  const token = typeof source.boardToken === "string" ? source.boardToken : "";
  return token.split("/")[0].toLowerCase();
}

export function describeCatalogFailure(kind: CatalogFailureKind, result: FailedBoardRead): string {
  const status = "status" in result && typeof result.status === "number" ? ` (status ${result.status})` : "";
  const detail = "detail" in result && typeof result.detail === "string" && result.detail.trim() ? ` - ${result.detail.trim()}` : "";
  return `${kind}: ${result.reason}${status}${detail}`.slice(0, 500);
}

import { isPerOrgCatalogProvider } from "./cadence";
import { boardCursorOffset } from "./boardCursor";
import type { BoardPassEnd } from "./boardCursor";

export { boardCursorOffset, boardEndedAtCap, boardPassOf, boardReadWholeEver, formatBoardPass, isPartialBoardCursor } from "./boardCursor";

export type CatalogBoardRead = { expected: CatalogSourceRow; result: FetchJobBoardResult;
  /** How long the board's HTTP read and normalization actually took, when the reader measured it (D-1127). */
  durationMs?: number };
/** `skipped`: postings left out of a published board because their id or link is longer than its column. */
export type CatalogSyncOutcome = { ok: boolean; closed: number; count: number; held?: Extract<CatalogFailureKind, "throttled" | "refused">; skipped?: number };

/**
 * JOBS-empty-vs-total (owner, 30 Dec 2026): a read that parsed no rows while the board itself reports postings has not
 * found an empty board, it has failed to read one. Returns the failure detail in that case, otherwise null.
 */
export function emptyReadAgainstTotalFailure(result: FetchJobBoardResult): string | null {
  if (!result.ok || result.notModified || result.jobs.length !== 0 || (result.total ?? 0) <= 0) return null;
  return `the board reports ${result.total} postings and this read parsed none, so the empty list is not published`;
}

/** One board's HTTP read and normalization, before any store transaction. The snapshot is copied first, so a caller's later change cannot alter it. */
/** A board's read is never given less than this share of a lane's pot, however many boards the lane holds. */
export const JOB_CATALOG_MIN_BOARD_MS = 20_000;

/**
 * JOBS-sync-fair-share (owner, 3 Jan 2027): the pages one board may read so that it cannot eat a lane's whole pot.
 *
 * A lane reads its boards in order and stops when the sweep's four-minute budget is spent, so a single slow board in
 * front of the queue decides whether the boards behind it are read at all. Measured 3 Jan 2027: three Workday tenants
 * had gone 24, 43 and 48 hours unread while their lane read the same handful of boards every hour. The share is the
 * time left divided by the boards still to read, and the page budget is that share at the lane's own pace (the crawl
 * delay the host states, or one second when it states none), floored at one page and capped at the reader's ceiling.
 * A board that is cut short keeps its cursor, so the next read resumes the pass rather than restarting it.
 */
export function pagesForShare(shareMs: number, paceMs: number, ceiling: number): number {
  const pace = Number.isFinite(paceMs) && paceMs > 0 ? paceMs : 1_000;
  const pages = Math.floor(Math.max(0, shareMs) / pace);
  return Math.max(1, Math.min(Math.max(1, ceiling), pages || 1));
}

/** The time one board may take: the pot left, divided by the boards still to read, floored at the minimum share. */
export function boardShareMs(budgetMs: number, elapsedMs: number, boardsLeft: number): number {
  const left = Math.max(0, budgetMs - Math.max(0, elapsedMs));
  return Math.max(JOB_CATALOG_MIN_BOARD_MS, left / Math.max(1, boardsLeft));
}

export async function readOneSource(
  source: CatalogSourceRow,
  fetchImpl?: NonNullable<Parameters<typeof fetchJobBoard>[1]>["fetchImpl"],
  opts: { pageBudget?: number } = {},
): Promise<CatalogBoardRead> {
  const expected = { ...source };
  if (source.lastFetchedAt) expected.lastFetchedAt = new Date(source.lastFetchedAt);
  // D-1127 (owner, 24 Dec 2026): the sync records how long a read actually took, so a per-org board's cost is a
  // measured number in the run rather than an assumption about how fast a host answers.
  const startedAt = Date.now();
  // JOBS-full-read: a board due a full read is asked without its validator, so the host answers with its listing
  // rather than a 304 that proves nothing about dating a posting. The tag stays on the snapshot, deliberately: the
  // store locks the row it read against this snapshot, and dropping the tag here made every forced read of a board
  // that stores one fail that comparison and publish nothing at all (measured 25 Dec 2026, 22:00 sweep: the boards
  // that answered 304 were exactly the ones whose forced read was thrown away).
  // JOBS-full-read-pass-cursor (D-1801): on Workday the stored tag is our own pass state (`cursor:<offset>@pass:<iso>`),
  // not an HTTP validator, so a forced read keeps a cursor in flight to resume the pass where it stopped instead of
  // restarting at 0. Every real validator is still omitted on a forced read, so the host answers with its listing.
  const forcedEtag = boardCursorOffset(expected.etag) !== null ? expected.etag : undefined;
  // JOBS-admission-reprobe (owner, 3 Jan 2027): a refused host used to be parked for good, because the refusal is
  // answered before any request and nothing ever asked the host again. A challenge refusal is due one probe once the
  // interval has passed; a robots or page_count refusal is never probed. The probe is one read, and its outcome is what
  // admits the host - never the flag on its own.
  const probeAdmission = admissionProbeDue({
    refusal: refusalClassFor(expected.provider, expected.boardToken),
    // The clock runs from the last attempt, whatever its answer was, and falls back to the last read on a row written
    // before that column existed - so a refused host is asked once an interval, not once per sweep.
    lastAttemptAt: expected.lastAttemptAt ? new Date(expected.lastAttemptAt) : expected.lastFetchedAt ? new Date(expected.lastFetchedAt) : null,
  }, new Date());
  const result = await fetchJobBoard({
    provider: expected.provider, boardToken: expected.boardToken, evidenceUrl: expected.evidenceUrl ?? undefined,
    etag: source.fullReadDue ? forcedEtag : expected.etag,
  }, { fetchImpl, probeAdmission, ...(opts.pageBudget === undefined ? {} : { pageBudget: opts.pageBudget }) });
  // A probe that came back with postings admits the host for the rest of the process; a probe that did not leaves the
  // gate exactly as it was, so the next sweep reads nothing until the interval passes again.
  if (probeAdmission && result.ok && !result.notModified && result.jobs.length > 0) {
    noteAdmissionProbeSuccess(expected.provider, expected.boardToken);
  }
  return { expected, result, durationMs: Date.now() - startedAt };
}

/** Publishes one read through the store: the full list or the 304 on success, the failure rule otherwise. */
export async function publishOneRead(read: CatalogBoardRead, store: CatalogSyncStore, now: Date): Promise<CatalogSyncOutcome> {
  const { expected } = read;
  // JOBS-empty-vs-total (owner, 30 Dec 2026): a read that parsed no rows while the board itself reports postings has not
  // found an empty board, it has failed to read one. Published as a whole read it would close every posting the board
  // had (planCatalogPublication closes everything a whole read does not return) and leave the row looking verified.
  // Radancy's first page is where this bit: one page that parsed to zero emptied Intuit's catalogue.
  const emptyFailure = emptyReadAgainstTotalFailure(read.result);
  const result = emptyFailure !== null
    ? { ok: false as const, reason: "invalid_payload" as const, detail: emptyFailure }
    : read.result;
  if (!result.ok) {
    const kind = catalogFailureKind(result);
    const failure = describeCatalogFailure(kind, result);
    if (kind === "throttled" || kind === "refused") {
      // OPS-source-failure-record: the row says why it was not read, without claiming the board is broken. A store
      // error here is recorded and swallowed - throwing out of a failure path would stop the sweep, not the row.
      if (store.noteFetchFailure) {
        try { await store.noteFetchFailure(expected, failure, now); }
        catch (error) { captureServerError(error, { lane: "job-catalog-failure-record", sourceId: expected.id }); }
      }
      return { ok: false, closed: 0, count: 0, held: kind };
    }
    const lastGood = expected.lastFetchedAt?.getTime();
    const keepsLastGoodList = kind === "passing" && expected.status === "verified" && lastGood !== undefined
      && now.getTime() - lastGood < JOB_CATALOG_FAILING_GRACE_MS;
    if (!keepsLastGoodList) await store.markFetchFailed(expected, now, failure, boardGone(result));
    else if (store.notePassingFailure) {
      // BUG-7814: the list is kept, and the attempt is still written down, so the row says "asked, and this is what came
      // back" instead of reading like a board nobody looked at. A store error is recorded and swallowed, like the
      // refusal note above: a failure path that throws would stop the sweep, not the row.
      try { await store.notePassingFailure(expected, failure, now); }
      catch (error) { captureServerError(error, { lane: "job-catalog-failure-record", sourceId: expected.id }); }
    }
    return { ok: false, closed: 0, count: 0 };
  }
  // P0-catalog-field-clamp: an id or a link is never cut. A posting whose id or link is over its column is left
  // out, so MySQL does not refuse the whole board for it, and the rest of the board publishes.
  const storable = result.notModified ? [] : result.jobs.filter(fitsCatalogIdentity);
  const skipped = result.notModified ? 0 : result.jobs.length - storable.length;
  const publication: CatalogFetchPublication = result.notModified
    ? { notModified: true }
    // `whole` is stated only when it is false: a reader that read the board to its end says nothing, so a publication
    // keeps the shape every other reader already produced. A cursor in the etag means part-read even when the reader
    // does not say so itself.
    : {
      notModified: false,
      jobs: storable.map(job => toUpsert(expected, job)),
      etag: result.etag,
      ...(result.whole ?? boardCursorOffset(result.etag) === null ? {} : { whole: false }),
      // The value is carried, not flattened: a cap end (`"cap"`) must reach the store as a cap, because it is the one
      // end that may not close a posting nor mark the board read in full.
      ...(result.passComplete ? { passComplete: result.passComplete } : {}),
    };
  const outcome = await store.applyFetch(expected, publication, now);
  // Superseded responses persisted nothing, including their downloaded count.
  return { ok: outcome.applied, closed: outcome.closed, count: outcome.count, ...(outcome.applied && skipped > 0 ? { skipped } : {}) };
}

export async function syncOneSource(
  source: CatalogSourceRow,
  store: CatalogSyncStore,
  now: Date,
  fetchImpl?: NonNullable<Parameters<typeof fetchJobBoard>[1]>["fetchImpl"]
): Promise<CatalogSyncOutcome> {
  // HTTP and normalization happen before opening the store transaction. JOBS-full-read: a board with no full-read
  // stamp is read in full here too, or the page a seeker opens keeps a sighting with no date behind it while the
  // board reads as freshly synced - the state the sweep's forcing was added to end, reachable only through the sweep
  // until this read asked the same question.
  const fullReadDue = source.fullReadDue || (store.needsFullRead ? await store.needsFullRead(source.id, now).catch(() => false) : false);
  return publishOneRead(await readOneSource(fullReadDue ? { ...source, fullReadDue } : source, fetchImpl), store, now);
}

/** The lane a board is read in: one per provider, so one host (and both Lever regions, which share a crawl delay) is never asked twice at once. */
export function catalogSourceLane(source: Pick<CatalogSourceRow, "provider">): string {
  return source.provider;
}

/** Starts at most `limit` tasks at a time; `start` returns once the task has begun. Tasks must not reject. */
function createWriters(limit: number) {
  const running = new Set<Promise<void>>();
  return {
    async start(task: () => Promise<void>): Promise<void> {
      while (running.size >= limit) await Promise.race(running);
      const run: Promise<void> = task().finally(() => running.delete(run));
      running.add(run);
    },
    async idle(): Promise<void> { await Promise.all(running); },
  };
}

export function createJobCatalogSync(
  store?: CatalogSyncStore,
  enabled: () => boolean = () => JOB_CATALOG_ENABLED,
  deps: {
    budgetMs?: number; clock?: () => number; gapMs?: number; writers?: number;
    sleep?: (ms: number) => Promise<void>;
    /** JOBS-sync-fair-share: the lane hands each board the page budget its share of the pot allows. */
    read?: (source: CatalogSourceRow, pageBudget?: number) => Promise<CatalogBoardRead>;
    /** JOBS-crawl-delay: the delay a host states for us in milliseconds, or null when it states none. */
    crawlDelayMs?: (host: string) => Promise<number | null>;
  } = {}
) {
  const budgetMs = deps.budgetMs ?? JOB_CATALOG_SYNC_BUDGET_MS;
  const clock = deps.clock ?? Date.now;
  const gapMs = deps.gapMs ?? JOB_CATALOG_HOST_GAP_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const read = deps.read ?? ((source: CatalogSourceRow, pageBudget?: number) => readOneSource(source, undefined, { pageBudget }));
  // JOBS-crawl-delay: a caller that supplies its own reader is not reading a live host, so the default robots read
  // (a live https://<host>/robots.txt fetch) is skipped and the lane keeps the floor. Without this, every injected
  // reader (tests, fixtures, offline reads) leaked live network calls into each lane before its first board and
  // staggered lanes meant to run side by side. A caller that reaches the real hosts uses the default reader or
  // passes crawlDelayMs (the seam e2e/catalog-sync-scale.e2e.ts uses).
  const crawlDelayMs = deps.crawlDelayMs ?? (deps.read ? async () => null : async (host: string) => {
    const result = await fetchGuardedText(`https://${host}/robots.txt`, { allowedHost: host, maxBytes: CATALOG_ROBOTS_MAX_BYTES });
    return result.ok ? robotsCrawlDelayMs(result.text) : null;
  });
  // JOBS-crawl-delay: one robots read per lane host per run, not one per board. A failed read is cached as "no stated
  // delay" so a host that will not answer robots.txt is asked once, not once per board behind it.
  const laneDelay = new Map<string, number | null>();
  const statedDelayFor = async (provider: string): Promise<number | null> => {
    const host = CATALOG_LANE_ROBOTS_HOST[provider];
    if (!host) return null;
    if (!laneDelay.has(host)) laneDelay.set(host, await crawlDelayMs(host).catch(() => null));
    return laneDelay.get(host) ?? null;
  };
  return async (context: JobRunContext): Promise<JobRunOutput> => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "flag_off" };
    const resolved = store ?? (await createDrizzleCatalogSyncStore());
    const now = new Date(context.nowMs);
    const sources = await resolved.loadSources(now);
    // JOBS-per-org-cadence: a per-org board runs on a six-hour interval, so most sweeps leave it out. Read that list
    // here, before any board is read, and report it as a note: the run must say plainly that it did not look, or a
    // seeker-facing "verified" starts to mean "we never checked this time". A store that cannot answer fails nothing.
    const held = resolved.heldForCadence
      ? await resolved.heldForCadence(now).catch((error) => {
        captureServerError(error, { lane: "job-catalog-cadence" });
        return [] as CatalogCadenceHeld[];
      })
      : [];
    const cadenceNotes = held.length === 0 ? [] : [
      `per-org cadence: ${held.length} board${held.length === 1 ? "" : "s"} not read this sweep (`
      + `${held.slice(0, 5).map(board => `${board.provider} ${board.boardToken}, last read ${board.lastFetchedAt.toISOString()}, due ${board.nextDueAt.toISOString()}`).join("; ")}`
      + `${held.length > 5 ? `; ${held.length - 5} more` : ""})`,
    ];
    const readNotes: string[] = [];
    // JOBS-quiet-source: before any board is read, close the postings of boards nobody has read for two full passes.
    // The read below can reopen anything that comes back, so this runs first and never races a publication. A store
    // that cannot answer fails nothing: a sweep still reads boards even when the quiet pass is unavailable.
    const quiet = resolved.retireQuietSources
      ? await resolved.retireQuietSources(now).catch((error) => {
        captureServerError(error, { lane: "job-catalog-quiet-source" });
        return null;
      })
      : null;
    if (quiet && quiet.postings > 0) {
      readNotes.push(`quiet boards: ${quiet.sources} board${quiet.sources === 1 ? "" : "s"} unread for over ${Math.round(QUIET_SOURCE_RETIRE_MS / 3_600_000)}h, `
        + `${quiet.postings} posting${quiet.postings === 1 ? "" : "s"} closed (`
        + `${quiet.retired.slice(0, 5).map(board => `${board.provider} ${board.boardToken}, last read ${board.lastFetchedAt instanceof Date ? board.lastFetchedAt.toISOString() : "never"}, ${board.postings}`).join("; ")}`
        + `${quiet.retired.length > 5 ? `; ${quiet.retired.length - 5} more` : ""})`);
    }
    const started = clock();
    // DEAD-reprobe: before any board is read, re-probe the dead rows whose week is up. One unconditional read each, the
    // same reader the sweep uses, so a board that answers is evidence and not a guess. The count goes in the notes: a
    // weekly probe is cheap, and it is not free, so the run says how many it spent.
    const probesDue = resolved.listDeadDue && resolved.reprobeDead
      ? await resolved.listDeadDue(now, JOB_CATALOG_DEAD_REPROBE_PER_RUN).catch((error) => {
        captureServerError(error, { lane: "job-catalog-dead-reprobe" });
        return [] as CatalogSourceRow[];
      })
      : [];
    let probesAlive = 0;
    let probesGone = 0;
    for (const source of probesDue) {
      if (clock() - started >= budgetMs) break;
      let probe: CatalogBoardRead;
      try {
        // No validator: a probe has to see the board, not a 304 that proves nothing about whether it exists.
        probe = await read({ ...source, fullReadDue: true });
      } catch (error) {
        // A probe that throws is a probe that learned nothing: the row stays dead and the week restarts.
        probesGone += 1;
        await resolved.reprobeDead?.(source, now, { alive: false, failure: `threw: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500) })
          .catch(storeError => captureServerError(storeError, { lane: "job-catalog-dead-reprobe", sourceId: source.id }));
        continue;
      }
      if (probe.result.ok) {
        probesAlive += 1;
        await resolved.reprobeDead?.(source, now, { alive: true })
          .catch(storeError => captureServerError(storeError, { lane: "job-catalog-dead-reprobe", sourceId: source.id }));
        continue;
      }
      probesGone += 1;
      await resolved.reprobeDead?.(source, now, { alive: false, failure: describeCatalogFailure(catalogFailureKind(probe.result), probe.result) })
        .catch(storeError => captureServerError(storeError, { lane: "job-catalog-dead-reprobe", sourceId: source.id }));
    }
    if (probesDue.length > 0) {
      readNotes.push(`dead re-probe: ${probesDue.length} due, ${probesAlive} answered and returned to verified, ${probesGone} still gone (`
        + `${probesDue.slice(0, 5).map(board => `${board.provider} ${board.boardToken}`).join("; ")}`
        + `${probesDue.length > 5 ? `; ${probesDue.length - 5} more` : ""})`);
    }
    let processed = 0;
    let failed = 0;
    let attempted = 0;
    // JOBS-refusal-record: boards this run did not read at all - a throttled host's remaining boards, and everything
    // behind a lane that stopped on a provider refusal. Reported in the run's notes so a sweep that leaves work says so.
    let unread = 0;
    let stoppedLane: string | undefined;
    const throttledHosts = new Set<string>();
    // Hosts in a lane that refused us. Reset by any board that answers, so it counts refusals in a row across hosts.
    const refusedHosts = new Set<string>();
    // Postings a published board had to leave out (an id or a link over its column): item failures, never the verdict.
    let leftOut = 0;
    // OPS-run-record-honest: what the store actually did with each read, counted for the run's publish: note.
    let boardsPublished = 0;
    let boardsUnchanged = 0;
    let boardsSuperseded = 0;
    let postingsClosed = 0;
    let firstError: unknown;
    const fail = (error: unknown, source: CatalogSourceRow) => {
      failed += 1;
      firstError ??= error;
      captureServerError(error, { lane: "job-catalog-sync", sourceId: source.id, provider: source.provider });
      // OPS-source-failure-record: a read that threw leaves the same trace as one that answered badly. A row that
      // could not be written is captured and does not stop the sweep.
      if (resolved.noteFetchFailure) {
        const message = `threw: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
        void resolved.noteFetchFailure(source, message, now).catch((storeError) => captureServerError(storeError, { lane: "job-catalog-failure-record", sourceId: source.id }));
      }
    };
    // Due order (busy first, then oldest first, D-614) is kept inside each lane.
    const lanes = new Map<string, CatalogSourceRow[]>();
    for (const source of sources) {
      const lane = catalogSourceLane(source);
      const queue = lanes.get(lane);
      if (queue) queue.push(source); else lanes.set(lane, [source]);
    }
    const writers = createWriters(Math.max(1, deps.writers ?? JOB_CATALOG_SYNC_WRITERS));
    const runLane = async (queue: CatalogSourceRow[]) => {
      let refusals = 0;
      let lastRequestAt: number | undefined;
      let stoppedAt: CatalogSourceRow | undefined;
      // JOBS-crawl-delay: the lane's own pace, read from the host's robots before its first board is asked for.
      const laneGapMs = catalogLaneGapMs(gapMs, await statedDelayFor(queue[0]?.provider ?? ""));
      for (let index = 0; index < queue.length; index += 1) {
        const source = queue[index]!;
        // Boards left over are still due, busy first, in the next hourly run.
        // Boards left over are still due in the next hourly run, and JOBS-sync-starvation puts any board that has
        // waited six hours ahead of the busy ones then, so a lane that runs out of pot cannot starve its tail.
        if (clock() - started >= budgetMs) break;
        // JOBS-sync-fair-share: this board's share of what is left, and the pages that fit inside it, so one slow
        // board cannot spend the pot the boards behind it are waiting on.
        const shareMs = boardShareMs(budgetMs, clock() - started, queue.length - index);
        const pageBudget = pagesForShare(shareMs, laneGapMs, JOB_CATALOG_MAX_SHARED_PAGES);
        if (laneGapMs > 0 && lastRequestAt !== undefined) {
          const wait = laneGapMs - (Date.now() - lastRequestAt);
          if (wait > 0) await sleep(wait);
        }
        // JOBS-refusal-record: a host that throttled us is not asked again in this run; its boards stay due.
        if (throttledHosts.has(hostOfBoard(source))) { unread += 1; continue; }
        lastRequestAt = Date.now();
        attempted += 1;
        let board: CatalogBoardRead;
        try {
          // JOBS-full-read is carried on the source itself: readOneSource sends no validator for a due board and keeps
          // the stored tag on the snapshot the publication is locked against.
          board = await read(source, pageBudget);
        } catch (error) {
          fail(error, source);
          continue;
        }
        processed += 1;
        // A per-org board is the one read whose cost matters to the sweep's four-minute pot, so its wall clock goes
        // in the run's notes: a number to check the cadence against, not a guess.
        if (isPerOrgCatalogProvider(source.provider)) {
          readNotes.push(`per-org read: ${source.provider} ${source.boardToken} took ${((board.durationMs ?? 0) / 1000).toFixed(1)} s`);
        }
        // The failed result is captured once, so the same narrowed value is used for its kind and its description
        // rather than passing the union where a failed read is expected.
        const failedRead = board.result.ok ? undefined : board.result;
        const kind = failedRead ? catalogFailureKind(failedRead) : undefined;
        if (kind === "throttled" || kind === "refused") {
          // JOBS-refusal-record (31 Dec 2026): the host's answer to us is not the board's state, so the row keeps its
          // status, lastCount and lastFetchedAt - but the attempt is recorded. Before this, a refused board was left
          // byte-identical to a healthy one: Intuit's radancy board sat verified, lastFailure null and timestamps frozen
          // for 21h48m while 753 other boards were written, and nothing anywhere said "we tried and were turned away".
          failed += 1;
          refusals += 1;
          if (resolved.noteFetchFailure) {
            try { await resolved.noteFetchFailure(source, describeCatalogFailure(kind, failedRead!), now); }
            catch (error) { captureServerError(error, { lane: "job-catalog-failure-record", sourceId: source.id }); }
          }
          // JOBS-refusal-record: both kinds are one board's HTTP answer, so both are host-scoped. A throttle and a 403
          // from an employer's own site say nothing about the next employer in the same provider lane, and stopping on
          // either is the defect this patch exists to fix - radancy is per-org, so two of its boards refusing us is two
          // employers' sites refusing, not radancy turning us away. Back off that host and carry on.
          throttledHosts.add(hostOfBoard(source));
          refusedHosts.add(hostOfBoard(source));
          // The one genuine provider-wide signal is refusals from several different hosts in a row: an auth wall or a
          // revoked key answers the same way for every board behind it, whatever host they sit on. Three distinct hosts
          // is that signal, and only then does the lane stop - saying where, and how many boards it left.
          if (refusedHosts.size >= JOB_CATALOG_REFUSAL_BREAK_HOSTS) {
            stoppedAt = source;
            stoppedLane = `${source.provider} ${source.boardToken} after ${refusedHosts.size} hosts refused`;
            unread += Math.max(0, queue.length - queue.indexOf(source) - 1);
            break;
          }
          continue;
        }
        refusals = 0;
        refusedHosts.clear();
        // Published while this lane's next read is in flight.
        await writers.start(async () => {
          try {
            const outcome = await publishOneRead(board, resolved, now);
            const publishable = board.result.ok && emptyReadAgainstTotalFailure(board.result) === null;
            if (outcome.ok) {
              if (board.result.ok && board.result.notModified) boardsUnchanged += 1;
              else boardsPublished += 1;
            } else if (publishable) {
              // The read succeeded, but the source lock changed before applyFetch could write it: superseded, not a failed read.
              boardsSuperseded += 1;
            } else {
              failed += 1;
            }
            postingsClosed += outcome.closed;
            if (outcome.skipped) {
              leftOut += outcome.skipped;
              captureServerError(new Error(`job-catalog-sync left out ${outcome.skipped} posting(s): id or link longer than its catalogJobs column`), { lane: "job-catalog-sync", sourceId: source.id, provider: source.provider });
            }
          } catch (error) {
            fail(error, source);
          }
        });
      }
    };
    await Promise.all(Array.from(lanes.values(), runLane));
    await writers.idle();
    // OPS-run-record-honest: processed counts boards read; this line says what the store actually wrote so a sweep that
    // read hundreds of boards and published none can no longer read as healthy.
    if (processed > 0) {
      readNotes.push(`publish: ${processed} read, ${boardsPublished} published, ${boardsUnchanged} unchanged (304), ${boardsSuperseded} superseded, ${failed} failed, ${postingsClosed} closed`);
    }
    // JOBS-refusal-record: a run that did not read every due board says so, with the host it backed off and the board a
    // lane stopped at. Silence here is what let a refused board look healthy for a day.
    if (unread > 0) {
      readNotes.push(`unread boards: ${unread} due board${unread === 1 ? "" : "s"} not read`
        + `${throttledHosts.size > 0 ? ` (throttled hosts backed off: ${Array.from(throttledHosts).slice(0, 5).join(", ")})` : ""}`
        + `${stoppedLane ? ` (lane stopped at ${stoppedLane})` : ""}`
        + `${refusedHosts.size > 0 ? ` (refused hosts: ${Array.from(refusedHosts).slice(0, 5).join(", ")})` : ""}`);
    }
    // P0-catalog-sync-overdue (JOBS-engine §3.4): each board's failure is already kept on its own source row (the last
    // good list for a day, then failing; a 429/403 leaves the provider for the next run). Hundreds of boards are read
    // each hour since the jobs-index release, so one bad board must not fail the run: the run fails only when every
    // board it tried failed (nothing could be read, or every provider refused) or it throws (a store error).
    const cause = firstError === undefined ? {} : { firstError };
    const notes = cadenceNotes.length + readNotes.length > 0 ? { notes: [...cadenceNotes, ...readNotes] } : {};
    if (attempted > 0 && failed >= attempted) return { processed, failed, ...cause, ...notes };
    const itemFailures = failed + leftOut;
    return { processed, failed: 0, ...(itemFailures > 0 ? { itemFailures } : {}), ...cause, ...notes };
  };
}
