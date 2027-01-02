// AGENT-ACT-referrer-monthly-home (D-443 (2), D-420000): an agent acting for a signed-in
// referrer reads the grant owner's own monthly capacity read model through the grant
// surface — the same `getReferrerHome` / `buildReferrerHome` shape the person's
// GET /api/referrer/home returns inside `{ home }` (capacity total/allocated/usedThisMonth/left,
// routing state, waiting and expiringSoon counts). Any live grant reads; no scope is needed,
// it is read-only, all four routing states are valid 200s, and the audit event carries only
// the outcome — never capacity counts, routing state, waiting counts or another account's row.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerMonthlyHomeResponseSchema } from "../shared/seekerAgents";
import { buildReferrerHome } from "./referrerHome";
import { registerProfileRoutes } from "./profileRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer/home";
const PERSON_READ = "/api/referrer/home";
const UNAVAILABLE = AGENT_ERROR.referrerHomeUnavailable;

const ACTIVE = buildReferrerHome({ verified: true, paused: false, capacity: 5, allocated: 2, usedThisMonth: 3, waiting: 4, expiringSoon: 1 });
const UNVERIFIED = buildReferrerHome({ verified: false, paused: false, capacity: 3, allocated: 0, usedThisMonth: 0, waiting: 0, expiringSoon: 0 });
const PAUSED = buildReferrerHome({ verified: true, paused: true, capacity: 3, allocated: 1, usedThisMonth: 2, waiting: 1, expiringSoon: 0 });
const AT_CAPACITY = buildReferrerHome({ verified: true, paused: false, capacity: 3, allocated: 3, usedThisMonth: 5, waiting: 2, expiringSoon: 2 });
const STATES = [
  ["active", ACTIVE],
  ["unverified", UNVERIFIED],
  ["paused", PAUSED],
  ["at_capacity", AT_CAPACITY],
] as const;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "monthly-home-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  home?: ReturnType<typeof buildReferrerHome>;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.home ?? ACTIVE;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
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
    allowedUser: user => user === userId || user === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.noDep ? {} : {
      referrerHome: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerHome"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent monthly-home contract (D-443 (2), D-420000)", () => {
  it("reuses the person's read model shape strictly and has a typed unavailable sentence", () => {
    for (const [, home] of STATES) {
      expect(agentReferrerMonthlyHomeResponseSchema.parse({ home })).toEqual({ home });
    }
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, extra: 1 } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, capacity: { ...ACTIVE.capacity, extra: 1 } } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, routing: { state: "active", extra: 1 } } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, capacity: { ...ACTIVE.capacity, total: 0 } } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, capacity: { ...ACTIVE.capacity, left: -1 } } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, waiting: -1 } }).success).toBe(false);
    expect(agentReferrerMonthlyHomeResponseSchema.safeParse({ home: { ...ACTIVE, routing: { state: "unknown" } } }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your referral capacity is unavailable right now. Try again in a moment.");
  });
});

describe("agent monthly-home switches and unavailable store (D-443 (2), D-420000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_home_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_home_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the read model fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_home_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_home_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/home (D-443 (2), D-420000)", () => {
  it("lets any live grant read only the grant owner's own read model in every routing state, no-store, with the person route's exact payload", async () => {
    for (const [state, home] of STATES) {
      for (const grant of [
        grantFor({ canLookup: true, canDraft: false, canSend: false }),
        grantFor({ canLookup: false, canDraft: true, canSend: false }),
        grantFor({ canSend: true }),
      ]) {
        resetAgentCallWindowsForTest();
        const app = makeApp({ grant, home });
        const res = await readRequest(app.app);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.body).toEqual({ home });
        expect(agentReferrerMonthlyHomeResponseSchema.parse(res.body)).toEqual({ home });
        expect(res.body.home.routing.state).toBe(state);
        expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
        expect(app.events).toContainEqual(expect.objectContaining({
          action: "agent.referrer_home_read", outcome: "success", userId: 7, grantId: 1,
        }));
        const readEvents = app.events.filter(item => item.action === "agent.referrer_home_read");
        expect(readEvents).toHaveLength(1);
        expect(readEvents[0]?.detail ?? null).toBeNull();
        expect(JSON.stringify(app.events)).not.toMatch(/at_capacity|unverified|paused|usedThisMonth|expiringSoon|waiting|allocated/);
      }
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app).query({ userId: 8 });
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
    expect(JSON.stringify(res.body)).not.toMatch(/userId|profile|workEmailDomain/);
  });

  it("answers 404 for write methods: no write route is added", async () => {
    for (const method of ["post", "put", "delete"] as const) {
      const app = makeApp();
      const res = await auth((request(app.app) as unknown as Record<string, (url: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
      expect(app.load).not.toHaveBeenCalled();
    }
  });
});

describe("agent monthly-home auth refusals (D-443 (2), D-420000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.load).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.load).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("the person's referrer home route stays session-only and unchanged (D-443 (2), D-420000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/home while the grant route serves the same read model on the same loader", async () => {
    const events: Harness["events"] = [];
    const load = vi.fn(async (_userId: number) => ACTIVE);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerProfileRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "referrer" ? { account: { id: 7 } } : undefined,
      getReferrerHome: load as unknown as (userId: number) => Promise<unknown>,
    } as never);
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      referrerHome: { load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerHome"]>["load"] },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to view your referrer home" });

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "referrer");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual({ home: ACTIVE });

    const agentWithoutKey = await request(app).get(READ).set("x-session", "referrer");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(load).toHaveBeenCalledWith(7);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.referrer_home_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/at_capacity|active|usedThisMonth|expiringSoon|waiting/);
  });
});
