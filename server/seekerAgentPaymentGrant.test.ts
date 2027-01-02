// AGENT-ACT-agent-payment-grant (D-443 (2), D-770000): an agent acting for a person reads the payment
// grant the person saved for the calling grant through the grant surface — the same
// `payments.readGrantState` store and strict `{ settings, spentReferrals }` state the person's
// GET /api/seeker/agents/:id/payment-grant route and the /agents panel read, always on the calling
// grant's own user id and grant id. Any live grant reads (read-only, no send scope); setting the
// limits stays person-only; the audit event carries only the outcome — never the settings, scopes,
// cap, spent count, agent name or key prefix.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentPaymentGrantStateSchema } from "../shared/seekerAgents";
import { agentPaymentGrantSettingsSchema } from "../shared/agentPaymentGrants";
import {
  AgentPaymentError,
  type AgentPaymentGrantState,
  type AgentPaymentRouteDeps,
} from "./agentPaymentGrants";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T15:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/payment-grant";
const PERSON_READ = "/api/seeker/agents/1/payment-grant";
const UNAVAILABLE = AGENT_ERROR.paymentGrantUnavailable;

const OFF: AgentPaymentGrantState = {
  settings: { scopes: [], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, allowedBands: [], allowedPlanIds: [] },
  spentReferrals: 0,
};
const ON: AgentPaymentGrantState = {
  settings: {
    scopes: ["spend:referrals", "checkout:prepare"],
    allowPaidBalanceSpend: true,
    maxReferralsPerGrant: 4,
    allowedBands: ["mid", "senior"],
    allowedPlanIds: ["mid_to_senior"],
  },
  spentReferrals: 2,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "payment-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  readGrantState: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  paymentsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  state?: AgentPaymentGrantState;
  readError?: unknown;
  sessionIdentity?: boolean;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const readGrantState = vi.fn(async (_userId: number, _grantId: number): Promise<AgentPaymentGrantState> => {
    if (options.readError) throw options.readError;
    return options.state ?? OFF;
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
    resolveIdentity: async req => req.header("x-session") === "member" && (options.sessionIdentity ?? true)
      ? { account: { id: 7 } }
      : undefined,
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
      enabled: () => options.paymentsEnabled ?? true,
      readGrantState: readGrantState as unknown as AgentPaymentRouteDeps["readGrantState"],
      saveGrantState: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["saveGrantState"],
      prepareCheckoutIntent: vi.fn(async () => { throw new Error("not used"); }) as unknown as AgentPaymentRouteDeps["prepareCheckoutIntent"],
    },
  });
  return { app, events, readGrantState, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent payment-grant contract (D-443 (2), D-770000)", () => {
  it("reuses the person state's strict shape and has the typed unavailable sentence", () => {
    expect(agentPaymentGrantStateSchema.parse(OFF)).toEqual(OFF);
    expect(agentPaymentGrantStateSchema.parse(ON)).toEqual(ON);
    expect(agentPaymentGrantSettingsSchema.parse(ON.settings)).toEqual(ON.settings);
    expect(Object.keys(agentPaymentGrantStateSchema.shape).sort()).toEqual(["settings", "spentReferrals"]);
    expect(agentPaymentGrantStateSchema.safeParse({ ...OFF, extra: true }).success).toBe(false);
    expect(agentPaymentGrantStateSchema.safeParse({ settings: OFF.settings }).success).toBe(false);
    expect(agentPaymentGrantStateSchema.safeParse({ settings: OFF.settings, spentReferrals: -1 }).success).toBe(false);
    expect(agentPaymentGrantStateSchema.safeParse({ settings: { ...OFF.settings, scopes: ["spend:all"] }, spentReferrals: 0 }).success).toBe(false);
    expect(agentPaymentGrantStateSchema.safeParse({ settings: { ...OFF.settings, maxReferralsPerGrant: 11 }, spentReferrals: 0 }).success).toBe(false);
    expect(agentPaymentGrantStateSchema.safeParse({ settings: { ...OFF.settings, allowPaidBalanceSpend: true }, spentReferrals: 0 }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your agent payment settings are unavailable right now. Try again in a moment.");
  });
});

describe("GET /api/agent/v1/payment-grant: switch and failures (D-443 (2), D-770000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.readGrantState).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while AGENT_PAYMENT_GRANTS_ENABLED is off, before identity or store work", async () => {
    const off = makeApp({ paymentsEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.readGrantState).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("maps an AgentPaymentError to its own status with { error, code } and records a failure", async () => {
    const missing = makeApp({ readError: new AgentPaymentError("not_found", 404, "Unknown agent") });
    const res = await readRequest(missing.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Unknown agent", code: "not_found" });
    expect(missing.events).toContainEqual(expect.objectContaining({
      action: "agent.payment_grant_read", outcome: "failure", userId: 7, grantId: 1,
    }));

    resetAgentCallWindowsForTest();
    const unavailable = makeApp({ readError: new AgentPaymentError("unavailable", 503, "Your agent payment settings are unavailable right now. Try again in a moment.") });
    const second = await readRequest(unavailable.app);
    expect(second.status).toBe(503);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: "Your agent payment settings are unavailable right now. Try again in a moment.", code: "unavailable" });
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ readError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "payment_grant_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.payment_grant_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("answers 503 with the typed sentence when the strict response parse fails and records a failure", async () => {
    const app = makeApp({ state: { settings: ON.settings, spentReferrals: -1 } as unknown as AgentPaymentGrantState });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "payment_grant_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.payment_grant_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/mid_to_senior|spend:referrals|checkout:prepare|spentReferrals|maxReferralsPerGrant/);
  });
});

describe("GET /api/agent/v1/payment-grant (D-443 (2), D-770000)", () => {
  it("lets any live grant read the calling grant's own state, no-store, parsed by the strict schema", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant, state: ON });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentPaymentGrantStateSchema.parse(res.body)).toEqual(ON);
      expect(res.body).toEqual(ON);
      expect(app.readGrantState).toHaveBeenCalledExactlyOnceWith(7, 1);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.payment_grant_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(app.events[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toMatch(/mid_to_senior|spend:referrals|checkout:prepare|spentReferrals|maxReferralsPerGrant/);
    }
  });

  it("carries the off state honestly as a valid 200", async () => {
    const app = makeApp({ state: OFF });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(OFF);
    expect(agentPaymentGrantStateSchema.parse(res.body)).toEqual(OFF);
  });

  it("always reads the calling grant's own ids, never another account or agent, and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ id: 4, userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.readGrantState).toHaveBeenCalledExactlyOnceWith(9, 4);

    const query = await auth(request(app.app).get(`${READ}?userId=8&agentId=5&id=2&grantId=6`));
    expect(query.status).toBe(200);
    expect(app.readGrantState).toHaveBeenCalledTimes(2);
    expect(app.readGrantState).toHaveBeenLastCalledWith(9, 4);
    expect(app.readGrantState).not.toHaveBeenCalledWith(8, expect.anything());
    expect(app.readGrantState).not.toHaveBeenCalledWith(expect.anything(), 2);
  });
});

describe("agent payment-grant auth refusals (D-443 (2), D-770000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.readGrantState).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.readGrantState).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.readGrantState).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.readGrantState).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.readGrantState).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await readRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's payment-grant route stays session-only and unchanged (D-443 (2), D-770000)", () => {
  it("keeps the person route session-only and serves the same state on the grant route", async () => {
    const shared = makeApp({ state: ON });
    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to continue", code: "sign_in_required"});
    expect(shared.readGrantState).not.toHaveBeenCalled();

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(agentPaymentGrantStateSchema.parse(personWithSession.body)).toEqual(ON);
    expect(shared.readGrantState).toHaveBeenCalledWith(7, 1);

    const agentWithSession = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithSession.status).toBe(401);
    expect(shared.readGrantState).toHaveBeenCalledTimes(1);

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.readGrantState).toHaveBeenCalledTimes(2);
    expect(shared.readGrantState).toHaveBeenLastCalledWith(7, 1);
  });

  it("adds no write route for the payment grant", async () => {
    const shared = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await (request(shared.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
    expect(shared.readGrantState).not.toHaveBeenCalled();
  });
});
