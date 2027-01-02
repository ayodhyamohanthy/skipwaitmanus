// AGENT-ACT-referrer-step-back (D-443, D-2700000): an agent holding a live `send`
// grant steps back from the grant owner's own accepted referral request through
// the same person-owned transaction the referrer's own Step back uses.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerStepBackResultSchema } from "../shared/seekerAgents";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-11-24T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  stepBackRequest?: ReturnType<typeof vi.fn> | false;
  referredDeadlineEnabled?: () => boolean;
} = {}) {
  const recordEvent = vi.fn(async () => undefined);
  const stepBackRequest = options.stepBackRequest === false
    ? undefined
    : (options.stepBackRequest ?? vi.fn(async () => ({ lapsed: true, reason: "stepped_back" })));
  const grant = "grant" in options ? options.grant : grantFor();
  const store = {
    findGrantByKeyHash: vi.fn(async () => grant),
    touchLastUsed: vi.fn(async () => undefined),
    isPaused: vi.fn(async () => options.paused ?? false),
    recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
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
    listRequests: async () => [] as never,
    notifySendRequest: async () => undefined,
    ...(stepBackRequest ? { stepBackRequest: stepBackRequest as unknown as SeekerAgentRouteDeps["stepBackRequest"] } : {}),
    ...(options.referredDeadlineEnabled ? { referredDeadlineEnabled: options.referredDeadlineEnabled } : {}),
    getBlockedRequestIds: vi.fn(async () => new Set<number>()) as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedRequestIds"]>,
    now: () => NOW.getTime(),
  });
  return { app, recordEvent, stepBackRequest, store };
}

type RequiredDepName = { [K in keyof PrivateReferralRouteDeps]-?: undefined extends PrivateReferralRouteDeps[K] ? never : K }[keyof PrivateReferralRouteDeps];
const unusedDep = (name: RequiredDepName) => (): never => { throw new Error(`seeker agent step-back test: the route reached ${name}, which this test does not provide`); };

/** The person's own step-back route, wired only far enough to check its signed-out answer is unchanged. */
function personStepBackApp() {
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, {
    referredDeadlineEnabled: true,
    dataUrlToBuffer: unusedDep("dataUrlToBuffer"), sanitizeDocumentName: unusedDep("sanitizeDocumentName"), storagePut: unusedDep("storagePut"),
    createReferralAttachment: unusedDep("createReferralAttachment"), saveVerifiedWorkEmail: unusedDep("saveVerifiedWorkEmail"),
    createCompanyReferralRequest: unusedDep("createCompanyReferralRequest"), listCompanyReferralInbox: unusedDep("listCompanyReferralInbox"),
    listPublicCompanyOpportunities: unusedDep("listPublicCompanyOpportunities"), publishCompanyOpportunity: unusedDep("publishCompanyOpportunity"),
    resolveIdentity: async () => undefined,
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveCompanyIdentities: async () => new Map(),
    recordActivity: async () => undefined,
    storageGetSignedUrl: async key => `https://signed.example/${key}`,
    getAccessibleReferralAttachment: unusedDep("getAccessibleReferralAttachment"), claimCompanyReferralRequest: unusedDep("claimCompanyReferralRequest"),
    getClaimedCompanyReferralDetail: unusedDep("getClaimedCompanyReferralDetail"), oneClickReviewReferralRequest: unusedDep("oneClickReviewReferralRequest"),
    reviewReferralRequest: unusedDep("reviewReferralRequest"), lapseReferredTx: unusedDep("lapseReferredTx"),
    extendReferredDeadlineTx: unusedDep("extendReferredDeadlineTx"), stepBackFromReferral: unusedDep("stepBackFromReferral"), confirmReferredBySeeker: unusedDep("confirmReferredBySeeker"),
  });
  return app;
}

afterEach(() => resetAgentCallWindowsForTest());

describe("POST /api/agent/v1/requests/:requestId/step-back (D-443, D-2700000)", () => {
  const post = (app: express.Express, id: string | number = 31, key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/step-back`).set("Authorization", `Bearer ${key}`);

  it("steps back the grant owner's own accepted request through the person-owned service and records one audit event", async () => {
    const { app, recordEvent, stepBackRequest } = makeApp();
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ steppedBack: true, reason: "stepped_back" });
    expect(agentReferrerStepBackResultSchema.parse(res.body)).toEqual({ steppedBack: true, reason: "stepped_back" });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(stepBackRequest).toHaveBeenCalledTimes(1);
    expect(stepBackRequest).toHaveBeenCalledWith(7, 31);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.referrer_step_back", outcome: "success", detail: "request 31 steppedBack=true reason=stepped_back",
    }));
  });

  it("answers 200 { steppedBack: false, reason: null } for an already-reopened or non-accepted request, with no transition", async () => {
    const stepBackRequest = vi.fn(async () => ({ lapsed: false }));
    const { app, recordEvent } = makeApp({ stepBackRequest });
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ steppedBack: false, reason: null });
    expect(stepBackRequest).toHaveBeenCalledWith(7, 31);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "success", detail: "request 31 steppedBack=false reason=null" }));
  });

  it("always calls the service on the grant owner and the request id, ignoring ?userId= and body ids", async () => {
    const { app, stepBackRequest } = makeApp();
    const res = await request(app).post("/api/agent/v1/requests/31/step-back?userId=99").set("Authorization", `Bearer ${KEY}`).send({ userId: 99, jobSeekerId: 99 });
    expect(res.status).toBe(200);
    expect(stepBackRequest).toHaveBeenCalledWith(7, 31);
  });

  it("answers 404 with the service's message for another account's request", async () => {
    const stepBackRequest = vi.fn(async () => { throw new Error("Referral Request not in your account"); });
    const { app, recordEvent } = makeApp({ stepBackRequest });
    const res = await post(app, 99);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Referral Request not in your account", code: "request_not_found"});
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "denied", detail: "request 99" }));
  });

  it("answers 409 with the service's own message and currentState on a state conflict", async () => {
    const conflict = Object.assign(new Error("This referral request is not in an accepted state"), { currentState: { status: "pending", revision: 2 } });
    const { app, recordEvent } = makeApp({ stepBackRequest: vi.fn(async () => { throw conflict; }) });
    const res = await post(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This referral request is not in an accepted state", code: "referrer_step_back_conflict", currentState: { status: "pending", revision: 2 } });
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "denied", detail: "request 31" }));
  });

  it("answers 403 without the send scope and never calls the service", async () => {
    const { app, recordEvent, stepBackRequest } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerStepBackScope, code: "referrer_step_back_scope"});
    expect(stepBackRequest).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "denied", detail: AGENT_ERROR.referrerStepBackScope }));
  });

  it("works for a send-only grant", async () => {
    const { app, stepBackRequest } = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: true }) });
    expect((await post(app, 31)).status).toBe(200);
    expect(stepBackRequest).toHaveBeenCalledWith(7, 31);
  });

  it("refuses an invalid or zero request id with 400 Invalid referral reference before calling the service", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, stepBackRequest } = makeApp();
      const res = await post(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
      expect(stepBackRequest).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off", async () => {
    const { app, stepBackRequest } = makeApp({ enabled: false });
    const res = await post(app, 31);
    expect(res.status).toBe(404);
    expect(stepBackRequest).not.toHaveBeenCalled();
  });

  it("answers the person's own not_available_yet refusal while REFERRED_DEADLINE_ENABLED is off", async () => {
    const { app, recordEvent, stepBackRequest } = makeApp({ referredDeadlineEnabled: () => false });
    const res = await post(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    expect(stepBackRequest).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "denied", detail: "request 31" }));
  });

  it("refuses a missing or malformed key without calling the service", async () => {
    const { app, stepBackRequest } = makeApp();
    expect((await request(app).post("/api/agent/v1/requests/31/step-back")).status).toBe(401);
    expect((await post(app, 31, "nope")).status).toBe(401);
    expect(stepBackRequest).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants exactly as the other agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await post(revoked.app, 31);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.stepBackRequest).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    expect(expired.stepBackRequest).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await post(paused.app, 31);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.stepBackRequest).not.toHaveBeenCalled();
  });

  it("refuses a call over the per-grant cap with 429 and never reaches the service", async () => {
    resetAgentCallWindowsForTest();
    const { app, stepBackRequest } = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(app, 31)).status).toBe(200);
    const over = await post(app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(stepBackRequest).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("applies the 60-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    resetAgentCallWindowsForTest();
    const { app, store, stepBackRequest } = makeApp();
    let nextId = 100;
    (store.findGrantByKeyHash as ReturnType<typeof vi.fn>).mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await post(app, 31)).status).toBe(200);
    const over = await post(app, 31);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(stepBackRequest).toHaveBeenCalledTimes(60);
  });

  it("answers 503 with a plain error and records a failure when the service is unavailable or unwired", async () => {
    const down = makeApp({ stepBackRequest: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(down.app, 31);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerStepBackUnavailable, code: "referrer_step_back_unavailable"});
    expect(down.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.referrer_step_back", outcome: "failure", detail: "request 31" }));

    const thrown = makeApp({ stepBackRequest: vi.fn(async () => { throw new Error("tx.select is not a function"); }) });
    const thrownRes = await post(thrown.app, 31);
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.body).toEqual({ error: AGENT_ERROR.referrerStepBackUnavailable, code: "referrer_step_back_unavailable"});

    const unwired = makeApp({ stepBackRequest: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
  });

  it("records only the request id and the steppedBack/reason values in the audit detail", async () => {
    const { app, recordEvent } = makeApp();
    await post(app, 31);
    expect(recordEvent.mock.calls.map(call => call[0].detail)).toEqual(["request 31 steppedBack=true reason=stepped_back"]);
    expect(JSON.stringify(recordEvent.mock.calls)).not.toMatch(/wipro|priya|sharma|email|senior/i);
  });

  it("keeps the person route's signed-out 401 unchanged", async () => {
    const res = await request(personStepBackApp()).post("/api/company-referrals/1/step-back").send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Sign in to step back from this referral" });
  });
});
