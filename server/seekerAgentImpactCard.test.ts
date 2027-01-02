// AGENT-ACT-impact-card (D-443 (2), D-9400): an agent acting for a signed-in person reads
// the grant owner's own aggregate impact card through the grant surface — the same
// `loadImpactCard`, `SHARE_IMPACT_CARD_ENABLED` switch and strict `impactCardPayloadSchema`
// the person's GET /api/referrer/impact-card route uses, always on the grant owner's own id.
// Any live grant reads; no scope is needed, it is read-only, `{ state: "insufficient" }` is a
// valid 200, and the audit event carries only the outcome — never the screen name, company,
// link path, counts or stats.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { impactCardPayloadSchema, type ImpactCardPayload } from "../shared/shareImpactCard";
import { IMPACT_CARD_FLAG } from "./impactCard";
import { registerImpactCardRoutes } from "./impactCardRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/impact-card";
const PERSON_READ = "/api/referrer/impact-card";
const UNAVAILABLE = AGENT_ERROR.impactCardUnavailable;

const READY: ImpactCardPayload = {
  state: "ready",
  screenName: "QuietFalcon",
  companyName: "Kestrel Pay",
  companySlug: "kestrel-pay",
  linkPath: "/refer/kestrel-pay/quietfalcon",
  stats: { referredThisMonth: 3, medianFirstReplyHours: 3, acceptRatePct: 64 },
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "impact-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  cardEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  card?: ImpactCardPayload;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.card ?? READY;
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
      impactCard: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["impactCard"]>["load"],
        enabled: () => options.cardEnabled ?? true,
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent impact-card contract (D-443 (2), D-9400)", () => {
  it("reuses the person's strict impactCardPayloadSchema and has a typed unavailable sentence", () => {
    expect(impactCardPayloadSchema.parse(READY)).toEqual(READY);
    expect(impactCardPayloadSchema.parse({ state: "insufficient" })).toEqual({ state: "insufficient" });
    expect(impactCardPayloadSchema.parse({ ...READY, seekerName: "x" })).toEqual(READY);
    expect(impactCardPayloadSchema.safeParse({ state: "ready" }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your impact card is unavailable right now. Try again in a moment.");
  });
});

describe("agent impact-card switches and unavailable store (D-443 (2), D-9400)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while the impact-card switch is off, matching the person route's own flag-off answer, before identity or load", async () => {
    const off = makeApp({ cardEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "impact_card_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.impact_card_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the card store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "impact_card_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.impact_card_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/impact-card (D-443 (2), D-9400)", () => {
  it("lets any live grant read only the grant owner's own ready card, no-store, with the person route's exact payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(READY);
      expect(impactCardPayloadSchema.parse(res.body)).toEqual(READY);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.impact_card_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/QuietFalcon|Kestrel|kestrel-pay|\/refer\/|referredThisMonth|acceptRatePct/);
    }
  });

  it("answers { state: 'insufficient' } as a valid 200, the same as the person route", async () => {
    const app = makeApp({ card: { state: "insufficient" } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ state: "insufficient" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.impact_card_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });

  it("never carries a seeker name, title, pitch, request id or seeker company in the ready answer", async () => {
    const app = makeApp();
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/seeker|pitch|requestId|askId/i);
  });
});

describe("agent impact-card auth refusals (D-443 (2), D-9400)", () => {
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

describe("the person's impact-card route stays session-only and unchanged (D-443 (2), D-9400)", () => {
  it("answers an agent Bearer 401 on /api/referrer/impact-card while the grant route serves the same card on the same loader", async () => {
    vi.stubEnv(IMPACT_CARD_FLAG, "true");
    const events: Harness["events"] = [];
    const load = vi.fn(async (_userId: number) => READY);
    const recordActivity = vi.fn(async () => undefined);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerImpactCardRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "seeker" ? { account: { id: 7 } } : undefined,
      loadImpactCard: load,
      recordActivity,
    });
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
      impactCard: { load: load as unknown as NonNullable<SeekerAgentRouteDeps["impactCard"]>["load"], enabled: () => true },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to view your impact card" });
    expect(recordActivity).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "seeker");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(READY);
    expect(recordActivity).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actorUserId: 7, action: "referrer_impact_card.viewed", outcome: "success", metadata: { state: "ready" },
    }));

    const agentWithoutKey = await request(app).get(READ).set("x-session", "seeker");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(load).toHaveBeenCalledWith(7);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.impact_card_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/QuietFalcon|Kestrel|kestrel-pay|\/refer\//);
  });
});
