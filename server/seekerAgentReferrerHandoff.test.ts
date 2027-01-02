// AGENT-ACT-referrer-handoff (D-443 (2), D-3100000): an agent acting for a verified
// referrer hands the grant owner's own claimed pending referral request to a verified
// colleague at the same company through the grant surface — the same
// `ReferHandoffStore.handoff` transaction, `REFER_HANDOFF_ENABLED` gate, error mapping
// and strict result the person's POST /api/referrer/handoff route uses, always on the
// grant owner's own id. Requires the `send` scope and a verified work email; the audit
// event records the outcome only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerHandoffBodySchema, agentReferrerHandoffResponseSchema,
} from "../shared/seekerAgents";
import {
  REFER_HANDOFF_PATH, referHandoffErrorCopy, type ReferHandoffErrorCode, type ReferHandoffResult,
} from "../shared/referHandoff";
import { ReferHandoffError, registerReferHandoffRoutes, type ReferHandoffRouteDeps } from "./referHandoffRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const mocks = vi.hoisted(() => ({ handoffEnabled: true }));
vi.mock("../shared/referHandoff", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/referHandoff")>();
  return { ...actual, get REFER_HANDOFF_ENABLED() { return mocks.handoffEnabled; } };
});

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const UNAVAILABLE = AGENT_ERROR.referrerHandoffUnavailable;
const NOTE = "Priya owns this team; she can judge the fit in a minute.";
const OPERATION_ID = "0b9c3a1e-7f52-4f8e-9a4d-1c2d3e4f5a6b";
const COLLEAGUE_EMAIL = "priya@acme.com";
const BODY = { colleagueWorkEmail: COLLEAGUE_EMAIL, note: NOTE, operationId: OPERATION_ID };
const DEFAULT_RESULT: ReferHandoffResult = { requestId: 31, note: NOTE, handedAt: "2026-12-30T09:00:00.000Z", replayed: false };
const HANDLER = { requestId: 31, colleagueWorkEmail: COLLEAGUE_EMAIL, note: NOTE, operationId: OPERATION_ID };

type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "handoff-assistant", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function registerAgent(app: express.Express, options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  noDep?: boolean;
  unverified?: boolean;
  accessError?: unknown;
  handoffError?: unknown;
  handoffResult?: ReferHandoffResult;
  distinctGrants?: boolean;
} = {}) {
  const events: EventRow[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? undefined : { workEmailDomain: "acme.com", reverifyRequired: false };
  });
  const handoff = vi.fn(async (_userId: number, _input: typeof HANDLER): Promise<ReferHandoffResult> => {
    if (options.handoffError) throw options.handoffError;
    return options.handoffResult ?? DEFAULT_RESULT;
  });
  let seq = 0;
  const findGrantByKeyHash = vi.fn(async () => {
    if ("grant" in options) return options.grant;
    if (options.distinctGrants) { seq += 1; return grantFor({ id: seq }); }
    return grantFor();
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && (userId === 7 || userId === options.grant?.userId),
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
      referrerHandoff: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerHandoff"]>["access"],
        handoff: handoff as unknown as NonNullable<SeekerAgentRouteDeps["referrerHandoff"]>["handoff"],
      },
    }),
  });
  return { app, events, access, handoff, findGrantByKeyHash };
}

function makeApp(options: Parameters<typeof registerAgent>[1] = {}) {
  const app = express();
  app.use(express.json());
  return registerAgent(app, options);
}

afterEach(() => {
  mocks.handoffEnabled = true;
  resetAgentCallWindowsForTest();
});

const postHandoff = (app: express.Express, requestId = "31", body: object = BODY, key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${requestId}/handoff`).set("Authorization", `Bearer ${key}`).send(body);

describe("shared agent referrer handoff contract (D-443 (2), D-3100000)", () => {
  it("reuses the person field schemas and result contract with the typed sentences", () => {
    const parsed = agentReferrerHandoffBodySchema.parse({ colleagueWorkEmail: "Priya@Acme.com", note: `  ${NOTE}  `, operationId: OPERATION_ID });
    expect(parsed).toEqual({ colleagueWorkEmail: COLLEAGUE_EMAIL, note: NOTE, operationId: OPERATION_ID });
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, requestId: 31 }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, userId: 7 }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, colleagueWorkEmail: "not-an-email" }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, note: "   " }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, note: "x".repeat(141) }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, note: "<b>hi</b>" }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, note: "line\nbreak" }).success).toBe(false);
    expect(agentReferrerHandoffBodySchema.safeParse({ ...BODY, operationId: "not-a-uuid" }).success).toBe(false);

    expect(agentReferrerHandoffResponseSchema.parse(DEFAULT_RESULT)).toEqual(DEFAULT_RESULT);
    expect(agentReferrerHandoffResponseSchema.safeParse({ ...DEFAULT_RESULT, colleagueWorkEmail: COLLEAGUE_EMAIL }).success).toBe(false);
    expect(agentReferrerHandoffResponseSchema.safeParse({ ...DEFAULT_RESULT, requestId: 0 }).success).toBe(false);
    expect(agentReferrerHandoffResponseSchema.safeParse({ ...DEFAULT_RESULT, handedAt: "yesterday" }).success).toBe(false);
    expect(agentReferrerHandoffResponseSchema.safeParse({ ...DEFAULT_RESULT, replayed: "no" }).success).toBe(false);

    expect(AGENT_ERROR.referrerHandoffScope).toBe("This agent cannot hand off referral requests");
    expect(AGENT_ERROR.referrerHandoffUnverified).toBe("Verify your work email to hand off referral requests");
    expect(AGENT_ERROR.referrerHandoffInvalid).toBe(referHandoffErrorCopy("invalid_input"));
    expect(AGENT_ERROR.referrerHandoffNotAvailable).toBe(referHandoffErrorCopy("not_available"));
    expect(UNAVAILABLE).toBe(referHandoffErrorCopy("unavailable"));
  });
});

describe("agent referrer handoff switches and unavailable dep (D-443 (2), D-3100000)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postHandoff(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.handoff).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while REFER_HANDOFF_ENABLED is off before identity or store work", async () => {
    mocks.handoffEnabled = false;
    const off = makeApp();
    const res = await postHandoff(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.handoff).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await postHandoff(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ code: "unavailable", error: UNAVAILABLE });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 when the access check or the store throws, never forwarding the failure text", async () => {
    const accessFail = makeApp({ accessError: new Error("Database unavailable") });
    const accessRes = await postHandoff(accessFail.app);
    expect(accessRes.status).toBe(503);
    expect(accessRes.headers["cache-control"]).toBe("private, no-store");
    expect(accessRes.body).toEqual({ code: "unavailable", error: UNAVAILABLE });
    expect(accessFail.handoff).not.toHaveBeenCalled();
    expect(accessFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "failure", userId: 7, grantId: 1 }));

    const handoffFail = makeApp({ handoffError: new Error(`SQL failed for ${COLLEAGUE_EMAIL} with note ${NOTE}`) });
    const handoffRes = await postHandoff(handoffFail.app);
    expect(handoffRes.status).toBe(503);
    expect(handoffRes.headers["cache-control"]).toBe("private, no-store");
    expect(handoffRes.body).toEqual({ code: "unavailable", error: UNAVAILABLE });
    expect(JSON.stringify(handoffRes.body)).not.toMatch(/priya|acme\.com|SQL|note/i);
    expect(handoffFail.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent referrer handoff auth refusals (D-443 (2), D-3100000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant, a paused user and a disallowed account as sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postHandoff(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await postHandoff(bad.app, "31", BODY, "nope")).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postHandoff(revoked.app)).status).toBe(401);
    expect(revoked.access).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postHandoff(expired.app)).status).toBe(401);
    expect(expired.access).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    expect((await postHandoff(paused.app)).status).toBe(403);
    expect(paused.access).not.toHaveBeenCalled();

    const disallowed = makeApp({ allowed: false });
    expect((await postHandoff(disallowed.app)).status).toBe(404);
    expect(disallowed.access).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) expect((await postHandoff(app.app)).status).toBe(201);
    const over = await postHandoff(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with the plain rate sentence once the route's 30-a-minute limit is spent", async () => {
    const app = makeApp({ distinctGrants: true });
    for (let call = 0; call < 30; call += 1) expect((await postHandoff(app.app)).status).toBe(201);
    const over = await postHandoff(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("POST /api/agent/v1/requests/:requestId/handoff (D-443 (2), D-3100000)", () => {
  it("requires the send scope, refusing a read-only grant with the scope sentence and no dep call", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: true, canSend: false }),
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: false, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postHandoff(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerHandoffScope, code: "referrer_handoff_scope"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.handoff).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers the neutral 404 for a malformed or zero request id and never touches the dep", async () => {
    for (const id of ["0", "-2", "abc", "12.5", "1e3", "31abc"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postHandoff(app.app, id);
      expect(res.status, id).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerHandoffNotAvailable, code: "referrer_handoff_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.handoff).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 400 referrerHandoffInvalid for a malformed body and never calls the store", async () => {
    const bodies: Array<[string, object]> = [
      ["missing fields", {}],
      ["bad email", { ...BODY, colleagueWorkEmail: "not-an-email" }],
      ["blank note", { ...BODY, note: "   " }],
      ["over-long note", { ...BODY, note: "x".repeat(141) }],
      ["html note", { ...BODY, note: "<b>hi</b>" }],
      ["control-character note", { ...BODY, note: "line\u202ebreak" }],
      ["non-uuid operation id", { ...BODY, operationId: "not-a-uuid" }],
      ["body request id", { ...BODY, requestId: 31 }],
      ["body user id", { ...BODY, userId: 7 }],
      ["unexpected extra key", { ...BODY, companyDomain: "acme.com" }],
    ];
    for (const [label, body] of bodies) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postHandoff(app.app, "31", body);
      expect(res.status, label).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerHandoffInvalid, code: "referrer_handoff_invalid"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.handoff).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("refuses an unverified work email with the typed 403 before calling the store", async () => {
    const app = makeApp({ unverified: true });
    const res = await postHandoff(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerHandoffUnverified, code: "referrer_handoff_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.handoff).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("hands off for the grant owner only, answers the strict 201 result and audits the outcome only", async () => {
    const app = makeApp({ grant: grantFor({ userId: 7, canLookup: false, canDraft: false, canSend: true }) });
    const res = await postHandoff(app.app, "31", { ...BODY, colleagueWorkEmail: "Priya@Acme.com" });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(DEFAULT_RESULT);
    expect(Object.keys(res.body).sort()).toEqual(["handedAt", "note", "replayed", "requestId"]);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.handoff).toHaveBeenCalledExactlyOnceWith(7, HANDLER);
    expect(app.events).toHaveLength(1);
    expect(app.events[0]).toMatchObject({ action: "agent.referrer_handoff", outcome: "success", userId: 7, grantId: 1 });
    expect(JSON.stringify(app.events)).not.toMatch(/priya|acme\.com|owns this team|requestId|seeker|31/i);
  });

  it("always hands off for the grant owner's own id, never a body user id or body request id", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9, canSend: true }) });
    const res = await postHandoff(app.app, "31", BODY);
    expect(res.status).toBe(201);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.handoff).toHaveBeenCalledExactlyOnceWith(9, HANDLER);

    const injected = await postHandoff(app.app, "31", { ...BODY, userId: 7, requestId: 99 });
    expect(injected.status).toBe(400);
    expect(injected.body).toEqual({ error: AGENT_ERROR.referrerHandoffInvalid, code: "referrer_handoff_invalid"});
    expect(app.handoff).toHaveBeenCalledTimes(1);
  });

  it("answers an identical repeat with 200 and replayed: true from the store without a second notice", async () => {
    const app = makeApp({ handoffResult: { ...DEFAULT_RESULT, replayed: true } });
    const res = await postHandoff(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ ...DEFAULT_RESULT, replayed: true });
    expect(app.handoff).toHaveBeenCalledExactlyOnceWith(7, HANDLER);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("maps every ReferHandoffError code as the person route does with the shared code and sentence", async () => {
    const cases: Array<[ReferHandoffErrorCode, number]> = [
      ["not_available", 404],
      ["colleague_not_found", 404],
      ["colleague_unavailable", 409],
      ["colleague_at_capacity", 409],
      ["already_handed", 409],
    ];
    for (const [code, status] of cases) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ handoffError: new ReferHandoffError(code) });
      const res = await postHandoff(app.app);
      expect(res.status, code).toBe(status);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ code, error: referHandoffErrorCopy(code) });
      expect(Object.keys(res.body).sort()).toEqual(["code", "error"]);
      expect(app.handoff).toHaveBeenCalledExactlyOnceWith(7, HANDLER);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_handoff", outcome: "denied", userId: 7, grantId: 1 }));
      expect(JSON.stringify(app.events)).not.toMatch(/priya|acme\.com|owns this team|requestId|seeker/i);
    }
  });
});

describe("person handoff route unchanged (D-443 (2), D-3100000)", () => {
  it("stays session-only beside the agent route and the agent route still hands off with a key", async () => {
    const app = express();
    app.use(express.json());
    const resolveIdentity = vi.fn<ReferHandoffRouteDeps["resolveIdentity"]>(async () => undefined);
    const personStore = vi.fn(async () => null);
    registerReferHandoffRoutes(app, { resolveIdentity, store: personStore, enabled: () => true });
    const agent = registerAgent(app);

    const person = await request(app).post(REFER_HANDOFF_PATH).set("Sec-Fetch-Site", "same-origin").send(HANDLER);
    expect(person.status).toBe(401);
    expect(person.headers["cache-control"]).toBe("private, no-store");
    expect(person.body).toEqual({ code: "sign_in_required", error: referHandoffErrorCopy("sign_in_required") });
    expect(personStore).not.toHaveBeenCalled();

    const viaAgent = await postHandoff(app);
    expect(viaAgent.status).toBe(201);
    expect(agent.handoff).toHaveBeenCalledExactlyOnceWith(7, HANDLER);
  });
});
