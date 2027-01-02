// AGENT-ACT-both-roles-prompt (D-443 (2), D-9965): an agent acting for a new seeker can read
// whether the first-request "Where do you work now?" offer still shows, and a `send` grant can
// record the person's "Not now" dismissal — through the same bothRolesPromptFor / store.dismiss
// helpers, switch and canonical-person eligibility the person's /api/account/both-roles-prompt*
// routes use. Any live grant reads; dismissing needs the existing `send` scope; every call
// records one audit event carrying the outcome only (never the request id, employer or
// work-email state), and the person routes stay session-only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  BOTH_ROLES_PROMPT_PATH,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptResponseSchema,
} from "../shared/bothRolesPrompt";
import { registerBothRolesPromptRoutes, type BothRolesPromptStore } from "./bothRolesPrompt";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-29T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const GRANT_USER = 7;
const FIRST_REQUEST = 501;
const READ = "/api/agent/v1/both-roles-prompt";
const DISMISS = "/api/agent/v1/both-roles-prompt/dismiss";
const PERSON_READ = `${BOTH_ROLES_PROMPT_PATH}?requestId=${FIRST_REQUEST}`;
const PERSON_DISMISS = BOTH_ROLES_PROMPT_DISMISS_PATH;

type World = {
  users: { id: number; person: number | null }[];
  profiles: { userId: number; domain: string | null; verifiedAt: Date | null }[];
  requests: { id: number; seeker: number }[];
  dismissals?: { userId: number; requestId: number }[];
  suspended?: boolean;
};

/** The drizzle store's meaning over plain rows (same shape as server/bothRolesPrompt.test.ts). */
function memoryStore(world: World): BothRolesPromptStore {
  async function personUserIds(userId: number): Promise<readonly number[]> {
    const own = world.users.find(row => row.id === userId);
    if (!own || own.person === null) return [userId];
    return Array.from(new Set([userId, ...world.users.filter(row => row.person === own.person).map(row => row.id)]));
  }
  return {
    personUserIds,
    async hasVerifiedWorkEmail(userIds) {
      return world.profiles.some(row => userIds.includes(row.userId) && row.verifiedAt !== null && Boolean(row.domain));
    },
    async firstRequestIds(userIds) {
      return world.requests.filter(row => userIds.includes(row.seeker)).map(row => row.id).sort((a, b) => a - b).slice(0, 2);
    },
    async dismissed(userIds, requestId) {
      return (world.dismissals ?? []).some(item => userIds.includes(item.userId) && item.requestId === requestId);
    },
    async dismiss(input) {
      if (world.suspended) return "not_eligible";
      const userIds = await personUserIds(input.userId);
      if ((world.dismissals ?? []).some(item => userIds.includes(item.userId) && item.requestId === input.requestId)) return "replayed";
      const requestIds = await this.firstRequestIds(userIds);
      if (requestIds.length !== 1 || requestIds[0] !== input.requestId) return "not_eligible";
      if (await this.hasVerifiedWorkEmail(userIds)) return "not_eligible";
      (world.dismissals ??= []).push({ userId: input.userId, requestId: input.requestId });
      return "recorded";
    },
  };
}

const VERIFIED = new Date("2026-11-01T00:00:00Z");
const baseWorld = (overrides: Partial<World> = {}): World => ({
  users: [{ id: GRANT_USER, person: 70 }, { id: 8, person: null }],
  profiles: [],
  requests: [{ id: FIRST_REQUEST, seeker: GRANT_USER }],
  dismissals: [],
  ...overrides,
});

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: GRANT_USER, name: "both-roles-assistant", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };
type Harness = {
  app: express.Express;
  events: Event[];
  world: World;
  store: BothRolesPromptStore;
  firstRequestIds: ReturnType<typeof vi.spyOn>;
  dismiss: ReturnType<typeof vi.spyOn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  promptEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowedUsers?: number[];
  world?: World;
  store?: BothRolesPromptStore | null;
  promptDep?: false;
  storeError?: unknown;
} = {}): Harness {
  const events: Event[] = [];
  const world = options.world ?? baseWorld();
  const base = options.store === undefined ? memoryStore(world) : options.store;
  const store = base === null ? null : {
    ...base,
    firstRequestIds: async (userIds: readonly number[]) => {
      if (options.storeError) throw options.storeError;
      return base.firstRequestIds(userIds);
    },
    dismiss: async (input: { userId: number; requestId: number }) => {
      if (options.storeError) throw options.storeError;
      return base.dismiss(input);
    },
  } as BothRolesPromptStore;
  const firstRequestIds = vi.spyOn(store ?? memoryStore(world), "firstRequestIds");
  const dismiss = vi.spyOn(store ?? memoryStore(world), "dismiss");
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const agentStore = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowedUsers ?? [GRANT_USER]).includes(userId),
    resolveIdentity: async () => ({ account: { id: GRANT_USER } }),
    store: agentStore,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.promptDep === false ? {} : {
      bothRolesPrompt: {
        enabled: () => options.promptEnabled ?? true,
        store: async () => store,
      },
    }),
  });
  return { app, events, world, store: store ?? memoryStore(world), firstRequestIds, dismiss, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const read = (app: express.Express, query = `?requestId=${FIRST_REQUEST}`, key = KEY) =>
  request(app).get(`${READ}${query}`).set("Authorization", `Bearer ${key}`);
const dismissRequest = (app: express.Express, body: unknown = { requestId: FIRST_REQUEST }, key = KEY) =>
  request(app).post(DISMISS).set("Authorization", `Bearer ${key}`).send(body as object);

describe("GET /api/agent/v1/both-roles-prompt (D-443 (2), D-9965)", () => {
  it("returns the grant owner's { show } privately with no-store and an outcome-only audit event", async () => {
    const h = makeApp();
    const res = await read(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("private, no-store");
    expect(res.body).toEqual({ show: true });
    expect(bothRolesPromptResponseSchema.parse(res.body)).toEqual({ show: true });
    expect(h.firstRequestIds).toHaveBeenCalledWith([GRANT_USER]);
    expect(h.events).toEqual([{ userId: GRANT_USER, grantId: 1, agentName: "both-roles-assistant", action: "agent.both_roles_prompt_read", outcome: "success" }]);
    expect(h.events[0]).not.toHaveProperty("detail");
    expect(JSON.stringify(h.events)).not.toContain(String(FIRST_REQUEST));
  });

  it("shows only for the person's sole first request and hides once they hold a verified work email", async () => {
    const linkedFirst = makeApp({ world: baseWorld({
      users: [{ id: GRANT_USER, person: 70 }, { id: 8, person: 70 }],
      requests: [{ id: 400, seeker: 8 }, { id: FIRST_REQUEST, seeker: GRANT_USER }],
    }) });
    expect((await read(linkedFirst.app)).body).toEqual({ show: false });
    expect((await read(makeApp({ world: baseWorld({ requests: [{ id: FIRST_REQUEST, seeker: GRANT_USER }, { id: 502, seeker: GRANT_USER }] }) }).app)).body).toEqual({ show: false });
    expect((await read(makeApp({ world: baseWorld({ profiles: [{ userId: GRANT_USER, domain: "acme.com", verifiedAt: VERIFIED }] }) }).app)).body).toEqual({ show: false });
    const dismissed = makeApp({ world: baseWorld({ dismissals: [{ userId: GRANT_USER, requestId: FIRST_REQUEST }] }) });
    expect((await read(dismissed.app)).body).toEqual({ show: false });
  });

  it("lets a read-only grant (no send scope) read the show answer", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await read(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ show: true });
    expect(h.firstRequestIds).toHaveBeenCalledWith([GRANT_USER]);
  });

  it("answers 400 for a missing or invalid requestId and never reads the store", async () => {
    const h = makeApp();
    for (const query of ["", "?requestId=0", "?requestId=abc", "?requestId=1&requestId=2", `?requestId=${FIRST_REQUEST}&userId=9`]) {
      const res = await read(h.app, query);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Send the request you just sent", code: "recent_request_required"});
    }
    expect(h.firstRequestIds).not.toHaveBeenCalled();
    expect(h.events.filter(entry => entry.action === "agent.both_roles_prompt_read" && entry.outcome === "denied").length).toBe(5);
    for (const entry of h.events) expect(entry).not.toHaveProperty("detail");
  });

  it("answers 404 for both switches before token lookup, and 503 when the dep or store is missing or fails", async () => {
    const agentOff = makeApp({ enabled: false });
    expect((await read(agentOff.app)).status).toBe(404);
    expect((await read(agentOff.app)).body).toEqual({ error: "Not found", code: "not_found"});
    expect(agentOff.findGrantByKeyHash).not.toHaveBeenCalled();

    const promptOff = makeApp({ promptEnabled: false });
    expect((await read(promptOff.app)).status).toBe(404);
    expect(promptOff.findGrantByKeyHash).not.toHaveBeenCalled();

    const missing = makeApp({ promptDep: false });
    expect((await read(missing.app)).status).toBe(503);
    expect((await read(missing.app)).body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});

    const noStore = makeApp({ store: null });
    expect((await read(noStore.app)).status).toBe(503);
    expect((await read(noStore.app)).body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});

    const failing = makeApp({ storeError: new Error("db down") });
    const failed = await read(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.both_roles_prompt_read", outcome: "failure", userId: GRANT_USER }));
  });

  it("refuses a missing key, a revoked or expired grant, a paused seeker and an over-cap grant as the sibling routes do", async () => {
    const h = makeApp();
    expect((await request(h.app).get(`${READ}?requestId=${FIRST_REQUEST}`)).status).toBe(401);

    const missing = makeApp({ grant: undefined });
    expect((await read(missing.app)).status).toBe(401);
    expect(missing.firstRequestIds).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(`${READ}?requestId=${FIRST_REQUEST}`).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.firstRequestIds).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await read(revoked.app)).status).toBe(401);
    expect(revoked.firstRequestIds).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await read(expired.app)).status).toBe(401);
    expect(expired.firstRequestIds).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await read(paused.app)).status).toBe(403);
    expect(paused.firstRequestIds).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await read(capped.app)).status).toBe(200);
    const over = await read(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("always reads the grant owner's own facts, never another account's", async () => {
    const h = makeApp({
      grant: grantFor({ userId: 8 }),
      allowedUsers: [8],
      world: baseWorld({ users: [{ id: GRANT_USER, person: 70 }, { id: 8, person: null }], requests: [{ id: 777, seeker: 8 }] }),
    });
    const res = await read(h.app, `?requestId=${FIRST_REQUEST}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ show: false });
    expect(h.firstRequestIds).toHaveBeenCalledWith([8]);
    const own = await read(h.app, "?requestId=777");
    expect(own.status).toBe(200);
    expect(own.body).toEqual({ show: true });
  });
});

describe("POST /api/agent/v1/both-roles-prompt/dismiss (D-443 (2), D-9965)", () => {
  it("records the person's dismissal once, replays it idempotently, and hides the prompt afterwards", async () => {
    const h = makeApp();
    const first = await dismissRequest(h.app);
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toContain("private, no-store");
    expect(first.body).toEqual({ dismissed: true });
    expect(bothRolesPromptDismissResponseSchema.parse(first.body)).toEqual({ dismissed: true });
    expect(h.dismiss).toHaveBeenCalledWith({ userId: GRANT_USER, requestId: FIRST_REQUEST });

    const second = await dismissRequest(h.app);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ dismissed: true });
    expect(h.world.dismissals).toEqual([{ userId: GRANT_USER, requestId: FIRST_REQUEST }]);

    const after = await read(h.app);
    expect(after.body).toEqual({ show: false });
    expect(h.events.filter(entry => entry.action === "agent.both_roles_prompt_dismissed" && entry.outcome === "success").length).toBe(2);
    for (const entry of h.events) {
      expect(entry).not.toHaveProperty("detail");
      expect(JSON.stringify(entry)).not.toContain(String(FIRST_REQUEST));
    }
  });

  it("needs the send scope: a read-only grant reads but is refused with 403 and never calls dismiss", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await read(h.app)).status).toBe(200);
    const res = await dismissRequest(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.bothRolesPromptScope, code: "both_roles_prompt_scope"});
    expect(h.dismiss).not.toHaveBeenCalled();
    expect(h.events).toContainEqual({ userId: GRANT_USER, grantId: 1, agentName: "both-roles-assistant", action: "agent.both_roles_prompt_dismissed", outcome: "denied" });
  });

  it("answers 400 for an invalid body and never calls dismiss", async () => {
    const h = makeApp();
    for (const body of [{}, { requestId: 0 }, { requestId: "501" }, { requestId: FIRST_REQUEST, userId: 9 }, { requestId: 2_147_483_648 }]) {
      const res = await dismissRequest(h.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Choose the request you just sent", code: "recent_request_choice_required"});
    }
    expect(h.dismiss).not.toHaveBeenCalled();
  });

  it("answers 404 This offer is no longer available for a second request, a verified work email or a suspended person", async () => {
    const second = makeApp({ world: baseWorld({ requests: [{ id: FIRST_REQUEST, seeker: GRANT_USER }, { id: 502, seeker: GRANT_USER }] }) });
    const secondRes = await dismissRequest(second.app);
    expect(secondRes.status).toBe(404);
    expect(secondRes.body).toEqual({ error: "This offer is no longer available", code: "offer_not_available"});
    expect(second.world.dismissals).toEqual([]);

    resetAgentCallWindowsForTest();
    const verified = makeApp({ world: baseWorld({ profiles: [{ userId: GRANT_USER, domain: "acme.com", verifiedAt: VERIFIED }] }) });
    expect((await dismissRequest(verified.app)).status).toBe(404);
    expect(verified.world.dismissals).toEqual([]);

    resetAgentCallWindowsForTest();
    const suspended = makeApp({ world: baseWorld({ suspended: true }) });
    const suspendedRes = await dismissRequest(suspended.app);
    expect(suspendedRes.status).toBe(404);
    expect(suspendedRes.body).toEqual({ error: "This offer is no longer available", code: "offer_not_available"});
    expect(suspended.events).toContainEqual(expect.objectContaining({ action: "agent.both_roles_prompt_dismissed", outcome: "denied", userId: GRANT_USER }));
  });

  it("answers 404 when either switch is off and 401/403/429 for missing, revoked, expired, paused and over-cap grants", async () => {
    const agentOff = makeApp({ enabled: false });
    expect((await dismissRequest(agentOff.app)).status).toBe(404);
    expect(agentOff.findGrantByKeyHash).not.toHaveBeenCalled();
    const promptOff = makeApp({ promptEnabled: false });
    expect((await dismissRequest(promptOff.app)).status).toBe(404);
    expect(promptOff.findGrantByKeyHash).not.toHaveBeenCalled();

    const h = makeApp();
    expect((await request(h.app).post(DISMISS).send({ requestId: FIRST_REQUEST })).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await dismissRequest(revoked.app)).status).toBe(401);
    expect(revoked.dismiss).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await dismissRequest(expired.app)).status).toBe(401);

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await dismissRequest(paused.app)).status).toBe(403);

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await read(capped.app)).status).toBe(200);
    const over = await dismissRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 503 when the dep or store is missing or fails, never recording a dismissal", async () => {
    const missing = makeApp({ promptDep: false });
    expect((await dismissRequest(missing.app)).status).toBe(503);
    expect((await dismissRequest(missing.app)).body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});

    const noStore = makeApp({ store: null });
    expect((await dismissRequest(noStore.app)).status).toBe(503);
    expect((await dismissRequest(noStore.app)).body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});

    const failing = makeApp({ storeError: new Error("db down") });
    const failed = await dismissRequest(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: AGENT_ERROR.bothRolesPromptUnavailable, code: "both_roles_prompt_unavailable"});
    expect(failing.world.dismissals).toEqual([]);
  });

  it("never touches another account's prompt: the grant owner is the only dismissed user", async () => {
    const h = makeApp({
      grant: grantFor({ userId: 8 }),
      allowedUsers: [8],
      world: baseWorld({ users: [{ id: GRANT_USER, person: 70 }, { id: 8, person: null }], requests: [{ id: 777, seeker: 8 }, { id: FIRST_REQUEST, seeker: GRANT_USER }] }),
    });
    const own = await dismissRequest(h.app, { requestId: 777 });
    expect(own.status).toBe(200);
    expect(h.dismiss).toHaveBeenCalledWith({ userId: 8, requestId: 777 });
    expect(h.world.dismissals).toEqual([{ userId: 8, requestId: 777 }]);

    resetAgentCallWindowsForTest();
    const foreign = await dismissRequest(h.app, { requestId: FIRST_REQUEST });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: "This offer is no longer available", code: "offer_not_available"});
    expect(h.world.dismissals).toEqual([{ userId: 8, requestId: 777 }]);
  });
});

describe("the person's both-roles-prompt routes stay session-only and unchanged (D-443 (2), D-9965)", () => {
  it("answers an agent Bearer 401 on the person routes while the grant route serves the same store for the same person", async () => {
    const events: Event[] = [];
    const world = baseWorld();
    const store = memoryStore(world);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const agentStore = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Event) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerBothRolesPromptRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "seeker" ? { account: { id: GRANT_USER } } : undefined,
      enabled: () => true,
      store: async () => store,
    });
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: GRANT_USER } }),
      store: agentStore,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      bothRolesPrompt: { enabled: () => true, store: async () => store },
    });

    const bearerOnPerson = await request(app).get(PERSON_READ).set("Authorization", `Bearer ${KEY}`);
    expect(bearerOnPerson.status).toBe(401);
    expect(bearerOnPerson.body).toEqual({ error: "Sign in to continue" });

    const bearerDismissOnPerson = await request(app).post(PERSON_DISMISS).set("Authorization", `Bearer ${KEY}`).set("Sec-Fetch-Site", "same-origin").send({ requestId: FIRST_REQUEST });
    expect(bearerDismissOnPerson.status).toBe(401);

    const agentRead = await read(app);
    expect(agentRead.status).toBe(200);
    expect(agentRead.body).toEqual({ show: true });

    const sessionRead = await request(app).get(PERSON_READ).set("x-session", "seeker");
    expect(sessionRead.status).toBe(200);
    expect(sessionRead.body).toEqual({ show: true });

    const agentDismiss = await dismissRequest(app);
    expect(agentDismiss.status).toBe(200);
    const sessionAfter = await request(app).get(PERSON_READ).set("x-session", "seeker");
    expect(sessionAfter.body).toEqual({ show: false });
    expect(world.dismissals).toEqual([{ userId: GRANT_USER, requestId: FIRST_REQUEST }]);
    expect(events.every(entry => !("detail" in entry))).toBe(true);
  });
});
