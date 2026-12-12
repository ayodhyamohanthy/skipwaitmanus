import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerLocationDefaultRoutes, type LocationDefaultDeps } from "./locationDefaultRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
const india = { label: "India", countryCode: "IN" };
const bengaluru = { label: "Bengaluru, Karnataka, India", countryCode: "IN" };
const makeApp = (deps: LocationDefaultDeps = {}) => {
  const app = express(); app.set("trust proxy", true); app.use(express.json());
  registerLocationDefaultRoutes(app, { country: vi.fn(async () => india), near: vi.fn(async () => bengaluru), nearEnabled: true, now: () => 0, ...deps });
  return app;
};

describe("GET /api/locations/default (D-514)", () => {
  it("reads only the edge country header and is never cached", async () => {
    const country = vi.fn(async (code: string | null) => (code === "IN" ? india : null));
    const app = makeApp({ country });
    const res = await request(app).get("/api/locations/default").set("CF-IPCountry", "IN");
    expect(res.status).toBe(200); expect(res.body).toEqual({ place: india });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(country).toHaveBeenCalledWith("IN");
    const none = await request(app).get("/api/locations/default");
    expect(none.body).toEqual({ place: null }); expect(country).toHaveBeenLastCalledWith(null);
  });
  it("refuses any parameter, so a caller cannot choose a country by query", async () => {
    const country = vi.fn(async () => india);
    const res = await request(makeApp({ country })).get("/api/locations/default?country=US");
    expect(res.status).toBe(400); expect(country).not.toHaveBeenCalled();
  });
  it("answers 503, not a false 'no country', when the lookup fails", async () => {
    const res = await request(makeApp({ country: vi.fn(async () => { throw new Error("x"); }) })).get("/api/locations/default");
    expect(res.status).toBe(503);
  });
  it("limits each client to 60 lookups a minute", async () => {
    const app = makeApp();
    for (let n = 0; n < 60; n++) expect((await request(app).get("/api/locations/default").set("X-Forwarded-For", "192.0.2.1")).status).toBe(200);
    const denied = await request(app).get("/api/locations/default").set("X-Forwarded-For", "192.0.2.1");
    expect(denied.status).toBe(429); expect(denied.headers["retry-after"]).toBe("60");
  });
});

describe("POST /api/locations/near (D-468)", () => {
  it("answers 404 before reading the body while the switch is off", async () => {
    const near = vi.fn(async () => bengaluru);
    const res = await request(makeApp({ near, nearEnabled: false })).post("/api/locations/near").send({ lat: 12.97, lng: 77.59 });
    expect(res.status).toBe(404); expect(near).not.toHaveBeenCalled();
  });
  it("rounds the position again on the server and returns the nearest place, never cached", async () => {
    const near = vi.fn(async () => bengaluru);
    const res = await request(makeApp({ near })).post("/api/locations/near").send({ lat: 12.9716, lng: 77.5946 });
    expect(res.status).toBe(200); expect(res.body).toEqual({ place: bengaluru });
    expect(near).toHaveBeenCalledWith(13, 77.6); expect(res.headers["cache-control"]).toBe("no-store");
  });
  it.each([{}, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: "1", lng: 2 }, { lat: 1, lng: 2, accuracy: 5 }])("refuses %j", async body => {
    const near = vi.fn(async () => bengaluru);
    const res = await request(makeApp({ near })).post("/api/locations/near").send(body);
    expect(res.status).toBe(400); expect(near).not.toHaveBeenCalled();
  });
  it("never puts the position in the error report", async () => {
    const { captureServerError } = await import("./sentry");
    const res = await request(makeApp({ near: vi.fn(async () => { throw new Error("12.97,77.59"); }) })).post("/api/locations/near").send({ lat: 12.97, lng: 77.59 });
    expect(res.status).toBe(503);
    expect(JSON.stringify(vi.mocked(captureServerError).mock.calls.at(-1))).not.toMatch(/12\.9|77\.5/);
  });
});
