// AGENT-ACT-privacy-requests (D-443 (2), D-774): an agent acting for a seeker reads the grant
// owner's own privacy requests through the same owner-scoped store the person's
// GET /api/privacy/requests route calls. Read-only, any live grant, never another account's
// request, requester name, email or reviewer id; account deletion stays person-only (D-774).
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentPrivacyRequestSchema,
  agentPrivacyRequestsResponseSchema,
  type AgentPrivacyRequest,
} from "../shared/seekerAgents";
import * as db from "./db";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps, type SeekerAgentStore,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const AUDIT = { action: "agent.privacy_requests_read", userId: 7, grantId: 1, agentName: "privacy-bot" };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "privacy-bot", keyPrefix: "swa_pppp", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const RAW_REQUESTS: Awaited<ReturnType<typeof db.listMyPrivacyRequests>> = [
  { id: 12, kind: "erasure", status: "in_review", resolution: null, createdAt: new Date("2026-12-19T10:00:00.000Z"), updatedAt: new Date("2026-12-20T08:00:00.000Z") },
  { id: 9, kind: "erasure", status: "declined", resolution: "We could not verify ownership.", createdAt: new Date("2026-12-01T10:00:00.000Z"), updatedAt: new Date("2026-12-02T10:00:00.000Z") },
];
const EXPECTED_REQUESTS: AgentPrivacyRequest[] = [
  { id: 12, kind: "erasure", status: "in_review", resolution: null, createdAt: "2026-12-19T10:00:00.000Z", updatedAt: "2026-12-20T08:00:00.000Z" },
  { id: 9, kind: "erasure", status: "declined", resolution: "We could not verify ownership.", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z" },
];

const unused = async (): Promise<never> => {
  throw new Error("Unexpected dependency call in privacy request read");
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  privacyRequests?: SeekerAgentRouteDeps["privacyRequests"];
} = {}) {
  const enabled = vi.fn(() => options.enabled ?? true);
  const events: Parameters<SeekerAgentStore["recordEvent"]>[0][] = [];
  const list = vi.fn<typeof db.listMyPrivacyRequests>().mockResolvedValue(RAW_REQUESTS);
  const findGrantByKeyHash = vi.fn<SeekerAgentStore["findGrantByKeyHash"]>()
    .mockResolvedValue("grant" in options ? options.grant : grantFor());
  const isPaused = vi.fn(async () => options.paused ?? false);
  const touchLastUsed = vi.fn(async () => undefined);
  const store: SeekerAgentStore = {
    findGrantByKeyHash,
    isPaused,
    touchLastUsed,
    recordEvent: async input => { events.push(input); },
    createGrant: unused,
    listGrants: unused,
    getGrantForUser: unused,
    revokeGrant: unused,
    setAutoSend: unused,
    setPaused: unused,
    createDraft: unused,
    listDraftsByGrant: unused,
    getDraftForGrant: unused,
    createSendRequest: unused,
    sumDraftCreditsSince: unused,
    countDraftsSince: unused,
    listEvents: unused,
  };
  const resolveIdentity = vi.fn(async () => ({ account: { id: 42 } }));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled,
    allowedUser: userId => userId === 7,
    resolveIdentity,
    store,
    listCompanies: unused,
    prices: unused,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: unused,
    listResumes: unused,
    listRequests: unused,
    notifySendRequest: unused,
    now: () => NOW.getTime(),
    privacyRequests: "privacyRequests" in options ? options.privacyRequests : { list },
  });
  return { app, enabled, events, list, findGrantByKeyHash, isPaused, touchLastUsed, resolveIdentity };
}

afterEach(() => {
  resetAgentCallWindowsForTest();
  vi.restoreAllMocks();
});

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/privacy-requests"));

async function expectUnavailable(h: ReturnType<typeof makeApp>) {
  const res = await listRequest(h.app);
  expect(res.status).toBe(503);
  expect(res.headers["cache-control"]).toBe("private, no-store");
  expect(res.body).toEqual({ error: AGENT_ERROR.privacyRequestsUnavailable, code: "privacy_requests_unavailable"});
  expect(h.events).toStrictEqual([{ ...AUDIT, outcome: "failure" }]);
  expect(h.resolveIdentity).not.toHaveBeenCalled();
}

describe("shared agent privacy-request schemas (D-443 (2), D-774)", () => {
  it("accepts the whitelisted request view and rejects extra fields or malformed rows", () => {
    expect(agentPrivacyRequestSchema.parse(EXPECTED_REQUESTS[0])).toEqual(EXPECTED_REQUESTS[0]);
    expect(agentPrivacyRequestsResponseSchema.parse({ requests: EXPECTED_REQUESTS })).toEqual({ requests: EXPECTED_REQUESTS });
    expect(agentPrivacyRequestSchema.safeParse({ ...EXPECTED_REQUESTS[0], userId: 7 }).success).toBe(false);
    expect(agentPrivacyRequestSchema.safeParse({ ...EXPECTED_REQUESTS[0], kind: "export" }).success).toBe(false);
    expect(agentPrivacyRequestSchema.safeParse({ ...EXPECTED_REQUESTS[0], status: "pending" }).success).toBe(false);
    expect(agentPrivacyRequestSchema.safeParse({ ...EXPECTED_REQUESTS[0], resolution: "x".repeat(501) }).success).toBe(false);
    expect(agentPrivacyRequestsResponseSchema.safeParse({ requests: EXPECTED_REQUESTS, extra: true }).success).toBe(false);
  });
});

describe("agent privacy-requests switch and dependency (D-443 (2), D-774)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await listRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.resolveIdentity).not.toHaveBeenCalled();
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.isPaused).not.toHaveBeenCalled();
    expect(off.touchLastUsed).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the plain fallback when the dep is not wired", async () => {
    await expectUnavailable(makeApp({ privacyRequests: undefined }));
  });

  it("does not mistake the shared store's no-database fallback for an empty list", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue(null);
    const sharedList = vi.spyOn(db, "listMyPrivacyRequests").mockResolvedValue([]);
    const { privacyRequests } = createSeekerAgentSourceDeps();
    await expectUnavailable(makeApp({ privacyRequests }));
    expect(getDb).toHaveBeenCalledTimes(1);
    expect(sharedList).not.toHaveBeenCalled();
  });

  it("answers 503 without exposing a store error or recording its details", async () => {
    const h = makeApp();
    h.list.mockRejectedValueOnce(new Error("Private resolution for erasure request 9"));
    await expectUnavailable(h);
    expect(h.list).toHaveBeenCalledWith(7);
  });

  it("answers 503 without a partial list or audit details when a row has an invalid date", async () => {
    const h = makeApp();
    h.list.mockResolvedValueOnce([RAW_REQUESTS[0], { ...RAW_REQUESTS[1], updatedAt: new Date(NaN) }]);
    await expectUnavailable(h);
  });
});

describe("GET /api/agent/v1/privacy-requests (D-443 (2), D-774)", () => {
  it("lets any live grant read only its own privacy requests with ISO dates and no-store", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canLookup: false, canDraft: false, canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await listRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentPrivacyRequestsResponseSchema.parse(res.body)).toEqual({ requests: EXPECTED_REQUESTS });
      expect(app.list).toHaveBeenCalledTimes(1);
      expect(app.list).toHaveBeenCalledWith(7);
      expect(app.resolveIdentity).not.toHaveBeenCalled();
      expect(app.events).toStrictEqual([{ ...AUDIT, outcome: "success" }]);
    }
  });

  it("returns an empty list without falling back to the browser session when the grant owner has no requests", async () => {
    const app = makeApp();
    app.list.mockResolvedValueOnce([]);
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ requests: [] });
    expect(app.list).toHaveBeenCalledTimes(1);
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.resolveIdentity).not.toHaveBeenCalled();
    expect(app.events).toStrictEqual([{ ...AUDIT, outcome: "success" }]);
  });

  it("has no POST route: account deletion stays person-only (D-774)", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).post("/api/agent/v1/privacy-requests"));
    expect(res.status).toBe(404);
    expect(app.list).not.toHaveBeenCalled();
  });
});

describe("agent privacy-requests auth refusals (D-443 (2), D-774)", () => {
  it("refuses missing, invalid, revoked, expired and paused grants as the existing routes do", async () => {
    const app = makeApp();
    expect((await request(app.app).get("/api/agent/v1/privacy-requests")).status).toBe(401);
    expect((await auth(request(app.app).get("/api/agent/v1/privacy-requests")).set("Authorization", "Bearer swa_" + "z".repeat(64))).status).toBe(401);
    expect(app.list).not.toHaveBeenCalled();
    expect(app.resolveIdentity).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
  });

  it("enforces the hourly cap on one grant", async () => {
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("limits the route to 60 reads per minute across grants but always returns 404 when disabled", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) {
      expect((await listRequest(h.app)).status).toBe(200);
    }
    const over = await listRequest(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");

    h.enabled.mockReturnValue(false);
    const off = await listRequest(h.app);
    expect(off.status).toBe(404);
    expect(off.headers["cache-control"]).toBe("private, no-store");
    expect(h.findGrantByKeyHash).toHaveBeenCalledTimes(60);
    expect(h.list).toHaveBeenCalledTimes(60);
    expect(h.events).toHaveLength(60);
  });
});
