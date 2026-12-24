// SEARCH-careers-site-detect (D-432 (1)): GET /api/careers-site answers the official careers page once found.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { CAREERS_SITE_ENABLED, CAREERS_SITE_RATE_LIMIT, careersSiteResponseSchema } from "@shared/careersSite";
import type { CareersSite } from "./careersSite";
import { registerCareersSiteRoutes, type CareersSiteRouteDeps } from "./careersSiteRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const site = (over: Partial<CareersSite> = {}): CareersSite => ({ domain: "example.com", state: "found", careersUrl: "https://example.com/careers", board: null, schemaJobs: null, checkedAt: T0, ...over });
const appWith = (deps: CareersSiteRouteDeps) => { const app = express(); registerCareersSiteRoutes(app, { enabled: true, now: () => T0, ...deps }); return app; };
const get = (app: express.Express, query: Record<string, string> = { name: "Example", domain: "example.com" }) => request(app).get("/api/careers-site").query(query);

describe("GET /api/careers-site", () => {
  it("is on since SEARCH-careers-site-release: the default route answers once a company is checked", async () => {
    expect(CAREERS_SITE_ENABLED).toBe(true);
    const find = vi.fn(async () => site());
    const app = express();
    registerCareersSiteRoutes(app, { find });
    const res = await get(app);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ careersUrl: "https://example.com/careers" });
    expect(find).toHaveBeenCalledWith({ name: "Example", domain: "example.com" });
  });
  it("is the one-line rollback: false answers 404, nothing checked", async () => {
    const find = vi.fn(async () => site());
    const app = express();
    registerCareersSiteRoutes(app, { enabled: false, find });
    const res = await get(app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(find).not.toHaveBeenCalled();
  });
  it("answers the found careers page, publicly cached, in the shared contract", async () => {
    const find = vi.fn(async () => site());
    const res = await get(appWith({ find }));
    expect(res.status).toBe(200);
    expect(careersSiteResponseSchema.parse(res.body)).toEqual({ company: { name: "Example", domain: "example.com" }, careersUrl: "https://example.com/careers", checkedAt: "2026-12-03T10:00:00.000Z" });
    expect(res.headers["cache-control"]).toBe("public, max-age=3600");
    expect(find).toHaveBeenCalledWith({ name: "Example", domain: "example.com" });
  });
  it("answers null for a site with no careers page, cached briefly", async () => {
    const res = await get(appWith({ find: async () => site({ state: "none", careersUrl: null }) }));
    expect(res.body).toMatchObject({ careersUrl: null, checkedAt: "2026-12-03T10:00:00.000Z" });
    expect(res.headers["cache-control"]).toBe("public, max-age=300");
  });
  it("never caches an unfinished or degraded check, but still shows a careers page it already knows", async () => {
    const slow = await get(appWith({ find: () => new Promise(() => undefined), waitMs: 5 }));
    expect(slow.body).toMatchObject({ careersUrl: null, checkedAt: null });
    expect(slow.headers["cache-control"]).toBe("private, no-store");
    const degraded = await get(appWith({ find: async () => site({ state: "degraded" }) }));
    expect(degraded.body).toMatchObject({ careersUrl: "https://example.com/careers", checkedAt: null });
    expect(degraded.headers["cache-control"]).toBe("private, no-store");
  });
  it.each([
    [{ name: "Example" }],
    [{ name: "Example", domain: "not a domain" }],
    [{ name: "Example", domain: "gmail.com" }],
    [{ name: "Example", domain: "example.com", extra: "1" }],
  ])("refuses an invalid company %#", async query => {
    const find = vi.fn(async () => site());
    const res = await get(appWith({ find }), query as Record<string, string>);
    expect(res.status).toBe(400);
    expect(find).not.toHaveBeenCalled();
  });
  it("limits one client to a few lookups a minute", async () => {
    const app = appWith({ find: async () => site() });
    for (let n = 0; n < CAREERS_SITE_RATE_LIMIT; n += 1) expect((await get(app)).status).toBe(200);
    const res = await get(app);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });
  it("answers 500 without details when the check throws", async () => {
    const res = await get(appWith({ find: async () => { throw new Error("boom"); } }));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "We could not check the careers page right now" });
  });
});
