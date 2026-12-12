// D-514: GET /api/locations/default (the visitor's country, so jobs there come first before they type)
// and POST /api/locations/near ("Use my location", D-468; on, and 404 if NEAR_ME_ENABLED is set false).
import type { Express, Request } from "express";
import {
  NEAR_ME_ENABLED, defaultLocationResponseSchema, nearMeRequestSchema, nearMeResponseSchema,
  type DefaultedPlace,
} from "../shared/locationDefault";
import { EDGE_COUNTRY_HEADER } from "../shared/billingRegion";
import { loadGazetteer } from "./gazetteer";
import { countryPlace, nearestPlace } from "./nearestPlace";
import { captureServerError } from "./sentry";

const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;

export interface LocationDefaultDeps {
  country?: (code: string | null) => Promise<DefaultedPlace | null>;
  near?: (lat: number, lng: number) => Promise<DefaultedPlace | null>;
  nearEnabled?: boolean;
  now?: () => number;
}

function limiter(limit: number, now: () => number) {
  const clients = new Map<string, { start: number; count: number }>();
  return (req: Request): number | null => {
    const at = now();
    const key = req.ip || "unknown";
    let hit = clients.get(key);
    if (hit && at - hit.start >= WINDOW_MS) { clients.delete(key); hit = undefined; }
    if (!hit && clients.size >= MAX_CLIENTS) {
      clients.forEach((value, client) => { if (at - value.start >= WINDOW_MS) clients.delete(client); });
      if (clients.size >= MAX_CLIENTS) return 60;
    }
    if (hit && hit.count >= limit) return Math.max(1, Math.ceil((hit.start + WINDOW_MS - at) / 1000));
    clients.set(key, { start: hit?.start ?? at, count: (hit?.count ?? 0) + 1 });
    return null;
  };
}

/** The Worker-set edge country; a repeated or missing header reads as unknown. */
function edgeCountry(req: Request): string | null {
  const value = req.headers[EDGE_COUNTRY_HEADER];
  return typeof value === "string" ? value : null;
}

export function registerLocationDefaultRoutes(app: Express, deps: LocationDefaultDeps = {}) {
  const now = deps.now ?? Date.now;
  const country = deps.country ?? (async (code: string | null) => countryPlace(await loadGazetteer(), code));
  const near = deps.near ?? (async (lat: number, lng: number) => nearestPlace(await loadGazetteer(), lat, lng));
  const nearEnabled = deps.nearEnabled ?? NEAR_ME_ENABLED;
  const defaultLimit = limiter(60, now);
  const nearLimit = limiter(30, now);

  app.get("/api/locations/default", async (req, res) => {
    // The answer depends on the caller's connection: never shared, never cached.
    res.set("Cache-Control", "private, no-store");
    if (Object.keys(req.query).length > 0) return res.status(400).json({ error: "This lookup takes no parameters." });
    const wait = defaultLimit(req);
    if (wait !== null) return res.status(429).set("Retry-After", String(wait)).json({ error: "Too many requests. Type a location or try again in a minute." });
    try {
      return res.json(defaultLocationResponseSchema.parse({ place: await country(edgeCountry(req)) }));
    } catch {
      captureServerError(new Error("location_default_unavailable"), { route: "/api/locations/default" });
      return res.status(503).json({ error: "Your country is unavailable right now. Type a location instead." });
    }
  });

  app.post("/api/locations/near", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!nearEnabled) return res.status(404).json({ error: "Not found" });
    const parsed = nearMeRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Send a latitude and longitude." });
    const wait = nearLimit(req);
    if (wait !== null) return res.status(429).set("Retry-After", String(wait)).json({ error: "Too many location lookups. Type a city or try again in a minute." });
    try {
      return res.json(nearMeResponseSchema.parse({ place: await near(parsed.data.lat, parsed.data.lng) }));
    } catch {
      // Never attach the position: the event names the route only.
      captureServerError(new Error("location_near_unavailable"), { route: "/api/locations/near" });
      return res.status(503).json({ error: "We couldn't reach SkipWait. Type a city instead." });
    }
  });
}
