// Public catalog projection only. The source switch stays off until its separate release.
import type { Express } from "express";
import { JOBS_RESULTS_V2, jobsResultsQuerySchema, jobsResultsResponseSchema } from "../shared/jobsResults";
import { createJobExplorerStore, JobExplorerUnavailableError, type JobExplorerStore } from "./jobExplorerStore";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

type Failure = "unavailable" | "read_failed" | "invalid_response";
export interface JobExplorerRouteDeps {
  store: JobExplorerStore;
  enabled?: () => boolean;
  now?: () => number;
  reportError?: (error: Error, context: { route: string; failure: Failure }) => void;
}

const ROUTE = "/api/jobs/results";
const WINDOW_MS = 60_000;
const RATE_LIMIT = 60;
const MAX_CLIENTS = 5_000;
const ERROR_MESSAGE = "We could not load jobs right now. Please try again.";

export function registerJobExplorerRoutes(app: Express, deps: JobExplorerRouteDeps): void {
  const enabled = deps.enabled ?? (() => JOBS_RESULTS_V2);
  const now = deps.now ?? (() => Date.now());
  const reportError = deps.reportError ?? captureServerError;
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;

  app.get(ROUTE, async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Must run before query parsing, clocks, sessions or database work.
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    const query = jobsResultsQuerySchema.safeParse(req.query);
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

    const fail = (status: 500 | 503, failure: Failure) => {
      res.locals.errorReported = true;
      // SQL/Zod errors can embed user input. Report a closed reason, not the raw error or request.
      const context = { route: ROUTE, failure };
      console.error("[JobsResults] load failed", context);
      reportError(new Error("Job search results failed"), context);
      return res.status(status).json({ error: ERROR_MESSAGE });
    };
    try {
      const result = jobsResultsResponseSchema.safeParse(await deps.store.results(query.data));
      if (!result.success) return fail(500, "invalid_response");
      return res.set("Cache-Control", "public, max-age=30").json(result.data);
    } catch (error) {
      return fail(503, error instanceof JobExplorerUnavailableError ? "unavailable" : "read_failed");
    }
  });
}

/** Factory construction reads nothing; the disabled route never invokes the store. */
export function registerJobExplorerRoutesWithDrizzle(app: Express): void {
  registerJobExplorerRoutes(app, { store: createJobExplorerStore() });
}
