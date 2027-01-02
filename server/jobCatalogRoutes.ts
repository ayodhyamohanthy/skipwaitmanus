// Job catalog routes (D-174-job-catalog, packet section 5.5).
// GET /api/companies/:slug/jobs serves the company's catalog with filters,
// facets and 50-job pages; POST /api/admin/job-sources registers a board
// source with its evidence (verification stays a human step). While
// JOB_CATALOG_ENABLED is false the jobs route answers "unavailable" (D-097).
// Catalog rows live in catalogJobs only: the legacy /api/jobs list and its
// JobPosting markup read the jobs table and never see them.

import type { Express, Request, Response as ExpressResponse } from "express";
import { isPoolQueueFull, notePoolBusyRefusal } from "./db";
import { POOL_BUSY_MESSAGE } from "../shared/poolBusy";
import { z } from "zod";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { JOB_CATALOG_ENABLED, JOB_CATALOG_PAGE_SIZE, companyJobsResponseSchema, jobCatalogProviderSchema } from "../shared/jobCatalog";
import { jobsIndexBoardSourceSchema } from "../shared/jobsIndex";
import { jobMatchesLocation } from "../shared/jobLocation";
import { catalogJobs, companies, companyJobSources } from "../drizzle/schema";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { reconcileSeededJobSources } from "./jobSources/seed";
import { PER_ORG_SITEMAP_DEADLINE_MS } from "./jobSources/careersPage";
import { createDrizzleCatalogSyncStore, boardCursorOffset, boardEndedAtCap, boardReadWholeEver, isPartialBoardCursor, syncOneSource, type CatalogSourceRow, type CatalogSyncOutcome } from "./jobSources/sync";
import { captureServerError } from "./sentry";
import { createMysqlJobRunStore, type JobRunStore } from "./jobRunStore";
import { jobPlaceFacets } from "./jobPlaceFacets";
import { loadJobPlaceResolver } from "./jobPlaces";
import { readOneSource } from "./jobSources/sync";
import { refusedSourceHost } from "./jobSources/sourceAdmission";
import { sourceReadState, sourceUnreadForMs } from "./jobSources/sourceReadState";

export type StoredCatalogJob = {
  id: number;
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
  closedAt: string | null;
};

export type JobSourceStatus = "verified" | "unverified" | "failing" | "dead";

export type StoredJobSource = {
  id: number;
  companyId: number;
  provider: string;
  boardToken: string;
  evidenceUrl: string;
  status: "verified" | "unverified" | "failing" | "dead";
  lastFetchedAt: Date | null;
  etag?: string | null;
  lastCount?: number | null;
  /** OPS-source-failure-record: the failure in force now, cleared by the next read that publishes. */
  lastFailure?: string | null;
  /**
   * JOBS-source-failure-state: the most recent failure ever recorded and when it happened. Additive and optional so
   * a row with no recorded failure history carries neither field, and a successful read never clears them.
   */
  lastFailureText?: string | null;
  lastFailureAt?: Date | null;
};

export type JobCatalogStore = {
  findCompanyBySlug(slug: string): Promise<{ id: number; slug: string } | null>;
  getSourceForCompany(companyId: number): Promise<StoredJobSource | null>;
  listCatalogJobs(companyId: number): Promise<StoredCatalogJob[]>;
  createJobSource(input: { companyId: number; provider: string; boardToken: string; evidenceUrl: string; status?: "verified" | "unverified"; lastCount?: number; lastFetchedAt?: Date | null }): Promise<{ id: number; status: "verified" | "unverified" }>;
  /** Removes a source and the catalog rows it wrote, so a wrong board can be replaced instead of kept forever. */
  deleteJobSource(id: number): Promise<{ deleted: boolean; jobs: number }>;
  /** Re-verifies a source that already exists: the board answered, so the row stops being unverified in place. */
  markSourceVerified(id: number, proof: { lastCount: number; lastFetchedAt: Date }): Promise<StoredJobSource | null>;
  /**
   * OPS-dead-source-status (owner, 25 Dec 2026): the one hand-written status change. Two values, both meaningful -
   * `dead` says this board is gone and no run may read it, `verified` says try it again - and it writes `status`
   * and, only when the operator gives one, `reason`, so an operator's judgement never rewrites what the last read
   * said about the board itself (its count, its etag, its last sync time).
   *
   * OPS-dead-source-reason (owner, 25 Dec 2026): the first rows marked dead carried no record of why, so the reason
   * now lands in `lastFailure` - the column the reader's own failure strings use - and a dead row is never swept, so
   * nothing overwrites it afterwards.
   *
   * JOBS-source-failure-state: a reason is a failure record like a reader's, so it also becomes the last failure ever
   * recorded (lastFailureText/lastFailureAt). A call with no reason writes `status` and leaves the failure fields,
   * current and history alike, exactly as they were.
   */
  setSourceStatus(id: number, status: "dead" | "verified", reason?: string | null): Promise<StoredJobSource | null>;
  /**
   * OPS-dead-source-retire (owner, 25 Dec 2026): marking a source dead retires the postings it published. A board we
   * cannot read cannot vouch for anything it once served, and the absence-by-pass machinery cannot retire them either
   * - it only runs on a read, and a dead row is never read - so without this the rows are orphaned forever and the
   * company page keeps selling jobs whose application link is dead. Returns how many open rows it closed.
   */
  retireSourceJobs(id: number): Promise<number>;
  /**
   * D-1103 (3)(b): replaces a source's board after a different provider proved itself on a live read. The old
   * board is only ever replaced by a caller that has already read the new one and counted its jobs.
   */
  repointSource(id: number, next: { provider: string; boardToken: string; evidenceUrl: string; lastCount: number; verifiedAt: Date }): Promise<StoredJobSource | null>;
  findSourceById(id: number): Promise<StoredJobSource | null>;
  /**
   * OPS-job-sources-list (owner, 22 Dec 2026): a source id could only be found by already knowing it. Re-pointing
   * a company's board needs the SOURCE id, the catalog surfaces only the provider and token, and nothing listed
   * the rows - so an operator with a company id had to guess, and guessing is how a wrong row gets written.
   */
  listJobSources(filter: { companyId?: number; status?: JobSourceStatus; limit: number }): Promise<StoredJobSource[]>;
  /** OPS-job-sources-list: how many rows the filter matches, so a truncated page can say so instead of looking whole. */
  countJobSources(filter: { companyId?: number; status?: JobSourceStatus }): Promise<number>;
};

export type JobCatalogRouteDeps = {
  enabled?: boolean;
  resolveIdentity: (req: Request) => Promise<{ account: { id: number; role?: "user" | "admin" } } | null | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => Promise<void>;
  store: JobCatalogStore;
  /**
   * JOBS-never-published-visible (#7566): the raw row for a company, bypassing the seeded lookup. The served lookup
   * deliberately hides a row that has never published - there is nothing behind it to list - but the answer it hides
   * behind is byte-identical to a company nobody has ever touched. With this, the route can say which it is.
   */
  findSourceForCompany?: (companyId: number) => Promise<{
    lastFetchedAt?: Date | null;
    lastAttemptAt?: Date | null;
    /** How many reads in a row have been refused: with lastAttemptAt it says "tried and turned away", not "fine". */
    consecutiveRefusals?: number | null;
  } | null>;
  maybeRefresh: (source: CatalogSourceRow) => void;
  now?: () => Date;
  /** Reads the board once before a source is created, the same reader the catalog sync uses. */
  readBoard?: (input: { provider: string; boardToken: string; evidenceUrl: string }) => Promise<{ ok: boolean; jobs: number; reason?: string; detail?: string }>;
  /** How long a create may wait for the board read. Defaults to BOARD_READ_TIMEOUT_MS. */
  boardReadTimeoutMs?: number;
  /** How long the whole create may take before it answers with the step it reached. Defaults to CREATE_DEADLINE_MS. */
  createDeadlineMs?: number;
  /**
   * JOBS-route-timing (owner, 28 Dec 2026): the browser cannot tell its own network from ours - a cloud-browser
   * session measured a static CSS file at 1550 ms and /api/health at 1297 ms while this route's own read answered in
   * 1504 ms when asked directly, yet the page saw 7.4 s. So the route reports its own split: time inside the catalog
   * read, and time in the whole handler. Logged, never exposed in the response.
   */
  logJobsTiming?: (line: { slug: string; place: string | null; queryMs: number; totalMs: number; jobs: number; source: string }) => void;
  /** How slow a read must be to earn a line. Defaults to JOBS_TIMING_SLOW_MS; tests set it to prove both directions. */
  jobsTimingSlowMs?: number;
};

/**
 * JOBS-source-create-deadline (owner, 21 Dec 2026): the board read has its own 20 s bound, but the rest of a
 * create does not, and three Razorpay attempts produced a Worker exception, a closed container port and then six
 * minutes of silence. A bound on one step cannot explain that, so the whole handler now answers inside this one
 * and says which step it had reached, which is the only thing that makes the next attempt diagnosable.
 */
export const CREATE_DEADLINE_MS = 25_000;
type CreateStep = "company lookup" | "board read" | "insert";

/**
 * JOBS-source-create-idempotent (owner, 21 Dec 2026): the table carries a unique index on (provider, boardToken),
 * so a board that is already registered cannot be inserted again. Measured on production (Sentry SKIPWAIT-BACKEND-44,
 * 7 events 10:50-12:09Z): the Razorpay create reads its board fine (24 roles) and then dies on the insert with
 * "Duplicate entry 'greenhouse-razorpaysoftwareprivatelimited'". The route answered 500 "Nothing was written",
 * which is both wrong and unhelpful: the row exists, it just is not the one the admin wants. A duplicate is now a
 * 409 that names the existing source and the call that removes it.
 */
export class JobSourceAlreadyRegisteredError extends Error {
  constructor(readonly existing: { id: number; companyId: number; status: string } | null) {
    super(existing ? `board already registered as source ${existing.id}` : "board already registered");
    this.name = "JobSourceAlreadyRegisteredError";
  }
}

/**
 * JOBS-sources-review (D-573 follow-up, owner, Dec 21 2026): an admin attaches a board only after it answers as
 * that provider's own board. The create route used to leave every source "unverified", the catalog sync reads
 * only "verified" and "failing", and no route could verify one, so an attached board was never fetched. Reading
 * the board here keeps the evidence requirement instead of trusting the admin: a wrong token fails at the door.
 */
async function readBoardOnce(input: { provider: string; boardToken: string; evidenceUrl: string }): Promise<{ ok: boolean; jobs: number; reason?: string; detail?: string }> {
  const read = await readOneSource({
    id: 0, companyId: 0, provider: input.provider, boardToken: input.boardToken, evidenceUrl: input.evidenceUrl,
    status: "unverified", lastFetchedAt: null, etag: null, lastCount: null,
  } as CatalogSourceRow);
  const result = read.result;
  // D-1111: a reader that can say what it saw says it here, so the admin's refusal is diagnosable.
  const detail = (result as { detail?: string }).detail;
  if (!result.ok) return { ok: false, jobs: 0, reason: result.reason ?? "the board did not answer", ...(detail ? { detail } : {}) };
  return { ok: true, jobs: result.notModified ? 0 : result.jobs.length };
}

/**
 * JOBS-source-create-bounded (owner, 21 Dec 2026): a create that reads a board must answer. Razorpay's board
 * left POST /api/admin/job-sources open for five minutes and then killed the Worker, so the admin could not
 * tell whether the row was written. The read is now bounded and its timeout is a plain refusal the admin can
 * act on, not an exception.
 */
export const BOARD_READ_TIMEOUT_MS = 20_000;

/**
 * How long the repoint route waits for the board it is about to adopt (D-1127, owner, 24 Dec 2026).
 *
 * A per-org careers_page board is read one posting page at a time on its own host, so proving it answers takes
 * minutes where every other provider answers in one request: Deel's 218 postings measured 219 s. The route's
 * twenty-second default refused a board that reads perfectly well, which is the same bug the sweep's per-org path
 * had. Only careers_page gets the longer deadline; every other provider keeps BOARD_READ_TIMEOUT_MS, and the
 * refusal always quotes the deadline it actually applied. A request the proxy cuts before the deadline leaves the
 * row unchanged, and the sweep still reads the board.
 */
export function boardReadTimeoutFor(provider: string): number {
  return provider === "careers_page" ? PER_ORG_SITEMAP_DEADLINE_MS : BOARD_READ_TIMEOUT_MS;
}
async function readBoardWithin(
  read: Promise<{ ok: boolean; jobs: number; reason?: string; detail?: string }>,
  timeoutMs: number,
): Promise<{ ok: boolean; jobs: number; reason?: string; detail?: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: false; jobs: 0; reason: string; detail?: string }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, jobs: 0, reason: `the board did not answer within ${Math.round(timeoutMs / 1000)} seconds` }), timeoutMs);
  });
  try {
    return await Promise.race([read, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Rows one company's page considers when it picks the source to serve; a company has a handful, never twenty. */
export const JOB_SOURCE_ROWS_PER_COMPANY = 20;
/** Published-row lookups are bounded; a company's catalog rows are in the hundreds, not the tens of thousands. */
export const JOB_SOURCE_PUBLISHED_ROWS = 5_000;

/**
 * Z7 (owner, 22 Dec 2026): which source row answers for a company. The newest row used to answer, so attaching a
 * second board to a company that was already serving jobs could blank its page: a brand-new unverified row shadowed
 * the working one, and the route answered "no source" while the old source's rows sat in the table. The page is
 * served by the source that has actually published, and only then by freshness:
 *   0. a source with published rows (any row in catalogJobs) - real jobs beat every other consideration;
 *   1. a source that could publish (verified or failing) but has not yet;
 *   2. an unverified source, which the catalog never reads.
 * Inside a rank the freshest read wins, then the newest row.
 */
export function pickServedSource<T extends { id: number; status: JobSourceStatus; lastFetchedAt?: Date | null }>(
  rows: readonly T[],
  publishedSourceIds: ReadonlySet<number>,
): T | null {
  if (rows.length === 0) return null;
  // OPS-dead-source-status (owner, 25 Dec 2026): a dead board ranks below even an unverified one. Both are served
  // without a scheduled read, but an unverified row is a board nobody has read yet and a dead one is a board that is
  // gone - opening the page must not keep choosing it, and it must never be read as a state a retry recovers.
  const rank = (row: T) => (publishedSourceIds.has(row.id) ? 0 : row.status === "dead" ? 3 : row.status === "unverified" ? 2 : 1);
  const freshness = (row: T) => row.lastFetchedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  return [...rows].sort((a, b) => rank(a) - rank(b) || freshness(b) - freshness(a) || b.id - a.id)[0] ?? null;
}

const STALE_AFTER_MS = 60 * 60 * 1000; // fetch on open when older than 1 hour
const REFRESH_CACHE_MS = 60 * 1000; // at most one refresh trigger per minute

const createSourceBodySchema = z
  .object({
    companySlug: z.string().min(1).max(48),
    provider: jobCatalogProviderSchema,
    boardToken: z.string().min(1).max(120),
    evidenceUrl: z.string().url().max(2048),
  })
  .strict();

const EMPTY_FACETS = { locations: {}, levels: {}, functions: {} };

/** How long a seed may publish inside the read that admitted it (JOBS-seed-publishes). A one-request board answers in
 *  well under a second; a paged board that misses this leaves the read honest and the hourly sweep picks it up. */
const SEED_PUBLISH_TIMEOUT_MS = 15_000;

function publishedTime(job: StoredCatalogJob): number | null {
  if (!job.publishedAt) return null;
  const time = Date.parse(job.publishedAt);
  return Number.isNaN(time) ? null : time;
}

/** D-193 §4.2: careers-site jobs newest first, undated last, id descending as
 *  the stable tiebreak so the offset cursor never repeats or skips a job. */
function newestFirst(a: StoredCatalogJob, b: StoredCatalogJob): number {
  const at = publishedTime(a);
  const bt = publishedTime(b);
  if (at !== null && bt !== null && at !== bt) return bt - at;
  if (at === null && bt !== null) return 1;
  if (at !== null && bt === null) return -1;
  return b.id - a.id;
}

/**
 * JOBS-route-timing: a jobs read slower than this earns a line. The gate is the point - this is the busiest read on the
 * site, so a line per request would be log volume we pay for and noise that buries the lines worth reading. Gated this
 * way the log is self-selecting: it appears exactly when a read was slow, and stays silent otherwise.
 */
export const JOBS_TIMING_SLOW_MS = 750;

/** The default marker sink: one structured line for a slow jobs read, logged and never returned. */
function defaultJobsTiming(line: { slug: string; place: string | null; queryMs: number; totalMs: number; jobs: number; source: string }) {
  console.info("[JobsTiming]", line);
}

export function registerJobCatalogRoutes(app: Express, deps: JobCatalogRouteDeps) {
  const enabled = deps.enabled ?? JOB_CATALOG_ENABLED;
  const now = deps.now ?? (() => new Date());
  const lastRefreshAt = new Map<number, number>();

  app.get("/api/companies/:slug/jobs", async (req, res) => {
    // JOBS-route-timing: the handler's own clock, started before the first store read.
    const handlerStartedAt = performance.now();
    const unavailable = { jobs: [], facets: EMPTY_FACETS, source: null, syncedAt: null, completeness: "unavailable" as const };
    if (!enabled) {
      res.set("Cache-Control", "public, max-age=60");
      return res.json(unavailable);
    }
    try {
      const company = await deps.store.findCompanyBySlug(String(req.params.slug).slice(0, 48));
      if (!company) return res.status(404).json({ error: "Unknown company" });
      const source = await deps.store.getSourceForCompany(company.id);
      // Z7 (owner, 22 Dec 2026): a company with a registered row is never served as "no source at all". An unverified
      // row answers with the row and its status, so a wired-but-unverified company says so instead of looking like one
      // nobody ever touched; only a company with no row answers the empty "unavailable" body.
      if (!source) {
        res.set("Cache-Control", "public, max-age=60");
        // A company nobody has touched keeps answering exactly what it answered before: no new key, no new value.
        // A company whose row exists but has never published says so, because "we have never read this board" and
        // "nobody has ever added this company" are different answers and the page could not tell them apart (#7566).
        const hidden = deps.findSourceForCompany ? await deps.findSourceForCompany(company.id).catch(() => null) : null;
        if (!hidden) return res.json(unavailable);
        // lastAttemptAt alone would read as "it tried recently, so it is fine". The refusal count is what makes the
        // pair honest: three Workday rows were attempted at 12:00:27Z and refused, and 0 versus 3 says which.
        return res.json({
          ...unavailable,
          sourceState: "never-read" as const,
          lastAttemptAt: hidden.lastAttemptAt ?? null,
          consecutiveRefusals: hidden.consecutiveRefusals ?? 0,
        });
      }
      // Fetch on open: a source stale for over an hour refreshes, at most one
      // trigger per minute. An unverified row is never synced (the catalog reads only verified and failing), so
      // opening the page must not publish it either.
      const fetchedAt = source.lastFetchedAt?.getTime() ?? 0;
      // A dead row is never read, here or in the sweep: opening the page must not be a way to re-read a board an
      // operator has retired.
      if (source.status !== "unverified" && source.status !== "dead" && now().getTime() - fetchedAt > STALE_AFTER_MS) {
        const last = lastRefreshAt.get(source.id) ?? 0;
        if (now().getTime() - last > REFRESH_CACHE_MS) {
          lastRefreshAt.set(source.id, now().getTime());
          deps.maybeRefresh({ ...source });
        }
      }
      const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase().slice(0, 120) : "";
      const location = typeof req.query.location === "string" ? req.query.location.trim().toLowerCase().slice(0, 120) : "";
      const preferLocation = typeof req.query.preferLocation === "string" ? req.query.preferLocation.trim().slice(0, 200) : "";
      const levelParam = typeof req.query.level === "string" ? Number(req.query.level) : NaN;
      const fn = typeof req.query.function === "string" ? req.query.function.trim().toLowerCase().slice(0, 60) : "";
      const cursor = typeof req.query.cursor === "string" && /^\d+$/.test(req.query.cursor) ? req.query.cursor : null;
      const offset = cursor === null ? 0 : Number(cursor);

      // OPS-dead-source-retire: a dead row is an operator saying this board is gone, so its postings are not served
      // even before the retire below has closed them. The page answers with the row and no jobs rather than a 500 or a
      // list of dead links.
      // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): a source whose host is on REFUSED_CAREER_HOSTS is not
      // served either. The rows already written stay in the catalog, but a page that publishes them is publishing a
      // read the employer's terms forbid, so the refusal wins at the point of serving, not only at the point of reading.
      const refused = refusedSourceHost(source.boardToken);
      const retired = source.status === "dead" || refused !== null;
      const queryStartedAt = performance.now();
      const all = retired ? [] : await deps.store.listCatalogJobs(company.id);
      const queryMs = performance.now() - queryStartedAt;
      const open = all.filter((job) => !job.closedAt).sort(newestFirst);
      const queried = q ? open.filter((job) => job.title.toLowerCase().includes(q) || job.snippet.toLowerCase().includes(q)) : open;
      const places = await loadJobPlaceResolver();
      // One location option per place, counted the way choosing it filters (FIRSTVISIT-location-facets).
      const facets = {
        locations: jobPlaceFacets(queried.map(job => ({ locations: job.locations, workMode: job.workMode, count: 1 })), places),
        levels: {} as Record<string, number>, functions: {} as Record<string, number>,
      };
      for (const job of queried) {
        facets.levels[String(job.level)] = (facets.levels[String(job.level)] ?? 0) + 1;
        if (job.jobFunction) facets.functions[job.jobFunction] = (facets.functions[job.jobFunction] ?? 0) + 1;
      }
      // D-753: apply the seeker's preferred location on the first request by picking the busiest matching
      // facet place with the same shared matcher the client used, so the page makes one request. An
      // explicit `location` filter wins and never reports an applied preference.
      const matchingPlaces = preferLocation && !location
        ? Object.entries(facets.locations).filter(([place]) => jobMatchesLocation([place], preferLocation)).sort(([, a], [, b]) => b - a)
        : [];
      const appliedLocation = matchingPlaces[0]?.[0] ?? "";
      const preferredLocation = preferLocation && !location
        ? { place: appliedLocation || null, others: Math.max(0, matchingPlaces.length - 1) }
        : undefined;
      const effectiveLocation = location || appliedLocation;
      const matchesLocation = effectiveLocation ? places.matcher(effectiveLocation) : null;
      const filtered = queried.filter(
        (job) =>
          (!matchesLocation || matchesLocation(job.locations, job.workMode)) &&
          (!Number.isInteger(levelParam) || job.level === levelParam) &&
          (!fn || (job.jobFunction ?? "").toLowerCase() === fn)
      );
      const page = filtered.slice(offset, offset + JOB_CATALOG_PAGE_SIZE);
      const nextCursor = offset + JOB_CATALOG_PAGE_SIZE < filtered.length ? String(offset + JOB_CATALOG_PAGE_SIZE) : null;
      // The offset a part-read board resumes from, read once so the completeness rule and its coverage cannot disagree.
      const resumeOffset = boardCursorOffset(source.etag);
      // JOBS-absence-by-pass (owner, 25 Dec 2026): a pass that ended at our reader's posting cap cleared the cursor without
      // reading a whole board, and a cleared cursor on its own is what the floor rule below reads as complete. Genpact
      // showed the cost: the page said complete over 1,185 postings at 05:00:25Z and the same board had given 1,274 two
      // hours later. A cap end says partial, with no coverage claim, because there is no resume point to report.
      const endedAtCap = boardEndedAtCap(source.etag);
      const servedAt = now();
      const servedState = sourceReadState(source, servedAt);
      const body = {
        // The public API contract carries only these fields; storage-only catalog columns stay out.
        jobs: page.map((job) => ({
          id: job.id, companyId: job.companyId, sourceId: job.sourceId, externalId: job.externalId,
          title: job.title, rawLocation: job.rawLocation, locations: job.locations, workMode: job.workMode,
          department: job.department, jobFunction: job.jobFunction, level: job.level, applyUrl: job.applyUrl,
          snippet: job.snippet, publishedAt: job.publishedAt,
        })),
        nextCursor,
        ...(cursor === null ? {} : { total: filtered.length }),
        facets,
        // JOBS-unread-state (owner, 31 Dec 2026): the page says what the row can prove. A verified row whose last
        // successful read is past the twelve-hour clock is served as `stale` with the row's own status beside it, so a
        // board nobody has managed to read stops claiming it was checked. Nothing is written here: the sweep's
        // selection and retry clocks are untouched, and a row that is not stale serves exactly the payload it served
        // before (storedStatus and unreadForMs are absent unless the state differs).
        source: {
          companyId: source.companyId, provider: source.provider, boardToken: source.boardToken, evidenceUrl: source.evidenceUrl,
          status: servedState,
          ...(servedState === source.status ? {} : { storedStatus: source.status }),
          ...(servedState === "stale" ? { unreadForMs: sourceUnreadForMs(source, servedAt) } : {}),
          ...(refused ? { refused: true as const } : {}),
        },
        syncedAt: source.lastFetchedAt ? source.lastFetchedAt.toISOString() : null,
        // D-175 honesty (owner, 21 Dec 2026): a verified source that has written no rows yet is not "complete".
        // Verified plus complete plus jobs: [] told an admin the wiring worked while a seeker saw nothing to ask
        // about; the create records the board's count but the rows only arrive at the next sync.
        // A board the sweep has only partly read carries a resume cursor: its rows are real and are published, but the
        // board is not the whole list yet, so it says partial until the cursor clears.
        // JOBS-accumulate (owner, 24 Dec 2026): "complete" answers the question a reader is asking - has this board ever
        // been read in full - not "did the last pass happen to finish". A board read whole once keeps saying complete
        // while the next pass runs, and `boardCoverage` carries where that pass has reached, so the two facts stay
        // separate instead of the label alternating every time a pass starts.
        // A verified board with rows is complete unless a pass is in flight and no pass has ever landed (D-175, kept as
        // the floor). Once a whole pass lands the marker keeps the label complete through every later pass, so it no
        // longer alternates every time a walk restarts.
        // A retired board has nothing to be complete about: "partial" would promise a page that will never fill.
        completeness: (retired ? "unavailable" : source.status === "verified" && all.length > 0
          && (boardReadWholeEver(source.etag) || (!isPartialBoardCursor(source.etag) && !endedAtCap)) ? "complete" : "partial") as "complete" | "partial" | "unavailable",
        // JOBS-workday-count-unobservable (owner, 26 Dec 2026, D-1283): the cap is ours, not the provider's, and a
        // listing whose last pass ended at it says so beside the count. Without this, a board larger than the cap
        // (genpact: 2,000 or 2,117?) cannot be told from a board of exactly the cap. Additive: a board read whole
        // carries no such key, and every existing key keeps its meaning for older clients.
        ...(endedAtCap ? { passEndedAt: "cap" as const } : {}),
        // JOBS-accumulate (owner, 23 Dec 2026): "partial" alone left the page saying a board was incomplete without
        // saying how incomplete. A cursor row now carries how many postings the page holds and where the next sweep
        // resumes, so the page states the slice it is showing. No board total: Workday caps its own count at 2000.
        ...(resumeOffset === null ? {} : { boardCoverage: { published: open.length, resumesAt: resumeOffset } }),
        ...(preferredLocation ? { preferredLocation } : {}),
      };
      companyJobsResponseSchema.parse(body);
      const totalMs = Math.round(performance.now() - handlerStartedAt);
      const slowAfter = deps.jobsTimingSlowMs ?? JOBS_TIMING_SLOW_MS;
      if (queryMs >= slowAfter || totalMs >= slowAfter) {
        (deps.logJobsTiming ?? defaultJobsTiming)({
          slug: company.slug, place: preferLocation || location || null,
          queryMs: Math.round(queryMs), totalMs, jobs: filtered.length, source: source.status,
        });
      }
      res.set("Cache-Control", "public, max-age=60");
      res.json(body);
    } catch (error) {
      // POOL-queue-bound (1 Jan 2027): this is the endpoint a person lands on. A pool refusal means the query never ran,
      // so it answers the retryable 503 the browser retries on rather than a 500 with a sentence nothing acts on.
      if (isPoolQueueFull(error)) {
        notePoolBusyRefusal();
        return res.status(503).set("Cache-Control", "no-store").set("Retry-After", "1").json({ error: POOL_BUSY_MESSAGE });
      }
      captureServerError(error, { route: "/api/companies/:slug/jobs" });
      res.status(500).json({ error: "We could not load the job catalog right now" });
    }
  });

  /**
   * OPS-job-sources-list: the read half of every admin write on a source. Admin only, newest first, and it never
   * returns anything but the row itself - no jobs, no accounts.
   */
  app.get("/api/admin/job-sources", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") return res.status(403).json({ error: "Admin only" });
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
    const slug = typeof req.query.slug === "string" ? req.query.slug.trim() : "";
    const rawCompanyId = req.query.companyId === undefined ? null : Number(req.query.companyId);
    if (rawCompanyId !== null && (!Number.isInteger(rawCompanyId) || rawCompanyId <= 0)) {
      return res.status(400).json({ error: "Invalid company id" });
    }
    let companyId = rawCompanyId ?? undefined;
    if (slug) {
      const company = await deps.store.findCompanyBySlug(slug);
      if (!company) return res.status(404).json({ error: "Unknown company" });
      companyId = company.id;
    }
    // OPS-job-sources-filter: a filter that is accepted and ignored is worse than one that is refused, because the
    // caller believes it asked a question and got an answer. An unknown status is a 400, never a silent full list.
    const rawStatus = typeof req.query.status === "string" ? req.query.status.trim() : "";
    if (rawStatus && rawStatus !== "verified" && rawStatus !== "unverified" && rawStatus !== "failing" && rawStatus !== "dead") {
      return res.status(400).json({ error: "Invalid status" });
    }
    const status: JobSourceStatus | undefined = rawStatus ? rawStatus as JobSourceStatus : undefined;
    const [sources, total] = await Promise.all([
      deps.store.listJobSources({ companyId, status, limit }),
      deps.store.countJobSources({ companyId, status }),
    ]);
    // OPS-job-sources-truncation: a page shorter than the match says so, so nobody reads 200 as "all of them".
    return res.json({ sources, total, truncated: sources.length < total });
  });

  app.post("/api/admin/job-sources", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.create_denied", outcome: "denied" }).catch(() => undefined);
      return res.status(403).json({ error: "Admin only" });
    }
    const parsed = createSourceBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid job source" });
    const progress: { step: CreateStep } = { step: "company lookup" };
    const deadlineMs = deps.createDeadlineMs ?? CREATE_DEADLINE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<{ timedOut: true }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), deadlineMs);
    });
    try {
      // Promise.race subscribes to both promises, so a create that settles after the deadline is consumed here
      // rather than escaping as an unhandled rejection.
      const outcome = await Promise.race([
        createSource(parsed.data, identity.account.id, res, progress).then((sent) => ({ sent })),
        deadline,
      ]);
      if ("timedOut" in outcome) {
        void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.create_timeout", outcome: "failure", resourceType: "company_job_source" }).catch(() => undefined);
        if (res.headersSent) return undefined;
        return res.status(504).json({
          error: `The job source create did not finish within ${Math.round(deadlineMs / 1000)} seconds; it was still at the ${progress.step} step. Check whether the source was written before retrying.`,
          code: "create_timeout",
          step: progress.step,
        });
      }
      return outcome.sent;
    } catch (error) {
      if (error instanceof JobSourceAlreadyRegisteredError) {
        void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.create_conflict", outcome: "failure", resourceType: "company_job_source", resourceId: error.existing?.id }).catch(() => undefined);
        if (res.headersSent) return undefined;
        return res.status(409).json({
          error: error.existing
            ? `This board is already registered as job source ${error.existing.id} (status ${error.existing.status}). Delete that source and create it again to replace it.`
            : "This board is already registered. Delete the existing source and create it again to replace it.",
          code: "already_registered",
          sourceId: error.existing?.id ?? null,
        });
      }
      // A create that throws used to reach the client as a Worker exception page, which tells the admin nothing
      // about whether the row was written. Every failure now comes back as JSON with a reason.
      captureServerError(error, { route: "POST /api/admin/job-sources" });
      if (res.headersSent) return undefined;
      return res.status(500).json({ error: "The job source could not be created. Nothing was written.", code: "create_failed" });
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  /**
   * JOBS-source-verify (owner, 21 Dec 2026): a source created before verify-on-create sits unverified forever, and
   * neither create (the unique index refuses a second row) nor delete-then-create (it throws the row's history away)
   * can fix it. This is the missing verb: re-read the board, and only if it answers, mark that row verified with the
   * count and the time it answered. A failed read leaves the row exactly as it was and says why.
   */
  const sourceStatusBodySchema = z.object({
    status: z.enum(["dead", "verified"]),
    /**
     * OPS-dead-source-reason (owner, 25 Dec 2026): three rows were marked dead with no record of why. The reason is
     * part of the body now and is written to `lastFailure`, the column the reader's own failure strings use, which is
     * varchar(500) - so a longer reason is refused at the edge rather than silently cut down to a sentence fragment.
     * Omitting it leaves the status-only call exactly as it was.
     */
    reason: z.string().trim().min(1).max(500).optional(),
  }).strict();

  /**
   * OPS-dead-source-status (owner, 25 Dec 2026): the action that writes a source's status by hand, and the only way
   * into `dead`. Two values and no others, because both directions are a person's judgement and either one alone
   * moves the hole: `dead` is an operator saying this board is gone and no run should read it again, and `verified`
   * is an operator saying try this board again.
   *
   * Marking a source verified puts it back in the sweep deliberately, not incidentally: `verified` is in
   * SYNCABLE_SOURCE_STATUSES, and this action leaves lastFetchedAt alone, so a source that was never read is due on
   * the sweep's existing "never fetched" rule. The next read then either earns the mark (a successful fetch keeps
   * verified) or writes the failure and its reason onto the row (markFetchFailed sets failing and lastFailure). The
   * operator's mark is a decision to re-test, never a claim that the board answers.
   *
   * It writes status and, without a reason, nothing else - not lastFailure, not lastCount, not etag, not lastFetchedAt.
   * JOBS-source-failure-state: with a reason it also records that reason as the failure in force and as the last
   * failure ever recorded, with its time. Setting the status a source already has is a no-op: no write, no second
   * activity line, no error.
   */
  app.post("/api/admin/job-sources/:id/status", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.status_denied", outcome: "denied" }).catch(() => undefined);
      return res.status(403).json({ error: "Admin only" });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid job source id" });
    const parsed = sourceStatusBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Send status "dead" or "verified"', code: "invalid_status" });
    const next = parsed.data.status;
    const reason = parsed.data.reason ?? null;
    const source = await deps.store.findSourceById(id);
    if (!source) return res.status(404).json({ error: "Unknown job source" });
    if (source.status === next) {
      if (!reason) {
        // Idempotent: the operator asked for the state the row is already in. Nothing is written and nothing is logged.
        return res.json({ changed: false, source, reason: `the source is already ${next}` });
      }
      // A reason on a row that is already in the asked-for state still records it. The rows that prompted this arrived
      // without one, and asking again with the same status is how an operator gives them one; the status does not move,
      // so this cannot become a second way to change it.
      const recorded = await deps.store.setSourceStatus(id, next, reason);
      if (!recorded) return res.status(404).json({ error: "Unknown job source" });
      void deps.recordActivity?.({
        actorUserId: identity.account.id, action: "job_source.status_reason_recorded",
        outcome: "success", resourceType: "company_job_source", resourceId: id,
      }).catch(() => undefined);
      return res.json({ changed: true, from: next, source: recorded, reason: `the source was already ${next}; the reason was recorded` });
    }
    const updated = reason ? await deps.store.setSourceStatus(id, next, reason) : await deps.store.setSourceStatus(id, next);
    if (!updated) return res.status(404).json({ error: "Unknown job source" });
    // OPS-dead-source-retire: the mark carries its consequence in the same call, so a dead row cannot keep serving the
    // postings it published. A `verified` mark retires nothing - it is the operator asking for the board to be read
    // again, and the read decides what the rows are.
    if (next === "dead") await deps.store.retireSourceJobs(id);
    void deps.recordActivity?.({
      actorUserId: identity.account.id, action: next === "dead" ? "job_source.marked_dead" : "job_source.marked_verified",
      outcome: "success", resourceType: "company_job_source", resourceId: id,
    }).catch(() => undefined);
    return res.json({ changed: true, from: source.status, source: updated });
  });

  app.post("/api/admin/job-sources/:id/verify", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.verify_denied", outcome: "denied" }).catch(() => undefined);
      return res.status(403).json({ error: "Admin only" });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid job source id" });
    const progress: { step: CreateStep } = { step: "company lookup" };
    const deadlineMs = deps.createDeadlineMs ?? CREATE_DEADLINE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<{ timedOut: true }>((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), deadlineMs); });
    try {
      const outcome = await Promise.race([
        verifySource(id, identity.account.id, res, progress).then((sent) => ({ sent })),
        deadline,
      ]);
      if ("timedOut" in outcome) {
        void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.verify_timeout", outcome: "failure", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
        if (res.headersSent) return undefined;
        return res.status(504).json({
          error: `The job source verify did not finish within ${Math.round(deadlineMs / 1000)} seconds; it was still at the ${progress.step} step. Nothing was changed.`,
          code: "verify_timeout",
          step: progress.step,
        });
      }
      return outcome.sent;
    } catch (error) {
      captureServerError(error, { route: "POST /api/admin/job-sources/:id/verify" });
      if (res.headersSent) return undefined;
      return res.status(500).json({ error: "The job source could not be verified. Nothing was changed.", code: "verify_failed" });
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  async function verifySource(id: number, actorUserId: number, res: ExpressResponse, progress: { step: CreateStep }): Promise<ExpressResponse> {
    const source = await deps.store.findSourceById(id);
    if (!source) return res.status(404).json({ error: "Unknown job source" });
    progress.step = "board read";
    const read = await readBoardWithin(
      (deps.readBoard ?? readBoardOnce)({ provider: source.provider, boardToken: source.boardToken, evidenceUrl: source.evidenceUrl }),
      deps.boardReadTimeoutMs ?? BOARD_READ_TIMEOUT_MS,
    );
    if (!read.ok) {
      void deps.recordActivity?.({ actorUserId, action: "job_source.verify_refused", outcome: "denied", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.status(422).json({
        error: `The board did not answer as a ${source.provider} board for this source: ${read.reason ?? "no jobs returned"}${read.detail ? ` - ${read.detail}` : ""}. The source is unchanged.`,
        code: "board_unproven",
      });
    }
    // JOBS-empty-admission (owner, 22 Dec 2026): verifying a row is the same claim the create makes - this board is
    // this company's - so a zero-posting read cannot prove it here either. The row is left exactly as it was.
    if (read.jobs < 1) {
      void deps.recordActivity?.({ actorUserId, action: "job_source.verify_empty_refused", outcome: "denied", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.status(422).json({
        error: `The ${source.provider} board answered but returned 0 postings, so it does not prove this source is wired. The source is unchanged; retry once the board lists at least one role.`,
        code: "board_empty",
        jobs: read.jobs,
      });
    }
    progress.step = "insert";
    const updated = await deps.store.markSourceVerified(id, { lastCount: read.jobs, lastFetchedAt: (deps.now ?? (() => new Date()))() });
    if (!updated) return res.status(404).json({ error: "Unknown job source" });
    void deps.recordActivity?.({ actorUserId, action: "job_source.verified", outcome: "success", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
    // PERF-source-never-synced: verifying a board proves it, so publish it now through the sweep's write path
    // rather than leaving the row to the next hourly run.
    if (enabled) deps.maybeRefresh({ ...updated });
    return res.json({ source: { ...updated, jobs: read.jobs } });
  }

  /**
   * D-1103 (3)(b): re-point a company's job source at a different provider, proof-gated.
   *
   * A deployed provider does not re-point an existing row: Freshworks served 0 jobs on a verified Lever row while
   * its SmartRecruiters board answered 114. The supported write paths could add a source but never replace one, so
   * the only way to fix it was a hand edit of production, which is exactly what this refuses to be.
   *
   * The new board is read first, and the row is replaced only when that read returns jobs. A read that fails, or
   * answers with nothing, leaves the row exactly as it was and says why. Re-running it on a company already on the
   * new board writes nothing and says so.
   */
  app.post("/api/admin/job-sources/:id/repoint", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repoint_denied", outcome: "denied" }).catch(() => undefined);
      return res.status(403).json({ error: "Admin only" });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid job source id" });
    // The board schema is strict, so the company is read off the body first and the board is parsed without it.
    const { companyId: claimedCompanyIdRaw, ...boardBody } = (req.body ?? {}) as Record<string, unknown>;
    const parsed = jobsIndexBoardSourceSchema.safeParse(boardBody);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid board", code: "invalid_board" });
    const next = parsed.data;
    // OPS-repoint-company-guard (owner, 22 Dec 2026): a route that takes an :id must refuse an id that belongs to
    // a different record than the body claims. On 22 Dec a re-point meant for company 258 was sent to source id
    // 258, which is company 297's row, and it moved Odeko's source onto Freshworks' board. Naming the company is
    // now required, and a row that belongs to another company is refused before the board is even read.
    const claimedCompanyId = Number(claimedCompanyIdRaw);
    if (!Number.isInteger(claimedCompanyId) || claimedCompanyId <= 0) {
      return res.status(400).json({ error: "Name the company this source belongs to: send companyId with the board.", code: "company_id_required" });
    }
    const source = await deps.store.findSourceById(id);
    if (!source) return res.status(404).json({ error: "Unknown job source" });
    if (source.companyId !== claimedCompanyId) {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repoint_refused", outcome: "denied", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.status(409).json({
        error: `Job source ${id} belongs to company ${source.companyId}, not ${claimedCompanyId}. Nothing was changed.`,
        code: "company_mismatch",
      });
    }
    const unchanged = source.provider === next.provider && source.boardToken === next.boardToken && source.evidenceUrl === next.evidenceUrl;
    const read = await readBoardWithin(
      (deps.readBoard ?? readBoardOnce)({ provider: next.provider, boardToken: next.boardToken, evidenceUrl: next.evidenceUrl }),
      deps.boardReadTimeoutMs ?? boardReadTimeoutFor(next.provider),
    );
    if (!read.ok) {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repoint_refused", outcome: "denied", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.status(422).json({
        error: `The board did not answer as a ${next.provider} board: ${read.reason ?? "no jobs returned"}${read.detail ? ` - ${read.detail}` : ""}. The source is unchanged.`,
        code: "board_unproven",
      });
    }
    if (read.jobs < 1) {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repoint_refused", outcome: "denied", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.status(422).json({ error: `The ${next.provider} board answered with no jobs, which does not prove it is this company's. The source is unchanged.`, code: "board_empty" });
    }
    if (unchanged) {
      // Idempotent: the company is already on this board and it still answers. Nothing is written.
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repoint_unchanged", outcome: "success", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.json({ changed: false, source: { ...source, jobs: read.jobs }, reason: "the source already names this board" });
    }
    const updated = await deps.store.repointSource(id, { provider: next.provider, boardToken: next.boardToken, evidenceUrl: next.evidenceUrl, lastCount: read.jobs, verifiedAt: (deps.now ?? (() => new Date()))() });
    if (!updated) return res.status(404).json({ error: "Unknown job source" });
    void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.repointed", outcome: "success", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
    if (enabled) deps.maybeRefresh({ ...updated });
    return res.json({ changed: true, from: { provider: source.provider, boardToken: source.boardToken }, source: { ...updated, jobs: read.jobs } });
  });

  /**
   * JOBS-source-delete (owner, 21 Dec 2026): a source could be created and never removed, and the catalog read
   * took the first row the database happened to return, so a wrong board (Talkdesk verified against an empty
   * Ashby board while its real board is Greenhouse talkdesk2 with 44 roles) was permanent. The delete removes the
   * source and the catalog rows it wrote, so a replacement does not inherit the wrong board's jobs.
   */
  app.delete("/api/admin/job-sources/:id", async (req: Request, res: ExpressResponse) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in required" });
    if (identity.account.role !== "admin") {
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.delete_denied", outcome: "denied" }).catch(() => undefined);
      return res.status(403).json({ error: "Admin only" });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid job source id" });
    try {
      const result = await deps.store.deleteJobSource(id);
      if (!result.deleted) return res.status(404).json({ error: "Unknown job source" });
      void deps.recordActivity?.({ actorUserId: identity.account.id, action: "job_source.deleted", outcome: "success", resourceType: "company_job_source", resourceId: id }).catch(() => undefined);
      return res.json({ deleted: true, id, jobs: result.jobs });
    } catch (error) {
      captureServerError(error, { route: "DELETE /api/admin/job-sources/:id" });
      if (res.headersSent) return undefined;
      return res.status(500).json({ error: "The job source could not be deleted.", code: "delete_failed" });
    }
  });

  async function createSource(
    body: z.infer<typeof createSourceBodySchema>,
    actorUserId: number,
    res: ExpressResponse,
    progress: { step: CreateStep },
  ): Promise<ExpressResponse> {
    const company = await deps.store.findCompanyBySlug(body.companySlug);
    if (!company) return res.status(404).json({ error: "Unknown company" });
    progress.step = "board read";
    const read = await readBoardWithin(
      (deps.readBoard ?? readBoardOnce)({ provider: body.provider, boardToken: body.boardToken, evidenceUrl: body.evidenceUrl }),
      deps.boardReadTimeoutMs ?? BOARD_READ_TIMEOUT_MS,
    );
    if (!read.ok) {
      void deps.recordActivity?.({ actorUserId, action: "job_source.create_refused", outcome: "denied", resourceType: "company_job_source" }).catch(() => undefined);
      return res.status(422).json({
        error: `The board did not answer as a ${body.provider} board for this token: ${read.reason ?? "no jobs returned"}${read.detail ? ` - ${read.detail}` : ""}`,
        code: "board_unproven",
      });
    }
    // JOBS-empty-admission (owner, 22 Dec 2026): a proof read that returns no postings is not proof of a wired
    // source. Verified means "this board answered as this company's", and a zero-posting read cannot tell a board
    // that is genuinely empty from a token that points at the wrong tenant or at a page our reader cannot parse.
    // Written verified, that row then serves an empty company for as long as the employer stays quiet, and nothing
    // alerts on it: a zero read is a success, not a failure. The re-point route already refuses this way
    // (code "board_empty"); the create path now answers the same, and the count is in the refusal either way.
    if (read.jobs < 1) {
      void deps.recordActivity?.({ actorUserId, action: "job_source.create_empty_refused", outcome: "denied", resourceType: "company_job_source" }).catch(() => undefined);
      return res.status(422).json({
        error: `The ${body.provider} board answered but returned 0 postings, so it does not prove this company is wired to it. Nothing was written; retry once the board lists at least one role, or register a different board.`,
        code: "board_empty",
        jobs: read.jobs,
      });
    }
    // The count the read just produced is recorded with the source, so a board that answered once and never again
    // can be told apart from one that is genuinely empty: lastCount says what it held. lastFetchedAt is NOT set
    // here (PERF-source-never-synced, owner 21 Dec 2026): this read proved the board, it did not publish its jobs,
    // and stamping it made the source look read-and-quiet - `isQuietCatalogSource` waits three hours after a read
    // that returned nothing, and `dueBusyFirst` sorts a fetched row behind every never-fetched and busy one. A
    // source created that way could read verified, hold 29 roles on its board, and stay empty on the site.
    progress.step = "insert";
    const source = await deps.store.createJobSource({
      companyId: company.id, provider: body.provider, boardToken: body.boardToken, evidenceUrl: body.evidenceUrl,
      status: "verified", lastCount: read.jobs, lastFetchedAt: null,
    });
    void deps.recordActivity?.({ actorUserId, action: "job_source.created", outcome: "success", resourceType: "company_job_source", resourceId: source.id }).catch(() => undefined);
    // PERF-source-never-synced (owner 21 Dec 2026): the proof read the board, it did not publish its jobs, so a new
    // source waited for the hourly sweep and could sit verified and empty for hours. Publish now - through the
    // sweep's own write path (`syncOneSource` via maybeRefresh), never a second one, so the completeness rules and
    // the dedupe plan are the ones that already guard the catalog.
    if (enabled) {
      const created = await deps.store.findSourceById(source.id).catch(() => null);
      if (created) deps.maybeRefresh({ ...created });
    }
    return res.status(201).json({ source: { ...source, jobs: read.jobs } });
  }
}

/** Default store: drizzle over the 0120 tables. */
export async function createDrizzleJobCatalogStore(): Promise<JobCatalogStore> {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  return {
    async findCompanyBySlug(slug) {
      const rows = await db.select({ id: companies.id, slug: companies.slug }).from(companies).where(eq(companies.slug, slug)).limit(1);
      return rows[0] ?? null;
    },
    async getSourceForCompany(companyId) {
      // Z7 (owner, 22 Dec 2026): the page is served by the row that has published, not by the newest row. A company
      // can hold a replacement board, a re-pointed row and an unverified one at the same time, and the newest of them
      // is often the one with nothing behind it.
      const rows = await db.select().from(companyJobSources).where(eq(companyJobSources.companyId, companyId))
        .orderBy(desc(companyJobSources.id)).limit(JOB_SOURCE_ROWS_PER_COMPANY);
      if (rows.length === 0) return null;
      const published = await db.select({ sourceId: catalogJobs.sourceId }).from(catalogJobs)
        .where(inArray(catalogJobs.sourceId, rows.map(candidate => candidate.id)))
        .limit(JOB_SOURCE_PUBLISHED_ROWS);
      const row = pickServedSource(rows, new Set(published.map(item => item.sourceId)));
      if (!row) return null;
      return toStoredSource(row);
    },
    async listCatalogJobs(companyId) {
      const rows = await db.select().from(catalogJobs).where(eq(catalogJobs.companyId, companyId));
      return rows.map((row) => ({
        id: row.id,
        companyId: row.companyId,
        sourceId: row.sourceId,
        externalId: row.externalId,
        title: row.title,
        rawLocation: row.rawLocation,
        locations: JSON.parse(row.locations) as string[],
        workMode: row.workMode,
        department: row.department,
        jobFunction: row.jobFunction,
        level: row.level,
        applyUrl: row.applyUrl,
        snippet: row.snippet,
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
        closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      }));
    },
    async createJobSource(input) {
      try {
        const result = await db.insert(companyJobSources).values({ ...input, status: input.status ?? "unverified" });
        const id = Number((result as Array<{ insertId?: number }>)[0]?.insertId ?? 0);
        return { id, status: input.status ?? "unverified" };
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const rows = await db.select({ id: companyJobSources.id, companyId: companyJobSources.companyId, status: companyJobSources.status })
          .from(companyJobSources)
          .where(and(eq(companyJobSources.provider, input.provider), eq(companyJobSources.boardToken, input.boardToken)))
          .limit(1);
        throw new JobSourceAlreadyRegisteredError(rows[0] ?? null);
      }
    },
    async findSourceById(id) {
      const rows = await db.select().from(companyJobSources).where(eq(companyJobSources.id, id)).limit(1);
      const row = rows[0];
      if (!row) return null;
      return toStoredSource(row);
    },
    async setSourceStatus(id, status, reason) {
      // Status, and the operator's reason when there is one. lastCount and etag keep describing the last board that
      // answered, and lastFetchedAt keeps being the sync's own record - an operator deciding a board is gone (or worth
      // retrying) is not a read, and must not look like one. The reason goes where a reader's own failure goes, capped
      // at the column's 500 characters. JOBS-source-failure-state: it is also the last failure ever recorded, with its
      // time; a call with no reason writes status and leaves the failure fields, current and history, alone.
      const patch: { status: "dead" | "verified"; lastFailure?: string; lastFailureText?: string; lastFailureAt?: Date } = { status };
      if (reason) {
        const capped = reason.slice(0, 500);
        patch.lastFailure = capped;
        patch.lastFailureText = capped;
        patch.lastFailureAt = new Date();
      }
      await db.update(companyJobSources).set(patch).where(eq(companyJobSources.id, id));
      const rows = await db.select().from(companyJobSources).where(eq(companyJobSources.id, id)).limit(1);
      const row = rows[0];
      if (!row) return null;
      return toStoredSource(row);
    },
    async retireSourceJobs(id) {
      // Every open row the source published is closed at once. closedAt is what the catalog and every reader use to
      // hide a posting, so this is the same retirement the absence-by-pass performs, done on the operator's mark.
      const now = new Date();
      const result = await db.update(catalogJobs).set({ closedAt: now, updatedAt: now })
        .where(and(eq(catalogJobs.sourceId, id), isNull(catalogJobs.closedAt)));
      return Number((result as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
    },
    async markSourceVerified(id, proof) {
      // lastFetchedAt is the catalog's last successful sync and only the sync writes it; the proof's time is the
      // verification time. Writing it here made a never-synced source look fetched (PERF-source-never-synced).
      await db.update(companyJobSources).set({ status: "verified", lastCount: proof.lastCount, verifiedAt: proof.lastFetchedAt }).where(eq(companyJobSources.id, id));
      const rows = await db.select().from(companyJobSources).where(eq(companyJobSources.id, id)).limit(1);
      const row = rows[0];
      if (!row) return null;
      return toStoredSource(row);
    },
    async repointSource(id, next) {
      // The etag belongs to the board that answered, so it is cleared: the next sync must read the new board in
      // full rather than be told "not modified" by the old one's tag.
      await db.update(companyJobSources)
        .set({ provider: next.provider, boardToken: next.boardToken, evidenceUrl: next.evidenceUrl, status: "verified", lastCount: next.lastCount, verifiedAt: next.verifiedAt, etag: null })
        .where(eq(companyJobSources.id, id));
      const rows = await db.select().from(companyJobSources).where(eq(companyJobSources.id, id)).limit(1);
      const row = rows[0];
      if (!row) return null;
      return toStoredSource(row);
    },
    async listJobSources(filter) {
      const rows = await db.select().from(companyJobSources)
        .where(sourceWhere(filter))
        .orderBy(desc(companyJobSources.id))
        .limit(filter.limit);
      return rows.map(toStoredSource);
    },
    async countJobSources(filter) {
      const rows = await db.select({ id: companyJobSources.id }).from(companyJobSources).where(sourceWhere(filter));
      return rows.length;
    },
    async deleteJobSource(id) {
      // The source's own rows go first: a replacement board must not inherit the wrong board's jobs, and the
      // page lists every catalog row a company has regardless of which source wrote it.
      const removed = await db.delete(catalogJobs).where(eq(catalogJobs.sourceId, id));
      const jobs = Number((removed as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
      const sources = await db.delete(companyJobSources).where(eq(companyJobSources.id, id));
      const deleted = Number((sources as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) > 0;
      return { deleted, jobs };
    },
  };
}

/** OPS-job-sources-list: one place for the filter, so the page and the count cannot disagree. */
function sourceWhere(filter: { companyId?: number; status?: JobSourceStatus }) {
  const clauses = [
    filter.companyId === undefined ? undefined : eq(companyJobSources.companyId, filter.companyId),
    filter.status === undefined ? undefined : eq(companyJobSources.status, filter.status),
  ].filter((clause): clause is NonNullable<typeof clause> => clause !== undefined);
  return clauses.length === 0 ? undefined : clauses.length === 1 ? clauses[0] : and(...clauses);
}

/** The row every single-row read returns: the source itself, the failure in force and, when recorded, its history. */
function toStoredSource(row: typeof companyJobSources.$inferSelect): StoredJobSource {
  return {
    id: row.id, companyId: row.companyId, provider: row.provider, boardToken: row.boardToken, evidenceUrl: row.evidenceUrl,
    status: row.status, lastFetchedAt: row.lastFetchedAt, etag: row.etag, lastCount: row.lastCount,
    lastFailure: row.lastFailure ?? null,
    // JOBS-source-failure-state: additive, and only when a failure history was ever recorded.
    ...(row.lastFailureText == null ? {} : { lastFailureText: row.lastFailureText }),
    ...(row.lastFailureAt == null ? {} : { lastFailureAt: row.lastFailureAt }),
  };
}

/** Default refresher: run one source through the sync pipeline, errors swallowed. */
/**
 * PAGE-REFRESH-observable (31 Dec 2026): the page-open refresh used to be fire-and-forget with its errors caught
 * into Sentry and nothing written to the row, so a refresh that failed, was dropped when the response ended, or
 * never ran at all left exactly the same evidence as one that never triggered. Intuit sat 26 hours stale, verified,
 * while three page opens produced no way to tell which of those had happened.
 *
 * Every trigger now claims a durable jobRuns row before it reads anything and completes it after, so:
 *   - a claimed row that never completes IS the record of a dropped refresh (its lease expires two minutes later);
 *   - a completed row names the outcome - read, throttled, refused or failed - in its own error column;
 *   - a duplicate claim means another instance owns this source-minute, so the read happens once.
 * The row is the same mechanism scheduled jobs already use, not a second one.
 */
export const PAGE_REFRESH_JOB_NAME = "job-catalog-page-refresh";
const PAGE_REFRESH_LEASE_MS = 2 * 60 * 1000;

/** The durable outcome line for one page-open read, in the words a person or a monitor can act on. */
export function pageRefreshOutcome(outcome: CatalogSyncOutcome): { status: "succeeded" | "failed"; error: string | null } {
  if (outcome.ok) return { status: "succeeded", error: null };
  const kind = outcome.held ?? "failed";
  return { status: "failed", error: `page-open refresh ${kind}`.slice(0, 500) };
}

export function createJobCatalogRefresher(
  runStore: JobRunStore = createMysqlJobRunStore(),
  clock: () => Date = () => new Date(),
  syncStoreFactory: () => Promise<Awaited<ReturnType<typeof createDrizzleCatalogSyncStore>>> = createDrizzleCatalogSyncStore,
): (source: CatalogSourceRow) => void {
  return (source) => {
    const startedAt = clock();
    const windowKey = `source-${source.id}-${Math.floor(startedAt.getTime() / 60_000)}`;
    const leaseOwner = `page-open-${windowKey}`;
    void (async () => {
      const claim = await runStore.insertRunning({
        jobName: PAGE_REFRESH_JOB_NAME,
        windowKey,
        leaseOwner,
        startedAt,
        leaseExpiresAt: new Date(startedAt.getTime() + PAGE_REFRESH_LEASE_MS),
      });
      if (claim === "duplicate") return;
      const store = await syncStoreFactory();
      const outcome = await syncOneSource(source, store, startedAt);
      const record = pageRefreshOutcome(outcome);
      await runStore.complete({
        jobName: PAGE_REFRESH_JOB_NAME,
        windowKey,
        leaseOwner,
        status: record.status,
        finishedAt: clock(),
        processedCount: 1,
        failedCount: record.status === "failed" ? 1 : 0,
        error: record.error,
      });
    })().catch((error) => captureServerError(error, { lane: "job-catalog-refresh", sourceId: source.id }));
  };
}

/** Whether a source row has published at least one read (JOBS-seed-publishes): the served-state gate. */
function everPublished(source: unknown): boolean {
  const at = (source as { lastFetchedAt?: Date | null } | null)?.lastFetchedAt;
  return at instanceof Date;
}

/**
 * Default seed publisher (JOBS-seed-publishes, owner 22 Dec 2026): run a source that has never published through the
 * sweep's own write path, once, before the read that found it is answered. A seeded source used to be visible and
 * empty until the next hourly sweep - Deloitte answered 200 with zero jobs at 01:13 on 22 Dec 2026 for exactly that
 * reason. Returns true when the publish applied, so the caller re-reads the row instead of serving the seed's copy.
 * A source that has already published costs one date check and no request.
 */
export function createSeededSourcePublisher(timeoutMs = SEED_PUBLISH_TIMEOUT_MS): (source: CatalogSourceRow) => Promise<boolean> {
  return async (source) => {
    if (source.lastFetchedAt) return false;
    const store = await createDrizzleCatalogSyncStore();
    // Bounded: a 60-page SuccessFactors board is read within the sweep's own budget, not inside a page request. A
    // board that does not answer in time answers false here, the read says unavailable, and the sweep still has it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
    try {
      return await Promise.race([syncOneSource(source, store, new Date()).then((outcome) => outcome.ok), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

/**
 * JOBS-catalog-seed-one-helper (issue #5842): the one authoritative seed pass both public wirings run once per
 * process on their first lookup (JOBS-seed-authoritative). It lives here once so the Express company-jobs route
 * and the public MCP reader cannot drift apart; conflicts are reported, never resolved here.
 */
export async function seedAuthoritativeJobSources(): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const reconciled = await reconcileSeededJobSources(db);
  // A conflict is two sources disagreeing about one company, and nothing here resolves it: it is reported so a person
  // can settle it, because the seed winning over a working row would be as wrong as the row winning over the seed.
  for (const conflict of reconciled.conflicts) {
    captureServerError(new Error(`seed and job source disagree for ${conflict.companySlug}`), {
      lane: "job-sources-seed-conflict",
      companySlug: conflict.companySlug,
      keptProvider: conflict.keptProvider,
      keptBoardToken: conflict.keptBoardToken,
      seededProvider: conflict.seededProvider,
      seededBoardToken: conflict.seededBoardToken,
      reason: conflict.reason,
    });
  }
}

/**
 * D-394 release: the reviewed boards are seeded by the daily job-catalog-sync, so on the day the switch goes on
 * no company has a source until the next run. When a company has none, seed the reviewed boards once per process
 * (insert-if-missing, idempotent) and look again; the existing stale-source refresh then fetches that board. A
 * failed seed is reported and may be retried by a later read.
 *
 * JOBS-seed-publishes (owner, 22 Dec 2026): the seed only wrote the row, so the seeded employer read as verified and
 * served nothing until the hourly sweep reached it. When a `publish` is supplied it runs in the same read - awaited,
 * through `syncOneSource`, the same write path the sweep and the admin create use - and the row is re-read, so the
 * first visitor after a seed sees the jobs. A source that has never published and cannot publish answers no source
 * rather than a verified one with nothing behind it: the route then says unavailable, which is what it is.
 */
export function sourceLookupWithSeed<T>(
  getSource: (companyId: number) => Promise<T | null>,
  seed: () => Promise<unknown>,
  publish?: (source: T) => Promise<boolean>,
): (companyId: number) => Promise<T | null> {
  // JOBS-seed-authoritative (owner, 27 Dec 2026): the seed runs on the first lookup of the process whether or not this
  // company has a source, because for the sources the seed names it is the authority - an entry carries an evidence URL
  // and a date, and a row in the database may be a mistake nobody remembers making. It stays memoized, so the cost is one
  // pass per process and later lookups pay nothing. A seed that throws does not take the page down: the read continues
  // with whatever the database holds.
  let seeded: Promise<boolean> | null = null;
  return async (companyId) => {
    seeded ??= seed().then(() => true, (error: unknown) => { seeded = null; captureServerError(error, { lane: "job-catalog-seed-on-read" }); return false; });
    await seeded;
    let found = await getSource(companyId);
    // An unverified row is not admitted to the catalog sync, so opening the page must not publish it either: it is
    // served as registered-and-unverified, which the route can now say out loud.
    if (!found || !publish || (found as { status?: string }).status === "unverified") return found;
    let published = false;
    try {
      published = await publish(found);
    } catch (error) {
      captureServerError(error, { lane: "job-catalog-seed-publish", sourceId: (found as { id?: number }).id });
      published = false;
    }
    if (published) return (await getSource(companyId)) ?? found;
    // Verified by its evidence but never published: nothing behind it yet, so it is not served as a listed source.
    return everPublished(found) ? found : null;
  };
}

/** One open job as the public MCP shows it (AGENT-PUBLIC-mcp, D-448): public fields only. */
export type PublicCompanyJob = { title: string; locations: string[]; applyUrl: string; publishedAt: string | null };
export type PublicCompanyJobs = { state: "listed"; jobs: PublicCompanyJob[] } | { state: "unavailable" | "unknown_company" };

/**
 * AGENT-PUBLIC-mcp (D-448): a company's newest open jobs, read through the same store and seeded-source lookup the
 * public /api/companies/:slug/jobs route uses, so an assistant sees exactly what the company page shows. Read only:
 * it never triggers a refresh, and an unverified source or a switched-off catalog answers "unavailable".
 */
export function createPublicCompanyJobsReader(deps: { store?: Pick<JobCatalogStore, "findCompanyBySlug" | "getSourceForCompany" | "listCatalogJobs">; enabled?: boolean } = {}) {
  let storePromise: Promise<JobCatalogStore> | null = null;
  const lazy = () => (storePromise ??= createDrizzleJobCatalogStore());
  const store = deps.store ?? {
    findCompanyBySlug: async (slug: string) => (await lazy()).findCompanyBySlug(slug),
    getSourceForCompany: sourceLookupWithSeed(
      async (companyId: number) => (await lazy()).getSourceForCompany(companyId),
      seedAuthoritativeJobSources,
      createSeededSourcePublisher(),
    ),
    listCatalogJobs: async (companyId: number) => (await lazy()).listCatalogJobs(companyId),
  };
  const enabled = deps.enabled ?? JOB_CATALOG_ENABLED;
  return async (slug: string, limit: number): Promise<PublicCompanyJobs> => {
    const company = await store.findCompanyBySlug(slug.slice(0, 48));
    if (!company) return { state: "unknown_company" };
    if (!enabled) return { state: "unavailable" };
    const source = await store.getSourceForCompany(company.id);
    if (!source || source.status === "unverified") return { state: "unavailable" };
    // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): the same refusal the public route applies, applied to the
    // agent read (D-448). An assistant must not see postings a person cannot.
    if (refusedSourceHost(source.boardToken)) return { state: "unavailable" };
    const open = (await store.listCatalogJobs(company.id)).filter(job => !job.closedAt).sort(newestFirst);
    return { state: "listed", jobs: open.slice(0, Math.max(0, limit)).map(job => ({ title: job.title, locations: job.locations, applyUrl: job.applyUrl, publishedAt: job.publishedAt })) };
  };
}

/** Production wiring: drizzle-backed store + refresher behind one call, so
 *  server/_core/index.ts registers the catalog with a single line (switch
 *  only). */
export function registerJobCatalogRoutesWithDrizzle(
  app: Express,
  deps: { resolveIdentity: JobCatalogRouteDeps["resolveIdentity"]; recordActivity?: JobCatalogRouteDeps["recordActivity"] }
) {
  let storePromise: Promise<JobCatalogStore> | null = null;
  const store = () => (storePromise ??= createDrizzleJobCatalogStore());
  // Declared as the store interface rather than as an anonymous literal, so a method added to JobCatalogStore breaks
  // this wrapper at the point of change instead of two minutes into a typecheck on an unrelated pull request. It has
  // cost two cycles that way today (countJobSources), and `dead` will add methods to this same interface.
  const productionStore: JobCatalogStore = {
      findCompanyBySlug: async (slug) => (await store()).findCompanyBySlug(slug),
      getSourceForCompany: sourceLookupWithSeed(
        async (companyId) => (await store()).getSourceForCompany(companyId),
        seedAuthoritativeJobSources,
        createSeededSourcePublisher(),
      ),
      listCatalogJobs: async (companyId) => (await store()).listCatalogJobs(companyId),
      createJobSource: async (input) => (await store()).createJobSource(input),
      deleteJobSource: async (id) => (await store()).deleteJobSource(id),
      markSourceVerified: async (id, proof) => (await store()).markSourceVerified(id, proof),
      setSourceStatus: async (id, status, reason) => (await store()).setSourceStatus(id, status, reason),
      retireSourceJobs: async (id) => (await store()).retireSourceJobs(id),
      repointSource: async (id, next) => (await store()).repointSource(id, next),
      findSourceById: async (id) => (await store()).findSourceById(id),
      listJobSources: async (filter) => (await store()).listJobSources(filter),
      countJobSources: async (filter) => (await store()).countJobSources(filter),
  };
  registerJobCatalogRoutes(app, {
    resolveIdentity: deps.resolveIdentity,
    recordActivity: deps.recordActivity,
    store: productionStore,
    // The raw row, not the seeded lookup: this is the question "is there a row at all", which the seeded lookup
    // answers with null for both a missing row and a row that has never published.
    findSourceForCompany: async (companyId) => (await store()).getSourceForCompany(companyId),
    maybeRefresh: createJobCatalogRefresher(),
  });
}
