// D-443 (2), AGENT-ACT-outcomes: an agent acting for a signed-in seeker reads the
// person's own referral outcome state and reports their own private outcome on the
// same store the person's own routes call. Sharing an outcome with the referrer or
// company counts stays in the person's own signed-in session; an agent never proves
// a referrer's work-email session and never gets more access than the person.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";
import type { ReferralOutcomeReadStoreResult, ReferralOutcomeWriteStoreResult } from "./referralOutcomeStore";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const OPERATION_ID = "123e4567-e89b-42d3-a456-426614174000";
const UPDATED_AT = "2026-12-19T08:00:00.000Z";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const STATE = {
  own: { value: "interview", revision: 1, updatedAt: UPDATED_AT, shareWithPartner: true, includeInCompanyCounts: false },
  partner: { value: "offer", updatedAt: UPDATED_AT },
  revision: 1,
  canReport: true,
} as const;

const REPORT = {
  value: "interview", revision: 2, updatedAt: UPDATED_AT, shareWithPartner: false, includeInCompanyCounts: false,
} as const;

const WRITE_RESULT = { report: REPORT, revision: 2, replayed: false } as const;

const writeBody = (overrides: Record<string, unknown> = {}) => ({
  operationId: OPERATION_ID, expectedRevision: 1, value: "interview",
  shareWithPartner: false, includeInCompanyCounts: false,
  ...overrides,
});

type Deps = {
  readOutcome: ReturnType<typeof vi.fn> | undefined;
  writeOutcome: ReturnType<typeof vi.fn> | undefined;
  recordEvent: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  outcomesEnabled?: () => boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  readOutcome?: ReturnType<typeof vi.fn> | false;
  writeOutcome?: ReturnType<typeof vi.fn> | false;
  resolveIdentity?: () => Promise<{ account: { id: number } } | undefined>;
} = {}) {
  const deps: Deps = {
    readOutcome: options.readOutcome === false
      ? undefined
      : (options.readOutcome ?? vi.fn(async (): Promise<ReferralOutcomeReadStoreResult> => ({ ok: true, state: STATE as never }))),
    writeOutcome: options.writeOutcome === false
      ? undefined
      : (options.writeOutcome ?? vi.fn(async (): Promise<ReferralOutcomeWriteStoreResult> => ({ ok: true, result: WRITE_RESULT as never }))),
    recordEvent: vi.fn(async () => undefined),
  };
  const grant = "grant" in options ? options.grant : grantFor();
  const store = {
    findGrantByKeyHash: async () => grant,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: deps.recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const resolveIdentity = vi.fn(options.resolveIdentity ?? (async () => ({ account: { id: 7 } })));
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
    ...(deps.readOutcome ? { readOutcome: deps.readOutcome as unknown as SeekerAgentRouteDeps["readOutcome"] } : {}),
    ...(deps.writeOutcome ? { writeOutcome: deps.writeOutcome as unknown as SeekerAgentRouteDeps["writeOutcome"] } : {}),
    ...(options.outcomesEnabled ? { outcomesEnabled: options.outcomesEnabled } : {}),
    now: () => NOW.getTime(),
  });
  return { app, deps, resolveIdentity };
}

const getOutcomes = (app: express.Express, id: string | number = 31, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${id}/outcomes`).set("Authorization", `Bearer ${key}`);

const putOutcomes = (app: express.Express, id: string | number = 31, body: unknown = writeBody(), key = KEY) =>
  request(app).put(`/api/agent/v1/requests/${id}/outcomes`).set("Authorization", `Bearer ${key}`).send(body as object);

afterEach(() => resetAgentCallWindowsForTest());

describe("GET /api/agent/v1/requests/:requestId/outcomes (D-443, AGENT-ACT-outcomes)", () => {
  it("reads the grant owner's own outcome state through the person-owned store with referrerSessionFresh false", async () => {
    const { app, deps } = makeApp();
    const res = await getOutcomes(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(STATE);
    expect(deps.readOutcome).toHaveBeenCalledTimes(1);
    expect(deps.readOutcome).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: false });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.outcome", outcome: "success", detail: "request 31",
    }));
    // The audit detail never carries the partner's shared value.
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("offer");
  });

  it("needs no scope: a lookup-only grant reads the state", async () => {
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false, canDraft: false }) });
    const res = await getOutcomes(app, 31);
    expect(res.status).toBe(200);
    expect(deps.readOutcome).toHaveBeenCalledTimes(1);
  });

  it("answers 404 not_available when the outcomes switch is off, before identity or store work", async () => {
    const { app, deps, resolveIdentity } = makeApp({ outcomesEnabled: () => false });
    const res = await getOutcomes(app, 31);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_available" });
    expect(deps.readOutcome).not.toHaveBeenCalled();
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const { app, deps, resolveIdentity } = makeApp({ enabled: false });
    const res = await getOutcomes(app, 31);
    expect(res.status).toBe(404);
    expect(deps.readOutcome).not.toHaveBeenCalled();
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("refuses an invalid request id with 400 invalid_input before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await getOutcomes(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input" });
      expect(deps.readOutcome).not.toHaveBeenCalled();
    }
  });

  it("maps store errors to their closed codes and never flips referrerSessionFresh", async () => {
    const cases: Array<[ReferralOutcomeReadStoreResult, number, unknown]> = [
      [{ ok: false, error: "not_available" }, 404, { error: "not_available" }],
      [{ ok: false, error: "work_email_code_required" }, 403, { error: "work_email_code_required" }],
      [{ ok: false, error: "invalid_input" }, 400, { error: "invalid_input" }],
      [{ ok: false, error: "temporarily_unavailable" }, 503, { error: "temporarily_unavailable" }],
    ];
    for (const [result, status, body] of cases) {
      const readOutcome = vi.fn(async () => result);
      const { app, deps } = makeApp({ readOutcome });
      const res = await getOutcomes(app, 31);
      expect(res.status, result.ok ? "ok" : result.error).toBe(status);
      expect(res.body).toEqual(body);
      expect(readOutcome).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: false });
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
        action: "agent.outcome", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied",
      }));
    }
  });

  it("answers 503 temporarily_unavailable when the store throws or is unwired", async () => {
    const thrown = makeApp({ readOutcome: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await getOutcomes(thrown.app, 31);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable" });
    expect(thrown.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "failure", detail: "request 31" }));

    const unwired = makeApp({ readOutcome: false });
    expect((await getOutcomes(unwired.app, 31)).status).toBe(503);
  });

  it("refuses a missing or malformed key, revoked, expired and paused grants, and a call over the cap", async () => {
    const plain = makeApp();
    expect((await request(plain.app).get("/api/agent/v1/requests/31/outcomes")).status).toBe(401);
    expect((await getOutcomes(plain.app, 31, "nope")).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await getOutcomes(revoked.app, 31)).body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await getOutcomes(expired.app, 31)).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await getOutcomes(paused.app, 31)).body.error).toBe(AGENT_ERROR.paused);

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getOutcomes(capped.app, 31)).status).toBe(200);
    const over = await getOutcomes(capped.app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.deps.readOutcome).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("PUT /api/agent/v1/requests/:requestId/outcomes (D-443, AGENT-ACT-outcomes)", () => {
  it("writes a private report through the person-owned store and returns the store's result once", async () => {
    const { app, deps } = makeApp();
    const res = await putOutcomes(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(WRITE_RESULT);
    expect(deps.writeOutcome).toHaveBeenCalledTimes(1);
    expect(deps.writeOutcome).toHaveBeenCalledWith({
      requestId: 31, actorUserId: 7, input: writeBody(), referrerSessionFresh: false,
    });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.outcome", outcome: "success",
      detail: "request 31 interview revision 2 replayed false",
    }));
  });

  it("passes an operation replay through as 200 with the store's replayed flag and records it", async () => {
    const writeOutcome = vi.fn(async () => ({ ok: true, result: { report: REPORT, revision: 2, replayed: true } }));
    const { app, deps } = makeApp({ writeOutcome });
    const res = await putOutcomes(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ report: REPORT, revision: 2, replayed: true });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: "agent.outcome", outcome: "success", detail: "request 31 interview revision 2 replayed true",
    }));
  });

  it("answers 409 revision_conflict with the store's current revision", async () => {
    const writeOutcome = vi.fn(async () => ({ ok: false, error: "revision_conflict", revision: 4 }));
    const { app, deps } = makeApp({ writeOutcome });
    const res = await putOutcomes(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "revision_conflict", revision: 4 });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "denied" }));
  });

  it("refuses either sharing flag with 403 and never calls the store", async () => {
    for (const flag of [{ shareWithPartner: true }, { includeInCompanyCounts: true }, { shareWithPartner: true, includeInCompanyCounts: true }]) {
      const writeOutcome = vi.fn();
      const { app, deps } = makeApp({ writeOutcome });
      const res = await putOutcomes(app, 31, writeBody(flag));
      expect(res.status, JSON.stringify(flag)).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.outcomeSharing, code: "outcome_sharing"});
      expect(writeOutcome).not.toHaveBeenCalled();
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "denied" }));
    }
  });

  it("answers 400 invalid_input with no store call for a malformed body", async () => {
    const badBodies: unknown[] = [
      [], "not-an-object", {},
      writeBody({ operationId: "not-a-uuid" }),
      writeBody({ expectedRevision: -1 }),
      writeBody({ value: "promoted" }),
      writeBody({ extra: true }),
      writeBody({ value: "no_news", includeInCompanyCounts: true }),
      writeBody({ value: null, shareWithPartner: true }),
    ];
    for (const body of badBodies) {
      const { app, deps } = makeApp();
      const res = await putOutcomes(app, 31, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input" });
      expect(deps.writeOutcome).not.toHaveBeenCalled();
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "denied" }));
    }
  });

  it("refuses an invalid request id with 400 invalid_input before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await putOutcomes(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input" });
      expect(deps.writeOutcome).not.toHaveBeenCalled();
    }
  });

  it("requires the send scope and never calls the store without it", async () => {
    const writeOutcome = vi.fn();
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }), writeOutcome });
    const res = await putOutcomes(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.outcomeScope, code: "outcome_scope"});
    expect(writeOutcome).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "denied", detail: AGENT_ERROR.outcomeScope }));
  });

  it("maps each store error code to its closed status and body", async () => {
    const cases: Array<[ReferralOutcomeWriteStoreResult, number, unknown]> = [
      [{ ok: false, error: "not_available" }, 404, { error: "not_available" }],
      [{ ok: false, error: "not_referred" }, 409, { error: "not_referred" }],
      [{ ok: false, error: "operation_conflict" }, 409, { error: "operation_conflict" }],
      [{ ok: false, error: "work_email_code_required" }, 403, { error: "work_email_code_required" }],
      [{ ok: false, error: "invalid_input" }, 400, { error: "invalid_input" }],
      [{ ok: false, error: "temporarily_unavailable" }, 503, { error: "temporarily_unavailable" }],
    ];
    for (const [result, status, body] of cases) {
      const writeOutcome = vi.fn(async () => result);
      const { app, deps } = makeApp({ writeOutcome });
      const res = await putOutcomes(app, 31);
      expect(res.status, result.ok ? "ok" : result.error).toBe(status);
      expect(res.body).toEqual(body);
      expect(writeOutcome).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, input: writeBody(), referrerSessionFresh: false });
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
        action: "agent.outcome", outcome: result.error === "temporarily_unavailable" ? "failure" : "denied",
      }));
    }
  });

  it("answers 404 not_available when the outcomes switch is off and 404 while the agent switch is off, before identity or store work", async () => {
    const outcomesOff = makeApp({ outcomesEnabled: () => false });
    const first = await putOutcomes(outcomesOff.app, 31);
    expect(first.status).toBe(404);
    expect(first.body).toEqual({ error: "not_available" });
    expect(outcomesOff.deps.writeOutcome).not.toHaveBeenCalled();
    expect(outcomesOff.resolveIdentity).not.toHaveBeenCalled();

    const agentsOff = makeApp({ enabled: false });
    const second = await putOutcomes(agentsOff.app, 31);
    expect(second.status).toBe(404);
    expect(agentsOff.deps.writeOutcome).not.toHaveBeenCalled();
    expect(agentsOff.resolveIdentity).not.toHaveBeenCalled();
  });

  it("answers 503 temporarily_unavailable when the store throws or is unwired", async () => {
    const thrown = makeApp({ writeOutcome: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await putOutcomes(thrown.app, 31);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable" });
    expect(thrown.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.outcome", outcome: "failure" }));

    const unwired = makeApp({ writeOutcome: false });
    expect((await putOutcomes(unwired.app, 31)).status).toBe(503);
  });

  it("refuses a missing or malformed key, revoked, expired and paused grants, and a call over the cap", async () => {
    const plain = makeApp();
    expect((await request(plain.app).put("/api/agent/v1/requests/31/outcomes").send(writeBody())).status).toBe(401);
    expect((await putOutcomes(plain.app, 31, writeBody(), "nope")).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await putOutcomes(revoked.app, 31)).status).toBe(401);
    expect(revoked.deps.writeOutcome).not.toHaveBeenCalled();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await putOutcomes(expired.app, 31)).status).toBe(401);
    expect(expired.deps.writeOutcome).not.toHaveBeenCalled();
    const paused = makeApp({ paused: true });
    expect((await putOutcomes(paused.app, 31)).status).toBe(403);
    expect(paused.deps.writeOutcome).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await putOutcomes(capped.app, 31)).status).toBe(200);
    const over = await putOutcomes(capped.app, 31);
    expect(over.status).toBe(429);
    expect(capped.deps.writeOutcome).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});
