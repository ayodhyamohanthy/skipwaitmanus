// SEEKER-wait-backend (D-438, packet §4.2/§7): switch gate, private/no-store
// envelopes, strict query validation, canonical ownership/isolation, admin
// seats, sanitized failures and zero source work on denied or off reads.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { companyResponseTimeAdminResponseSchema, companyResponseTimeResponseSchema } from "../shared/companyResponseTime";
import type { CompanyResponseTimeSnapshot } from "./companyResponseTime";
import type { CompanyResponseTimeSource } from "./companyResponseTimeSource";
import {
  createCompanyResponseTimeFeatureGate, registerCompanyResponseTimeRoutes,
  type CompanyResponseTimeFailureCode, type CompanyResponseTimeRouteDeps,
  type CompanyResponseTimeRouteIdentity,
} from "./companyResponseTimeRoutes";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 5, 12);
const CANARY = "canary-secret-token FROM private_table WHERE email='x'";
const shown = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 } as const;
const insufficient = { version: 1, windowDays: 90, state: "insufficient" } as const;

const snapshot: CompanyResponseTimeSnapshot = {
  requests: [1, 2, 3].map(id => ({ id, companyId: 1, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false })),
  decisions: [1, 2, 3].map(id => ({ id, requestId: id, action: "approve", createdAt: new Date(NOW - 9 * DAY), canonicalPersonId: id, excludedActor: false })),
};
const sparseSnapshot: CompanyResponseTimeSnapshot = {
  requests: snapshot.requests.slice(0, 2), decisions: snapshot.decisions.slice(0, 2),
};

type IdentityMap = Record<string, CompanyResponseTimeRouteIdentity>;
const identities: IdentityMap = {
  owner: { account: { id: 10, role: "user" } },
  other: { account: { id: 20, role: "user" } },
  founder: { account: { id: 1, role: "admin" } },
  admin: { account: { id: 2, role: "admin" } },
  badId: { account: { id: 0, role: "user" } },
};

type HarnessOptions = Partial<CompanyResponseTimeRouteDeps> & {
  gate?: boolean;
  gateEnabled?: () => boolean;
  listed?: number | null;
  owned?: { owned: boolean; companyId: number | null };
  snapshot?: CompanyResponseTimeSnapshot;
  omitSource?: boolean;
  sourceFactoryThrows?: boolean;
};
function harness(over: HarnessOptions = {}) {
  const { gate = true, gateEnabled, listed = 1, owned = { owned: true, companyId: 1 }, snapshot: rows = snapshot, omitSource, sourceFactoryThrows, ...deps } = over;
  const captured: Array<{ code: CompanyResponseTimeFailureCode; route: "company" | "admin" }> = [];
  const resolveIdentity = vi.fn(async (req: Request) => {
    const user = String(req.header("x-test-user") ?? "");
    if (user === "throws") throw new Error(CANARY);
    return identities[user];
  });
  const resolveListedCompanyId = vi.fn(async (_input: { slug: string }) => listed);
  const resolveOwnedRequestCompany = vi.fn(async (_input: { requestId: number; actorUserId: number }) => owned);
  const loadSnapshot = vi.fn(async (_input: { nowMs: number }) => rows);
  const source: CompanyResponseTimeSource = { resolveListedCompanyId, resolveOwnedRequestCompany, loadSnapshot };
  const sourceFactory = vi.fn(async () => {
    if (sourceFactoryThrows) throw new Error(CANARY);
    return omitSource ? undefined : source;
  });
  const now = vi.fn(() => NOW);
  const app = express();
  if (gate) app.use(createCompanyResponseTimeFeatureGate(gateEnabled ?? (() => true)));
  app.use(express.json({ limit: "256kb" }));
  registerCompanyResponseTimeRoutes(app, {
    resolveIdentity, source: sourceFactory, now, capture: (code, route) => { captured.push({ code, route }); },
    enabled: () => true, ...deps,
  });
  return { app, captured, resolveIdentity, source, resolveListedCompanyId, resolveOwnedRequestCompany, loadSnapshot, sourceFactory, now };
}

const get = (app: express.Express, path: string, user?: string) => {
  const call = request(app).get(path);
  return user ? call.set("x-test-user", user) : call;
};
const failureCalls = (h: ReturnType<typeof harness>) => h.resolveListedCompanyId.mock.calls.length
  + h.resolveOwnedRequestCompany.mock.calls.length + h.loadSnapshot.mock.calls.length;

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => {
  expect(errorSpy.mock.calls.flat().map(arg => typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ")).not.toContain(CANARY);
  errorSpy.mockRestore();
});

describe("company response time switch gate", () => {
  it("answers 404 and private, no-store before body parsing, identity or storage while off", async () => {
    const h = harness({ enabled: () => false, gateEnabled: () => false });
    for (const path of ["/api/company-response-time?companySlug=acme", "/api/admin/company-response-time"]) {
      const response = await request(h.app).get(path).set("Content-Type", "application/json").send("{broken json");
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "Company response time is not available." });
    }
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.sourceFactory).not.toHaveBeenCalled();
    expect(failureCalls(h)).toBe(0);
  });

  it("also refuses inside the routes when no early gate is mounted", async () => {
    const h = harness({ enabled: () => false, gate: false });
    for (const path of ["/api/company-response-time?companySlug=acme", "/api/admin/company-response-time"]) {
      const response = await get(h.app, path, "owner");
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.sourceFactory).not.toHaveBeenCalled();
  });
});

describe("GET /api/company-response-time", () => {
  it.each([
    "", "?companySlug=acme&requestId=1", "?companySlug=Bad_Slug", "?companySlug=", "?requestId=0", "?requestId=-1",
    "?requestId=abc", "?requestId=1.5", "?requestId=12345678901234567", "?companySlug=acme&extra=1", "?requestId=5&requestId=6",
  ])("rejects invalid query %s with 400 before storage work", async query => {
    const h = harness();
    const response = await get(h.app, `/api/company-response-time${query}`, "owner");
    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Choose one company or one request." });
    expect(h.resolveIdentity).toHaveBeenCalledTimes(1);
    expect(h.sourceFactory).not.toHaveBeenCalled();
    expect(failureCalls(h)).toBe(0);
  });

  it("requires sign-in and never treats a failed identity as a zero estimate", async () => {
    const signedOut = harness();
    const anonymous = await get(signedOut.app, "/api/company-response-time?companySlug=acme");
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers["cache-control"]).toBe("private, no-store");
    expect(signedOut.sourceFactory).not.toHaveBeenCalled();

    const broken = harness();
    const failed = await get(broken.app, "/api/company-response-time?companySlug=acme", "throws");
    expect(failed.status).toBe(503);
    expect(failed.headers["cache-control"]).toBe("private, no-store");
    expect(failed.body).toEqual({ error: "Answer-time information is unavailable." });
    expect(JSON.stringify(failed.body)).not.toContain(CANARY);
    expect(broken.captured).toEqual([{ code: "identity_failed", route: "company" }]);
    expect(broken.sourceFactory).not.toHaveBeenCalled();

    const badId = harness();
    const malformed = await get(badId.app, "/api/company-response-time?companySlug=acme", "badId");
    expect(malformed.status).toBe(401);
    expect(malformed.headers["cache-control"]).toBe("private, no-store");
    expect(malformed.body).toEqual({ error: "Sign in to continue." });
    expect(badId.captured).toEqual([]);
    expect(badId.sourceFactory).not.toHaveBeenCalled();
  });

  it("returns only the strict coarse company state for a listed directory slug", async () => {
    const h = harness();
    const response = await get(h.app, "/api/company-response-time?companySlug=acme", "owner");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(shown);
    expect(companyResponseTimeResponseSchema.parse(response.body)).toEqual(shown);
    expect(Object.keys(response.body).sort()).toEqual(["medianHoursRoundedUp", "state", "version", "windowDays"]);
    expect(h.resolveListedCompanyId).toHaveBeenCalledWith({ slug: "acme" });
    expect(h.resolveOwnedRequestCompany).not.toHaveBeenCalled();
    expect(h.loadSnapshot).toHaveBeenCalledWith({ nowMs: NOW });
    expect(h.now).toHaveBeenCalledTimes(1);

    const sparse = harness({ snapshot: sparseSnapshot });
    const sparseResponse = await get(sparse.app, "/api/company-response-time?companySlug=acme", "owner");
    expect(sparseResponse.status).toBe(200);
    expect(sparseResponse.body).toEqual(insufficient);
  });

  it("answers the same 404 for a missing/hidden company and never reads aggregate rows", async () => {
    for (const listed of [null]) {
      const h = harness({ listed });
      const response = await get(h.app, "/api/company-response-time?companySlug=missing", "owner");
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "Company not found." });
      expect(h.loadSnapshot).not.toHaveBeenCalled();
    }
  });

  it("checks canonical ownership before any aggregate read and returns the same 404 for foreign or missing requests", async () => {
    const owned = harness();
    const response = await get(owned.app, "/api/company-response-time?requestId=5", "owner");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(shown);
    expect(owned.resolveOwnedRequestCompany).toHaveBeenCalledWith({ requestId: 5, actorUserId: 10 });
    expect(owned.resolveListedCompanyId).not.toHaveBeenCalled();
    expect(owned.loadSnapshot).toHaveBeenCalledWith({ nowMs: NOW });

    const foreign = harness({ owned: { owned: false, companyId: null } });
    const denied = await get(foreign.app, "/api/company-response-time?requestId=5", "other");
    expect(denied.status).toBe(404);
    expect(denied.headers["cache-control"]).toBe("private, no-store");
    expect(denied.body).toEqual({ error: "Request not found." });
    expect(foreign.loadSnapshot).not.toHaveBeenCalled();

    const missing = harness({ owned: { owned: false, companyId: null } });
    const absent = await get(missing.app, "/api/company-response-time?requestId=5", "owner");
    expect(absent.status).toBe(404);
    expect(absent.body).toEqual(denied.body);
    expect(missing.loadSnapshot).not.toHaveBeenCalled();
  });

  it("returns insufficient for an owned request without a known company, or normalizes a decimal request id", async () => {
    const unmapped = harness({ owned: { owned: true, companyId: null } });
    const response = await get(unmapped.app, "/api/company-response-time?requestId=0005", "owner");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(insufficient);
    expect(unmapped.resolveOwnedRequestCompany).toHaveBeenCalledWith({ requestId: 5, actorUserId: 10 });
    expect(unmapped.loadSnapshot).not.toHaveBeenCalled();
  });

  it.each([
    ["source factory", { sourceFactoryThrows: true }, "source_unavailable"],
    ["missing source", { omitSource: true }, "source_unavailable"],
    ["snapshot failure", { snapshot: { requests: [{ id: 0, companyId: 1, coverageVisibleAt: null, excludedRequest: false }], decisions: [] } }, "snapshot_invalid"],
  ] as const)("sanitizes a %s failure into one closed 503 code", async (_label, options, expectedCode) => {
    const h = harness(options);
    const response = await get(h.app, "/api/company-response-time?companySlug=acme", "owner");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Answer-time information is unavailable." });
    expect(h.captured).toEqual([{ code: expectedCode, route: "company" }]);
  });

  it("sanitizes source read errors and invalid clocks without passing raw SQL or identity to the client", async () => {
    const readError = harness();
    readError.resolveListedCompanyId.mockRejectedValueOnce(new Error(CANARY));
    const failed = await get(readError.app, "/api/company-response-time?companySlug=acme", "owner");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "Answer-time information is unavailable." });
    expect(readError.captured).toEqual([{ code: "source_unavailable", route: "company" }]);
    expect(readError.loadSnapshot).not.toHaveBeenCalled();

    const loadError = harness();
    loadError.loadSnapshot.mockRejectedValueOnce(new Error(CANARY));
    const failedLoad = await get(loadError.app, "/api/company-response-time?requestId=5", "owner");
    expect(failedLoad.status).toBe(503);
    expect(loadError.captured).toEqual([{ code: "source_unavailable", route: "company" }]);

    for (const clock of [() => Number.NaN, () => -1, () => { throw new Error(CANARY); }]) {
      const badClock = harness({ now: clock as () => number });
      const response = await get(badClock.app, "/api/company-response-time?companySlug=acme", "owner");
      expect(response.status).toBe(503);
      expect(badClock.captured).toEqual([{ code: "snapshot_invalid", route: "company" }]);
      expect(badClock.loadSnapshot).not.toHaveBeenCalled();
    }
  });
});

describe("GET /api/admin/company-response-time", () => {
  const expectedAdmin = {
    version: 1, windowDays: 90, generatedAt: new Date(NOW).toISOString(),
    answered: { sampleSize: 3, medianHours: 24 },
    matured: { visibleRequests: 3, answeredWithin72Hours: 3, shareWithin72Hours: 1 },
    excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
  };

  it("serves both administrator seats the strict counts-only cohorts with no-store", async () => {
    for (const seat of ["founder", "admin"]) {
      const h = harness();
      const response = await get(h.app, "/api/admin/company-response-time", seat);
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual(expectedAdmin);
      expect(companyResponseTimeAdminResponseSchema.parse(response.body)).toEqual(expectedAdmin);
      expect(h.loadSnapshot).toHaveBeenCalledWith({ nowMs: NOW });
      expect(h.resolveIdentity).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects signed-out, non-admin and invalid-query reads before aggregate SQL", async () => {
    const anonymous = harness();
    const signedOut = await get(anonymous.app, "/api/admin/company-response-time");
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers["cache-control"]).toBe("private, no-store");
    expect(anonymous.sourceFactory).not.toHaveBeenCalled();

    const nonAdmin = harness();
    const forbidden = await get(nonAdmin.app, "/api/admin/company-response-time", "owner");
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers["cache-control"]).toBe("private, no-store");
    expect(forbidden.body).toEqual({ error: "Administrator access is required." });
    expect(nonAdmin.sourceFactory).not.toHaveBeenCalled();
    expect(nonAdmin.loadSnapshot).not.toHaveBeenCalled();

    const invalid = harness();
    const badQuery = await get(invalid.app, "/api/admin/company-response-time?companySlug=acme", "admin");
    expect(badQuery.status).toBe(400);
    expect(invalid.resolveIdentity).toHaveBeenCalledTimes(1);
    expect(invalid.sourceFactory).not.toHaveBeenCalled();
    expect(invalid.loadSnapshot).not.toHaveBeenCalled();
    const nonAdminInvalid = harness();
    const deniedQuery = await get(nonAdminInvalid.app, "/api/admin/company-response-time?companySlug=acme", "owner");
    expect(deniedQuery.status).toBe(403);
    expect(nonAdminInvalid.sourceFactory).not.toHaveBeenCalled();
  });

  it("sanitizes missing/failed admin sources and invalid clocks into closed codes", async () => {
    for (const [options, expectedCode] of [
      [{ sourceFactoryThrows: true }, "source_unavailable"],
      [{ omitSource: true }, "source_unavailable"],
      [{ snapshot: { requests: [{ id: 0, companyId: 1, coverageVisibleAt: null, excludedRequest: false }], decisions: [] } }, "snapshot_invalid"],
    ] as const) {
      const h = harness(options);
      const response = await get(h.app, "/api/admin/company-response-time", "admin");
      expect(response.status).toBe(503);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "Answer-time information is unavailable." });
      expect(h.captured).toEqual([{ code: expectedCode, route: "admin" }]);
    }
    const badClock = harness({ now: () => Number.NaN });
    const response = await get(badClock.app, "/api/admin/company-response-time", "admin");
    expect(response.status).toBe(503);
    expect(badClock.captured).toEqual([{ code: "snapshot_invalid", route: "admin" }]);
    expect(badClock.sourceFactory).not.toHaveBeenCalled();
  });
});
