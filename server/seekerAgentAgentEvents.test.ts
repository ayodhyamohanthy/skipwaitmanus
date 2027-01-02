// AGENT-ACT-agent-events (D-443 (2), D-21000000): an agent acting for a person reads its own
// activity events through the grant surface — the same `store.listEvents(grant.userId, grant.id, 100)`
// rows and `eventView` shape the person's GET /api/seeker/agents/:id/events route and the /agents
// Activity panel show, always on the calling grant's own owner id and grant id. Any live grant reads
// (read-only, no scope); the agent switch off answers 404 before identity or store work; a store
// failure answers 503 typed agentEventsUnavailable; the audit event carries only the outcome, never
// an event row's detail.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentAgentEventsResponseSchema } from "../shared/seekerAgents";
import type { AgentPaymentRouteDeps } from "./agentPaymentGrants";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type EventRow, type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/events";
const PERSON_READ = "/api/seeker/agents/1/events";
const UNAVAILABLE = AGENT_ERROR.agentEventsUnavailable;
const EVENT_DETAIL = "request 42 denied at stripe.com";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "events-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const eventRow = (overrides: Partial<EventRow> = {}): EventRow => ({
  id: 11, grantId: 1, agentName: "events-bot", action: "agent.me", outcome: "success",
  detail: null, createdAt: new Date("2026-12-30T10:00:00.000Z"),
  ...overrides,
});

const viewOf = (row: EventRow) => ({
  id: row.id, agentName: row.agentName, action: row.action, outcome: row.outcome,
  detail: row.detail, createdAt: row.createdAt.toISOString(),
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  listEvents: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  getGrantForUser: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | null;
  paused?: boolean;
  userId?: number;
  allowed?: boolean;
  rows?: EventRow[];
  listError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const grant = options.grant === undefined ? grantFor({ userId }) : options.grant;
  const events: Harness["events"] = [];
  const listEvents = vi.fn(async (_userId: number, _grantId: number, _limit: number): Promise<EventRow[]> => {
    if (options.listError) throw options.listError;
    return options.rows ?? [];
  });
  const findGrantByKeyHash = vi.fn(async () => grant ?? undefined);
  const getGrantForUser = vi.fn(async (ownerId: number, id: number) => (grant && grant.userId === ownerId && grant.id === id ? grant : undefined));
  const store = {
    findGrantByKeyHash,
    getGrantForUser,
    listEvents,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => (options.allowed === false ? false : user === userId),
    resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: userId } } : undefined,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    agentPayments: {
      enabled: () => false,
      readGrantState: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["readGrantState"],
      saveGrantState: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["saveGrantState"],
      prepareCheckoutIntent: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["prepareCheckoutIntent"],
    },
  });
  return { app, events, listEvents, findGrantByKeyHash, getGrantForUser };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent activity-events contract (D-443 (2), D-21000000)", () => {
  it("defines the strict { events } view matching AgentEventView and the typed unavailable sentence", () => {
    const withDetail = viewOf(eventRow({ id: 3, action: "agent.send_request", outcome: "denied", detail: EVENT_DETAIL }));
    const withoutDetail = viewOf(eventRow({ id: 4, outcome: "failure" }));
    expect(agentAgentEventsResponseSchema.parse({ events: [] })).toEqual({ events: [] });
    expect(agentAgentEventsResponseSchema.parse({ events: [withDetail, withoutDetail] })).toEqual({ events: [withDetail, withoutDetail] });
    expect(Object.keys(agentAgentEventsResponseSchema.shape)).toEqual(["events"]);
    expect(Object.keys(agentAgentEventsResponseSchema.shape.events.element.shape).sort()).toEqual(
      ["action", "agentName", "createdAt", "detail", "id", "outcome"],
    );
    expect(agentAgentEventsResponseSchema.safeParse({ events: [], extra: true }).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({}).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({ events: [{ ...withDetail, extra: true }] }).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({ events: [{ ...withDetail, id: 0 }] }).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({ events: [{ ...withDetail, id: 1.5 }] }).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({ events: [{ ...withDetail, outcome: "refused" }] }).success).toBe(false);
    expect(agentAgentEventsResponseSchema.safeParse({ events: [{ ...withDetail, detail: 7 }] }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your agent activity is unavailable right now. Try again in a moment.");
  });
});

describe("GET /api/agent/v1/events: switch and failures (D-443 (2), D-21000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, rows: [eventRow()] });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.listEvents).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the store fails and records an outcome-only failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "agent_events_unavailable"});
    expect(app.listEvents).toHaveBeenCalledExactlyOnceWith(7, 1, 100);
    const audit = app.events.find(e => e.action === "agent.events_read");
    expect(audit).toBeDefined();
    expect(audit?.outcome).toBe("failure");
    expect(audit?.userId).toBe(7);
    expect(audit?.grantId).toBe(1);
    expect(audit?.detail ?? null).toBeNull();
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("answers 503 with the typed sentence when a stored row fails the strict schema, with a failure event", async () => {
    const badRow = { ...eventRow(), outcome: "refused" } as unknown as EventRow;
    const app = makeApp({ rows: [badRow] });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "agent_events_unavailable"});
    expect(app.events.find(e => e.action === "agent.events_read")?.outcome).toBe("failure");
  });
});

describe("GET /api/agent/v1/events (D-443 (2), D-21000000)", () => {
  it("lets any live grant read the calling grant's own events, no-store, parsed by the strict schema", async () => {
    const rows = [
      eventRow({ id: 21, action: "agent.send_request", outcome: "denied", detail: EVENT_DETAIL }),
      eventRow({ id: 20, action: "agent.me", outcome: "success", detail: null }),
      eventRow({ id: 19, action: "agent.draft_create", outcome: "failure", detail: "store error" }),
    ];
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant, rows });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentAgentEventsResponseSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ events: rows.map(viewOf) });
      expect(app.listEvents).toHaveBeenCalledExactlyOnceWith(7, 1, 100);
      const audit = app.events.filter(e => e.action === "agent.events_read");
      expect(audit).toHaveLength(1);
      expect(audit[0]).toEqual(expect.objectContaining({
        action: "agent.events_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(audit[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toContain(EVENT_DETAIL);
      expect(JSON.stringify(app.events)).not.toContain("store error");
    }
  });

  it("carries an empty event list honestly as { events: [] }", async () => {
    const app = makeApp({ rows: [] });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ events: [] });
    expect(agentAgentEventsResponseSchema.parse(res.body)).toEqual({ events: [] });
    expect(app.listEvents).toHaveBeenCalledExactlyOnceWith(7, 1, 100);
  });

  it("always reads the calling grant's own ids, never another account or agent, and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ id: 4, userId: 9 }), rows: [eventRow({ grantId: 4 })] });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.listEvents).toHaveBeenCalledExactlyOnceWith(9, 4, 100);

    const query = await auth(request(app.app).get(`${READ}?userId=8&agentId=5&id=2&grantId=6&limit=1`));
    expect(query.status).toBe(200);
    expect(app.listEvents).toHaveBeenCalledTimes(2);
    expect(app.listEvents).toHaveBeenLastCalledWith(9, 4, 100);
    expect(app.listEvents).not.toHaveBeenCalledWith(8, expect.anything(), expect.anything());
    expect(app.listEvents).not.toHaveBeenCalledWith(expect.anything(), 2, expect.anything());
  });
});

describe("agent activity-events auth refusals (D-443 (2), D-21000000)", () => {
  it("refuses a missing or invalid key, a not-allowed owner, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: null });
    const missingRes = await readRequest(missing.app);
    expect(missingRes.status).toBe(401);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(missing.listEvents).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.listEvents).not.toHaveBeenCalled();

    const blocked = makeApp({ allowed: false });
    const blockedRes = await readRequest(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: "Not found", code: "not_found"});
    expect(blocked.listEvents).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.listEvents).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.listEvents).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.listEvents).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(app.listEvents).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 429 with Retry-After once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await readRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's agent events route stays session-only and unchanged (D-443 (2), D-21000000)", () => {
  it("keeps the person route session-only and serves the same { events } on the grant route", async () => {
    const rows = [eventRow({ id: 31, detail: EVENT_DETAIL })];
    const shared = makeApp({ rows });

    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to continue", code: "sign_in_required"});
    expect(shared.listEvents).not.toHaveBeenCalled();

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual({ events: rows.map(viewOf) });
    expect(shared.listEvents).toHaveBeenCalledExactlyOnceWith(7, 1, 100);

    resetAgentCallWindowsForTest();
    const agentWithSession = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithSession.status).toBe(401);
    expect(shared.listEvents).toHaveBeenCalledTimes(1);

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.listEvents).toHaveBeenCalledTimes(2);
    expect(shared.listEvents).toHaveBeenLastCalledWith(7, 1, 100);

    const foreign = await request(shared.app).get("/api/seeker/agents/99/events").set("x-session", "member");
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: "Unknown agent", code: "unknown_agent"});
  });

  it("adds no write route for agent activity events", async () => {
    const shared = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await (request(shared.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
    expect(shared.listEvents).not.toHaveBeenCalled();
  });
});
