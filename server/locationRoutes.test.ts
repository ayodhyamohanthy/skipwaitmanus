import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { LocationSearchResponse } from "../shared/locationSearch";
import { findLocationSuggestions } from "./locationSearch";
import { registerLocationRoutes } from "./locationRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
const result = { suggestions: [{ id: "country:IN", kind: "country" as const, label: "India" }] };
const makeApp = (find: (query: string) => Promise<LocationSearchResponse> = vi.fn(async () => result), now = () => 0) => {
  const app = express(); app.set("trust proxy", true);
  registerLocationRoutes(app, { find, now }); return app;
};
const get = (app: express.Express, ip = "192.0.2.1") => request(app).get("/api/locations?q=Ind").set("X-Forwarded-For", ip);

describe("public location route", () => {
  it("works without sign-in and returns only strict public data, never cached", async () => {
    const find = vi.fn(async (_query: string) => result);
    const response = await get(makeApp(find));
    expect(response.status).toBe(200); expect(response.body).toEqual(result);
    expect(response.headers["cache-control"]).toBe("no-store"); expect(find).toHaveBeenCalledWith("Ind");
  });
  it.each(["", "?q=", "?q=Tokyo&extra=1", "?q=Tokyo&q=Paris", "?q=%00Tokyo", `?q=${"x".repeat(161)}`])("refuses invalid query %s before reading", async suffix => {
    const find = vi.fn(async (_query: string) => result);
    const response = await request(makeApp(find)).get(`/api/locations${suffix}`);
    expect(response.status).toBe(400); expect(find).not.toHaveBeenCalled();
  });
  it("limits each client to 60 reads and admits it after the window expires", async () => {
    let at = 0; const find = vi.fn(async (_query: string) => result); const app = makeApp(find, () => at);
    for (let n = 0; n < 60; n++) expect((await get(app)).status).toBe(200);
    const denied = await get(app); expect(denied.status).toBe(429); expect(denied.headers["retry-after"]).toBe("60");
    expect((await get(app, "192.0.2.2")).status).toBe(200);
    at = 60_000; expect((await get(app)).status).toBe(200); expect(find).toHaveBeenCalledTimes(62);
  });
  it("keeps failed lookup separate from successful no-match without leaking query/error details", async () => {
    const failed = await get(makeApp(vi.fn(async () => { throw new Error("private input"); })));
    expect(failed.status).toBe(503); expect(failed.body).toEqual({ error: "Location suggestions are unavailable. Type a location or try again." });
    expect(failed.headers["cache-control"]).toBe("no-store");
    const empty = await get(makeApp(vi.fn(async () => ({ suggestions: [] }))));
    expect(empty.status).toBe(200); expect(empty.body).toEqual({ suggestions: [] });
  });
  it("SEARCH-place-typo-query (D-960): /api/locations?q=banglore suggests Bengaluru", async () => {
    const response = await request(makeApp(findLocationSuggestions)).get("/api/locations?q=banglore");
    expect(response.status).toBe(200);
    expect(response.body.suggestions[0]).toEqual({ id: "city:1277333", kind: "city", label: "Bengaluru, Karnataka, India" });
  });
});
