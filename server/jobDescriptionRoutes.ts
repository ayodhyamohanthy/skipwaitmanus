// SEARCH-full-description (D-465 (6), D-443): the public read of one catalog job's full description.
// The path carries a catalog number and nothing else: no link, provider token or discovered-job id
// is ever accepted. Off answers 404 before any parsing, clock, limiter, store or provider work.
// Reads JOB_FULL_DESCRIPTION_ENABLED (true in shared/jobDescription.ts); false is the one-line rollback.
import type { Express } from "express";
import { JOB_FULL_DESCRIPTION_ENABLED, jobDescriptionParamsSchema, jobDescriptionResponseSchema } from "../shared/jobDescription";
import { createJobDescriptionServiceWithDrizzle, type DescriptionReadEvent, type JobDescriptionService } from "./descriptionRead";
import { JobDescriptionStoreUnavailableError } from "./jobDescriptionStore";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

type Failure = "unavailable" | "read_failed" | "invalid_response";
export interface JobDescriptionRouteDeps {
  service: JobDescriptionService;
  enabled?: () => boolean;
  now?: () => number;
  reportError?: (error: Error, context: { route: string; failure: Failure }) => void;
}

const ROUTE = "/api/jobs/:id/description";
const WINDOW_MS = 60_000;
const RATE_LIMIT = 60;
const MAX_CLIENTS = 5_000;
const ERROR_MESSAGE = "We could not load this job description right now. Please try again.";

export function registerJobDescriptionRoutes(app: Express, deps: JobDescriptionRouteDeps): void {
  const enabled = deps.enabled ?? (() => JOB_FULL_DESCRIPTION_ENABLED);
  const now = deps.now ?? (() => Date.now());
  const reportError = deps.reportError ?? captureServerError;
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;
  // PERF-jobs-description-read-counter: cumulative for this instance only; a cold instance starts at zero.
  let seen = 0;
  let cacheHits = 0;
  let misses = 0;

  app.get(ROUTE, async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Must run before the id, the clock, the limiter, the store or a provider.
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    const params = jobDescriptionParamsSchema.safeParse({ id: req.params.id });
    if (!params.success) return res.status(400).json({ error: "Invalid job" });

    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((hit, key) => { if (at - hit.start >= WINDOW_MS) hits.delete(key); });
      while (hits.size > MAX_CLIENTS) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    // Same boundary as /api/jobs/results: req.ip, never raw forwarding headers (shared/clientIp.ts).
    const key = req.ip || "unknown";
    const hit = hits.get(key);
    if (hit && at - hit.start < WINDOW_MS && hit.count >= RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return res.status(429).json({ error: "Too many job descriptions. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { start: hit.start, count: hit.count + 1 });

    const fail = (status: 500 | 503, failure: Failure) => {
      res.locals.errorReported = true;
      // A store or provider error can embed a link or an id. Report a closed reason, never the raw error.
      const context = { route: ROUTE, failure };
      console.error("[JobDescription] read failed", context);
      reportError(new Error("Job description read failed"), context);
      return res.status(status).json({ error: ERROR_MESSAGE });
    };
    try {
      // PERF-jobs-description-read-counter: this request's own answer to "where did the time go" - memory or a
      // provider read - is put on the response, so a slow page can be told from a slow provider without a guess.
      const startedAt = now();
      // A holder rather than a plain let: an assignment made inside the callback is not tracked by the compiler, and
      // a narrowed "none" would make the hit and miss comparisons look impossible.
      const observed: { cache: DescriptionReadEvent["cache"] } = { cache: "none" };
      const read = await deps.service.read(params.data.id, (event) => { observed.cache = event.cache; });
      const cache = observed.cache;
      res.set("x-skipwait-description-cache", cache);
      res.set("x-skipwait-description-ms", String(Math.max(0, now() - startedAt)));
      seen += 1;
      if (cache === "hit") cacheHits += 1;
      else if (cache === "miss") misses += 1;
      if (seen % 100 === 0) console.log("[JobDescription] read counter", { seen, cacheHits, misses });
      if (read === null) return res.status(404).json({ error: "Job not found" });
      const response = jobDescriptionResponseSchema.safeParse(read);
      if (!response.success || response.data.jobId !== params.data.id) return fail(500, "invalid_response");
      if (response.data.state === "available") {
        // Cacheable only for what is left of its fifteen minutes, so no copy outlives its read.
        const seconds = Math.floor((Date.parse(response.data.expiresAt) - now()) / 1000);
        if (seconds > 0) res.set("Cache-Control", `public, max-age=${seconds}`);
      }
      return res.json(response.data);
    } catch (error) {
      return fail(503, error instanceof JobDescriptionStoreUnavailableError ? "unavailable" : "read_failed");
    }
  });
}

/** Factory construction reads nothing; the disabled route never invokes the service. */
export function registerJobDescriptionRoutesWithDrizzle(app: Express): void {
  registerJobDescriptionRoutes(app, { service: createJobDescriptionServiceWithDrizzle() });
}
