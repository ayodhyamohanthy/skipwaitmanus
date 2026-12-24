import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { openReferralMetricsReportSchema, type OpenReferralMetricsSnapshot } from "../shared/openToReferralsMetrics";
import type { OpenReferralMetricsSource } from "./openToReferralsMetrics";
import { OpenReferralMetricsUnavailableError } from "./openToReferralsMetricsReader";
import {
  OPEN_REFERRALS_METRICS_ROUTE, parseOpenReferralMetricsQuery, registerOpenReferralMetricsRoutes,
  type OpenReferralMetricsRouteDeps,
} from "./openToReferralsMetricsRoutes";

/*
 * OPEN-metrics admin route (D-425, D-531): switch off answers 404 before identity
 * or reads; administrators only; strict query; private no-store; closed failure
 * codes; the report never becomes an empty success.
 */

const ADMIN = { account: { id: 1, role: "admin" } };
const MEMBER = { account: { id: 2, role: "user" } };
const QUERY = "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z&companyIds=1,2";
const VALID_URL = `${OPEN_REFERRALS_METRICS_ROUTE}?${QUERY}`;

const emptySnapshot: OpenReferralMetricsSnapshot = {
  people: null, consents: null, targets: null, interests: null, requests: null,
  transitions: null, prompts: null, privacyComplaints: null, pilot: null,
};

type Recorded = { actorUserId: number; action: string; resourceType: string; metadata: Record<string, string | number | boolean | null> };

function setup(over: Partial<OpenReferralMetricsRouteDeps> = {}) {
  const recorded: Recorded[] = [];
  const captured: string[] = [];
  const source: OpenReferralMetricsSource = { loadSnapshot: vi.fn(async () => emptySnapshot) };
  const resolveIdentity = vi.fn(async (req: express.Request) => {
    const who = req.header("x-test-user");
    return who === "admin" ? ADMIN : who === "member" ? MEMBER : undefined;
  });
  const deps: OpenReferralMetricsRouteDeps = {
    resolveIdentity,
    enabled: () => true,
    source: async () => source,
    record: input => { recorded.push(input); },
    capture: code => { captured.push(code); },
    ...over,
  };
  const app = express();
  registerOpenReferralMetricsRoutes(app, deps);
  return { app, source, recorded, captured, resolveIdentity };
}

describe("GET /api/admin/open-referrals/metrics", () => {
  it("answers 404 with no-store for everyone while OPEN_TO_REFERRALS is off, before identity or reads", async () => {
    const { app, source, resolveIdentity, recorded, captured } = setup({ enabled: () => false });
    for (const who of ["admin", "member"]) {
      const res = await request(app).get(VALID_URL).set("x-test-user", who);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: "Not found" });
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(source.loadSnapshot).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
    expect(captured).toEqual([]);
  });

  it("refuses signed-out visitors with 401 and non-administrators with 403 before any read", async () => {
    const { app, source, recorded } = setup();
    const signedOut = await request(app).get(VALID_URL);
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers["cache-control"]).toBe("private, no-store");
    const member = await request(app).get(VALID_URL).set("x-test-user", "member");
    expect(member.status).toBe(403);
    expect(member.headers["cache-control"]).toBe("private, no-store");
    expect(source.loadSnapshot).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  it("fails closed with 503 and a closed code when identity resolution throws", async () => {
    const { app, source, captured } = setup({ resolveIdentity: async () => { throw new Error("jwt secret detail"); } });
    const res = await request(app).get(VALID_URL).set("x-test-user", "admin");
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Open to referrals metrics are unavailable right now." });
    expect(captured).toEqual(["identity_failed"]);
    expect(source.loadSnapshot).not.toHaveBeenCalled();
  });

  it.each([
    ["no query", ""],
    ["unknown parameter", `${QUERY}&extra=1`],
    ["missing companyIds", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z"],
    ["start not UTC midnight", "startAt=2026-11-16T01:00:00.000Z&endExclusive=2026-11-30T01:00:00.000Z&companyIds=1"],
    ["period is not 14 days", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-29T00:00:00.000Z&companyIds=1"],
    ["non-ISO timestamp", "startAt=2026-11-16&endExclusive=2026-11-30&companyIds=1"],
    ["zero company", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z&companyIds=0"],
    ["duplicate company", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z&companyIds=1,1"],
    ["more than five companies", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z&companyIds=1,2,3,4,5,6"],
    ["non-numeric company", "startAt=2026-11-16T00:00:00.000Z&endExclusive=2026-11-30T00:00:00.000Z&companyIds=1,x"],
    ["repeated parameter", `${QUERY}&companyIds=1`],
  ])("refuses %s with 400 before reading", async (_label, query) => {
    const { app, source, recorded } = setup();
    const res = await request(app).get(`${OPEN_REFERRALS_METRICS_ROUTE}?${query}`).set("x-test-user", "admin");
    expect(res.status).toBe(400);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Choose a 14-day UTC period and 1 to 5 directory companies." });
    expect(source.loadSnapshot).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  it("returns the validated report for the exact query and records aggregate-only access", async () => {
    const { app, source, recorded, captured } = setup();
    const res = await request(app).get(VALID_URL).set("x-test-user", "admin");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(source.loadSnapshot).toHaveBeenCalledWith({
      startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: [1, 2],
    });
    const parsed = openReferralMetricsReportSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    expect(res.body.evidence).toBe("supplied_snapshot");
    expect(res.body.optIn).toMatchObject({ state: "unavailable", numerator: null, denominator: null, rate: null });
    expect(res.body.verdict).toBe("unavailable");
    expect(recorded).toEqual([{
      actorUserId: 1, action: "admin.open_referrals_metrics_viewed", outcome: "success", resourceType: "open_referrals_metrics",
      metadata: { companyCount: 2, startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", verdict: "unavailable" },
    }]);
    expect(captured).toEqual([]);
  });

  it("returns 503 with a closed code and no leaked detail when the source fails or the snapshot is invalid", async () => {
    const failing = setup({ source: async () => ({ loadSnapshot: async () => { throw new Error("SELECT secret FROM users"); } }) });
    const failure = await request(failing.app).get(VALID_URL).set("x-test-user", "admin");
    expect(failure.status).toBe(503);
    expect(failure.headers["cache-control"]).toBe("private, no-store");
    expect(JSON.stringify(failure.body)).not.toContain("SELECT");
    expect(failure.body).toEqual({ error: "Open to referrals metrics are unavailable right now." });
    expect(failing.captured).toEqual(["read_failed"]);

    const invalid = setup({ source: async () => ({ loadSnapshot: async () => ({ ...emptySnapshot, people: [{ personId: 0, exclusion: "none" as const }] }) }) });
    const bad = await request(invalid.app).get(VALID_URL).set("x-test-user", "admin");
    expect(bad.status).toBe(503);
    expect(bad.body).toEqual({ error: "Open to referrals metrics are unavailable right now." });
    expect(invalid.captured).toEqual(["report_invalid"]);

    const noSource = setup({ source: async () => { throw new OpenReferralMetricsUnavailableError(); } });
    const missing = await request(noSource.app).get(VALID_URL).set("x-test-user", "admin");
    expect(missing.status).toBe(503);
    expect(noSource.captured).toEqual(["source_unavailable"]);
  });

  it("accepts company ids in the given order and enforces the 14-day UTC shape in the parser", () => {
    expect(parseOpenReferralMetricsQuery({ startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: "3,1" }))
      .toEqual({ startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: [3, 1] });
    expect(parseOpenReferralMetricsQuery({ startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: ["1", "2"] })).toBeNull();
  });
});
