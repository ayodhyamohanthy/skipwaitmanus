// D-178.read (D-290 R9 parity, D-019(e)): an agent reads the seeker's own
// referral requests over REST, with the fields the seeker's /requests page
// shows, and never a referrer's id, name or title. Another account's request is
// never listed: the route reads the token owner's rows, never a client-supplied
// user id.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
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

/** The source row carries referrer identity, exactly as listJobSeekerCompanyReferrals returns it. */
const sourceRow = (overrides: Record<string, unknown> = {}) => ({
  id: 31,
  title: "Senior Designer",
  targetRoleUrl: "https://jobs.wipro.com/role/123",
  companyDomain: "wipro.com",
  compensation: "₹18–24 LPA",
  status: "pending",
  referrerId: 88,
  referrerName: "Priya Sharma",
  referrerTitle: "Design Lead",
  referrerMessage: null,
  waitingForCoverage: false,
  coverageVisibleAt: null,
  coverageHeldAt: null,
  queueStatus: "available_for_review",
  unreadMessageCount: 2,
  attachmentCount: 1,
  createdAt: new Date("2026-11-20T10:00:00Z"),
  updatedAt: new Date("2026-11-21T10:00:00Z"),
  ...overrides,
});

type Deps = {
  listRequests: ReturnType<typeof vi.fn>;
  recordEvent: ReturnType<typeof vi.fn>;
  withdrawRequest: ReturnType<typeof vi.fn> | undefined;
  recordProgress: ReturnType<typeof vi.fn> | undefined;
  getBlockedRequestIds: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  rows?: Array<Record<string, unknown>>;
  paused?: boolean;
  withdrawRequest?: ReturnType<typeof vi.fn> | false;
  recordProgress?: ReturnType<typeof vi.fn> | false;
  blockedIds?: number[];
  blockCheckError?: boolean;
} = {}) {
  const deps: Deps = {
    listRequests: vi.fn(async () => options.rows ?? [sourceRow()]),
    recordEvent: vi.fn(async () => undefined),
    withdrawRequest: options.withdrawRequest === false
      ? undefined
      : (options.withdrawRequest ?? vi.fn(async () => ({ withdrawn: true, creditRefunded: true, requestId: 31, status: "withdrawn" }))),
    recordProgress: options.recordProgress === false
      ? undefined
      : (options.recordProgress ?? vi.fn(async () => ({ status: "interview", revision: 3, replayed: false, changed: true, jobSeekerId: 7, companyDomain: "wipro.com", roleTitle: "Senior Designer" }))),
    getBlockedRequestIds: vi.fn(async () => {
      if (options.blockCheckError) throw new Error("Block checks are temporarily unavailable");
      return new Set(options.blockedIds ?? []);
    }),
  };
  const grant = "grant" in options ? options.grant : grantFor();
  const store = {
    findGrantByKeyHash: async () => grant,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: deps.recordEvent,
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
    listRequests: deps.listRequests as unknown as SeekerAgentRouteDeps["listRequests"],
    notifySendRequest: async () => undefined,
    ...(deps.withdrawRequest ? { withdrawRequest: deps.withdrawRequest as unknown as SeekerAgentRouteDeps["withdrawRequest"] } : {}),
    ...(deps.recordProgress ? { recordProgress: deps.recordProgress as unknown as SeekerAgentRouteDeps["recordProgress"] } : {}),
    getBlockedRequestIds: deps.getBlockedRequestIds as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedRequestIds"]>,
    now: () => NOW.getTime(),
  });
  return { app, deps };
}

afterEach(() => resetAgentCallWindowsForTest());

describe("GET /api/agent/v1/requests (D-178.read)", () => {
  it("answers 404 while the agent switch is off", async () => {
    const { app, deps } = makeApp({ enabled: false });
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(404);
    expect(deps.listRequests).not.toHaveBeenCalled();
  });

  it("refuses a missing or malformed key without reading any request", async () => {
    const { app, deps } = makeApp();
    expect((await request(app).get("/api/agent/v1/requests")).status).toBe(401);
    expect((await request(app).get("/api/agent/v1/requests").set("Authorization", "Bearer nope")).status).toBe(401);
    expect(deps.listRequests).not.toHaveBeenCalled();
  });

  it("lists the token owner's own requests with the /requests page fields", async () => {
    const { app, deps } = makeApp();
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(deps.listRequests).toHaveBeenCalledWith(7);
    expect(res.body.requests).toHaveLength(1);
    expect(res.body.requests[0]).toEqual({
      id: 31,
      title: "Senior Designer",
      targetRoleUrl: "https://jobs.wipro.com/role/123",
      companyDomain: "wipro.com",
      compensation: "₹18–24 LPA",
      status: "pending",
      queueStatus: "available_for_review",
      waitingForCoverage: false,
      referrerMessage: null,
      unreadMessageCount: 2,
      attachmentCount: 1,
      createdAt: "2026-11-20T10:00:00.000Z",
      updatedAt: "2026-11-21T10:00:00.000Z",
    });
  });

  it("never returns a referrer's id, name or title, before or after acceptance", async () => {
    for (const status of ["pending", "approved", "intro_made", "declined", "closed"]) {
      const { app } = makeApp({ rows: [sourceRow({ status })] });
      const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(200);
      const body = JSON.stringify(res.body);
      expect(body).not.toContain("referrerId");
      expect(body).not.toContain("referrerName");
      expect(body).not.toContain("referrerTitle");
      expect(body).not.toContain("Priya Sharma");
      expect(body).not.toContain("Design Lead");
      expect(body).not.toContain("88");
    }
  });

  it("reads only the token owner's rows, never a client-supplied user id", async () => {
    const { app, deps } = makeApp();
    const res = await request(app).get("/api/agent/v1/requests?userId=999").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(deps.listRequests).toHaveBeenCalledTimes(1);
    expect(deps.listRequests).toHaveBeenCalledWith(7);
  });

  it("answers 503 with plain words when the request list cannot be read", async () => {
    const { app, deps } = makeApp();
    deps.listRequests.mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/unavailable right now/);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.requests", outcome: "failure" }));
  });

  it("refuses a revoked or expired grant before reading any request", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await request(revoked.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`)).status).toBe(401);
    expect(revoked.deps.listRequests).not.toHaveBeenCalled();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await request(expired.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`)).status).toBe(401);
    expect(expired.deps.listRequests).not.toHaveBeenCalled();
  });

  it("refuses an account that is not on the allow-list", async () => {
    const { app, deps } = makeApp({ grant: grantFor({ userId: 8 }) });
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(404);
    expect(deps.listRequests).not.toHaveBeenCalled();
  });
});

describe("POST /api/agent/v1/requests/:requestId/withdraw (D-443, D-620)", () => {
  const post = (app: express.Express, id: string | number = 31, key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/withdraw`).set("Authorization", `Bearer ${key}`);

  it("withdraws the grant owner's own request through the person-owned store function and records one audit event", async () => {
    const { app, deps } = makeApp();
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requestId: 31, status: "withdrawn" });
    expect(deps.withdrawRequest).toHaveBeenCalledTimes(1);
    expect(deps.withdrawRequest).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.withdraw", outcome: "success", detail: "request 31",
    }));
  });

  it("answers 200 on an already-withdrawn retry (creditRefunded false) and never asks for a second refund", async () => {
    const withdrawRequest = vi.fn(async () => ({ withdrawn: true, creditRefunded: false, requestId: 31, status: "withdrawn", creditSummary: { balance: 4 } }));
    const { app, deps } = makeApp({ withdrawRequest });
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requestId: 31, status: "withdrawn" });
    expect(withdrawRequest).toHaveBeenCalledTimes(1);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "success" }));
  });

  it("answers 404 for a request that is not in the grant owner's account", async () => {
    const withdrawRequest = vi.fn(async () => { throw new Error("This referral request is not in your account"); });
    const { app, deps } = makeApp({ withdrawRequest });
    const res = await post(app, 99);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This referral request is not in your account" });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "denied", detail: "request 99" }));
  });

  it("answers 409 with the store's own message when a verified employee claimed it or it has closed", async () => {
    const claimed = vi.fn(async () => { throw new Error("This request was already claimed by a verified employee and can no longer be withdrawn"); });
    const first = await post(makeApp({ withdrawRequest: claimed }).app, 31);
    expect(first.status).toBe(409);
    expect(first.body).toEqual({ error: "This request was already claimed by a verified employee and can no longer be withdrawn" });

    const closed = vi.fn(async () => { throw new Error("This ask has already closed, so it can no longer be withdrawn"); });
    const { app, deps } = makeApp({ withdrawRequest: closed });
    const second = await post(app, 31);
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("This ask has already closed, so it can no longer be withdrawn");
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "denied" }));
  });

  it("answers 409 with currentState when the store's conflict carries it", async () => {
    const conflict = Object.assign(new Error("This request conflicts with the current state"), { currentState: { status: "claimed", revision: 2 } });
    const { app } = makeApp({ withdrawRequest: vi.fn(async () => { throw conflict; }) });
    const res = await post(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This request conflicts with the current state", currentState: { status: "claimed", revision: 2 } });
  });

  it("answers 403 without the send scope and never touches the store", async () => {
    const withdrawRequest = vi.fn(async () => ({ withdrawn: true, creditRefunded: false, requestId: 31, status: "withdrawn" }));
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }), withdrawRequest });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.withdrawScope });
    expect(withdrawRequest).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "denied" }));
  });

  it("refuses an invalid request id with 400 before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await post(app, id);
      expect(res.status, id).toBe(400);
      expect(deps.withdrawRequest).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off", async () => {
    const { app, deps } = makeApp({ enabled: false });
    const res = await post(app, 31);
    expect(res.status).toBe(404);
    expect(deps.withdrawRequest).not.toHaveBeenCalled();
  });

  it("refuses a missing or malformed key without calling the store", async () => {
    const { app, deps } = makeApp();
    expect((await request(app).post("/api/agent/v1/requests/31/withdraw")).status).toBe(401);
    expect((await post(app, 31, "nope")).status).toBe(401);
    expect(deps.withdrawRequest).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants exactly as the other agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await post(revoked.app, 31);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.deps.withdrawRequest).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    expect(expired.deps.withdrawRequest).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await post(paused.app, 31);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.deps.withdrawRequest).not.toHaveBeenCalled();
  });

  it("refuses a call over the per-grant cap with 429 and never reaches the store", async () => {
    resetAgentCallWindowsForTest();
    const { app, deps } = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(app, 31)).status).toBe(200);
    const over = await post(app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(deps.withdrawRequest).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 with a plain error and records a failure when the store is unavailable or unwired", async () => {
    const down = makeApp({ withdrawRequest: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(down.app, 31);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/unavailable right now/i);
    expect(down.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "failure", detail: "request 31" }));

    const unwired = makeApp({ withdrawRequest: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
  });

  it("records only the request id in the audit detail and never a referrer or personal field", async () => {
    const { app, deps } = makeApp();
    await post(app, 31);
    expect(deps.recordEvent.mock.calls.map(call => call[0].detail)).toEqual(["request 31"]);
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toMatch(/Priya|Sharma|wipro|email/i);
  });
});

describe("POST /api/agent/v1/requests/:requestId/progress (D-443, D-635)", () => {
  const post = (app: express.Express, id: string | number = 31, body: Record<string, unknown> = { status: "interview" }, key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/progress`).set("Authorization", `Bearer ${key}`).send(body);

  it("records a later milestone on the grant owner's own request through the person-owned function", async () => {
    const { app, deps } = makeApp();
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(deps.recordProgress).toHaveBeenCalledTimes(1);
    expect(deps.recordProgress).toHaveBeenCalledWith(7, { requestId: 31, status: "interview", referenceId: null });
    // The strict view keeps only the progress fields; internal ids/company/role are stripped.
    expect(res.body).toEqual({ progress: { status: "interview", revision: 3, replayed: false, changed: true } });
    expect(JSON.stringify(res.body)).not.toMatch(/jobSeekerId|companyDomain|roleTitle|wipro|Senior Designer/i);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.progress", outcome: "success", detail: "request 31 interview",
    }));
  });

  it("passes a reference id only with intro_made", async () => {
    const { app, deps } = makeApp({ recordProgress: vi.fn(async () => ({ status: "intro_made", revision: 2, replayed: false, changed: true, jobSeekerId: 7, companyDomain: "wipro.com", roleTitle: "Senior Designer" })) });
    const res = await post(app, 31, { status: "intro_made", referenceId: "  REF-42  " });
    expect(res.status).toBe(200);
    expect(deps.recordProgress).toHaveBeenCalledWith(7, { requestId: 31, status: "intro_made", referenceId: "REF-42" });
    expect(deps.recordEvent.mock.calls.map(call => call[0].detail)).toEqual(["request 31 intro_made"]);
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("REF-42");
  });

  it("answers a replay as replayed true, changed false", async () => {
    const { app, deps } = makeApp({ recordProgress: vi.fn(async () => ({ status: "interview", revision: 3, replayed: true, changed: false })) });
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ progress: { status: "interview", revision: 3, replayed: true, changed: false } });
    expect(deps.recordProgress).toHaveBeenCalledTimes(1);
  });

  it("answers 409 with the store's currentState for an earlier or same milestone", async () => {
    const conflict = Object.assign(new Error("Choose a later real progress milestone"), { currentState: { status: "interview", revision: 2 } });
    const { app, deps } = makeApp({ recordProgress: vi.fn(async () => { throw conflict; }) });
    const res = await post(app, 31, { status: "offer" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Choose a later real progress milestone", currentState: { status: "interview", revision: 2 } });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.progress", outcome: "denied" }));
  });

  it("refuses invalid status, a non-integer request id or a reference id on a non-intro_made milestone with 400", async () => {
    const { app, deps } = makeApp();
    for (const body of [{ status: "hired" }, {}, { status: "interview", referenceId: "REF-1" }, { status: "offer", referenceId: "REF-1" }]) {
      const res = await post(app, 31, body);
      expect(res.status).toBe(400);
      expect([ "Choose a real referral progress milestone", "Use up to 40 letters, numbers, spaces or . _ / # - for the reference ID" ]).toContain(res.body.error);
    }
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      expect((await post(app, id)).status, id).toBe(400);
    }
    expect(deps.recordProgress).not.toHaveBeenCalled();
  });

  it("answers the store's refusal for an unaccepted or foreign request with 403", async () => {
    const unaccepted = makeApp({ recordProgress: vi.fn(async () => { throw new Error("Conversation is only available after the referral is accepted"); }) });
    const first = await post(unaccepted.app, 31);
    expect(first.status).toBe(403);
    expect(first.body.error).toBe("Conversation is only available after the referral is accepted");
    expect(unaccepted.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.progress", outcome: "denied" }));

    const foreign = makeApp({ recordProgress: vi.fn(async () => { throw new Error("This conversation is not available to you"); }) });
    const second = await post(foreign.app, 31);
    expect(second.status).toBe(403);
    expect(second.body.error).toBe("This conversation is not available to you");
  });

  it("requires the send scope and never calls the store without it", async () => {
    const recordProgress = vi.fn();
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }), recordProgress });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe(AGENT_ERROR.progressScope);
    expect(recordProgress).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.progress", outcome: "denied" }));
  });

  it("refuses a blocked pair with the neutral 404 and a block-check failure with 503, never calling the store", async () => {
    const blocked = makeApp({ blockedIds: [31] });
    const res = await post(blocked.app, 31);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This private request is not available" });
    expect(blocked.deps.recordProgress).not.toHaveBeenCalled();
    expect(blocked.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.progress", outcome: "denied" }));

    const unavailable = makeApp({ blockCheckError: true });
    const down = await post(unavailable.app, 31);
    expect(down.status).toBe(503);
    expect(unavailable.deps.recordProgress).not.toHaveBeenCalled();
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const { app, deps } = makeApp({ enabled: false });
    const res = await post(app, 31);
    expect(res.status).toBe(404);
    expect(deps.recordProgress).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants and a call over the per-grant cap", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await post(revoked.app, 31)).status).toBe(401);
    expect(revoked.deps.recordProgress).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    expect(expired.deps.recordProgress).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    expect((await post(paused.app, 31)).status).toBe(403);
    expect(paused.deps.recordProgress).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(capped.app, 31)).status).toBe(200);
    const over = await post(capped.app, 31);
    expect(over.status).toBe(429);
    expect(capped.deps.recordProgress).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 when the store is unavailable or unwired and records a failure", async () => {
    const down = makeApp({ recordProgress: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(down.app, 31);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/unavailable right now/i);
    expect(down.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.progress", outcome: "failure", detail: "request 31 interview" }));

    const unwired = makeApp({ recordProgress: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
  });
});
