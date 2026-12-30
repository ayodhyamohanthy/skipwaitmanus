// SEARCH-worldwide-company-jobs (D-423): GET /api/discovered-companies/jobs?name=&domain= lists a
// worldwide company's open jobs from its own public careers board, a page at a time, with the
// LinkedIn-style filters (q, posted, location, workMode, level, function; offset pages). Public and
// signed-out like the search it follows; the query is Zod-validated, one client is rate limited, and
// only a settled answer ("listed" or "none") is publicly cached. DISCOVERED_JOBS_ENABLED is true
// (shared/discoveredJobs.ts:17); while it is false the route answers 404 and nothing is read.
import type { Express } from "express";
import {
  DISCOVERED_JOBS_ENABLED,
  DISCOVERED_JOBS_RATE_LIMIT,
  EMPTY_DISCOVERED_FACETS,
  discoveredJobsQuerySchema,
  type DiscoveredCompanyRef,
  type DiscoveredJobsResponse,
} from "../shared/discoveredJobs";
import { lookupDiscoveredCompanyJobs, type HeldBoard } from "./discoveredCompanyJobs";
import { facetsOf, pageOf } from "./discoveredJobsPage";
import { loadJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

export type DiscoveredJobsRouteDeps = {
  lookup?: (company: DiscoveredCompanyRef) => Promise<HeldBoard>;
  enabled?: boolean;
  now?: () => number;
  places?: () => Promise<JobPlaceResolver>;
};

const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;

export function registerDiscoveredJobsRoutes(app: Express, deps: DiscoveredJobsRouteDeps = {}) {
  const hits = new Map<string, { start: number; count: number }>();
  const now = deps.now ?? (() => Date.now());
  const lookup = deps.lookup ?? (company => lookupDiscoveredCompanyJobs(company));
  const enabled = deps.enabled ?? DISCOVERED_JOBS_ENABLED;
  let calls = 0;

  app.get("/api/discovered-companies/jobs", async (req, res) => {
    if (!enabled) return res.status(404).set("Cache-Control", "no-store").json({ error: "Not found" });
    const parsed = discoveredJobsQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company" });

    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((value, key) => { if (at - value.start >= WINDOW_MS) hits.delete(key); });
      while (hits.size > MAX_CLIENTS) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    const key = req.ip || "unknown";
    const hit = hits.get(key);
    if (hit && at - hit.start < WINDOW_MS && hit.count >= DISCOVERED_JOBS_RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return res.status(429).set("Cache-Control", "no-store").json({ error: "Too many job lookups. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    try {
      const { name, domain, offset, ...filters } = parsed.data;
      const held = await lookup({ name, domain });
      const listed = held.state === "listed";
      let page: ReturnType<typeof pageOf> = { jobs: [], offset: 0, nextOffset: null, matched: 0 };
      let facets: DiscoveredJobsResponse["facets"] = EMPTY_DISCOVERED_FACETS;
      if (listed) {
        const places = await (deps.places ?? loadJobPlaceResolver)();
        page = pageOf(held.jobs, filters, offset ?? 0, at, places);
        facets = facetsOf(held.jobs, places);
      }
      const body: DiscoveredJobsResponse = {
        state: held.state,
        company: held.company,
        source: held.source,
        ...page,
        total: held.total,
        facets,
        checkedAt: held.checkedAt,
      };
      res.set("Cache-Control", held.state === "degraded" ? "private, no-store" : "public, max-age=300").json(body);
    } catch (error) {
      captureServerError(error, { route: "/api/discovered-companies/jobs" });
      res.status(500).set("Cache-Control", "no-store").json({ error: "We could not load jobs right now" });
    }
  });
}
