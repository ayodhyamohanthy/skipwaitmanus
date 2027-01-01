// Public catalog projection only. Reads JOBS_RESULTS_V2 (true in shared/jobsResults.ts); false is the one-line rollback.
import type { Express, Response } from "express";
import { isPoolQueueFull, notePoolBusyRefusal } from "./db";
import { POOL_BUSY_MESSAGE } from "../shared/poolBusy";
import { markTiming } from "./_core/apiTiming";
import { JOBS_RESULTS_V2, jobsResultsQuerySchema, jobsResultsResponseSchema, withoutTrackingParams, type JobsResultsQuery } from "../shared/jobsResults";
import { classifyDevice, classifySource, isBotUserAgent, type JourneyDevice, type JourneySource } from "../shared/journeyDimensions";
import { incrementFunnelStep } from "./funnelCounter";
import { createJobExplorerStore, JobExplorerUnavailableError, JOB_SITEMAP_PAGE_SIZE, type JobExplorerStore } from "./jobExplorerStore";
import { resolveWorkdayWorkModeInBackground } from "./jobSources/workday";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

type Failure = "unavailable" | "read_failed" | "invalid_response";

/**
 * POOL-queue-bound (1 Jan 2027): a refusal is the bound working, not a fault, so it is counted and answered rather than
 * reported - and with the sentence the browser retries on, which is what makes these reads recoverable. Module scope
 * because all three routes below answer the same refusal.
 */
function refusePoolBusy(res: Response, error: unknown): boolean {
  if (!isPoolQueueFull(error)) return false;
  notePoolBusyRefusal();
  res.status(503).set("Retry-After", "1").json({ error: POOL_BUSY_MESSAGE });
  return true;
}
export interface JobExplorerRouteDeps {
  store: JobExplorerStore;
  enabled?: () => boolean;
  now?: () => number;
  reportError?: (error: Error, context: { route: string; failure: Failure }) => void;
  /** JOBS-workday-work-mode (#5730): a Workday job read with an unknown mode starts a background detail read. */
  resolveWorkdayMode?: (jobId: number, applyUrl: string) => void | Promise<void>;
  /** FUNNEL-drawer-open: one aggregate row per served search. Closed labels only, never the words. */
  countSearch?: (source: JourneySource, device: JourneyDevice, nowMs: number) => Promise<boolean> | boolean;
}

const ROUTE = "/api/jobs/results";
const JOB_ROUTE = "/api/jobs/:id";
const SITEMAP_ROUTE = "/api/jobs/sitemap";
/** JOBS-sitemap-split (D-60000): /api/jobs/sitemap?page=N stays bounded to pages 0..100 (1,010,000
 * eligible ids at JOB_SITEMAP_PAGE_SIZE = 10,000 per page); pages outside answer 400. The public
 * sitemap children read the same ordered list with no page bound up to their combined URL capacity. */
export const JOB_SITEMAP_JSON_MAX_PAGE = 100;
const WINDOW_MS = 60_000;
const RATE_LIMIT = 60;
const MAX_CLIENTS = 5_000;
const ERROR_MESSAGE = "We could not load jobs right now. Please try again.";
/** ANALYTICS-search-executed-route: a filter alone starts a search; sort, locDefault and exact are modifiers, not filters. */
const SEARCH_START_FILTERS = ["company", "location", "loc", "workMode", "level", "function", "posted", "employmentType", "postedSalary", "referrer", "industry"] as const;

/** ANALYTICS-search-executed-route: only a request that starts a search counts — never a continuation page, the bare browse or the Explore paged read. */
function startsJobSearch(query: JobsResultsQuery): boolean {
  if (query.offset !== 0 || query.explore === "1") return false;
  return query.q.length > 0 || SEARCH_START_FILTERS.some(key => query[key] !== undefined);
}

export function registerJobExplorerRoutes(app: Express, deps: JobExplorerRouteDeps): void {
  const enabled = deps.enabled ?? (() => JOBS_RESULTS_V2);
  const now = deps.now ?? (() => Date.now());
  const reportError = deps.reportError ?? captureServerError;
  const countSearch = deps.countSearch ?? ((source: JourneySource, device: JourneyDevice, at: number) => incrementFunnelStep("search_executed", source, device, at));
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;

  app.get(ROUTE, async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Must run before query parsing, clocks, sessions or database work.
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    // JOBS-tracking-params: campaign tags are dropped before the strict parse; every other unknown key still fails.
    const query = jobsResultsQuerySchema.safeParse(withoutTrackingParams(req.query as Record<string, unknown>));
    if (!query.success) return res.status(400).json({ error: "Invalid job search" });

    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((hit, key) => { if (at - hit.start >= WINDOW_MS) hits.delete(key); });
      while (hits.size > MAX_CLIENTS) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    // Same boundary as /api/search: req.ip, never raw forwarding headers.
    // Production trusts only the Worker-sanitized forwarding chain (shared/clientIp.ts).
    const key = req.ip || "unknown";
    const hit = hits.get(key);
    if (hit && at - hit.start < WINDOW_MS && hit.count >= RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return res.status(429).json({ error: "Too many job searches. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { start: hit.start, count: hit.count + 1 });

    // FUNNEL-drawer-open / ANALYTICS-search-executed-route: a valid, admitted request is counted here,
    // on the server, when it starts a search: first page (offset 0), not the Explore paged read
    // (explore=1), and with words or a filter. A continuation page and the bare /jobs browse write
    // nothing. It is counted before the store read on purpose: a search that then fails to load still
    // happened, and a counter that only fired on success would make the catalog look healthier than
    // it is. Crawlers are dropped, the words are never touched, and a counter failure is swallowed
    // so it can never fail a search.
    if (startsJobSearch(query.data) && !isBotUserAgent(req.get("user-agent"))) {
      try { void countSearch(classifySource(req.get("referer"), req.get("host")), classifyDevice(req.get("user-agent")), at); } catch { /* best effort */ }
    }

    const fail = (status: 500 | 503, failure: Failure) => {
      res.locals.errorReported = true;
      // SQL/Zod errors can embed user input. Report a closed reason, not the raw error or request.
      const context = { route: ROUTE, failure };
      console.error("[JobsResults] load failed", context);
      reportError(new Error("Job search results failed"), context);
      return res.status(status).json({ error: ERROR_MESSAGE });
    };
    try {
      // JOBS-latency-attribution (31 Dec 2026): two marks on the existing Server-Timing header split a slow
      // search into the read (every database hop) and the validation of the answer, so a 7.5s spike says which
      // half spent it instead of leaving it to inference. No behaviour change: marks ride the header apiTiming
      // already writes, and a response with no marks is byte-identical to before.
      const readStarted = performance.now();
      const stored = await deps.store.results(query.data);
      markTiming(res, "jobs", performance.now() - readStarted);
      const parseStarted = performance.now();
      const result = jobsResultsResponseSchema.safeParse(stored);
      markTiming(res, "parse", performance.now() - parseStarted);
      if (!result.success) return fail(500, "invalid_response");
      return res.set("Cache-Control", "public, max-age=30").json(result.data);
    } catch (error) {
      if (refusePoolBusy(res, error)) return;
      return fail(503, error instanceof JobExplorerUnavailableError ? "unavailable" : "read_failed");
    }
  });

  // One job by id, so a shared or crawled link to a role renders that role instead of an empty results pane.
  // Registered before the sitemap route so "sitemap" is never read as an id.
  app.get(SITEMAP_ROUTE, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    const page = Number(req.query.page ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > JOB_SITEMAP_JSON_MAX_PAGE) return res.status(400).json({ error: "Invalid sitemap page" });
    try {
      const result = await deps.store.sitemapPage(page);
      return res.set("Cache-Control", "public, max-age=3600").json({ total: result.total, page, pageSize: JOB_SITEMAP_PAGE_SIZE, jobs: result.jobs });
    } catch (error) {
      if (refusePoolBusy(res, error)) return;
      res.locals.errorReported = true;
      const context = { route: SITEMAP_ROUTE, failure: error instanceof JobExplorerUnavailableError ? "unavailable" as const : "read_failed" as const };
      console.error("[JobsSitemap] load failed", context);
      reportError(new Error("Job sitemap read failed"), context);
      return res.status(503).json({ error: ERROR_MESSAGE });
    }
  });

  app.get(JOB_ROUTE, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    const id = Number(req.params.id);
    if (!/^[1-9]\d*$/.test(String(req.params.id)) || !Number.isSafeInteger(id)) return res.status(400).json({ error: "Invalid job" });
    try {
      const job = await deps.store.job(id);
      if (!job) return res.status(404).json({ error: "Unknown job" });
      // JOBS-workday-work-mode (#5730): an unknown-mode Workday job starts a bounded background detail read so
      // later reads carry the employer's mode. The response never waits on Workday; a failure leaves the mode
      // unknown and the page then emits no JobPosting block.
      if (job.workMode === "unknown" && job.applyUrl) {
        try { void Promise.resolve((deps.resolveWorkdayMode ?? resolveWorkdayWorkModeInBackground)(job.id, job.applyUrl)).catch(() => undefined); }
        catch { /* the job read still answers */ }
      }
      return res.set("Cache-Control", "public, max-age=60").json({ job });
    } catch (error) {
      if (refusePoolBusy(res, error)) return;
      res.locals.errorReported = true;
      // The alert that found this route named no job, so the captured context carries the id: a single bad row and a
      // database blip read differently once the id is in the report.
      const context = { route: JOB_ROUTE, failure: error instanceof JobExplorerUnavailableError ? "unavailable" as const : "read_failed" as const, jobId: id };
      console.error("[JobById] load failed", context);
      reportError(new Error("Job read failed"), context);
      return res.status(503).json({ error: ERROR_MESSAGE });
    }
  });
}

/** Factory construction reads nothing; the disabled route never invokes the store. */
export function registerJobExplorerRoutesWithDrizzle(app: Express): void {
  registerJobExplorerRoutes(app, { store: createJobExplorerStore() });
}
