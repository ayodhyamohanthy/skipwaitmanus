import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobsCoverageReportSchema, type JobsCoverageReport } from "../shared/jobsCoverage";
import { registerJobsCoverageRoutes, type JobsCoverageRouteDeps } from "./jobsCoverageRoutes";

const route = "/api/admin/jobs-coverage";
const at = new Date("2026-12-14T12:00:00.000Z");
const report: JobsCoverageReport = {
  version: 1, generatedAt: at.toISOString(), window: { weekStart: "2026-12-07", weekEndExclusive: "2026-12-14T00:00:00.000Z" },
  catalog: { state: "unavailable" }, topSearched: { state: "disabled" },
};
const identities: Record<string, object> = {
  admin: { account: { id: 1, role: "admin", email: "private-admin@example.test" } },
  user: { account: { id: 2, role: "user", email: "private-user@example.test" } },
  malformed: { account: { id: "1", role: "admin" } },
  absentRole: { account: { id: 2 } },
  spoofed: { account: { id: 2, role: "user" }, role: "admin" },
};
function harness(overrides: Partial<JobsCoverageRouteDeps> = {}) {
  const resolveIdentity = vi.fn(async (req: express.Request) => {
    if (req.header("x-test-user") === "throws") throw new Error("SELECT private-identity FROM secret");
    return identities[req.header("x-test-user") ?? ""];
  });
  const readReport = vi.fn(async (_now?: Date): Promise<object> => report);
  const capture = vi.fn();
  let now = at.getTime();
  const app = express();
  registerJobsCoverageRoutes(app, { resolveIdentity, readReport, capture, now: () => now, ...overrides });
  return { app, resolveIdentity, readReport, capture, advance: () => { now += 60_000; } };
}
let spies: Array<ReturnType<typeof vi.spyOn>>;
beforeEach(() => { spies = (["log", "info", "warn", "error", "debug"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => undefined)); });
afterEach(() => { for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); } });

describe("administrator jobs coverage route", () => {
  it.each([[undefined, 401], ["user", 403], ["malformed", 403], ["absentRole", 403], ["spoofed", 403]] as const)("denies %s before reading catalog or reach", async (user, status) => {
    const h = harness();
    const call = request(h.app).get(route);
    if (user) call.set("x-test-user", user);
    const response = await call;
    expect(response.status).toBe(status);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.readReport).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
    expect(response.text).not.toMatch(/private-|SELECT|secret/);
  });

  it("fails closed on identity failure with private headers and closed-code capture", async () => {
    const h = harness();
    const response = await request(h.app).get(route).set("x-test-user", "throws");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.readReport).not.toHaveBeenCalled();
    expect(h.capture).toHaveBeenCalledExactlyOnceWith("jobs_coverage_identity_failed");
    expect(response.text).not.toMatch(/private-|SELECT|secret/);
  });

  it.each(["?weekStart=2026-12-07", "?q=private-query", "?actorId=42", "?x[y]=1", "?x=1&x=2"])("rejects every query key before storage: %s", async query => {
    const h = harness();
    const response = await request(h.app).get(route + query).set("x-test-user", "admin");
    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.readReport).not.toHaveBeenCalled();
    expect(response.text).not.toContain("private-query");
  });

  it("returns a validated 200 for partial availability without enabling reach telemetry", async () => {
    const h = harness();
    const response = await request(h.app).get(route).set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(jobsCoverageReportSchema.parse(response.body)).toEqual(report);
    expect(h.readReport).toHaveBeenCalledExactlyOnceWith(at);
  });

  it.each([
    { ...report, privateEmail: "private-leak@example.test" },
    { ...report, catalog: { state: "ok", openJobs: 0 } },
    { ...report, topSearched: { state: "ok", sampleSize: 0, matchingCompanies: 0, share: 0 } },
  ])("refuses unexpected output without leaking or serializing it", async invalid => {
    const h = harness({ readReport: async () => invalid });
    const response = await request(h.app).get(route).set("x-test-user", "admin");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.text).not.toMatch(/private-leak|openJobs|sampleSize/);
    expect(h.capture).toHaveBeenCalledExactlyOnceWith("jobs_coverage_report_invalid");
  });

  it("does not expose raw service errors or allow the generic 5xx reporter to capture them", async () => {
    const h = harness({ readReport: async () => { throw new Error("SELECT private-user@example.test FROM secret"); } });
    const response = await request(h.app).get(route).set("x-test-user", "admin");
    expect(response.status).toBe(503);
    expect(response.text).not.toMatch(/SELECT|private-user|secret/);
    expect(h.capture).toHaveBeenCalledExactlyOnceWith("jobs_coverage_read_failed");
  });

  it("limits each client to 60 requests before identity/storage and resets the minute budget", async () => {
    const h = harness();
    for (let index = 0; index < 60; index += 1) expect((await request(h.app).get(route)).status).toBe(401);
    const limited = await request(h.app).get(route).set("x-test-user", "admin");
    expect(limited.status).toBe(429);
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(limited.headers["retry-after"]).toBe("60");
    expect(h.resolveIdentity).toHaveBeenCalledTimes(60);
    expect(h.readReport).not.toHaveBeenCalled();
    h.advance();
    expect((await request(h.app).get(route).set("x-test-user", "admin")).status).toBe(200);
  });
});
