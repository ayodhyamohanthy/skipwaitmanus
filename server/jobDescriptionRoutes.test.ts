// SEARCH-full-description (D-465 (6), D-443): GET /api/jobs/:id/description. Off answers 404 before
// any work; the id is a canonical catalog number and nothing else; the answer is the public contract,
// cacheable only while it is fresh; and a failure reports a closed reason, never the request.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { JOB_FULL_DESCRIPTION_ENABLED, jobDescriptionResponseSchema, type JobDescriptionResponse } from "../shared/jobDescription";
import type { JobDescriptionService } from "./descriptionRead";
import { registerJobDescriptionRoutes, registerJobDescriptionRoutesWithDrizzle, type JobDescriptionRouteDeps } from "./jobDescriptionRoutes";
import { JobDescriptionStoreUnavailableError } from "./jobDescriptionStore";

const connection = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: connection.getDb }));

const NOW = Date.parse("2026-12-09T10:05:00.000Z");
const AVAILABLE: JobDescriptionResponse = {
  state: "available", jobId: 7, companyName: "Example Labs", sourceUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345",
  readAt: "2026-12-09T10:00:00.000Z", expiresAt: "2026-12-09T10:15:00.000Z",
  blocks: [{ type: "heading", level: 2, text: "About the role" }, { type: "list", ordered: false, items: ["Own a service"] }],
};

function build(overrides: Partial<JobDescriptionRouteDeps> = {}, read: JobDescriptionService["read"] = async () => AVAILABLE) {
  const service = { read: vi.fn(read) };
  const reportError = vi.fn();
  const app = express();
  registerJobDescriptionRoutes(app, { service, enabled: () => true, now: () => NOW, reportError, ...overrides });
  return { app, service, reportError };
}

describe("GET /api/jobs/:id/description", () => {
  it("ships switched on and reads the shared switch when no override is given", async () => {
    expect(JOB_FULL_DESCRIPTION_ENABLED).toBe(true);
    const test = build({ enabled: undefined });
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(200);
    expect(test.service.read).toHaveBeenCalledWith(7, expect.any(Function));
  });

  // PERF-jobs-description-read-counter: the response says whether this request was answered from memory or paid a
  // provider read, and how long the read took, so a slow page and a slow provider stop looking the same.
  it("reports this request's cache outcome and read time", async () => {
    const test = build({}, async (_id, observe) => {
      observe?.({ jobId: 7, cache: "miss", durationMs: 2140, state: "available" });
      return AVAILABLE;
    });
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(200);
    expect(response.headers["x-skipwait-description-cache"]).toBe("miss");
    expect(response.headers["x-skipwait-description-ms"]).toBeDefined();
    expect(Number(response.headers["x-skipwait-description-ms"])).toBeGreaterThanOrEqual(0);
  });

  it("off (the rollback) answers 404 before the id, the limiter or the service are touched", async () => {
    const now = vi.fn(() => NOW);
    const test = build({ enabled: () => false, now });
    for (const path of ["/api/jobs/7/description", "/api/jobs/not-a-number/description"]) {
      const response = await request(test.app).get(path);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "Not found" });
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    expect(test.service.read).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
  });

  it("answers the public contract and lets it be cached only until it expires", async () => {
    const test = build();
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(AVAILABLE);
    expect(jobDescriptionResponseSchema.safeParse(response.body).success).toBe(true);
    // Read at 10:00, asked at 10:05: ten minutes of freshness are left.
    expect(response.headers["cache-control"]).toBe("public, max-age=600");
    expect(test.service.read).toHaveBeenCalledWith(7, expect.any(Function));
  });

  it("does not let an answer at the end of its life be cached", async () => {
    const test = build({ now: () => Date.parse("2026-12-09T10:15:00.000Z") });
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it.each(["0", "-7", "07", "7.0", "7e2", "0x7", " 7", "seven", "99999999999999999", "https%3A%2F%2Fevil.example%2Fjob"])(
    "refuses the id %s without asking the service", async id => {
      const test = build();
      const response = await request(test.app).get(`/api/jobs/${id}/description`);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "Invalid job" });
      expect(test.service.read).not.toHaveBeenCalled();
    });

  it("answers 404 for an id no eligible catalog job has", async () => {
    const test = build({}, async () => null);
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Job not found" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("answers an unavailable description as a 200 with its closed reason, uncached", async () => {
    const test = build({}, async () => ({ state: "unavailable", jobId: 7, reason: "posting_removed" }));
    const response = await request(test.app).get("/api/jobs/7/description");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ state: "unavailable", jobId: 7, reason: "posting_removed" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("limits one address to sixty reads a minute and says when to come back", async () => {
    let at = NOW;
    const test = build({ now: () => at });
    for (let call = 0; call < 60; call += 1) expect((await request(test.app).get("/api/jobs/7/description")).status).toBe(200);
    const limited = await request(test.app).get("/api/jobs/7/description");
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: "Too many job descriptions. Wait a minute and try again." });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(test.service.read).toHaveBeenCalledTimes(60);
    at += 60_000;
    expect((await request(test.app).get("/api/jobs/7/description")).status).toBe(200);
  });

  it("answers 503 for a storage outage and 500 for a broken answer, reporting a closed reason only", async () => {
    const outage = build({}, async () => { throw new JobDescriptionStoreUnavailableError(); });
    const down = await request(outage.app).get("/api/jobs/7/description");
    expect(down.status).toBe(503);
    expect(down.body).toEqual({ error: "We could not load this job description right now. Please try again." });
    expect(outage.reportError).toHaveBeenCalledWith(expect.any(Error), { route: "/api/jobs/:id/description", failure: "unavailable" });

    const crash = build({}, async () => { throw new Error("SELECT * FROM catalogJobs WHERE id = 7 failed for seeker@example.com"); });
    const failed = await request(crash.app).get("/api/jobs/7/description");
    expect(failed.status).toBe(503);
    expect(crash.reportError).toHaveBeenCalledWith(expect.any(Error), { route: "/api/jobs/:id/description", failure: "read_failed" });
    expect(String(crash.reportError.mock.calls[0][0].message)).not.toMatch(/SELECT|example\.com/);
    expect(JSON.stringify(failed.body)).not.toMatch(/SELECT|example\.com/);

    const wrong = build({}, async () => ({ ...AVAILABLE, jobId: 8 }));
    const mismatch = await request(wrong.app).get("/api/jobs/7/description");
    expect(mismatch.status).toBe(500);
    expect(wrong.reportError).toHaveBeenCalledWith(expect.any(Error), { route: "/api/jobs/:id/description", failure: "invalid_response" });

    const malformed = build({}, async () => ({ ...AVAILABLE, html: "<p>raw</p>" }) as unknown as JobDescriptionResponse);
    expect((await request(malformed.app).get("/api/jobs/7/description")).status).toBe(500);
  });
});

describe("the production wiring", () => {
  it("opens no database and reads no provider when it is mounted; a request asks the store before any provider", async () => {
    const outbound = vi.spyOn(globalThis, "fetch");
    const app = express();
    registerJobDescriptionRoutesWithDrizzle(app);
    expect(connection.getDb).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
    // Switch on: with no database the store answers unavailable, so the route says 503 and no provider is read.
    connection.getDb.mockResolvedValueOnce(null);
    const response = await request(app).get("/api/jobs/7/description");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "We could not load this job description right now. Please try again." });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(connection.getDb).toHaveBeenCalledTimes(1);
    expect(outbound).not.toHaveBeenCalled();
    outbound.mockRestore();
  });
});
