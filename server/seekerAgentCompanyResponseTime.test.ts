// AGENT-ACT-company-response-time (D-443 (2)): an agent acting for a seeker reads the same private
// company answer-time line the person's GET /api/company-response-time returns, through the same
// query schema, listed-company lookup, owned-request check, snapshot and strict response. Any live
// grant reads it for a listed company or one of the grant owner's own requests; every call records one
// audit event whose detail names only the selector kind, never a slug, id, company or number.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { companyResponseTimeResponseSchema } from "../shared/companyResponseTime";
import { registerCompanyResponseTimeRoutes, readCompanyResponseTimeForUser } from "./companyResponseTimeRoutes";
import type { CompanyResponseTimeSnapshot } from "./companyResponseTime";
import type { CompanyResponseTimeSource } from "./companyResponseTimeSource";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = Date.UTC(2026, 11, 5, 12);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEY = "swa_" + "d".repeat(64);
const shown = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 } as const;
const insufficient = { version: 1, windowDays: 90, state: "insufficient" } as const;

const snapshot: CompanyResponseTimeSnapshot = {
  requests: [1, 2, 3].map(id => ({ id, companyId: 1, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false })),
  decisions: [1, 2, 3].map(id => ({ id, requestId: id, action: "approve", createdAt: new Date(NOW - 9 * DAY), canonicalPersonId: id, excludedActor: false })),
};
const sparseSnapshot: CompanyResponseTimeSnapshot = {
  requests: snapshot.requests.slice(0, 2), decisions: snapshot.decisions.slice(0, 2),
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW + HOUR), revokedAt: null, lastUsedAt: null, createdAt: new Date(NOW),
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  personApp: express.Express;
  resolveListedCompanyId: ReturnType<typeof vi.fn>;
  resolveOwnedRequestCompany: ReturnType<typeof vi.fn>;
  loadSnapshot: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  featureEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companyDep?: false;
  listed?: number | null;
  owned?: { owned: boolean; companyId: number | null };
  rows?: CompanyResponseTimeSnapshot;
  omitSource?: boolean;
  sourceThrows?: boolean;
  snapshotThrows?: boolean;
} = {}): Harness {
  const events: Harness["events"] = [];
  const resolveListedCompanyId = vi.fn(async (_input: { slug: string }) => (options.listed === undefined ? 1 : options.listed));
  const resolveOwnedRequestCompany = vi.fn(async (_input: { requestId: number; actorUserId: number }) => options.owned ?? { owned: true, companyId: 1 });
  const loadSnapshot = vi.fn(async (_input: { nowMs: number }) => {
    if (options.snapshotThrows) throw new Error("snapshot read failed");
    return options.rows ?? snapshot;
  });
  const source: CompanyResponseTimeSource = { resolveListedCompanyId, resolveOwnedRequestCompany, loadSnapshot };
  const sourceFactory = vi.fn(async () => {
    if (options.sourceThrows) throw new Error("source factory failed");
    return options.omitSource ? undefined : source;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW,
    ...(options.companyDep === false ? {} : {
      companyResponseTime: {
        enabled: () => options.featureEnabled ?? true,
        read: (userId: number, query: unknown) => readCompanyResponseTimeForUser(userId, query, { source: sourceFactory, now: () => NOW }),
      },
    }),
  });
  const personApp = express();
  registerCompanyResponseTimeRoutes(personApp, {
    resolveIdentity: async req => (req.header("x-test-user") === "owner" ? { account: { id: 7, role: "user" } } : null),
    source: sourceFactory,
    now: () => NOW,
    capture: () => undefined,
    enabled: () => options.featureEnabled ?? true,
  });
  return { app, events, personApp, resolveListedCompanyId, resolveOwnedRequestCompany, loadSnapshot, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const agentGet = (app: express.Express, query = "") => auth(request(app).get(`/api/agent/v1/company-response-time${query}`));

describe("shared agent company-response-time errors (D-443 (2))", () => {
  it("exposes the target and unavailable sentences", () => {
    expect(AGENT_ERROR.companyResponseTimeTarget).toBe("Give one company slug or one of your own requests");
    expect(AGENT_ERROR.companyResponseTimeUnavailable).toBe("Answer-time information is unavailable right now. Try again in a moment.");
  });
});

describe("GET /api/agent/v1/company-response-time (D-443 (2))", () => {
  it("answers a listed company slug with the same response as the person route and no-store", async () => {
    const h = makeApp({ listed: 1 });
    const res = await agentGet(h.app, "?companySlug=acme");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(companyResponseTimeResponseSchema.parse(res.body)).toEqual(shown);
    expect(res.body).toEqual(shown);
    expect(h.resolveListedCompanyId).toHaveBeenCalledWith({ slug: "acme" });
    expect(h.loadSnapshot).toHaveBeenCalledWith({ nowMs: NOW });

    const person = await request(h.personApp).get("/api/company-response-time?companySlug=acme").set("x-test-user", "owner");
    expect(person.status).toBe(200);
    expect(person.body).toEqual(res.body);
    expect(JSON.stringify(res.body)).not.toMatch(/acme|companyId|count|referrer|request/i);
    expect(Object.keys(res.body).sort()).toEqual(["medianHoursRoundedUp", "state", "version", "windowDays"]);
  });

  it("answers the grant owner's own request the same state as the person route", async () => {
    const h = makeApp({ owned: { owned: true, companyId: 1 } });
    const res = await agentGet(h.app, "?requestId=42");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(shown);
    expect(h.resolveOwnedRequestCompany).toHaveBeenCalledWith({ requestId: 42, actorUserId: 7 });
    expect(h.resolveListedCompanyId).not.toHaveBeenCalled();

    const person = await request(h.personApp).get("/api/company-response-time?requestId=42").set("x-test-user", "owner");
    expect(person.status).toBe(200);
    expect(person.body).toEqual(res.body);
  });

  it("answers insufficient for a below-floor snapshot and for the owner's request with no company", async () => {
    const sparse = makeApp({ rows: sparseSnapshot });
    const sparseRes = await agentGet(sparse.app, "?companySlug=acme");
    expect(sparseRes.status).toBe(200);
    expect(sparseRes.body).toEqual(insufficient);

    resetAgentCallWindowsForTest();
    const noCompany = makeApp({ owned: { owned: true, companyId: null } });
    const noCompanyRes = await agentGet(noCompany.app, "?requestId=42");
    expect(noCompanyRes.status).toBe(200);
    expect(noCompanyRes.body).toEqual(insufficient);
    expect(noCompany.loadSnapshot).not.toHaveBeenCalled();
  });

  it("answers 404 not_available for an unknown or non-listed company and never loads the snapshot", async () => {
    const h = makeApp({ listed: null });
    const res = await agentGet(h.app, "?companySlug=acme");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    expect(h.loadSnapshot).not.toHaveBeenCalled();
  });

  it("answers 404 request_not_available for a foreign or unknown request and never loads the snapshot", async () => {
    const h = makeApp({ owned: { owned: false, companyId: 1 } });
    const res = await agentGet(h.app, "?requestId=42");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "request_not_available", code: "request_not_available"});
    expect(h.resolveOwnedRequestCompany).toHaveBeenCalledWith({ requestId: 42, actorUserId: 7 });
    expect(h.loadSnapshot).not.toHaveBeenCalled();
  });

  it("answers 400 with the target sentence for neither, both or malformed selectors without any lookup", async () => {
    const h = makeApp();
    for (const query of ["", "?companySlug=acme&requestId=1", "?companySlug=Bad_Slug", "?companySlug=", "?requestId=0", "?requestId=abc", "?requestId=1.5", "?companySlug=acme&extra=1"]) {
      const res = await agentGet(h.app, query);
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.companyResponseTimeTarget, code: "company_response_time_target"});
    }
    expect(h.resolveListedCompanyId).not.toHaveBeenCalled();
    expect(h.resolveOwnedRequestCompany).not.toHaveBeenCalled();
    expect(h.loadSnapshot).not.toHaveBeenCalled();
  });

  it("answers 404 while the agent switch or the answer-time switch is off, before identity or store work", async () => {
    const agentsOff = makeApp({ enabled: false });
    expect((await agentGet(agentsOff.app, "?companySlug=acme")).status).toBe(404);
    expect(agentsOff.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(agentsOff.loadSnapshot).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const featureOff = makeApp({ featureEnabled: false });
    const res = await agentGet(featureOff.app, "?companySlug=acme");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(featureOff.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(featureOff.loadSnapshot).not.toHaveBeenCalled();
  });

  it("answers 503 with Retry-After and the unavailable sentence when the source is missing, throws or fails a snapshot", async () => {
    for (const options of [{ omitSource: true }, { sourceThrows: true }, { snapshotThrows: true }]) {
      resetAgentCallWindowsForTest();
      const h = makeApp(options);
      const res = await agentGet(h.app, "?companySlug=acme");
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("60");
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.companyResponseTimeUnavailable, code: "company_response_time_unavailable"});
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.company_response_time", outcome: "failure", userId: 7, grantId: 1, detail: "selector company",
      }));
    }
  });

  it("answers 503 when the dependency is not wired and records a failure", async () => {
    const h = makeApp({ companyDep: false });
    const res = await agentGet(h.app, "?companySlug=acme");
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("60");
    expect(res.body).toEqual({ error: AGENT_ERROR.companyResponseTimeUnavailable, code: "company_response_time_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.company_response_time", outcome: "failure" }));
  });
});

describe("agent company-response-time audit and auth (D-443 (2))", () => {
  it("records one audit event per outcome with only the selector kind in detail", async () => {
    const ok = makeApp();
    await agentGet(ok.app, "?companySlug=acme");
    expect(ok.events).toContainEqual(expect.objectContaining({
      action: "agent.company_response_time", outcome: "success", userId: 7, grantId: 1, detail: "selector company",
    }));
    expect(JSON.stringify(ok.events)).not.toMatch(/acme|companyId|median|24|42|requestId/i);

    resetAgentCallWindowsForTest();
    const requestOk = makeApp({ owned: { owned: true, companyId: 1 } });
    await agentGet(requestOk.app, "?requestId=42");
    expect(requestOk.events).toContainEqual(expect.objectContaining({
      action: "agent.company_response_time", outcome: "success", detail: "selector request",
    }));
    expect(JSON.stringify(requestOk.events)).not.toMatch(/42|acme|median|24/);

    for (const options of [{ listed: null }, { owned: { owned: false, companyId: 1 } }]) {
      resetAgentCallWindowsForTest();
      const denied = makeApp(options);
      const query = "listed" in options ? "?companySlug=acme" : "?requestId=42";
      expect((await agentGet(denied.app, query)).status).toBe(404);
      expect(denied.events).toContainEqual(expect.objectContaining({ action: "agent.company_response_time", outcome: "denied" }));
      expect(JSON.stringify(denied.events)).not.toMatch(/acme|42|median|24/);
    }
  });

  it("refuses missing, invalid, revoked, expired, paused and over-cap grants as sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await agentGet(missing.app, "?companySlug=acme")).status).toBe(401);
    expect(missing.loadSnapshot).not.toHaveBeenCalled();

    const badKey = makeApp();
    const badRes = await request(badKey.app).get("/api/agent/v1/company-response-time?companySlug=acme").set("Authorization", "Bearer not-a-key");
    expect(badRes.status).toBe(401);
    expect(badRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(badKey.loadSnapshot).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW) }) });
    expect((await agentGet(revoked.app, "?companySlug=acme")).status).toBe(401);
    expect(revoked.loadSnapshot).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW - 1) }) });
    expect((await agentGet(expired.app, "?companySlug=acme")).status).toBe(401);
    expect(expired.loadSnapshot).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await agentGet(paused.app, "?companySlug=acme")).status).toBe(403);
    expect(paused.loadSnapshot).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await agentGet(capped.app, "?companySlug=acme")).status).toBe(200);
    const cappedRes = await agentGet(capped.app, "?companySlug=acme");
    expect(cappedRes.status).toBe(429);
    expect(cappedRes.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("leaves the person's /api/company-response-time route unchanged", async () => {
    const h = makeApp();
    expect((await request(h.personApp).get("/api/company-response-time?companySlug=acme")).status).toBe(401);
    resetAgentCallWindowsForTest();
    const unknown = makeApp({ listed: null });
    const res = await request(unknown.personApp).get("/api/company-response-time?companySlug=acme").set("x-test-user", "owner");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Company not found." });
    const bad = await request(unknown.personApp).get("/api/company-response-time").set("x-test-user", "owner");
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: "Choose one company or one request." });
  });
});
