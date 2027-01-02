// AGENT-ACT-reasons-coach (D-443 (2), D-1218): an agent acting for a seeker asks the same
// questions the ask composer's "Sharpen this" offers, from the grant owner's own three reasons.
// It needs the existing `draft` scope, runs through the same durable free-only reasons-coach
// service (D-426) bound to the grant owner's account id, and records one audit event per call
// whose detail never carries the reasons, role title, company name, questions or key.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REASONS_COACH_LIMIT_MESSAGE, reasonsCoachResponseSchema, type ReasonsCoachInput } from "../shared/reasonsCoach";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import type { ReasonsCoachBudgetAdmission, ReasonsCoachCapability } from "./reasonsCoachBudgetStore";
import type { ReasonsCoachCallResult } from "./reasonsCoachProvider";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const AGENT_KEY = "swa_" + "a".repeat(64);
const IDEMPOTENCY_KEY = "11111111-1111-4111-8111-111111111111";
const REASONS = ["SECRET_REASON_ONE shipped the billing rewrite", "SECRET_REASON_TWO led the on-call rotation", "SECRET_REASON_THREE mentors two engineers"] as const;
const INPUT: ReasonsCoachInput = { reasons: [...REASONS], roleTitle: "SECRET_ROLE Staff engineer", companyName: "SECRET_COMPANY Example" };
const QUESTIONS = ["SECRET_QUESTION How many customers did the billing rewrite reach?", "Which incident did you lead to a fix?"];
const INVALID_INPUT = "Send three reasons of up to 140 characters each, with only an optional role and company.";
const CONFLICT = "This request conflicts with an earlier coaching attempt.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const capability = Object.freeze({}) as unknown as ReasonsCoachCapability;
const admitted = (): ReasonsCoachBudgetAdmission => ({ state: "admitted", receipt: "receipt-SECRET_RECEIPT", deadline: new Date(NOW.getTime() + 60_000), capability }) as unknown as ReasonsCoachBudgetAdmission;

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  ready: ReturnType<typeof vi.fn>;
  admit: ReturnType<typeof vi.fn>;
  call: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  coachDep?: false;
  ready?: boolean;
  admission?: ReasonsCoachBudgetAdmission;
  admitError?: unknown;
  result?: ReasonsCoachCallResult;
  callError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const ready = vi.fn(() => options.ready ?? true);
  const admit = vi.fn(async (_attempt: { accountId: number; key: string; input: ReasonsCoachInput }) => {
    if (options.admitError) throw options.admitError;
    return options.admission ?? admitted();
  });
  const call = vi.fn(async (_request: { capability: ReasonsCoachCapability; accountId: number; input: ReasonsCoachInput }) => {
    if (options.callError) throw options.callError;
    return options.result ?? { state: "completed", outcome: "succeeded", questions: QUESTIONS };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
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
    ...(options.coachDep === false ? {} : {
      reasonsCoach: { ready, admit, call } as unknown as NonNullable<SeekerAgentRouteDeps["reasonsCoach"]>,
    }),
  });
  return { app, events, ready, admit, call, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const coach = (app: express.Express, body: unknown = INPUT, key: string | null = IDEMPOTENCY_KEY) => {
  const req = request(app).post("/api/agent/v1/reasons-coach").set("Authorization", `Bearer ${AGENT_KEY}`);
  return (key === null ? req : req.set("Idempotency-Key", key)).send(body as object);
};
const coachEvents = (h: Harness) => h.events.filter(e => e.action === "agent.reasons_coach");

describe("agent reasons-coach switch (D-443 (2), AGENT-ACT-reasons-coach)", () => {
  it("answers 404 while the agent switch is off, before identity or coach work", async () => {
    const off = makeApp({ enabled: false });
    const res = await coach(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.admit).not.toHaveBeenCalled();
    expect(off.call).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });
});

describe("POST /api/agent/v1/reasons-coach (D-443 (2), AGENT-ACT-reasons-coach)", () => {
  it("admits and calls the coach with the grant owner's account id and the parsed input, then returns the questions no-store", async () => {
    const h = makeApp();
    const res = await coach(h.app);
    expect(res.status).toBe(200);
    expect(reasonsCoachResponseSchema.parse(res.body)).toEqual({ questions: QUESTIONS });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.admit).toHaveBeenCalledWith({ accountId: 7, key: IDEMPOTENCY_KEY, input: INPUT });
    expect(h.call).toHaveBeenCalledWith({ capability, accountId: 7, input: INPUT });
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "success", userId: 7, grantId: 1, detail: "questions 2" })]);
  });

  it("accepts the reasons alone, without the optional role and company", async () => {
    const h = makeApp();
    const res = await coach(h.app, { reasons: [...REASONS] });
    expect(res.status).toBe(200);
    expect(h.admit).toHaveBeenCalledWith({ accountId: 7, key: IDEMPOTENCY_KEY, input: { reasons: [...REASONS] } });
  });

  it("answers 403 when the grant lacks the draft scope and never touches the coach", async () => {
    const h = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await coach(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.reasonsCoachScope, code: "reasons_coach_scope"});
    expect(h.ready).not.toHaveBeenCalled();
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "denied", detail: AGENT_ERROR.reasonsCoachScope })]);
  });

  it("answers 400 with the person's own sentence for invalid bodies and never admits", async () => {
    const h = makeApp();
    for (const body of [
      {},
      { reasons: ["one", "two"] },
      { reasons: ["one", "two", "three", "four"] },
      { reasons: ["one", "two", "x".repeat(141)] },
      { reasons: ["one", "two", 3] },
      { reasons: [...REASONS], roleTitle: "r".repeat(121) },
      { reasons: [...REASONS], companyName: "c".repeat(201) },
      { reasons: [...REASONS], resume: "extra field" },
    ]) {
      const res = await coach(h.app, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(res.body).toEqual({ error: INVALID_INPUT, code: "invalid_reasons"});
    }
    expect(h.admit).not.toHaveBeenCalled();
    expect(coachEvents(h).every(e => e.outcome === "denied" && e.detail === "invalid input")).toBe(true);
  });

  it("answers 413 for a body over 4096 bytes, the person's own limit, and never admits", async () => {
    const h = makeApp();
    const res = await coach(h.app, { reasons: [...REASONS], padding: "p".repeat(5000) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Request body is too large", code: "request_too_large"});
    expect(h.admit).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "denied", detail: "body too large" })]);
  });

  it("stays help-only without an Idempotency-Key: 200 with no questions, no admission, storage or provider call", async () => {
    const h = makeApp();
    const res = await coach(h.app, INPUT, null);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ questions: [] });
    expect(h.ready).not.toHaveBeenCalled();
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "success", detail: "help only" })]);
  });

  it("answers 400 for an Idempotency-Key that is not a UUID v4 and never admits", async () => {
    const h = makeApp();
    for (const key of ["not-a-uuid", "11111111-1111-1111-8111-111111111111", "x".repeat(64)]) {
      const res = await coach(h.app, INPUT, key);
      expect(res.status, key).toBe(400);
      expect(res.body).toEqual({ error: "Send a valid Idempotency-Key header.", code: "idempotency_key_required"});
    }
    expect(h.admit).not.toHaveBeenCalled();
  });

  it("answers a replay with no questions and never calls the provider again", async () => {
    const h = makeApp({ admission: { state: "replay" } as ReasonsCoachBudgetAdmission });
    const res = await coach(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ questions: [] });
    expect(h.call).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "success", detail: "replay" })]);
  });

  it("answers 409 for a key reused with other reasons", async () => {
    const h = makeApp({ admission: { state: "key_conflict" } as ReasonsCoachBudgetAdmission });
    const res = await coach(h.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: CONFLICT, code: "coaching_conflict"});
    expect(h.call).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "denied", detail: "key conflict" })]);
  });

  it("answers 429 with Retry-After and the person's limit message once the daily budget is used", async () => {
    const h = makeApp({ admission: { state: "exhausted", retryAfterSeconds: 3600 } as ReasonsCoachBudgetAdmission });
    const res = await coach(h.app);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("3600");
    expect(res.body).toEqual({ error: REASONS_COACH_LIMIT_MESSAGE, code: "reasons_coach_limit"});
    expect(h.call).not.toHaveBeenCalled();
    expect(coachEvents(h)).toEqual([expect.objectContaining({ outcome: "denied", detail: "daily limit" })]);
  });

  it("answers 503 with the plain sentence when the coach is not ready, unavailable, unwired or fails", async () => {
    const cases: Array<[string, Parameters<typeof makeApp>[0]]> = [
      ["not ready", { ready: false }],
      ["admission unavailable", { admission: { state: "unavailable", reason: "storage" } as ReasonsCoachBudgetAdmission }],
      ["admission throws", { admitError: new Error("Database unavailable SECRET_ERROR") }],
      ["dep missing", { coachDep: false }],
      ["call unavailable", { result: { state: "unavailable" } }],
      ["call failed", { result: { state: "completed", outcome: "failed", questions: [] } }],
      ["call unknown", { result: { state: "completed", outcome: "unknown", questions: [] } }],
      ["call throws", { callError: new Error("Provider down SECRET_ERROR") }],
    ];
    for (const [name, options] of cases) {
      resetAgentCallWindowsForTest();
      const h = makeApp(options);
      const res = await coach(h.app);
      expect(res.status, name).toBe(503);
      expect(res.body, name).toEqual({ error: AGENT_ERROR.reasonsCoachUnavailable, code: "reasons_coach_unavailable"});
      expect(JSON.stringify(res.body), name).not.toContain("SECRET_ERROR");
      expect(coachEvents(h), name).toEqual([expect.objectContaining({ outcome: "failure" })]);
    }
  });

  it("keeps the reasons, role title, company name, questions, receipt and key out of the audit log", async () => {
    const h = makeApp();
    expect((await coach(h.app)).status).toBe(200);
    resetAgentCallWindowsForTest();
    const conflict = makeApp({ admission: { state: "key_conflict" } as ReasonsCoachBudgetAdmission });
    expect((await coach(conflict.app)).status).toBe(409);
    const logged = JSON.stringify([...h.events, ...conflict.events]);
    for (const secret of ["SECRET_REASON", "SECRET_ROLE", "SECRET_COMPANY", "SECRET_QUESTION", "SECRET_RECEIPT", IDEMPOTENCY_KEY, AGENT_KEY]) {
      expect(logged).not.toContain(secret);
    }
  });
});

describe("agent reasons-coach auth refusals and limits (D-443 (2), AGENT-ACT-reasons-coach)", () => {
  it("refuses missing, revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await coach(missing.app)).status).toBe(401);
    expect(missing.admit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await coach(revoked.app)).status).toBe(401);
    expect(revoked.admit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await coach(expired.app)).status).toBe(401);
    expect(expired.admit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await coach(paused.app)).status).toBe(403);
    expect(paused.admit).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await coach(capped.app)).status).toBe(200);
    const over = await coach(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await coach(h.app)).status).toBe(200);
    const over = await coach(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
