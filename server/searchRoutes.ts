// SEARCH-universal (D-394): GET /api/search?q= answers one box that takes a
// job title, a job link, a company name or a company website. Public and
// signed-out like the directory reads; the query is Zod-validated with a
// length cap, one client is rate limited, and a degraded discovery portion is
// never publicly cached (so it can never masquerade as "no such company").
import type { Express } from "express";
import { SEARCH_RATE_LIMIT, searchQuerySchema, type SearchResponse } from "../shared/search";
import { classifyDevice, classifySource, isBotUserAgent, type JourneyDevice, type JourneySource } from "../shared/journeyDimensions";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { incrementFunnelStep } from "./funnelCounter";
import { withReachWitnesses, type ReachWitnessIssuer } from "./reachTelemetry";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";
import { isPoolQueueFull, notePoolBusyRefusal } from "./db";
import { POOL_BUSY_MESSAGE } from "../shared/poolBusy";

export type SearchRouteDeps = {
  /** `correctTypos` (D-498), `locationDefault` (D-514/D-441), `offset` (SEARCH-api-paging) and `exact` (D-783) travel only when the client asked for them. */
  search: (query: string, clientKey?: string, location?: string, locationDetails?: boolean, correctTypos?: boolean, locationDefault?: boolean, offset?: number, exact?: boolean) => Promise<SearchResponse>;
  now?: () => number;
  /** REACH-backend (D-429): signs each server-returned discovered candidate while collection is on; absent or off, the answer is unchanged. */
  reachWitness?: ReachWitnessIssuer;
  /** ANALYTICS-search-executed-route: one aggregate row per admitted search, the same boundary as /api/jobs/results. */
  countSearch?: (source: JourneySource, device: JourneyDevice, nowMs: number) => Promise<boolean> | boolean;
};

const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;

export function registerSearchRoutes(app: Express, deps: SearchRouteDeps) {
  const hits = new Map<string, { start: number; count: number }>();
  const now = deps.now ?? (() => Date.now());
  const countSearch = deps.countSearch ?? ((source: JourneySource, device: JourneyDevice, at: number) => incrementFunnelStep("search_executed", source, device, at));
  let calls = 0;

  app.get("/api/search", async (req, res) => {
    const parsed = searchQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid search" });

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
    if (hit && at - hit.start < WINDOW_MS && hit.count >= SEARCH_RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return res.status(429).set("Cache-Control", "no-store").json({ error: "Too many searches. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    // ANALYTICS-search-executed-route: an admitted search is counted once here, so the one-box search
    // the landing bar hands to /explore counts like /jobs. Invalid and rate-limited requests returned
    // above; crawlers are dropped, the words are never touched and a counter failure is swallowed.
    if (!isBotUserAgent(req.get("user-agent"))) {
      const source = classifySource(req.get("referer"), req.get("host"));
      const device = classifyDevice(req.get("user-agent"));
      try {
        void Promise.resolve(countSearch(source, device, at)).catch(() => undefined);
      } catch { /* best effort */ }
    }

    try {
      // The extra arguments travel only when asked for, so every other call is exactly as before.
      const exact = parsed.data.exact === "1";
      const correctTypos = parsed.data.typos === "1" && !exact;
      const locationDetails = parsed.data.locationDetails === "1";
      const locationDefault = parsed.data.locDefault === "1" && parsed.data.loc !== undefined;
      const offset = parsed.data.offset;
      const found = exact
        ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, correctTypos, locationDefault, offset, true)
        : offset !== undefined
          ? correctTypos
            ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, true, locationDefault, offset)
            : locationDefault
              ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, false, true, offset)
              : await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, false, false, offset)
          : correctTypos
            ? locationDefault
              ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, true, true)
              : await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, true)
            : locationDefault
              ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, locationDetails, false, true)
              : locationDetails
                ? await deps.search(parsed.data.q, req.ip, parsed.data.loc, true)
                : await deps.search(parsed.data.q, req.ip, parsed.data.loc);
      const result = deps.reachWitness ? { ...found, discovered: withReachWitnesses(found.discovered, deps.reachWitness) } : found;
      res.set("Cache-Control", result.discoveryState === "degraded" || result.catalogState === "unavailable" ? "private, no-store" : "public, max-age=30").json(result);
    } catch (error) {
      // POOL-queue-bound (1 Jan 2027): a search refused by the pool answers the retryable 503 rather than a 500 - the
      // query never ran, and "we could not search right now" is the wrong sentence for "we did not try".
      if (isPoolQueueFull(error)) {
        notePoolBusyRefusal();
        return res.status(503).set("Cache-Control", "no-store").set("Retry-After", "1").json({ error: POOL_BUSY_MESSAGE });
      }
      if (error instanceof CompanyDirectoryUnavailableError) {
        return res.status(503).set("Cache-Control", "no-store").json({ error: error.message });
      }
      captureServerError(error, { route: "/api/search" });
      res.status(500).set("Cache-Control", "no-store").json({ error: "We could not search right now" });
    }
  });
}
