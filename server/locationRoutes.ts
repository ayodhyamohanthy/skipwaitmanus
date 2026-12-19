import type { Express } from "express";
import { locationSearchQuerySchema, locationSearchResponseSchema, type LocationSearchResponse } from "../shared/locationSearch";
import { findLocationSuggestions } from "./locationSearch";
import { captureServerError } from "./sentry";

const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;
const RATE_LIMIT = 60;
export interface LocationRouteDeps {
  find?: (query: string) => Promise<LocationSearchResponse>;
  now?: () => number;
}

export function registerLocationRoutes(app: Express, deps: LocationRouteDeps = {}) {
  const clients = new Map<string, { start: number; count: number }>();
  const now = deps.now ?? Date.now;
  const find = deps.find ?? findLocationSuggestions;
  app.get("/api/locations", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = locationSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Invalid location search" });
    const at = now();
    const key = req.ip || "unknown";
    let hit = clients.get(key);
    if (hit && at - hit.start >= WINDOW_MS) { clients.delete(key); hit = undefined; }
    if (!hit && clients.size >= MAX_CLIENTS) {
      clients.forEach((value, client) => { if (at - value.start >= WINDOW_MS) clients.delete(client); });
      if (clients.size >= MAX_CLIENTS) return res.status(429).set("Retry-After", "60").json({ error: "Location suggestions are busy. Type a location or try again in a minute." });
    }
    if (hit && hit.count >= RATE_LIMIT) return res.status(429).set("Retry-After", String(Math.max(1, Math.ceil((hit.start + WINDOW_MS - at) / 1000))))
      .json({ error: "Too many location searches. Type a location or try again in a minute." });
    clients.set(key, { start: hit?.start ?? at, count: (hit?.count ?? 0) + 1 });
    try {
      return res.json(locationSearchResponseSchema.parse(await find(parsed.data.q)));
    } catch {
      captureServerError(new Error("location_lookup_unavailable"), { route: "/api/locations" });
      return res.status(503).json({ error: "Location suggestions are unavailable. Type a location or try again." });
    }
  });
}
