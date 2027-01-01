// SEARCH-careers-site-detect (D-432 (1)): GET /api/careers-site?name=&domain= answers a company's official
// careers page once found. Public and signed-out like the search it follows; the query is Zod-validated and
// one client is rate limited. A cached check answers at once; otherwise the route joins (or starts) one
// bounded check (server/careersSite.ts), waits at most CAREERS_SITE_ROUTE_WAIT_MS and answers null while it
// is still looking. Only a settled answer is publicly cached. CAREERS_SITE_ENABLED is true (shared/careersSite.ts:12); while it is false the route answers 404 and nothing is read.
import type { Express } from "express";
import { CAREERS_SITE_ENABLED, CAREERS_SITE_RATE_LIMIT, careersSiteQuerySchema, type CareersSiteResponse } from "../shared/careersSite";
import type { DiscoveredCompanyRef } from "../shared/discoveredJobs";
import { careersSiteFor, type CareersSite } from "./careersSite";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

export const CAREERS_SITE_ROUTE_WAIT_MS = 8_000;
const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;

export type CareersSiteRouteDeps = {
  enabled?: boolean;
  find?: (company: DiscoveredCompanyRef) => Promise<CareersSite>;
  now?: () => number;
  waitMs?: number;
};

export function registerCareersSiteRoutes(app: Express, deps: CareersSiteRouteDeps = {}) {
  const hits = new Map<string, { start: number; count: number }>();
  const enabled = deps.enabled ?? CAREERS_SITE_ENABLED;
  const now = deps.now ?? (() => Date.now());
  const find = deps.find ?? (company => careersSiteFor(company));
  let calls = 0;

  app.get("/api/careers-site", async (req, res) => {
    if (!enabled) return res.status(404).set("Cache-Control", "no-store").json({ error: "Not found" });
    const parsed = careersSiteQuerySchema.safeParse(req.query);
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
    if (hit && at - hit.start < WINDOW_MS && hit.count >= CAREERS_SITE_RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return res.status(429).set("Cache-Control", "no-store").json({ error: "Too many careers-page lookups. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const company = { name: parsed.data.name, domain: parsed.data.domain };
      const waited = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), deps.waitMs ?? CAREERS_SITE_ROUTE_WAIT_MS); });
      const site = await Promise.race([find(company), waited]);
      const settled = site !== null && site.state !== "degraded";
      const body: CareersSiteResponse = { company, careersUrl: site?.careersUrl ?? null, checkedAt: settled ? new Date(site.checkedAt).toISOString() : null };
      res.set("Cache-Control", !settled ? "private, no-store" : site.careersUrl ? "public, max-age=3600" : "public, max-age=300").json(body);
    } catch (error) {
      captureServerError(error, { route: "/api/careers-site" });
      res.status(500).set("Cache-Control", "no-store").json({ error: "We could not check the careers page right now" });
    } finally {
      clearTimeout(timer);
    }
  });
}
