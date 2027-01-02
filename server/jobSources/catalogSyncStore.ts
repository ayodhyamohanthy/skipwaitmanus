import { and, asc, count, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type Column, type SQL } from "drizzle-orm";
import { catalogJobs, companyDomains, companyJobSources } from "../../drizzle/schema";
import { clampCatalogLocations } from "../../shared/jobCatalog";
import { computeJobDedupeKey, isOwnBoardEvidence, preferredDuplicateSource } from "../../shared/jobDedupe";
// The jobs pool is reached lazily, for the same reason server/_core/seekerEmailCode.ts reaches its lookup that way: a
// module-level import of ../db puts the whole connection module into the graph of every test that touches this file.
import type { getJobDb } from "../db";
import { isPlaceholderLocation } from "../jobPlaces";
import { captureServerError } from "../sentry";
import { parseJobSourceEtag } from "./fetch";
import { isWorkModeOnlyLocation, parseGreenhouseLocation, type CatalogEmploymentType, type CatalogSalaryPeriod } from "./greenhouse";
import { seedJobSourcesIfMissing } from "./seed";
import { JOB_CATALOG_DEAD_REPROBE_AFTER_MS, JOB_CATALOG_DEAD_REPROBE_PER_RUN, type CatalogFetchOutcome, type CatalogJobUpsert, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

import { JOB_CATALOG_PER_ORG_PROVIDERS, JOB_CATALOG_PER_ORG_REFRESH_MS, isPerOrgCatalogProvider } from "./cadence";
import { ABSENCE_RETIRE_AFTER_MS } from "./absenceRetirement";
import { ABSENCE_RETIRE_AFTER_MS as FULL_READ_REFRESH_MS } from "../../shared/jobPostingValidity";

/** Every hourly run reads boards last fetched at least 50 minutes ago (D-452 (8)). */
export const JOB_CATALOG_REFRESH_MS = 50 * 60_000;
export { JOB_CATALOG_PER_ORG_REFRESH_MS, JOB_CATALOG_PER_ORG_PROVIDERS, isPerOrgCatalogProvider };
/** A broken board waits 20 hours after its failure before another attempt. */
export const JOB_CATALOG_FAILING_RETRY_MS = 20 * 60 * 60_000;
/**
 * A run starts no board after this long (JOBS-catalog-sync-scale, D-503). Four minutes, with one lane per
 * provider, re-reads about 1,500 unchanged Greenhouse or Ashby boards and 240 Lever boards (one a second) an hour.
 */
/**
 * The sweep's per-window pot, with a measured warning against raising it to fix a coverage number.
 *
 * 26 Dec 2026: a window that reaches only 10 to 14 of roughly 660 boards looks like a small pot, and it was read
 * that way for an hour. It was not. Measured on one 56-board method across four windows: 22:00 and 23:00 reached
 * 14 and 13 boards while every board's forced full read was being discarded by the snapshot comparison, so those
 * boards' lastFetchedAt never moved, the oldest-first queue handed the same head to the next window, and each
 * window spent its pot on the same boards. The 00:00 window, the first tick after that fix deployed and therefore
 * a cold container, reached 10. Once the writes landed the queue drained in a single window: an independent scan
 * of all 875 companies found 715 boards at the 01:00:24Z stamp against 757 with a source (94%), and a 55-board
 * sample of slugs never read before showed 54 of them at exactly that stamp, postings included.
 *
 * So the pot was never the constraint; a discarded publication was. Do not raise this constant to fix a coverage
 * number, and measure a full window after any change to the read path before concluding that it should move.
 */
export const JOB_CATALOG_SYNC_BUDGET_MS = 4 * 60_000;
export const JOB_CATALOG_SYNC_BATCH = 2000;
/** Jobs one INSERT statement carries, and row ids one closing UPDATE names. */
export const JOB_CATALOG_WRITE_CHUNK = 200;
export const JOB_CATALOG_CLOSE_CHUNK = 500;
/**
 * The statuses a run may read. `dead` is deliberately absent (OPS-dead-source-status, owner, 25 Dec 2026): a board
 * that is gone for good is not a retry, so sweeping it spends the run's budget on an answer that cannot change. The
 * only exits from dead are an explicit repoint, which writes "verified" once the new board answers with jobs, and a
 * manual status change by a person. Nothing here recovers it, and statusAfterSuccessfulFetch leaves it alone.
 */
export const SYNCABLE_SOURCE_STATUSES = ["verified", "failing"] as const;

/**
 * JOBS-quiet-source (owner, 25 Dec 2026): how long a board may go without a successful read before its postings are
 * closed. Everything else in this file closes a posting on evidence from a read - a full list that does not contain it,
 * or a pass that walked past it - so a board that is never read again closes nothing, and its postings stay on the site
 * for ever, listed with no end date, claiming to be open months after the employer stopped advertising them. That is the
 * failure a seeker sees, and no window was deciding it: nothing was deciding it.
 *
 * The threshold is the retire window this catalog already reasons about (ABSENCE_RETIRE_AFTER_MS, two full passes over
 * the longest board). A board being read normally is read every hour or, on the per-org cadence, every six; a board
 * past two full passes without a successful read is not being read at all. A row that has never been fetched is not
 * quiet, it is new, and it is left alone.
 */
export const QUIET_SOURCE_RETIRE_MS = ABSENCE_RETIRE_AFTER_MS;

/**
 * JOBS-not-found-streak (29 Dec 2026): consecutive reads that answered "this board does not exist" before the source is
 * called dead and its postings come off the site. Three, the same streak the freshness watchdog uses, so the product
 * carries one threshold rather than two. Only 404 and 410 count (see `boardGone` in sync.ts): a throttle, a 5xx or an
 * unparseable body resets the count, because those are conditions that may clear and three not-founds separated by
 * them are not the same evidence.
 */
export const JOB_SOURCE_NOT_FOUND_DEAD_AFTER = 3;

// The absence rule lives in absenceRetirement.ts and the cursor readers in boardCursor.ts, so both can be tested
// without a database (JOBS-accumulate, 23 Dec 2026).
import { boardCursorOffset, boardPassCompletion, boardPassOf, formatBoardPass, publicationReadWhole, type BoardPassEnd } from "./boardCursor";

export function statusAfterSuccessfulFetch(status: CatalogSourceRow["status"]): CatalogSourceRow["status"] {
  return status === "failing" ? "verified" : status;
}

/** Never-fetched boards first, then the longest since their last fetch. */
export function dueOldestFirst<T extends { id: number; lastFetchedAt?: Date | null }>(rows: T[]): T[] {
  const at = (row: T) => row.lastFetchedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  return [...rows].sort((a, b) => at(a) - at(b) || a.id - b.id);
}

/** D-614 (3): a board that gained a job (first seen) this recently is busy, and is read before other due boards. */
export const JOB_CATALOG_BUSY_WINDOW_MS = 48 * 60 * 60_000;
/** D-614 (3b): a board with jobs but none first seen this recently is quiet, */
export const JOB_CATALOG_QUIET_WINDOW_MS = 14 * 24 * 60 * 60_000;
/** and is due this long after its last read, not hourly, so busy boards cost the hosts no extra reads. */
export const JOB_CATALOG_QUIET_REFRESH_MS = 3 * 60 * 60_000;
/** Due candidates one run considers before quiet boards are set aside (three batches, so quiet boards never crowd busy ones out). */
export const JOB_CATALOG_DUE_CANDIDATES = 3 * JOB_CATALOG_SYNC_BATCH;

/** How recently each source gained a job: ids of sources with a job first seen in the busy and in the quiet window. */
export type CatalogSourceActivity = { busy: ReadonlySet<number>; recent: ReadonlySet<number> };

/**
 * JOBS-sync-starvation (owner, 3 Jan 2027): how long a board may go unread before it outranks every busy board.
 *
 * A lane reads its boards one after another and stops when the sweep's four-minute pot is spent (sync.ts), so a lane
 * with a dozen paced Workday tenants can reach its last boards only if the ones ahead of it are cheap. Measured on
 * 3 Jan 2027: crowdstrike had not been read for 48 hours while answering a plain read in 681 ms with rows, and visa had
 * not been read for 43 hours and answered 429 - so the board that had gone quiet was exactly the one nobody asked, and
 * a refusal there never got recorded, which meant its 20-hour retry clock never started either.
 *
 * Six hours is six hourly sweeps. A board past it is read before any busy board, whatever it last published: being
 * skipped does not move lastFetchedAt, so the same rule puts it first again next run until it is finally read. A per-org
 * board already waits six hours by design, so its starvation window is twice its own cadence instead.
 */
export const JOB_CATALOG_STARVATION_MS = 6 * 60 * 60_000;

/** The starvation window for one row: twice its own cadence for a per-org board, six hours for everything else. */
export function starvationWindowMs(row: { provider?: string | null }): number {
  return isPerOrgCatalogProvider(row.provider) ? 2 * JOB_CATALOG_PER_ORG_REFRESH_MS : JOB_CATALOG_STARVATION_MS;
}

/** A source's place in the due order: 0 never fetched, 1 starving, 2 busy, 3 the rest. */
export function catalogDueTier(
  row: { id: number; lastFetchedAt?: Date | null; provider?: string | null },
  activity: CatalogSourceActivity,
  now?: Date,
): 0 | 1 | 2 | 3 {
  if (!row.lastFetchedAt) return 0;
  if (now && row.lastFetchedAt.getTime() <= now.getTime() - starvationWindowMs(row)) return 1;
  return activity.busy.has(row.id) ? 2 : 3;
}

/** True for a fetched board that lists jobs but gained none in the quiet window (a board with no jobs is never quiet). */
export function isQuietCatalogSource(row: { id: number; lastFetchedAt?: Date | null; lastCount?: number | null }, activity: CatalogSourceActivity): boolean {
  return Boolean(row.lastFetchedAt) && (row.lastCount ?? 0) > 0 && !activity.recent.has(row.id);
}

/**
 * JOBS-sync-busy-first (D-614): the due boards a run reads, in order. A quiet board waits 3 hours after its last read;
 * every other due board stays due (the store's 50-minute rule). Never-fetched boards first, then busy boards, then the
 * rest, each oldest fetched first and by id, at most `limit`.
 */
export function dueBusyFirst<T extends { id: number; lastFetchedAt?: Date | null; lastCount?: number | null; provider?: string | null }>(
  rows: readonly T[], activity: CatalogSourceActivity, now: Date, limit: number = JOB_CATALOG_SYNC_BATCH,
): T[] {
  const quietDueBefore = now.getTime() - JOB_CATALOG_QUIET_REFRESH_MS;
  // A per-org board already waited six hours (JOB_CATALOG_PER_ORG_REFRESH_MS), longer than the quiet rule's three, so
  // the quiet rule must never shorten its interval: it is due the moment it reaches this list.
  const due = rows.filter(row => isPerOrgCatalogProvider(row.provider)
    || !isQuietCatalogSource(row, activity) || (row.lastFetchedAt?.getTime() ?? 0) <= quietDueBefore);
  const at = (row: T) => row.lastFetchedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  return due.sort((a, b) => catalogDueTier(a, activity, now) - catalogDueTier(b, activity, now) || at(a) - at(b) || a.id - b.id).slice(0, limit);
}

// Compare opaque tags in JavaScript: the database's text collation must never
// make different bytes equal. Timestamps alone (MySQL seconds) are no generation
// fence; the complete jobs + validator publication must still be one transaction.
function matchesSnapshot(locked: CatalogSourceRow, expected: CatalogSourceRow): boolean {
  return locked.id === expected.id && locked.companyId === expected.companyId
    && locked.provider === expected.provider && locked.boardToken === expected.boardToken
    && (locked.evidenceUrl ?? null) === (expected.evidenceUrl ?? null)
    && locked.status === expected.status
    && (locked.etag ?? null) === (expected.etag ?? null)
    && (locked.lastCount ?? null) === (expected.lastCount ?? null)
    && (locked.lastFetchedAt?.getTime() ?? null) === (expected.lastFetchedAt?.getTime() ?? null);
}

type CatalogDb = NonNullable<Awaited<ReturnType<typeof getJobDb>>>;
type CatalogTx = Parameters<Parameters<CatalogDb["transaction"]>[0]>[0];

async function lockSource(tx: CatalogTx, expected: CatalogSourceRow): Promise<CatalogSourceRow | null> {
  const [locked] = await tx.select().from(companyJobSources)
    .where(eq(companyJobSources.id, expected.id)).limit(1).for("update");
  return locked && matchesSnapshot(locked, expected) ? locked : null;
}

/** One stored catalog row, as the plan compares it with a board's job. */
export type StoredCatalogJob = {
  id: number;
  externalId: string;
  title: string;
  rawLocation: string | null;
  /** The stored JSON array text. */
  locations: string;
  workMode: CatalogJobUpsert["workMode"];
  department: string | null;
  jobFunction: string | null;
  level: number;
  applyUrl: string;
  snippet: string;
  publishedAt: Date | null;
  /** When a read last saw this posting; the accumulation rule retires a row only after it has gone unseen for a while. */
  lastSeenAt: Date | null;
  lastFullReadAt: Date | null;
  closedAt: Date | null;
  employmentType: CatalogEmploymentType | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: CatalogSalaryPeriod | null;
  dedupeKey: string | null;
};

export type CatalogPublicationPlan = {
  /** New, edited and reopened jobs: the only rows the publication writes. */
  write: CatalogJobUpsert[];
  /** Open rows the board no longer returns. */
  closeIds: number[];
  /** Open rows the board returned exactly as stored: left untouched. */
  unchanged: number;
};

/** TIMESTAMP columns keep whole seconds, so two moments inside one second are the same stored value. */
function sameMoment(stored: Date | null, published: string | null): boolean {
  if (!stored || !published) return !stored && !published;
  const at = new Date(published).getTime();
  return !Number.isNaN(at) && Math.abs(stored.getTime() - at) < 1000;
}

function storedAs(row: StoredCatalogJob, job: CatalogJobUpsert): boolean {
  return row.closedAt === null && row.title === job.title && (row.rawLocation ?? null) === (job.rawLocation ?? null)
    && row.locations === JSON.stringify(job.locations) && row.workMode === job.workMode
    && (row.department ?? null) === (job.department ?? null) && (row.jobFunction ?? null) === (job.jobFunction ?? null)
    && row.level === job.level && row.applyUrl === job.applyUrl && row.snippet === job.snippet
    && sameMoment(row.publishedAt, job.publishedAt)
    && (row.employmentType ?? null) === (job.employmentType ?? null)
    && (row.salaryMin ?? null) === (job.salaryMin ?? null) && (row.salaryMax ?? null) === (job.salaryMax ?? null)
    && (row.salaryCurrency ?? null) === (job.salaryCurrency ?? null) && (row.salaryPeriod ?? null) === (job.salaryPeriod ?? null)
    && (row.dedupeKey ?? null) === (job.dedupeKey ?? null);
}

/**
 * What one complete board read changes (JOBS-catalog-sync-scale, D-503 (5)). A job the board returns exactly as
 * stored is not written; a new, edited or reopened job is; an open row the board no longer returns is closed.
 * When a board repeats an id, its last copy wins, as a row-by-row upsert would leave it. No I/O.
 */
/**
 * The value written to `companyJobSources.etag`. Two different things live in that column: a provider's HTTP validator,
 * which must be a real entity-tag, and our own pass state - the cursor a pass in flight resumes from, and whether a
 * whole pass has ever landed. Running the cursor through the validator parser silently dropped it once, which published
 * "complete" over 120 of 2,000 postings; the pass state is therefore written by formatBoardPass and never parsed as an
 * entity-tag. A real validator still goes through the parser, and a value that is neither is dropped rather than stored.
 *
 * Keeping the two facts apart is what makes the label honest: a board that has been read whole once keeps saying so
 * while the next pass runs, instead of alternating complete and partial every time a pass starts.
 */
export function nextStoredEtag(
  previous: string | null | undefined,
  publication: { notModified: boolean; etag?: string | null; whole?: boolean; passComplete?: boolean | BoardPassEnd },
  now: Date,
): string | null {
  if (publication.notModified) return previous ?? null;
  const raw = String(publication.etag ?? "").trim();
  const resumesAt = boardCursorOffset(raw);
  const pass = boardPassOf(previous);
  // Only a board that actually accumulates uses this column for pass state. Every other provider's column holds its
  // HTTP validator and nothing else, so their reads stay exactly as they were: a response without a validator clears
  // the tag and the next read is unconditional.
  // A read that says anything about a pass - reached the end, was a whole pass itself, or ended at a provider cap -
  // is written in the pass-state format, so the row keeps the facts it already carries instead of dropping them.
  const saysPass = publication.passComplete === true || publication.passComplete === "end" || publication.passComplete === "cap";
  const usesPassState = resumesAt !== null || saysPass || pass.wholePassAt !== null || pass.capAt !== null;
  if (!usesPassState) return raw === "" ? null : parseJobSourceEtag(raw);
  return formatBoardPass({
    resumesAt,
    // JOBS-absence-by-pass (owner, 24 Dec 2026): a pass stamp rides beside the cursor it belongs to. A read that leaves
    // a cursor keeps the stamp it inherited, or starts one when this read is the one that began the pass; a read that
    // ends the pass carries no stamp at all, because there is no pass in flight to date.
    passStartedAt: resumesAt !== null ? pass.passStartedAt ?? now : null,
    // A whole read IS a pass over the board; a resumed read records one only when the reader says the pass reached its
    // end. That is the difference between "the board has been read in full once" and "this slice is the whole board".
    // A cap end is not a whole read (owner, 25 Dec 2026): a board of exactly the provider's cap cannot be told from a
    // truncated one, so the row must not claim it has been read in full. It keeps the marker it already had, and the
    // page keeps saying "partial" for a board nobody has read whole - which is the truth. The cap check comes first so
    // it holds whatever else the publication says: publicationReadWhole treats a missing `whole` as whole, and a cap
    // end must not be able to inherit that reading.
    wholePassAt: (publication.passComplete !== "cap"
      && (publication.passComplete === true || publication.passComplete === "end" || publicationReadWhole(publication)))
      ? now.getTime() : pass.wholePassAt,
    // A cap end is recorded as itself, not as silence: the cursor clears, and without this the row would carry nothing
    // and the page would read "no pass in flight" as complete. A new pass in flight supersedes it, because the pass that
    // ended at the cap is history once the next one starts.
    capAt: resumesAt !== null ? null : (publication.passComplete === "cap" ? now.getTime() : pass.capAt),
  });
}

/** No pass is in flight for this read: a partial read closes nothing, which is what a caller without a pass means. */
export const NO_PASS = { startedAt: null, completed: false } as const;

export function planCatalogPublication(
  stored: readonly StoredCatalogJob[],
  jobs: readonly CatalogJobUpsert[],
  now: Date = new Date(),
  /** Whether this read reached the end of the board. A part-read board closes nothing it did not read. */
  readWhole = true,
  /**
   * JOBS-absence-by-pass (owner, 24 Dec 2026): what this publication proves about a pass over the board - when the pass
   * began, and whether this read finished it at the board's own end (boardPassCompletion).
   *
   * Required, deliberately (owner, 25 Dec 2026). An optional parameter with a default that reproduces the rule this
   * change deletes means a future call site silently inherits behaviour nobody chose - the same defect as a wrapper
   * that does not implement its interface, one level up. A caller that has no pass says so: NO_PASS.
   */
  pass: { startedAt: Date | null; completed: boolean },
): CatalogPublicationPlan {
  const published = new Map<string, CatalogJobUpsert>();
  for (const job of jobs) published.set(job.externalId, job);
  const held = new Map(stored.map(row => [row.externalId, row]));
  const write: CatalogJobUpsert[] = [];
  let unchanged = 0;
  published.forEach(job => {
    const row = held.get(job.externalId);
    if (row && storedAs(row, job)) unchanged += 1;
    else write.push(job);
  });
  // JOBS-accumulate (owner, 23 Dec 2026): a sweep adds what it read and closes nothing it did not read. A board larger
  // than the sweep budget is read across sweeps, so a posting missing from this slice is evidence of nothing - closing
  // it would delete exactly the postings the accumulation exists to keep. Two cases, one rule each:
  //   - the board was read to its end, so a stored posting it did not return is genuinely gone: close it now;
  //   - the read stopped partway and completed no pass, so nothing is closed on this slice, whatever the row's age;
  //   - the read completed a pass that began at pass.startedAt (JOBS-absence-by-pass, owner, 24 Dec 2026), so a posting
  //     last seen before that pass began has been walked past and not found: close it. A pass that ended at a provider
  //     cap completes nothing here, because a board of exactly the cap cannot be told from a truncated one.
  // No clock decides any of this: a window would have to be longer than a pass whose length is unknown until it ends.
  const passCutoff = pass.completed && pass.startedAt instanceof Date ? pass.startedAt.getTime() : null;
  const closeIds = stored
    .filter(row => row.closedAt === null && !published.has(row.externalId) && (readWhole
      || (passCutoff !== null && row.lastSeenAt instanceof Date && row.lastSeenAt.getTime() < passCutoff)))
    .map(row => row.id);
  return { write, closeIds, unchanged };
}

export { ABSENCE_RETIRE_AFTER_MS } from "./absenceRetirement";

/** Stored `locations` JSON text back as places; null when it is not a list of strings, so the row stays untouched. */
function storedLocationsOf(text: string): string[] | null {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every((place): place is string => typeof place === "string") ? value : null;
  } catch {
    return null;
  }
}

/**
 * JOBS-1930-location-reparse (D-595): a 304 keeps the board's complete list, but the stored places were parsed
 * by whatever parser existed on that day. Re-read each open row's `rawLocation` with the current parser and
 * return only the rows whose places or work mode changed. A rawLocation that yields no place (a work-mode word
 * only, as some Greenhouse boards write) keeps the row's office-derived places; only the work mode may change.
 * JOBS-1930-location-leftovers (D-769): a label the current parser drops as a company or placeholder word
 * ("US - National", "Toro") clears the stale stored places instead of keeping them.
 * D-761: a stored row over the public contract maximum (20 places) is clamped and rewritten even when the raw
 * location yields no new places, so the oversized row is normalized without a schema migration.
 *
 * A board that states its own work mode owns that value, and this re-parse must not touch it (owner, 26 Dec 2026).
 * `parseGreenhouseLocation` reads a label with no mode word in it as "onsite" - a default, not a statement - so a
 * board whose location is a region ("Americas") and whose payload says `workplaceType: "Remote"` had its stored
 * "remote" rewritten to "onsite" on every 304. Measured on aleph (Ashby) at 12:50 on 26 Dec 2026: 23 postings, all
 * 23 stored "onsite", and the board's payload states `workplaceType: "Remote"` for 20 of them with
 * `location: "Americas"`. That is a remote role advertised as onsite, and once the board's own country lands it is
 * a United States jobLocation with no TELECOMMUTE - a false claim to Google rather than a missing one.
 *
 * The same holds for the place Ashby states in `address.postalAddress`: the stored country is the board's, not the
 * parser's, so a re-parse of the location label must not replace or clear it. Lever states the mode too, but not
 * the place, so only its mode is held.
 *
 * JOBS-workday-work-mode (#5730): Workday's reader derives the mode from the posting's own location label and its
 * detail endpoint may source it further ("Remote Home-Based"), while `parseGreenhouseLocation` reads a label with
 * no mode word as "onsite" - so the generic re-parse would rewrite a sourced Workday mode to onsite or unknown on
 * every 304. The Workday row's mode belongs to its reader and detail endpoint, never to this re-parse.
 */
const BOARD_STATES_MODE: ReadonlySet<string> = new Set(["ashby", "lever", "workday"]);
/** Ashby states the country in `address.postalAddress`; its stored places are the board's, not the parser's. */
const BOARD_STATES_PLACES: ReadonlySet<string> = new Set(["ashby"]);

export function reparseStoredLocations(
  source: { companyId: number; sourceId: number; provider: string },
  stored: readonly StoredCatalogJob[],
): CatalogJobUpsert[] {
  const boardStatesMode = BOARD_STATES_MODE.has(source.provider);
  const boardStatesPlaces = BOARD_STATES_PLACES.has(source.provider);
  const changed: CatalogJobUpsert[] = [];
  for (const row of stored) {
    if (row.closedAt !== null) continue;
    const parsed = row.rawLocation ? parseGreenhouseLocation(row.rawLocation) : null;
    const parsedPlaces = parsed ? clampCatalogLocations(parsed.locations.filter(place => !isPlaceholderLocation(place))) : [];
    const storedPlaces = storedLocationsOf(row.locations);
    const clampedStored = storedPlaces === null ? null : clampCatalogLocations(storedPlaces);
    const storedOversized = storedPlaces !== null && clampedStored !== null && clampedStored.length !== storedPlaces.length;
    const keepsStoredPlaces = parsed === null || (parsedPlaces.length === 0 && isWorkModeOnlyLocation(row.rawLocation));
    const locationsChanged = !boardStatesPlaces && !keepsStoredPlaces && row.locations !== JSON.stringify(parsedPlaces);
    const workModeChanged = !boardStatesMode && parsed !== null && row.workMode !== parsed.workMode;
    if (!locationsChanged && !storedOversized && !workModeChanged) continue;
    const locations = locationsChanged ? parsedPlaces : storedOversized ? clampedStored : storedPlaces;
    if (locations === null) continue;
    changed.push({
      companyId: source.companyId, sourceId: source.sourceId, externalId: row.externalId, title: row.title,
      rawLocation: row.rawLocation, locations, workMode: boardStatesMode || parsed === null ? row.workMode : parsed.workMode, department: row.department,
      jobFunction: row.jobFunction, level: row.level, applyUrl: row.applyUrl, snippet: row.snippet,
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      employmentType: row.employmentType, salaryMin: row.salaryMin, salaryMax: row.salaryMax,
      salaryCurrency: row.salaryCurrency, salaryPeriod: row.salaryPeriod,
      dedupeKey: locationsChanged || storedOversized
        ? computeJobDedupeKey({ companyId: source.companyId, title: row.title, locations, rawLocation: row.rawLocation, applyUrl: row.applyUrl })
        : row.dedupeKey,
    });
  }
  return changed;
}

/** One open row another source of the same company holds for a dedupe key. */
export type CatalogDuplicateRow = { id: number; sourceId: number; ownBoard: boolean; dedupeKey: string };
export type CatalogDedupePlan = {
  /** The board's jobs that stay in the catalog: one per dedupeKey, and none another source owns. */
  effectiveJobs: CatalogJobUpsert[];
  /** Other sources' open duplicate rows this publication closes because its board wins them. */
  closeOtherIds: number[];
};

function publishedTimeOf(job: CatalogJobUpsert): number {
  const at = job.publishedAt ? Date.parse(job.publishedAt) : NaN;
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
}

/**
 * JOBS-search-scale (section 4.4) dedupe: one job shows once, and the company's own board wins. Across
 * sources the own board (evidence on the company's own domain) wins, then the lower source id; within one
 * board the newest published job wins, then the lowest external id. No I/O.
 */
export function planCatalogDedupe(input: {
  ourSource: { sourceId: number; ownBoard: boolean };
  incoming: readonly CatalogJobUpsert[];
  otherOpen: readonly CatalogDuplicateRow[];
}): CatalogDedupePlan {
  const effectiveJobs: CatalogJobUpsert[] = [];
  const grouped = new Map<string, CatalogJobUpsert[]>();
  for (const job of input.incoming) {
    if (!job.dedupeKey) { effectiveJobs.push(job); continue; }
    const list = grouped.get(job.dedupeKey);
    if (list) list.push(job); else grouped.set(job.dedupeKey, [job]);
  }
  if (grouped.size === 0) return { effectiveJobs, closeOtherIds: [] };
  const othersByKey = new Map<string, CatalogDuplicateRow[]>();
  for (const row of input.otherOpen) {
    const list = othersByKey.get(row.dedupeKey);
    if (list) list.push(row); else othersByKey.set(row.dedupeKey, [row]);
  }
  const ours = { ownBoard: input.ourSource.ownBoard, sourceId: input.ourSource.sourceId, rowId: 0 };
  const closeOtherIds: number[] = [];
  grouped.forEach((jobs, key) => {
    const chosen = [...jobs].sort((a, b) => publishedTimeOf(b) - publishedTimeOf(a)
      || (a.externalId < b.externalId ? -1 : a.externalId > b.externalId ? 1 : 0))[0]!;
    const others = othersByKey.get(key) ?? [];
    const bestOther = others.reduce<CatalogDuplicateRow | undefined>((bestRow, row) => !bestRow || preferredDuplicateSource(
      { ownBoard: row.ownBoard, sourceId: row.sourceId, rowId: row.id },
      { ownBoard: bestRow.ownBoard, sourceId: bestRow.sourceId, rowId: bestRow.id },
    ) ? row : bestRow, undefined);
    // Another source owns this job: the board's copy stays out of the catalog (a stored open row is closed by the plan).
    if (bestOther && preferredDuplicateSource(
      { ownBoard: bestOther.ownBoard, sourceId: bestOther.sourceId, rowId: bestOther.id }, ours,
    )) return;
    effectiveJobs.push(chosen);
    for (const row of others) {
      if (preferredDuplicateSource(ours, { ownBoard: row.ownBoard, sourceId: row.sourceId, rowId: row.id })) closeOtherIds.push(row.id);
    }
  });
  return { effectiveJobs, closeOtherIds };
}

/** The value this INSERT carries for a column, so one statement updates many existing rows each to its own job. */
const incoming = (column: Column) => sql`values(${column})`;

async function readStoredJobs(tx: CatalogTx, sourceId: number): Promise<StoredCatalogJob[]> {
  return tx.select({
    id: catalogJobs.id, externalId: catalogJobs.externalId, title: catalogJobs.title, rawLocation: catalogJobs.rawLocation,
    locations: catalogJobs.locations, workMode: catalogJobs.workMode, department: catalogJobs.department,
    jobFunction: catalogJobs.jobFunction, level: catalogJobs.level, applyUrl: catalogJobs.applyUrl,
    snippet: catalogJobs.snippet, publishedAt: catalogJobs.publishedAt, lastSeenAt: catalogJobs.lastSeenAt,
    lastFullReadAt: catalogJobs.lastFullReadAt, closedAt: catalogJobs.closedAt,
    employmentType: catalogJobs.employmentType, salaryMin: catalogJobs.salaryMin, salaryMax: catalogJobs.salaryMax,
    salaryCurrency: catalogJobs.salaryCurrency, salaryPeriod: catalogJobs.salaryPeriod, dedupeKey: catalogJobs.dedupeKey,
  }).from(catalogJobs).where(eq(catalogJobs.sourceId, sourceId));
}

/** New, edited and reopened jobs, JOB_CATALOG_WRITE_CHUNK rows a statement. */
async function writeJobs(tx: CatalogTx, jobs: readonly CatalogJobUpsert[], now: Date, chunk: number, fullRead = false): Promise<void> {
  for (let start = 0; start < jobs.length; start += chunk) {
    const rows = jobs.slice(start, start + chunk).map(job => ({
      ...job, locations: JSON.stringify(job.locations), publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
      createdAt: now, firstSeenAt: now, lastSeenAt: now, updatedAt: now, closedAt: null,
      // JOBS-full-read: only a read that returned the posting says when it was last listed. A 304 writes nothing here.
      lastFullReadAt: fullRead ? now : null,
    }));
    await tx.insert(catalogJobs).values(rows).onDuplicateKeyUpdate({
      set: {
        title: incoming(catalogJobs.title), rawLocation: incoming(catalogJobs.rawLocation), locations: incoming(catalogJobs.locations),
        workMode: incoming(catalogJobs.workMode), department: incoming(catalogJobs.department), jobFunction: incoming(catalogJobs.jobFunction),
        level: incoming(catalogJobs.level), applyUrl: incoming(catalogJobs.applyUrl), snippet: incoming(catalogJobs.snippet),
        publishedAt: incoming(catalogJobs.publishedAt), lastSeenAt: incoming(catalogJobs.lastSeenAt),
        employmentType: incoming(catalogJobs.employmentType), salaryMin: incoming(catalogJobs.salaryMin),
        salaryMax: incoming(catalogJobs.salaryMax), salaryCurrency: incoming(catalogJobs.salaryCurrency),
        salaryPeriod: incoming(catalogJobs.salaryPeriod), dedupeKey: incoming(catalogJobs.dedupeKey),
        updatedAt: incoming(catalogJobs.updatedAt), closedAt: null,
        ...(fullRead ? { lastFullReadAt: incoming(catalogJobs.lastFullReadAt) } : {}),
      },
    });
  }
}

/**
 * JOBS-full-read: the postings a full read returned but did not need to rewrite still have to say they were listed.
 * Same shape as markSeen - one statement per chunk over stored ids, updatedAt assigned to itself so a listing is not a
 * change - but it writes lastFullReadAt, which is what the page derives validThrough from. A 304 never calls this.
 */
async function markFullRead(tx: CatalogTx, ids: readonly number[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  for (let start = 0; start < ids.length; start += JOB_CATALOG_WRITE_CHUNK) {
    await tx.update(catalogJobs).set({ lastFullReadAt: now, updatedAt: catalogJobs.updatedAt as unknown as SQL })
      .where(inArray(catalogJobs.id, ids.slice(start, start + JOB_CATALOG_WRITE_CHUNK)));
  }
}

/** Open rows the board no longer returns, JOB_CATALOG_CLOSE_CHUNK ids a statement. */
/**
 * JOBS-last-seen (owner, 25 Dec 2026): a read that returns a posting has seen it, so its lastSeenAt moves.
 *
 * writeJobs only writes new, edited and reopened rows, so an unchanged posting kept the lastSeenAt it was
 * inserted with. The column recorded edits, not sightings, and everything downstream believed it: the retire
 * rule read six-day-old sightings on boards swept minutes earlier, best bets ordered by it, and a job page
 * derived its validThrough from it. Measured 25 Dec: four boards all synced at 10:00 that morning while
 * their postings carried lastSeenAt from 21 to 155 hours before.
 *
 * One statement per chunk, never a write per row: a sweep visits every posting on a board and a per-row write
 * would turn a cheap pass into a load problem. `updatedAt` is assigned to itself so the sighting does not
 * register as a change: the column is `ON UPDATE CURRENT_TIMESTAMP`, so without that assignment MySQL would
 * bump it on every sweep and "changed" would collapse into "seen" again, from the other side.
 *
 * Only the unchanged rows, and by primary key (Refs #5628). writeJobs already stamps lastSeenAt on every row it
 * writes, so marking those again wrote each new posting twice: a 1,000-job board's first read became 1,000
 * inserts and 1,000 updates. And `externalId IN (...)` let MySQL choose a scan on a small table; under
 * REPEATABLE READ a scanning UPDATE locks every row it examines, so boards syncing side by side locked each
 * other's postings and deadlocked (4 of 300 boards failed in e2e/catalog-sync-scale). The ids are the stored
 * rows this publication read under its source lock, so a primary-key update touches those rows and no others.
 */
async function markSeen(tx: CatalogTx, sourceId: number, ids: readonly number[], now: Date, chunk: number): Promise<void> {
  for (let start = 0; start < ids.length; start += chunk) {
    // Drizzle's set() type for a timestamp column does not admit a column reference, though MySQL and the
    // in-memory testkit both resolve one. The cast is what keeps updatedAt at its current value instead of
    // letting ON UPDATE CURRENT_TIMESTAMP bump it on every sighting.
    await tx.update(catalogJobs).set({ lastSeenAt: now, updatedAt: catalogJobs.updatedAt as unknown as SQL })
      .where(and(eq(catalogJobs.sourceId, sourceId), inArray(catalogJobs.id, ids.slice(start, start + chunk))));
  }
}

/** Stored rows this read returned that writeJobs left alone: the postings seen again with nothing changed. */
function unchangedSeenIds(stored: readonly StoredCatalogJob[], returned: readonly CatalogJobUpsert[], written: readonly CatalogJobUpsert[]): number[] {
  const seen = new Set(returned.map(job => job.externalId));
  for (const job of written) seen.delete(job.externalId);
  return stored.filter(row => seen.has(row.externalId)).map(row => row.id);
}

async function closeJobs(tx: CatalogTx, sourceId: number, ids: readonly number[], now: Date): Promise<void> {
  for (let start = 0; start < ids.length; start += JOB_CATALOG_CLOSE_CHUNK) {
    await tx.update(catalogJobs).set({ closedAt: now, updatedAt: now })
      .where(and(eq(catalogJobs.sourceId, sourceId), isNull(catalogJobs.closedAt), inArray(catalogJobs.id, ids.slice(start, start + JOB_CATALOG_CLOSE_CHUNK))));
  }
}

/** Open duplicate rows of another source this board's publication wins and closes. The close runs outside the
 * per-source transaction and in ascending id, so two sweeps take catalogJobs rows in one order (OPS-catalog-deadlock). */
async function closeOtherJobsOutside(db: CatalogDb, ids: readonly number[], now: Date): Promise<void> {
  const ordered = [...ids].sort((left, right) => left - right);
  for (let start = 0; start < ordered.length; start += JOB_CATALOG_CLOSE_CHUNK) {
    await db.update(catalogJobs).set({ closedAt: now, updatedAt: now })
      .where(and(isNull(catalogJobs.closedAt), inArray(catalogJobs.id, ordered.slice(start, start + JOB_CATALOG_CLOSE_CHUNK))));
  }
}

/** The company's own domains, for telling its own board from another source (JOBS-search-scale dedupe). */
async function companyDomainsOf(tx: CatalogTx, companyId: number): Promise<string[]> {
  const rows = await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, companyId));
  return rows.map(row => row.domain);
}

/** Other sources' open rows of the same company carrying one of this board's dedupe keys. */
async function readOtherOpenDuplicates(tx: CatalogTx, sourceId: number, companyId: number, keys: readonly string[], domains: readonly string[]): Promise<CatalogDuplicateRow[]> {
  if (keys.length === 0) return [];
  const rows = await tx.select({
    id: catalogJobs.id, sourceId: catalogJobs.sourceId, dedupeKey: catalogJobs.dedupeKey, evidenceUrl: companyJobSources.evidenceUrl,
  }).from(catalogJobs)
    .innerJoin(companyJobSources, eq(companyJobSources.id, catalogJobs.sourceId))
    .where(and(
      eq(catalogJobs.companyId, companyId), isNull(catalogJobs.closedAt),
      inArray(catalogJobs.dedupeKey, [...keys]), ne(catalogJobs.sourceId, sourceId),
    ));
  return rows.filter(row => row.dedupeKey !== null).map(row => ({
    id: row.id, sourceId: row.sourceId, dedupeKey: row.dedupeKey!,
    ownBoard: isOwnBoardEvidence(row.evidenceUrl, domains),
  }));
}

/**
 * MySQL store. A publication reads the source's stored rows once, writes only the jobs that are new, edited or
 * reopened (many rows a statement) and closes the ones the board dropped (one statement per 500), inside the same
 * locked transaction as before. An unchanged job costs nothing, so a board is as cheap to keep fresh as it is quiet.
 * A row's lastSeenAt is when its board last returned it (JOBS-last-seen), and updatedAt is when it last changed;
 * an open row was in the source's last complete read (companyJobSources.lastFetchedAt).
 */
export async function createDrizzleCatalogSyncStore(
  options: { writeChunk?: number; getDb?: () => Promise<CatalogDb | null> } = {},
): Promise<CatalogSyncStore> {
  // POOL-split (1 Jan 2027): the catalog sync is the job that abandons its window, and it is the heaviest reader in the
  // system. It gets the jobs' pool, so a sweep that saturates its connections fails its own run instead of the site.
  //
  // INJECT-db (2 Jan 2027): the pool is a parameter, not an import reached through this module. Five test files each
  // carried their own copy of a ../db mock only because this call went through that module's export list, and a mock
  // that answers for one export but not the next is how a suite goes red for a reason that is not in the code under
  // test. Production passes nothing and gets getJobDb; a test passes its in-memory database and mocks nothing.
  const db = await (options.getDb ?? (async () => (await import("../db")).getJobDb()))();
  if (!db) throw new Error("database unavailable");
  const writeChunk = Math.max(1, Math.floor(options.writeChunk ?? JOB_CATALOG_WRITE_CHUNK));
  // JOBS-sync-busy-first (D-614): which candidates gained a job recently, two grouped counts over the candidates' jobs.
  const sourceActivity = async (ids: number[], now: Date): Promise<CatalogSourceActivity> => {
    if (ids.length === 0) return { busy: new Set(), recent: new Set() };
    const since = async (ms: number) => new Set((await db.select({ sourceId: catalogJobs.sourceId, jobs: count(catalogJobs.id) })
      .from(catalogJobs)
      .where(and(inArray(catalogJobs.sourceId, ids), gte(catalogJobs.firstSeenAt, new Date(now.getTime() - ms))))
      .groupBy(catalogJobs.sourceId)).filter(row => Number(row.jobs) > 0).map(row => row.sourceId));
    return { busy: await since(JOB_CATALOG_BUSY_WINDOW_MS), recent: await since(JOB_CATALOG_QUIET_WINDOW_MS) };
  };
  return {
    async loadSources(now = new Date()) {
      try {
        // JOBS-seed-loud (owner, 1 Jan 2027): the seed now names every entry it could not turn into a row. A company
        // with no row and a write that threw are reported here, because the sweep's own notes never reached them and
        // ten entries in the serving tree produced nothing while every run said it had seeded.
        const seeded = await seedJobSourcesIfMissing(db);
        const stuck = seeded.outcomes.filter(outcome => outcome.result === "company_missing" || outcome.result === "failed");
        if (stuck.length > 0) {
          captureServerError(new Error(`job-source seed: ${stuck.length} entr${stuck.length === 1 ? "y" : "ies"} produced no row`), {
            lane: "job-catalog-seed",
            entries: stuck.map(outcome => `${outcome.companySlug} (${outcome.result}: ${outcome.detail ?? "no reason given"})`).join("; "),
          });
        }
      } catch (error) {
        captureServerError(error, { lane: "job-catalog-seed" });
      }
      const dueBefore = new Date(now.getTime() - JOB_CATALOG_REFRESH_MS);
      const perOrgDueBefore = new Date(now.getTime() - JOB_CATALOG_PER_ORG_REFRESH_MS);
      const failingDueBefore = new Date(now.getTime() - JOB_CATALOG_FAILING_RETRY_MS);
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        status: companyJobSources.status, evidenceUrl: companyJobSources.evidenceUrl,
        lastFetchedAt: companyJobSources.lastFetchedAt, etag: companyJobSources.etag,
        lastCount: companyJobSources.lastCount,
      }).from(companyJobSources).where(and(
        inArray(companyJobSources.status, [...SYNCABLE_SOURCE_STATUSES]),
        or(isNull(companyJobSources.lastFetchedAt), lt(companyJobSources.lastFetchedAt, dueBefore)),
        or(eq(companyJobSources.status, "verified"), lt(companyJobSources.updatedAt, failingDueBefore)),
      )).orderBy(sql`${companyJobSources.lastFetchedAt} IS NULL DESC`, asc(companyJobSources.lastFetchedAt), asc(companyJobSources.id))
        .limit(JOB_CATALOG_DUE_CANDIDATES);
      // JOBS-per-org-cadence: a per-org board is due on its own six-hour interval (cadence.ts); every other board keeps
      // the hourly rule. The query's bound is the hourly one, so this only ever holds a per-org board back, never lets
      // one through early.
      const due = rows.filter(row => row.lastFetchedAt === null || !isPerOrgCatalogProvider(row.provider)
        || row.lastFetchedAt.getTime() <= perOrgDueBefore.getTime());
      // JOBS-full-read: which of these boards must be read in full rather than conditionally. One aggregate for the whole
      // sweep: the newest full read among each board's open postings, so a board is forced when that is missing or older
      // than the window validThrough uses. A board with no open postings is not forced - it has nothing to date.
      const fullReadCutoff = new Date(now.getTime() - FULL_READ_REFRESH_MS);
      const lastFullRead = new Map<number, Date | null>();
      const listedCount = new Map<number, number>();
      if (due.length > 0) {
        // One plain read of the columns the decision needs, reduced here rather than in SQL: an aggregate over the whole
        // open catalog is the kind of statement that has to be re-taught to every harness, and this is a single query.
        const listed = await db.select({ sourceId: catalogJobs.sourceId, at: catalogJobs.lastFullReadAt })
          .from(catalogJobs).where(and(isNull(catalogJobs.closedAt), inArray(catalogJobs.sourceId, due.map(row => row.id))));
        for (const row of listed) {
          listedCount.set(row.sourceId, (listedCount.get(row.sourceId) ?? 0) + 1);
          const at = row.at instanceof Date ? row.at : null;
          const known = lastFullRead.get(row.sourceId) ?? null;
          if (!lastFullRead.has(row.sourceId) || (at !== null && (known === null || at.getTime() > known.getTime()))) lastFullRead.set(row.sourceId, at);
        }
      }
      const forced = due.map(row => {
        const at = lastFullRead.get(row.id) ?? null;
        // A board holding no open postings has nothing to date, so it is never forced.
        const holds = lastFullRead.has(row.id);
        return { ...row, fullReadDue: holds && (at === null || at.getTime() < fullReadCutoff.getTime()) };
      });
      const ordered = dueBusyFirst(forced, await sourceActivity(due.map(row => row.id), now), now);
      // JOBS-full-read: the boards that must be read in full go first, biggest first. A seeker is more likely to be
      // looking at a posting on a board that holds many, so those pages come back honest soonest after the column lands.
      const forcedFirst = ordered.filter(row => row.fullReadDue).sort((a, b) => (listedCount.get(b.id) ?? 0) - (listedCount.get(a.id) ?? 0));
      return [...forcedFirst, ...ordered.filter(row => !row.fullReadDue)];
    },
    /**
     * JOBS-full-read: whether this board holds an open posting whose last full read is missing or older than the window
     * validThrough uses. The same rule the sweep applies to the boards it loads, asked for one board, so a read outside
     * the sweep (a company page's re-read, an admin read) forces the same unconditional read instead of leaving a board
     * that answers 304 for ever with a sighting and no date. A board holding no open postings has nothing to date and
     * is never forced, and the read is reduced here rather than in SQL for the same reason the sweep's is.
     */
    async needsFullRead(sourceId: number, now = new Date()) {
      const rows = await db.select({ at: catalogJobs.lastFullReadAt }).from(catalogJobs)
        .where(and(eq(catalogJobs.sourceId, sourceId), isNull(catalogJobs.closedAt)));
      if (rows.length === 0) return false;
      const cutoff = now.getTime() - FULL_READ_REFRESH_MS;
      return rows.some(row => !(row.at instanceof Date) || row.at.getTime() < cutoff);
    },
    /**
     * JOBS-per-org-cadence: the verified per-org boards this sweep deliberately did not read because their six hours
     * had not come round. The run records them in its notes, so a skipped board is never counted as read: a
     * seeker-facing "verified" has to mean "we looked", and a board left out of a sweep has to say so.
     */
    async heldForCadence(now = new Date()) {
      const readAfter = new Date(now.getTime() - JOB_CATALOG_PER_ORG_REFRESH_MS);
      const rows = await db.select({
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        lastFetchedAt: companyJobSources.lastFetchedAt,
      }).from(companyJobSources).where(and(
        // A failing per-org board is on the 20-hour retry, not this cadence, so its reason is never "cadence".
        eq(companyJobSources.status, "verified"),
        inArray(companyJobSources.provider, [...JOB_CATALOG_PER_ORG_PROVIDERS]),
        gte(companyJobSources.lastFetchedAt, readAfter),
      ));
      return rows.flatMap(row => row.lastFetchedAt === null ? [] : [{
        provider: row.provider, boardToken: row.boardToken, lastFetchedAt: row.lastFetchedAt as Date,
        nextDueAt: new Date((row.lastFetchedAt as Date).getTime() + JOB_CATALOG_PER_ORG_REFRESH_MS),
      }]);
    },
    /**
     * JOBS-quiet-source: close the postings of boards nobody reads any more. See QUIET_SOURCE_RETIRE_MS for why this
     * has to exist at all: every other close in this file is evidence from a read, and a board that is never read
     * again never produces that evidence.
     *
     * Closing, not deleting: a posting that comes back on a later read is reopened by writeJobs and keeps its row and
     * its id, so this is reversible by the next successful read. One statement per JOB_CATALOG_CLOSE_CHUNK ids, never
     * one per posting, and only for sources that are still syncable - a board a person marked dead is their judgement
     * and is not this rule's business.
     */
    async retireQuietSources(now = new Date()) {
      const cutoff = new Date(now.getTime() - QUIET_SOURCE_RETIRE_MS);
      const quiet = await db.select({
        id: companyJobSources.id, provider: companyJobSources.provider,
        boardToken: companyJobSources.boardToken, lastFetchedAt: companyJobSources.lastFetchedAt,
      }).from(companyJobSources).where(and(
        // Verified only, deliberately (owner, 25 Dec 2026). A failing board is not a board nobody reads: it is one we
        // could not read, and a provider outage, a rate limit and an unparseable board all look the same from here.
        // Closing its postings would take live roles off the site because of our own bad hour, and a seeker who was
        // looking at one of them does not care that the next good read reopens it. A failing board is retried, so it
        // is still part of the sweep; a verified board that has gone this long without a successful read is not.
        eq(companyJobSources.status, "verified"),
        // A never-fetched row is new, not quiet: `lt` never matches NULL, and that is the behaviour we want.
        lt(companyJobSources.lastFetchedAt, cutoff),
      ));
      let postings = 0;
      const retired: Array<{ provider: string; boardToken: string; lastFetchedAt: Date | null; postings: number }> = [];
      for (const source of quiet) {
        const open = await db.select({ id: catalogJobs.id }).from(catalogJobs)
          .where(and(eq(catalogJobs.sourceId, source.id), isNull(catalogJobs.closedAt)));
        if (open.length === 0) continue;
        for (let start = 0; start < open.length; start += JOB_CATALOG_CLOSE_CHUNK) {
          await db.update(catalogJobs).set({ closedAt: now, updatedAt: now })
            .where(and(eq(catalogJobs.sourceId, source.id), isNull(catalogJobs.closedAt),
              inArray(catalogJobs.id, open.slice(start, start + JOB_CATALOG_CLOSE_CHUNK).map(row => row.id))));
        }
        postings += open.length;
        retired.push({ provider: source.provider, boardToken: source.boardToken, lastFetchedAt: source.lastFetchedAt, postings: open.length });
      }
      return { sources: retired.length, postings, retired };
    },
    /**
     * DEAD-reprobe: the dead rows whose last probe is a week old, oldest probe first. `updatedAt` is the probe clock:
     * every probe writes it, so a row that is still gone comes round again exactly a week later, and a row nobody has
     * probed since it died is first in line.
     */
    async listDeadDue(now = new Date(), limit = JOB_CATALOG_DEAD_REPROBE_PER_RUN) {
      const cutoff = new Date(now.getTime() - JOB_CATALOG_DEAD_REPROBE_AFTER_MS);
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        status: companyJobSources.status, evidenceUrl: companyJobSources.evidenceUrl,
        lastFetchedAt: companyJobSources.lastFetchedAt, etag: companyJobSources.etag,
        lastCount: companyJobSources.lastCount, consecutiveNotFound: companyJobSources.consecutiveNotFound,
      }).from(companyJobSources).where(and(
        eq(companyJobSources.status, "dead"),
        lte(companyJobSources.updatedAt, cutoff),
      )).orderBy(asc(companyJobSources.updatedAt), asc(companyJobSources.id)).limit(Math.max(1, Math.floor(limit)));
      // A probe always reads the board itself, so the validator is never the answer.
      return rows.map(row => ({ ...row, status: "dead" as const, fullReadDue: true }));
    },
    /**
     * DEAD-reprobe: one probe's verdict. Only a row that is still dead is written, under the same row lock the sweep
     * uses, so a person who revives or repoints the row mid-probe always wins and the probe can never undo them. A
     * board that answered returns to `verified` with the streak cleared and the clock reset, and the next sweep reads
     * it normally and publishes its postings; a board that did not answer keeps the dead mark, advances the streak and
     * restarts the week - which is what stops a dead board that always times out from being probed every run.
     */
    async reprobeDead(expected, now, probe) {
      await db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        if (!locked || locked.status !== "dead") return;
        if (probe.alive) {
          await tx.update(companyJobSources).set({
            status: "verified", consecutiveNotFound: 0, lastFetchedAt: now, lastFailure: null, updatedAt: now,
          }).where(eq(companyJobSources.id, locked.id));
          return;
        }
        await tx.update(companyJobSources).set({
          consecutiveNotFound: (locked.consecutiveNotFound ?? 0) + 1,
          lastFailure: probe.failure?.slice(0, 500) ?? null,
          // BUG-7566: a probe that failed is the most recent failure recorded, so the history keeps it too.
          ...(probe.failure ? { lastFailureText: probe.failure.slice(0, 500), lastFailureAt: now } : {}),
          updatedAt: now,
        }).where(eq(companyJobSources.id, locked.id));
      });
    },
    async applyFetch(expected, publication, now) {
      // OPS-catalog-deadlock: the per-source transaction used to close postings owned by OTHER sources (dedupe plan
      // ids), so transaction A held source S1's row and then wrote S2's job rows while B held S2 and wrote S1's -
      // a lock-order deadlock under a concurrent sweep (Sentry SKIPWAIT-BACKEND-33, 32 events). The cross-source
      // close now runs after this transaction commits, in one ascending-id pass, so the transaction only ever holds
      // one source row and holds it for less time on a pooled connection.
      let closeOtherIds: readonly number[] = [];
      // Annotated because the transaction infers `applied` as boolean from its two returns, and the contract is a
      // discriminated union that a widened boolean does not satisfy.
      const outcome = await db.transaction(async (tx): Promise<CatalogFetchOutcome> => {
        const locked = await lockSource(tx, expected);
        if (!locked) return { applied: false, closed: 0, count: 0 };
        let closed = 0;
        if (publication.notModified) {
          // JOBS-1930-location-reparse (D-595): a 304 is still the board's complete list, so re-parse rows stored
          // before a parser fix and write only those whose places or work mode changed.
          const stored = await readStoredJobs(tx, locked.id);
          await writeJobs(tx, reparseStoredLocations({ companyId: locked.companyId, sourceId: locked.id, provider: locked.provider }, stored), now, writeChunk);
          // A 304 is the board's complete list, unchanged: every posting on it was still there, so every open
          // stored row is a sighting. Without this the boards that answer 304 - most of them - keep the lastSeenAt
          // they were last written with, and the retire rule hides live postings on exactly the boards a sweep
          // reads most often. Rows already closed were not returned by the board and are not sighted.
          await markSeen(tx, locked.id, stored.filter(row => row.closedAt === null).map(row => row.id), now, writeChunk);
        } else {
          const stored = await readStoredJobs(tx, locked.id);
          const domains = await companyDomainsOf(tx, locked.companyId);
          const incomingKeys = Array.from(new Set(publication.jobs
            .map(job => job.dedupeKey).filter((key): key is string => key !== null)));
          const otherOpen = await readOtherOpenDuplicates(tx, locked.id, locked.companyId, incomingKeys, domains);
          const dedupe = planCatalogDedupe({
            ourSource: { sourceId: locked.id, ownBoard: isOwnBoardEvidence(locked.evidenceUrl, domains) },
            incoming: publication.jobs, otherOpen,
          });
          const plan = planCatalogPublication(stored, dedupe.effectiveJobs, now, publicationReadWhole(publication), boardPassCompletion(locked.etag, publication));
          await writeJobs(tx, plan.write, now, writeChunk, true);
          // JOBS-last-seen: every posting this read returned has been seen, including the unchanged ones
          // writeJobs skips, so the column means what its name says before the retire rule reads it.
          const unchangedIds = unchangedSeenIds(stored, dedupe.effectiveJobs, plan.write);
          await markSeen(tx, locked.id, unchangedIds, now, writeChunk);
          // JOBS-full-read: the same postings, listed by a read that actually returned them.
          await markFullRead(tx, unchangedIds, now);
          await closeJobs(tx, locked.id, plan.closeIds, now);
          closeOtherIds = dedupe.closeOtherIds;
          closed = plan.closeIds.length;
        }
        // 304 is metadata only: retain the exact sent tag and stored count.
        const count = publication.notModified ? locked.lastCount ?? null : new Set(publication.jobs.map(job => job.externalId)).size;
        const etag = nextStoredEtag(locked.etag, publication, now);
        await tx.update(companyJobSources).set({
          lastFetchedAt: now, lastCount: count, etag, updatedAt: now,
          status: statusAfterSuccessfulFetch(locked.status),
          // JOBS-not-found-streak: a board that answered is not on a streak, whatever it answered before.
          consecutiveNotFound: 0,
          // JOBS-refusal-record: nor is a board that answered on a refusal streak - this is the read that resets it.
          lastAttemptAt: now, consecutiveRefusals: 0,
          // BUG-7566: the read that published is that board answering, so no failure is in force any more. The last
          // failure ever recorded stays in lastFailureText/lastFailureAt, which this success never touches.
          lastFailure: null,
        }).where(eq(companyJobSources.id, locked.id));
        return { applied: true, closed, count: count ?? 0 };
      });
      // Outside the transaction and in id order: these rows belong to other sources, and the close is idempotent
      // (isNull(closedAt)), so a crash between commit and this pass leaves a duplicate visible until the next tick
      // instead of deadlocking two sweeps against each other.
      if (closeOtherIds.length > 0) await closeOtherJobsOutside(db, closeOtherIds, now);
      return outcome;
    },
    async markFetchFailed(expected, now = new Date(), failure, boardGone = false) {
      await db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        // OPS-dead-source-holds: a dead row is a person's judgement and a sweep may not undo it. The lock makes this
        // the deciding read: a sweep that selected the row before the mark landed still sees `dead` here and writes
        // nothing, so the failure can never win the race. Before this guard, three rows marked dead at 09:0x read back
        // as `failing` at 11:22 with a failure string written after the mark.
        if (!locked || locked.status === "unverified" || locked.status === "dead") return;
        // JOBS-not-found-streak: only a board that answered "no such board" advances the streak; any other failure
        // resets it, so a throttle between two 404s cannot carry the streak forward.
        const streak = boardGone ? (locked.consecutiveNotFound ?? 0) + 1 : 0;
        if (streak >= JOB_SOURCE_NOT_FOUND_DEAD_AFTER) {
          // The board is gone. Closing and the dead mark are one transaction on purpose: postings off the site with
          // the source still sweepable would be half the rule, and a dead mark without the close would leave a person
          // reading a page that lists roles nobody can apply to.
          const open = await tx.select({ id: catalogJobs.id }).from(catalogJobs)
            .where(and(eq(catalogJobs.sourceId, locked.id), isNull(catalogJobs.closedAt)));
          for (let start = 0; start < open.length; start += JOB_CATALOG_CLOSE_CHUNK) {
            await tx.update(catalogJobs).set({ closedAt: now, updatedAt: now })
              .where(and(eq(catalogJobs.sourceId, locked.id), isNull(catalogJobs.closedAt),
                inArray(catalogJobs.id, open.slice(start, start + JOB_CATALOG_CLOSE_CHUNK).map(row => row.id))));
          }
          // BUG-7566: failure in force and the most recent failure ever recorded, written together.
          await tx.update(companyJobSources).set({
            status: "dead", consecutiveNotFound: streak, lastFailure: failure?.slice(0, 500) ?? null,
            ...(failure ? { lastFailureText: failure.slice(0, 500), lastFailureAt: now } : {}), updatedAt: now,
          }).where(eq(companyJobSources.id, locked.id));
          return;
        }
        // Failure never changes successful freshness, jobs, count or validator.
        // OPS-source-failure-record: it does record what the read said, so "failing" is a fact with a reason.
        await tx.update(companyJobSources).set({
          status: "failing", consecutiveNotFound: streak, lastFailure: failure?.slice(0, 500) ?? null,
          ...(failure ? { lastFailureText: failure.slice(0, 500), lastFailureAt: now } : {}), updatedAt: now,
        }).where(eq(companyJobSources.id, locked.id));
      });
    },
    async noteFetchFailure(expected, failure, now = new Date()) {
      // A throttle or a refusal is the host's answer to us, not the board's state: the row keeps its status and
      // records only what was said, so a source being turned away is visible without looking broken.
      //
      // JOBS-refusal-record (31 Dec 2026): the attempt itself is recorded too - when we last asked, and how many times in
      // a row we were turned away - because a refused board used to be left byte-identical to a healthy one and nothing
      // anywhere said "we tried". These are attempt facts, not board state: status, lastCount, lastFetchedAt and the
      // not-found streak are untouched.
      await db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        if (!locked || locked.status === "unverified" || locked.status === "dead") return;
        await tx.update(companyJobSources).set({
          lastFailure: failure.slice(0, 500),
          // BUG-7566: a refusal is the failure in force until a read publishes, and the last one ever recorded.
          lastFailureText: failure.slice(0, 500),
          lastFailureAt: now,
          lastAttemptAt: now,
          // The row is locked above, so the increment is read-then-write on a row nobody else can change meanwhile.
          consecutiveRefusals: (locked.consecutiveRefusals ?? 0) + 1,
          updatedAt: now,
        }).where(eq(companyJobSources.id, locked.id));
      });
    },
    async notePassingFailure(expected, failure, now = new Date()) {
      // BUG-7814: a passing failure inside the grace day keeps the board's last good list, so this writes attempt facts
      // only: status, lastFetchedAt, lastCount, etag, the not-found streak and the refusal streak are untouched (a 5xx
      // or a timeout is neither "the board is gone" nor "the host turned us away"). The snapshot lock means a person's
      // dead mark, a demotion or a newer successful read always wins over this note.
      await db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        if (!locked || locked.status !== "verified") return;
        await tx.update(companyJobSources).set({
          lastFailure: failure.slice(0, 500),
          lastFailureText: failure.slice(0, 500),
          lastFailureAt: now,
          lastAttemptAt: now,
          updatedAt: now,
        }).where(eq(companyJobSources.id, locked.id));
      });
    },
  };
}
