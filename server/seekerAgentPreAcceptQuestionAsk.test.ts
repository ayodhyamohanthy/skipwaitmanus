// AGENT-ACT-pre-accept-question-ask (D-443 (2)): a live grant for the claiming
// verified referrer can read the one-question exchange state and ask the one
// anonymous pre-accept question (CLARIFY, D-475) through the grant surface —
// the same `askPreAcceptQuestion` store, strict `preAcceptQuestionAskSchema`
// body and closed errors the person's own route uses. Requires the `send`
// scope and a verified work email; the audit event carries the request id only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { PRE_ACCEPT_QUESTION_ERRORS, PRE_ACCEPT_QUESTION_MAX_LENGTH } from "../shared/preAcceptQuestion";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-11-24T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const UNAVAILABLE = AGENT_ERROR.clarifyAskUnavailable;

const QUESTION_ID = "11111111-1111-4111-8111-111111111111";
const ASK_KEY = "22222222-2222-4222-8222-222222222222";
const ASKED_AT = "2026-11-23T10:00:00.000Z";
const REPLY_DEADLINE_AT = "2026-11-24T10:00:00.000Z";
const CLAIM_EVENT_ID = 55;

const awaitingExchange = (overrides: Record<string, unknown> = {}) => ({
  state: "awaiting_reply", questionId: QUESTION_ID, question: "Are you open to relocating to Pune?", askedAt: ASKED_AT, replyDeadlineAt: REPLY_DEADLINE_AT, ...overrides,
});
const askBody = (overrides: Record<string, unknown> = {}) => ({
  claimEventId: CLAIM_EVENT_ID, idempotencyKey: ASK_KEY, question: "Are you open to relocating to Pune?", ...overrides,
});
type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };
type AskResult = { replayed: boolean; clarification: ReturnType<typeof awaitingExchange> };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "ask-assistant", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  clarificationEnabled?: () => boolean;
  noAskDep?: boolean;
  noAccessDep?: boolean;
  unverified?: boolean;
  reverifyRequired?: boolean;
  accessError?: unknown;
  askError?: unknown;
  askResult?: AskResult;
  askFailure?: { ok: false; error: string };
} = {}) {
  const events: EventRow[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? undefined : { workEmailDomain: "acme.com", reverifyRequired: options.reverifyRequired ?? false };
  });
  const askClarification = vi.fn(async (_input: { requestId: number; actorUserId: number; input: unknown; referrerSessionFresh?: boolean }) => {
    if (options.askError) throw options.askError;
    if (options.askFailure) return options.askFailure;
    return { ok: true as const, result: options.askResult ?? { replayed: false, clarification: awaitingExchange() } };
  });
  const store = {
    findGrantByKeyHash: vi.fn(async () => ("grant" in options ? options.grant : grantFor())),
    touchLastUsed: vi.fn(async () => undefined),
    isPaused: vi.fn(async () => options.paused ?? false),
    recordEvent: vi.fn(async (input: EventRow) => { events.push(input); }),
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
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
    ...(options.clarificationEnabled ? { clarificationEnabled: options.clarificationEnabled } : {}),
    ...(options.noAskDep ? {} : {
      askClarification: askClarification as unknown as NonNullable<SeekerAgentRouteDeps["askClarification"]>,
    }),
    ...(options.noAccessDep ? {} : {
      clarificationAccess: access as unknown as NonNullable<SeekerAgentRouteDeps["clarificationAccess"]>,
    }),
  });
  return { app, events, access, askClarification };
}

afterEach(() => resetAgentCallWindowsForTest());

const postAsk = (app: express.Express, requestId: string | number = 31, body: unknown = askBody(), key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${requestId}/pre-accept-question`).set("Authorization", `Bearer ${key}`).send(body as object);

describe("shared agent pre-accept question ask contract (D-443 (2), AGENT-ACT-pre-accept-question-ask)", () => {
  it("adds the typed refusal sentences without inventing a new scope", () => {
    expect(AGENT_ERROR.clarifyAskScope).toBe("This agent cannot ask pre-accept questions");
    expect(AGENT_ERROR.clarifyAskUnverified).toBe("Verify your work email to ask a pre-accept question");
    expect(AGENT_ERROR.clarifyAskUnavailable).toBe("Asking a pre-accept question is unavailable right now. Try again in a moment.");
  });
});

describe("agent pre-accept question ask switches and unavailable dep (D-443 (2), AGENT-ACT-pre-accept-question-ask)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postAsk(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.access).not.toHaveBeenCalled();
    expect(off.askClarification).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 not_available_yet when the clarification switch is off and never calls the store", async () => {
    const off = makeApp({ clarificationEnabled: () => false });
    const res = await postAsk(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "not_available_yet", code: "not_available_yet", message: PRE_ACCEPT_QUESTION_ERRORS.not_available_yet });
    expect(off.access).not.toHaveBeenCalled();
    expect(off.askClarification).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the ask or access dep is not wired", async () => {
    const noAsk = makeApp({ noAskDep: true });
    const first = await postAsk(noAsk.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "clarify_ask_unavailable"});
    expect(noAsk.access).not.toHaveBeenCalled();
    expect(noAsk.events).toContainEqual(expect.objectContaining({ action: "agent.clarify_ask", outcome: "failure", detail: "request 31" }));

    const noAccess = makeApp({ noAccessDep: true });
    const second = await postAsk(noAccess.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "clarify_ask_unavailable"});
    expect(noAccess.askClarification).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the access check throws; the store is never called", async () => {
    const failed = makeApp({ accessError: new Error("Database unavailable") });
    const res = await postAsk(failed.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "clarify_ask_unavailable"});
    expect(failed.askClarification).not.toHaveBeenCalled();
    expect(failed.events).toContainEqual(expect.objectContaining({ action: "agent.clarify_ask", outcome: "failure", detail: "request 31" }));
  });
});

describe("agent pre-accept question ask auth and scope (D-443 (2), AGENT-ACT-pre-accept-question-ask)", () => {
  it("refuses a missing or malformed key, revoked, expired and paused grants, and a call over the cap", async () => {
    const plain = makeApp();
    expect((await request(plain.app).post("/api/agent/v1/requests/31/pre-accept-question").send(askBody())).status).toBe(401);
    expect((await postAsk(plain.app, 31, askBody(), "nope")).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postAsk(revoked.app)).body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await postAsk(expired.app)).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await postAsk(paused.app)).status).toBe(403);
    expect((await postAsk(paused.app)).body.error).toBe(AGENT_ERROR.paused);

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postAsk(capped.app)).status).toBe(200);
    const over = await postAsk(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.askClarification).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 403 clarifyAskScope without the send scope and never checks access or calls the store", async () => {
    const { app, access, askClarification, events } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postAsk(app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.clarifyAskScope, code: "clarify_ask_scope"});
    expect(access).not.toHaveBeenCalled();
    expect(askClarification).not.toHaveBeenCalled();
    expect(events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "ask-assistant", action: "agent.clarify_ask", outcome: "denied", detail: AGENT_ERROR.clarifyAskScope,
    }));
  });

  it("answers 403 clarifyAskUnverified for an unverified or re-verify-required work email and never calls the store", async () => {
    for (const options of [{ unverified: true }, { reverifyRequired: true }]) {
      const { app, askClarification, events } = makeApp(options);
      const res = await postAsk(app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: AGENT_ERROR.clarifyAskUnverified, code: "clarify_ask_unverified"});
      expect(askClarification).not.toHaveBeenCalled();
      expect(events).toContainEqual(expect.objectContaining({ action: "agent.clarify_ask", outcome: "denied", detail: "request 31" }));
      expect(JSON.stringify(events)).not.toContain("relocating");
    }
  });
});

describe("agent pre-accept question ask validation (D-443 (2), AGENT-ACT-pre-accept-question-ask)", () => {
  it("refuses an invalid request id with the closed invalid_input body before access or store work", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, access, askClarification } = makeApp();
      const res = await postAsk(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body, id).toEqual({ error: "invalid_input", code: "invalid_input", message: PRE_ACCEPT_QUESTION_ERRORS.invalid_input });
      expect(access).not.toHaveBeenCalled();
      expect(askClarification).not.toHaveBeenCalled();
    }
  });

  it("refuses a malformed body with the closed invalid_input body and no store call", async () => {
    const badBodies: unknown[] = [
      [],
      "not-an-object",
      {},
      askBody({ question: "" }),
      askBody({ question: "   " }),
      askBody({ question: "x".repeat(PRE_ACCEPT_QUESTION_MAX_LENGTH + 1) }),
      askBody({ question: "Are you open?\u0007" }),
      askBody({ claimEventId: 0 }),
      askBody({ claimEventId: -3 }),
      askBody({ claimEventId: "55" }),
      askBody({ claimEventId: 1.5 }),
      askBody({ idempotencyKey: "not-a-uuid" }),
      askBody({ extra: true }),
    ];
    for (const body of badBodies) {
      const { app, access, askClarification, events } = makeApp();
      const res = await postAsk(app, 31, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: "invalid_input", code: "invalid_input", message: PRE_ACCEPT_QUESTION_ERRORS.invalid_input });
      expect(access).not.toHaveBeenCalled();
      expect(askClarification).not.toHaveBeenCalled();
      for (const row of events) expect(row.detail ?? "").not.toContain("relocating");
    }
  });

  it("accepts a question at the 280-character limit", async () => {
    const question = "x".repeat(PRE_ACCEPT_QUESTION_MAX_LENGTH);
    const { app, askClarification } = makeApp();
    const res = await postAsk(app, 31, askBody({ question }));
    expect(res.status).toBe(200);
    expect(askClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, input: askBody({ question }), referrerSessionFresh: true });
  });
});

describe("agent pre-accept question ask success (D-443 (2), AGENT-ACT-pre-accept-question-ask)", () => {
  it("asks once through the person-owned store, returns the strict mutation and records one audit event with only the request id", async () => {
    const { app, access, askClarification, events } = makeApp();
    const res = await postAsk(app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ replayed: false, clarification: awaitingExchange() });
    expect(access).toHaveBeenCalledWith(7);
    expect(askClarification).toHaveBeenCalledTimes(1);
    expect(askClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, input: askBody(), referrerSessionFresh: true });
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "ask-assistant", action: "agent.clarify_ask", outcome: "success", detail: "request 31",
    }));
    expect(JSON.stringify(events)).not.toContain("relocating");
    expect(JSON.stringify(events)).not.toContain("Pune");
    expect(JSON.stringify(res.body)).not.toMatch(/acme\.com|userId|account|email/i);
  });

  it("passes an idempotent replay through as 200 with the store's replayed flag", async () => {
    const { app, askClarification } = makeApp({ askResult: { replayed: true, clarification: awaitingExchange() } });
    expect((await postAsk(app)).body).toEqual({ replayed: true, clarification: awaitingExchange() });
    expect((await postAsk(app)).body).toEqual({ replayed: true, clarification: awaitingExchange() });
    expect(askClarification).toHaveBeenCalledTimes(2);
  });

  it("answers 503 temporarily_unavailable through the closed error body when the store throws or the strict result is malformed", async () => {
    const thrown = makeApp({ askError: new Error("Database unavailable") });
    const first = await postAsk(thrown.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });
    expect(thrown.events).toContainEqual(expect.objectContaining({ action: "agent.clarify_ask", outcome: "failure", detail: "request 31" }));

    const malformed = makeApp({ askResult: { replayed: false, clarification: { ...awaitingExchange(), extra: "leak" } as never } });
    const second = await postAsk(malformed.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });
    expect(malformed.events).toContainEqual(expect.objectContaining({ action: "agent.clarify_ask", outcome: "failure", detail: "request 31" }));
  });

  it("maps each store error code to its person-route status and closed body", async () => {
    const cases: Array<[string, number]> = [
      ["invalid_input", 400], ["not_found", 404], ["claim_changed", 409], ["claim_ended", 409],
      ["question_already_sent", 409], ["idempotency_conflict", 409], ["temporarily_unavailable", 503],
    ];
    for (const [code, status] of cases) {
      const { app, events } = makeApp({ askFailure: { ok: false, error: code } });
      const res = await postAsk(app);
      expect(res.status, code).toBe(status);
      expect(res.headers["cache-control"], code).toBe("private, no-store");
      expect(res.body, code).toEqual({ error: code, code, message: PRE_ACCEPT_QUESTION_ERRORS[code as keyof typeof PRE_ACCEPT_QUESTION_ERRORS] });
      expect(events).toContainEqual(expect.objectContaining({
        action: "agent.clarify_ask", outcome: code === "temporarily_unavailable" ? "failure" : "denied", detail: "request 31",
      }));
    }
  });

  it("treats a stale referrer work-code error from the store as the closed not_found body without leaking anything", async () => {
    const { app } = makeApp({ askFailure: { ok: false, error: "work_email_code_required" } });
    const res = await postAsk(app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found", code: "not_found", message: PRE_ACCEPT_QUESTION_ERRORS.not_found });
  });
});
