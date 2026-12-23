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
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const UNAVAILABLE = AGENT_ERROR.privacyRequestsUnavailable;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "privacy-bot", keyPrefix: "swa_pppp", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const RAW_REQUESTS = [
  { id: 12, kind: "erasure" as const, status: "in_review" as const, resolution: null, createdAt: new Date("2026-12-19T10:00:00.000Z"), updatedAt: new Date("2026-12-20T08:00:00.000Z") },
  { id: 9, kind: "erasure" as const, status: "declined" as const, resolution: "We could not verify ownership.", createdAt: new Date("2026-12-01T10:00:00.000Z"), updatedAt: new Date("2026-12-02T10:00:00.000Z") },
];
const EXPECTED_REQUESTS = [
  { id: 12, kind: "erasure", status: "in_review", resolution: null, createdAt: "2026-12-19T10:00:00.000Z", updatedAt: "2026-12-20T08:00:00.000Z" },
  { id: 9, kind: "erasure", status: "declined", resolution: "We could not verify ownership.", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z" },
];

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  resolveIdentity: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  privacyDep?: false;
  listResult?: typeof RAW_REQUESTS;
  listError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number) => {
    if (options.listError) throw options.listError;
    return options.listResult ?? RAW_REQUESTS;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const resolveIdentity = vi.fn(async () => ({ account: { id: 42 } }));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.privacyDep === false ? {} : { privacyRequests: { list } }),
  });
  return { app, events, list, findGrantByKeyHash, resolveIdentity };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/privacy-requests"));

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
    expect((await listRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
  });

  it("answers 503 with the plain fallback when the dep is not wired", async () => {
    const app = makeApp({ privacyDep: false });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.privacy_requests_read", outcome: "failure" }));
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
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.privacy_requests_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/erasure|in_review|declined|resolution|request 12|request 9/);
    }
  });

  it("returns an empty list without falling back to the browser session when the grant owner has no requests", async () => {
    const app = makeApp({ listResult: [] });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ requests: [] });
    expect(app.list).toHaveBeenCalledTimes(1);
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.resolveIdentity).not.toHaveBeenCalled();
  });

  it("answers 503 with the plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.privacy_requests_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("has no POST route: account deletion stays person-only (D-774)", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).post("/api/agent/v1/privacy-requests"));
    expect(res.status).toBe(404);
    expect(app.list).not.toHaveBeenCalled();
  });
});

describe("agent privacy-requests auth refusals (D-443 (2), D-774)", () => {
  it("refuses missing, invalid, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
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

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited });
  });
});
