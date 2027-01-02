// AGENT-ACT-assistants-access (D-443 (2), D-630000): an agent acting for a signed-in person reads
// the grant owner's own assistant access readout through the grant surface — the same
// `getAssistantAccess` store and strict `agentAssistantAccessResponseSchema` the person's
// GET /api/assistants/access route and /assistants page use, always on the grant owner's own id.
// Any live grant reads (read-only, no send scope); the audit event carries only the outcome —
// never the plan, planLabel, tier or hasAccess.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentAssistantAccessResponseSchema } from "../shared/seekerAgents";
import { assistantAccessSchema, type AssistantAccess } from "../shared/assistant";
import { registerAssistantRoutes, type AssistantRouteDeps } from "./assistantRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/assistants/access";
const PERSON_READ = "/api/assistants/access";
const UNAVAILABLE = AGENT_ERROR.assistantAccessUnavailable;

const LAND: AssistantAccess = { plan: "land_focus", planLabel: "Land Focus", tier: "land", hasAccess: true };
const FREE: AssistantAccess = { plan: "free", planLabel: "Free", tier: "free", hasAccess: false };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "access-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  access?: AssistantAccess;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number): Promise<AssistantAccess> => {
    if (options.loadError) throw options.loadError;
    return options.access ?? LAND;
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
      assistantsAccess: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["assistantsAccess"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent assistant-access contract (D-443 (2), D-630000)", () => {
  it("reuses the person schema's fields in a strict response and has the typed unavailable sentence", () => {
    expect(agentAssistantAccessResponseSchema.parse(LAND)).toEqual(LAND);
    expect(agentAssistantAccessResponseSchema.parse(FREE)).toEqual(FREE);
    expect(assistantAccessSchema.parse(LAND)).toEqual(LAND);
    expect(Object.keys(agentAssistantAccessResponseSchema.shape).sort()).toEqual(["hasAccess", "plan", "planLabel", "tier"]);
    expect(agentAssistantAccessResponseSchema.safeParse({ ...LAND, extra: true }).success).toBe(false);
    expect(agentAssistantAccessResponseSchema.safeParse({ ...LAND, plan: "max" }).success).toBe(false);
    expect(agentAssistantAccessResponseSchema.safeParse({ ...LAND, tier: "other" }).success).toBe(false);
    expect(agentAssistantAccessResponseSchema.safeParse({ plan: "free", planLabel: "Free", tier: "free" }).success).toBe(false);
    expect(agentAssistantAccessResponseSchema.safeParse({ ...LAND, planLabel: "" }).success).toBe(false);
    expect(agentAssistantAccessResponseSchema.safeParse({ ...LAND, hasAccess: "yes" }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your assistant access is unavailable right now. Try again in a moment.");
  });

  it("wires the source deps to a load function", () => {
    const deps = createSeekerAgentSourceDeps();
    expect(typeof deps.assistantsAccess.load).toBe("function");
  });
});

describe("GET /api/agent/v1/assistants/access: switch and failures (D-443 (2), D-630000)", () => {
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
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "assistant_access_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "assistant_access_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_access_read", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("Database unavailable");
  });

  it("answers 503 with the typed sentence when the strict response parse fails and records a failure", async () => {
    const app = makeApp({ access: { ...LAND, extra: true } as unknown as AssistantAccess });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "assistant_access_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.assistant_access_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/assistants/access (D-443 (2), D-630000)", () => {
  it("lets any live grant read the grant owner's own readout, no-store, parsed by the strict schema", async () => {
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
      expect(agentAssistantAccessResponseSchema.parse(res.body)).toEqual(LAND);
      expect(res.body).toEqual(LAND);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.assistant_access_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/land_focus|Land Focus|hasAccess|planLabel|"tier"|"plan"/);
    }
  });

  it("carries the free-plan readout honestly as a valid 200", async () => {
    const app = makeApp({ access: FREE });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(FREE);
    expect(agentAssistantAccessResponseSchema.parse(res.body)).toEqual(FREE);
  });

  it("always reads the grant owner's own id, never another account, and ignores query params", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);

    const query = await auth(request(app.app).get(`${READ}?userId=8`));
    expect(query.status).toBe(200);
    expect(app.load).toHaveBeenCalledTimes(2);
    expect(app.load).toHaveBeenLastCalledWith(9);
    expect(app.load).not.toHaveBeenCalledWith(8);
  });
});

describe("agent assistant-access auth refusals (D-443 (2), D-630000)", () => {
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

describe("the person's assistant access route stays session-only and unchanged (D-443 (2), D-630000)", () => {
  function sharedApp() {
    const access = vi.fn(async (userId: number): Promise<AssistantAccess> => userId === 7 ? LAND : FREE);
    const load = vi.fn(async (userId: number): Promise<AssistantAccess> => access(userId));
    const events: Harness["events"] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerAssistantRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7, openId: "workos-seeker" } } : undefined,
      getAssistantAccess: access as unknown as AssistantRouteDeps["getAssistantAccess"],
      readApprovalCosts: async () => new Map(),
    } as unknown as AssistantRouteDeps);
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
      assistantsAccess: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["assistantsAccess"]>["load"],
      },
    });
    return { app, access, load, events };
  }

  it("keeps the person route session-only and serves the same readout on the grant route", async () => {
    const shared = sharedApp();
    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to manage assistants" });
    expect(shared.access).not.toHaveBeenCalled();

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(assistantAccessSchema.parse(personWithSession.body)).toEqual(LAND);
    expect(shared.access).toHaveBeenCalledWith(7);

    const agentWithSession = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithSession.status).toBe(401);
    expect(shared.load).not.toHaveBeenCalled();

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.load).toHaveBeenCalledWith(7);
    expect(shared.events).toContainEqual(expect.objectContaining({
      action: "agent.assistant_access_read", outcome: "success", userId: 7, grantId: 1,
    }));
  });

  it("adds no write route for assistant access", async () => {
    const shared = sharedApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await (request(shared.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
    expect(shared.load).not.toHaveBeenCalled();
  });
});
