// D-178.read (D-290 R9 parity, D-019(e)): an agent reads the seeker's own
// referral requests over REST, with the fields the seeker's /requests page
// shows, and never a referrer's id, name or title. Another account's request is
// never listed: the route reads the token owner's rows, never a client-supplied
// user id.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { PRE_ACCEPT_QUESTION_ERRORS } from "../shared/preAcceptQuestion";
import { AskReconfirmError } from "./db";
import * as db from "./db";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { SeekerSetupResumeError } from "./seekerSetup";
import { PlanLimitError } from "./planGates";
import { RequestShareStoreError } from "./requestShareStore";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

// AGENT-ACT-coverage-invite: the deps-level projection test drives listRequests without a database;
// the shared review-state layer is a pass-through here so the test sees exactly the projected row.
vi.mock("./agentRequestReviewState", async importOriginal => {
  const actual = await importOriginal<typeof import("./agentRequestReviewState")>();
  return {
    ...actual,
    applyAgentRequestReviewState: async ({ rows }: { rows: Array<Record<string, unknown>> }) => rows.map(row => ({ ...row, reviewState: null })),
  };
});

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
  awaitingReconfirm: false,
  unreadMessageCount: 2,
  attachmentCount: 1,
  createdAt: new Date("2026-11-20T10:00:00Z"),
  updatedAt: new Date("2026-11-21T10:00:00Z"),
  ...overrides,
});

const QUESTION_ID = "11111111-1111-4111-8111-111111111111";
const REPLY_KEY = "22222222-2222-4222-8222-222222222222";
const ASKED_AT = "2026-11-23T10:00:00.000Z";
const REPLY_DEADLINE_AT = "2026-11-24T10:00:00.000Z";
const REPLIED_AT = "2026-11-23T11:00:00.000Z";
const awaitingExchange = (overrides: Record<string, unknown> = {}) => ({
  state: "awaiting_reply", questionId: QUESTION_ID, question: "Are you open to relocating to Pune?", askedAt: ASKED_AT, replyDeadlineAt: REPLY_DEADLINE_AT, ...overrides,
});
const answeredExchange = (overrides: Record<string, unknown> = {}) => ({
  ...awaitingExchange(), state: "answered", reply: "Yes, I can relocate in March.", repliedAt: REPLIED_AT, ...overrides,
});
const replyBody = (overrides: Record<string, unknown> = {}) => ({ questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Yes, I can relocate in March.", ...overrides });

const SHARE_OPERATION = "33333333-3333-4333-8333-333333333333";
const SHARE_DIGEST = "a".repeat(64);
const SHARE_URL = `https://skipwait.me/request-share/${"A".repeat(43)}`;
const SHARE_EXPIRES = "2026-12-01T09:00:00.000Z";
const SHARE_TEXT = "Anyone at Wipro who can refer me for Senior Designer? I'm on SkipWait.";
const sharePreviewFixture = { companyName: "Wipro", roleTitle: "Senior Designer", text: SHARE_TEXT, publicationDigest: SHARE_DIGEST };
const shareCreatedFixture = { state: "created", companyName: "Wipro", roleTitle: "Senior Designer", text: SHARE_TEXT, url: SHARE_URL, expiresAt: SHARE_EXPIRES };
const shareMetadataFixture = { state: "none", expiresAt: null, canCreate: true };

type Deps = {
  listRequests: ReturnType<typeof vi.fn>;
  recordEvent: ReturnType<typeof vi.fn>;
  withdrawRequest: ReturnType<typeof vi.fn> | undefined;
  reconfirmRequest: ReturnType<typeof vi.fn> | undefined;
  confirmReferredRequest: ReturnType<typeof vi.fn> | undefined;
  readClarification: ReturnType<typeof vi.fn> | undefined;
  replyClarification: ReturnType<typeof vi.fn> | undefined;
  clarificationAccess: ReturnType<typeof vi.fn> | undefined;
  recordProgress: ReturnType<typeof vi.fn> | undefined;
  getBlockedRequestIds: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  rows?: Array<Record<string, unknown>>;
  paused?: boolean;
  withdrawRequest?: ReturnType<typeof vi.fn> | false;
  reconfirmRequest?: ReturnType<typeof vi.fn> | false;
  confirmReferredRequest?: ReturnType<typeof vi.fn> | false;
  referredDeadlineEnabled?: () => boolean;
  readClarification?: ReturnType<typeof vi.fn> | false;
  replyClarification?: ReturnType<typeof vi.fn> | false;
  clarificationAccess?: ReturnType<typeof vi.fn> | false;
  clarificationEnabled?: () => boolean;
  recordProgress?: ReturnType<typeof vi.fn> | false;
  blockedIds?: number[];
  blockCheckError?: boolean;
  sharingEnabled?: boolean;
  shareLinks?: {
    enabled?: () => boolean;
    preview?: ReturnType<typeof vi.fn>;
    metadata?: ReturnType<typeof vi.fn>;
    create?: ReturnType<typeof vi.fn>;
    revoke?: ReturnType<typeof vi.fn>;
  } | false;
  shareCards?: {
    getOrCreate?: ReturnType<typeof vi.fn>;
    state?: ReturnType<typeof vi.fn>;
    revoke?: ReturnType<typeof vi.fn>;
  } | false;
} = {}) {
  const deps: Deps = {
    listRequests: vi.fn(async () => options.rows ?? [sourceRow()]),
    recordEvent: vi.fn(async () => undefined),
    withdrawRequest: options.withdrawRequest === false
      ? undefined
      : (options.withdrawRequest ?? vi.fn(async () => ({ withdrawn: true, creditRefunded: true, requestId: 31, status: "withdrawn" }))),
    reconfirmRequest: options.reconfirmRequest === false
      ? undefined
      : (options.reconfirmRequest ?? vi.fn(async (_userId: number, requestId: number) => ({ requestId, confirmed: true }))),
    confirmReferredRequest: options.confirmReferredRequest === false
      ? undefined
      : (options.confirmReferredRequest ?? vi.fn(async () => ({ confirmed: true }))),
    readClarification: options.readClarification === false
      ? undefined
      : (options.readClarification ?? vi.fn(async () => ({ ok: true, state: { state: "unavailable" } }))),
    replyClarification: options.replyClarification === false
      ? undefined
      : (options.replyClarification ?? vi.fn(async () => ({ ok: true, result: { replayed: false, clarification: answeredExchange() } }))),
    clarificationAccess: options.clarificationAccess === false
      ? undefined
      : (options.clarificationAccess ?? vi.fn(async () => ({ workEmailDomain: "wipro.com", reverifyRequired: false }))),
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
    findGrantByKeyHash: vi.fn(async () => grant),
    touchLastUsed: vi.fn(async () => undefined),
    isPaused: vi.fn(async () => options.paused ?? false),
    recordEvent: deps.recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const shareLinks = options.shareLinks === false ? undefined : {
    enabled: () => (options.shareLinks && options.shareLinks.enabled ? options.shareLinks.enabled() : options.sharingEnabled ?? true),
    preview: (options.shareLinks && options.shareLinks.preview) || vi.fn(async () => sharePreviewFixture),
    metadata: (options.shareLinks && options.shareLinks.metadata) || vi.fn(async () => shareMetadataFixture),
    create: (options.shareLinks && options.shareLinks.create) || vi.fn(async () => shareCreatedFixture),
    revoke: (options.shareLinks && options.shareLinks.revoke) || vi.fn(async () => ({ revoked: true })),
  };
  let cardToken: string | null = null;
  let cardActive = false;
  let cardVersion = 0;
  const nextCardToken = () => { cardVersion += 1; return "b".repeat(30) + String(cardVersion).padStart(2, "0"); };
  const shareCards = options.shareCards === false ? undefined : {
    getOrCreate: (options.shareCards && options.shareCards.getOrCreate) || vi.fn(async () => {
      if (cardActive && cardToken) return { shareToken: cardToken, companyDomain: "wipro.com", status: "accepted", isActive: true, created: false };
      cardToken = nextCardToken(); cardActive = true;
      return { shareToken: cardToken, companyDomain: "wipro.com", status: "accepted", isActive: true, created: true };
    }),
    state: (options.shareCards && options.shareCards.state) || vi.fn(async () => (cardActive && cardToken ? { active: true, shareToken: cardToken } : { active: false, shareToken: null })),
    revoke: (options.shareCards && options.shareCards.revoke) || vi.fn(async () => { const revoked = cardActive; cardActive = false; return { revoked }; }),
  };
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    ...(shareLinks ? { shareLinks: shareLinks as unknown as SeekerAgentRouteDeps["shareLinks"] } : {}),
    ...(shareCards ? { shareCards: shareCards as unknown as SeekerAgentRouteDeps["shareCards"] } : {}),
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: deps.listRequests as unknown as SeekerAgentRouteDeps["listRequests"],
    notifySendRequest: async () => undefined,
    ...(deps.withdrawRequest ? { withdrawRequest: deps.withdrawRequest as unknown as SeekerAgentRouteDeps["withdrawRequest"] } : {}),
    ...(deps.reconfirmRequest ? { reconfirmRequest: deps.reconfirmRequest as unknown as SeekerAgentRouteDeps["reconfirmRequest"] } : {}),
    ...(deps.confirmReferredRequest ? { confirmReferredRequest: deps.confirmReferredRequest as unknown as SeekerAgentRouteDeps["confirmReferredRequest"] } : {}),
    ...(options.referredDeadlineEnabled ? { referredDeadlineEnabled: options.referredDeadlineEnabled } : {}),
    ...(deps.readClarification ? { readClarification: deps.readClarification as unknown as SeekerAgentRouteDeps["readClarification"] } : {}),
    ...(deps.replyClarification ? { replyClarification: deps.replyClarification as unknown as SeekerAgentRouteDeps["replyClarification"] } : {}),
    ...(deps.clarificationAccess ? { clarificationAccess: deps.clarificationAccess as unknown as SeekerAgentRouteDeps["clarificationAccess"] } : {}),
    ...(options.clarificationEnabled ? { clarificationEnabled: options.clarificationEnabled } : {}),
    ...(deps.recordProgress ? { recordProgress: deps.recordProgress as unknown as SeekerAgentRouteDeps["recordProgress"] } : {}),
    getBlockedRequestIds: deps.getBlockedRequestIds as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedRequestIds"]>,
    now: () => NOW.getTime(),
  });
  return { app, deps, store, shareLinks, shareCards };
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
      awaitingReconfirm: false,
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

describe("GET /api/agent/v1/requests reviewState (D-1157)", () => {
  it("projects waiting, under_review and null reviewState without referrer identity", async () => {
    const rows = [
      sourceRow({ id: 31, reviewState: "waiting" }),
      sourceRow({ id: 32, reviewState: "under_review" }),
      sourceRow({ id: 33, reviewState: null }),
    ];
    const { app } = makeApp({ rows });
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(res.body.requests.map((row: { id: number; reviewState: unknown }) => [row.id, row.reviewState])).toEqual([[31, "waiting"], [32, "under_review"], [33, null]]);
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/referrerId|referrerName|referrerTitle|Priya Sharma|Design Lead|"88"/);
  });

  it("keeps old payloads without reviewState unchanged", async () => {
    const { app } = makeApp({ rows: [sourceRow()] });
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect("reviewState" in res.body.requests[0]).toBe(false);
  });

  it("stays uncapped beyond 25 requests", async () => {
    const rows = Array.from({ length: 30 }, (_, index) => sourceRow({ id: 100 + index, reviewState: index % 2 === 0 ? "waiting" : "under_review" }));
    const { app } = makeApp({ rows });
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(res.body.requests).toHaveLength(30);
    expect(res.body.requests[29]).toMatchObject({ id: 129, reviewState: "under_review" });
  });

  it("answers 503 with the sanitized message when visibility cannot be established", async () => {
    const { app, deps } = makeApp();
    deps.listRequests.mockRejectedValueOnce(new Error("Block checks are temporarily unavailable"));
    const res = await request(app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Your referral requests are unavailable right now. Try again in a moment.", code: "referral_requests_unavailable"});
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.requests", outcome: "failure" }));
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
    expect(res.body).toEqual({ error: "This referral request is not in your account", code: "request_not_found"});
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.withdraw", outcome: "denied", detail: "request 99" }));
  });

  it("answers 409 with the store's own message when a verified employee claimed it or it has closed", async () => {
    const claimed = vi.fn(async () => { throw new Error("This request was already claimed by a verified employee and can no longer be withdrawn"); });
    const first = await post(makeApp({ withdrawRequest: claimed }).app, 31);
    expect(first.status).toBe(409);
    expect(first.body).toEqual({ error: "This request was already claimed by a verified employee and can no longer be withdrawn", code: "request_not_withdrawable"});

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
    expect(res.body).toEqual({ error: "This request conflicts with the current state", code: "request_not_withdrawable", currentState: { status: "claimed", revision: 2 } });
  });

  it("answers 403 without the send scope and never touches the store", async () => {
    const withdrawRequest = vi.fn(async () => ({ withdrawn: true, creditRefunded: false, requestId: 31, status: "withdrawn" }));
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }), withdrawRequest });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.withdrawScope, code: "withdraw_scope"});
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

describe("GET /api/agent/v1/requests awaitingReconfirm flag (D-443, D-627)", () => {
  it("carries awaitingReconfirm as a strict boolean and keeps referrer fields out", async () => {
    const waiting = makeApp({ rows: [sourceRow({ awaitingReconfirm: true })] });
    const waitingRes = await request(waiting.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(waitingRes.status).toBe(200);
    expect(waitingRes.body.requests[0].awaitingReconfirm).toBe(true);
    expect(JSON.stringify(waitingRes.body)).not.toMatch(/referrerId|referrerName|Priya/);

    const odd = makeApp({ rows: [sourceRow({ awaitingReconfirm: "yes" })] });
    const oddRes = await request(odd.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(oddRes.body.requests[0].awaitingReconfirm).toBe(false);
  });
});

describe("POST /api/agent/v1/requests/:requestId/reconfirm (D-443, D-627)", () => {
  const post = (app: express.Express, id: string | number = 31, key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/reconfirm`).set("Authorization", `Bearer ${key}`);

  it("confirms the grant owner's awaiting request through the person-owned store function and records one audit event", async () => {
    const { app, deps } = makeApp();
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requestId: 31, confirmed: true });
    expect(deps.reconfirmRequest).toHaveBeenCalledTimes(1);
    expect(deps.reconfirmRequest).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.reconfirm", outcome: "success", detail: "request 31",
    }));
  });

  it("answers 200 with only the confirmed result on an idempotent retry and exposes no extra store fields", async () => {
    const reconfirmRequest = vi.fn(async (_userId: number, requestId: number) => ({ requestId, confirmed: true, creditRefunded: false, balance: 4 }));
    const { app, deps } = makeApp({ reconfirmRequest });
    expect((await post(app, 31)).body).toEqual({ requestId: 31, confirmed: true });
    expect((await post(app, 31)).body).toEqual({ requestId: 31, confirmed: true });
    expect(reconfirmRequest).toHaveBeenCalledTimes(2);
    expect(reconfirmRequest).toHaveBeenNthCalledWith(1, 7, 31);
    expect(reconfirmRequest).toHaveBeenNthCalledWith(2, 7, 31);
    expect(deps.recordEvent.mock.calls.filter(call => call[0].outcome === "success")).toHaveLength(2);
  });

  it("answers 404 with the store's message for another account's request", async () => {
    const reconfirmRequest = vi.fn(async () => { throw new AskReconfirmError("missing"); });
    const { app, deps } = makeApp({ reconfirmRequest });
    const res = await post(app, 99);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This referral request is not in your account", code: "request_not_found"});
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.reconfirm", outcome: "denied", detail: "request 99" }));
  });

  it("answers 409 with the store's own message when the request is not awaiting confirmation or confirmation is disabled", async () => {
    const notAwaiting = makeApp({ reconfirmRequest: vi.fn(async () => { throw new AskReconfirmError("not_awaiting"); }) });
    const first = await post(notAwaiting.app, 31);
    expect(first.status).toBe(409);
    expect(first.body).toEqual({ error: "This referral request is not awaiting confirmation", code: "reconfirm_conflict"});
    expect(notAwaiting.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.reconfirm", outcome: "denied", detail: "request 31" }));

    const disabled = makeApp({ reconfirmRequest: vi.fn(async () => { throw new AskReconfirmError("disabled"); }) });
    const second = await post(disabled.app, 31);
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: "Request confirmation is not available yet", code: "reconfirm_not_available" });
  });

  it("answers 403 without the send scope and never calls the store", async () => {
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.confirmScope, code: "confirm_scope"});
    expect(deps.reconfirmRequest).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.reconfirm", outcome: "denied", detail: AGENT_ERROR.confirmScope }));
  });

  it("refuses an invalid request id with 400 before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await post(app, id);
      expect(res.status, id).toBe(400);
      expect(deps.reconfirmRequest).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off", async () => {
    const { app, deps } = makeApp({ enabled: false });
    const res = await post(app, 31);
    expect(res.status).toBe(404);
    expect(deps.reconfirmRequest).not.toHaveBeenCalled();
  });

  it("refuses a missing or malformed key without calling the store", async () => {
    const { app, deps } = makeApp();
    expect((await request(app).post("/api/agent/v1/requests/31/reconfirm")).status).toBe(401);
    expect((await post(app, 31, "nope")).status).toBe(401);
    expect(deps.reconfirmRequest).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants exactly as the other agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await post(revoked.app, 31);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.deps.reconfirmRequest).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    expect(expired.deps.reconfirmRequest).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await post(paused.app, 31);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.deps.reconfirmRequest).not.toHaveBeenCalled();
  });

  it("refuses a call over the per-grant cap with 429 and never reaches the store", async () => {
    resetAgentCallWindowsForTest();
    const { app, deps } = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(app, 31)).status).toBe(200);
    const over = await post(app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(deps.reconfirmRequest).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 with a plain error and records a failure when the store is unavailable or unwired", async () => {
    const down = makeApp({ reconfirmRequest: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(down.app, 31);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/unavailable right now/i);
    expect(down.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.reconfirm", outcome: "failure", detail: "request 31" }));

    const unwired = makeApp({ reconfirmRequest: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
  });

  it("records only the request id in the audit detail and never a referrer or personal field", async () => {
    const { app, deps } = makeApp();
    await post(app, 31);
    expect(deps.recordEvent.mock.calls.map(call => call[0].detail)).toEqual(["request 31"]);
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toMatch(/Priya|Sharma|wipro|email/i);
  });
});

describe("POST /api/agent/v1/requests/:requestId/confirm-referred (D-443, D-630)", () => {
  const post = (app: express.Express, id: string | number = 31, key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/confirm-referred`).set("Authorization", `Bearer ${key}`);

  it("confirms the grant owner's accepted request through the person-owned store function and records one audit event", async () => {
    const { app, deps } = makeApp();
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ confirmed: true, replayed: false });
    expect(deps.confirmReferredRequest).toHaveBeenCalledTimes(1);
    expect(deps.confirmReferredRequest).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.confirm_referred", outcome: "success", detail: "request 31 confirmed=true replayed=false",
    }));
  });

  it("answers 200 with the store's replay on a second confirm and never reports a new event", async () => {
    const confirmReferredRequest = vi.fn(async () => ({ confirmed: false, replayed: true }));
    const { app, deps } = makeApp({ confirmReferredRequest });
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ confirmed: false, replayed: true });
    expect(confirmReferredRequest).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "success", detail: "request 31 confirmed=false replayed=true" }));
  });

  it("answers 404 with the store's message for another account's request", async () => {
    const confirmReferredRequest = vi.fn(async () => { throw new Error("Referral Request not in your account"); });
    const { app, deps } = makeApp({ confirmReferredRequest });
    const res = await post(app, 99);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Referral Request not in your account", code: "request_not_found"});
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "denied", detail: "request 99" }));
  });

  it("answers 409 with the store's own message and currentState when the request is not accepted", async () => {
    const conflict = Object.assign(new Error("This referral request has not been accepted"), { currentState: { status: "pending", revision: 2 } });
    const { app, deps } = makeApp({ confirmReferredRequest: vi.fn(async () => { throw conflict; }) });
    const res = await post(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This referral request has not been accepted", code: "confirm_referred_conflict", currentState: { status: "pending", revision: 2 } });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "denied", detail: "request 31" }));
  });

  it("answers 403 without the send scope and never calls the store", async () => {
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.confirmReferredScope, code: "confirm_referred_scope"});
    expect(deps.confirmReferredRequest).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "denied", detail: AGENT_ERROR.confirmReferredScope }));
  });

  it("refuses an invalid request id with 400 before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await post(app, id);
      expect(res.status, id).toBe(400);
      expect(deps.confirmReferredRequest).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off", async () => {
    const { app, deps } = makeApp({ enabled: false });
    const res = await post(app, 31);
    expect(res.status).toBe(404);
    expect(deps.confirmReferredRequest).not.toHaveBeenCalled();
  });

  it("answers the person's own not_available_yet refusal while the Referred deadline switch is off", async () => {
    const { app, deps } = makeApp({ referredDeadlineEnabled: () => false });
    const res = await post(app, 31);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "not_available_yet", error: "This option is not available yet. Nothing has changed." });
    expect(deps.confirmReferredRequest).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "denied", detail: "request 31" }));
  });

  it("refuses a missing or malformed key without calling the store", async () => {
    const { app, deps } = makeApp();
    expect((await request(app).post("/api/agent/v1/requests/31/confirm-referred")).status).toBe(401);
    expect((await post(app, 31, "nope")).status).toBe(401);
    expect(deps.confirmReferredRequest).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants exactly as the other agent routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await post(revoked.app, 31);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.deps.confirmReferredRequest).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    expect(expired.deps.confirmReferredRequest).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await post(paused.app, 31);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.deps.confirmReferredRequest).not.toHaveBeenCalled();
  });

  it("refuses a call over the per-grant cap with 429 and never reaches the store", async () => {
    resetAgentCallWindowsForTest();
    const { app, deps } = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(app, 31)).status).toBe(200);
    const over = await post(app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(deps.confirmReferredRequest).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 with a plain error and records a failure when the store is unavailable or unwired", async () => {
    const down = makeApp({ confirmReferredRequest: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(down.app, 31);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/unavailable right now/i);
    expect(down.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.confirm_referred", outcome: "failure", detail: "request 31" }));

    const unwired = makeApp({ confirmReferredRequest: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
  });

  it("records only the request id and the confirmed/replayed booleans in the audit detail", async () => {
    const { app, deps } = makeApp();
    await post(app, 31);
    expect(deps.recordEvent.mock.calls.map(call => call[0].detail)).toEqual(["request 31 confirmed=true replayed=false"]);
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toMatch(/Priya|Sharma|wipro|email/i);
  });
});

describe("GET /api/agent/v1/requests/:requestId/pre-accept-question (D-443, D-627)", () => {
  const get = (app: express.Express, id: string | number = 31, key = KEY) =>
    request(app).get(`/api/agent/v1/requests/${id}/pre-accept-question`).set("Authorization", `Bearer ${key}`);

  it("returns the exchange for the owner's request and records one audit event with only the request id", async () => {
    const readClarification = vi.fn(async () => ({ ok: true, state: awaitingExchange() }));
    const { app, deps } = makeApp({ readClarification });
    const res = await get(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(awaitingExchange());
    expect(readClarification).toHaveBeenCalledTimes(1);
    expect(readClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: true });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.clarify_read", outcome: "success", detail: "request 31",
    }));
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("relocating");
  });

  it("returns the answered exchange unchanged", async () => {
    const { app } = makeApp({ readClarification: vi.fn(async () => ({ ok: true, state: answeredExchange() })) });
    const res = await get(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(answeredExchange());
  });

  it("returns unavailable when another account's request or no live exchange exists", async () => {
    const { app } = makeApp({ readClarification: vi.fn(async () => ({ ok: true, state: { state: "unavailable" } })) });
    const res = await get(app, 99);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "unavailable" });
  });

  it("needs no scope: any live grant may read, as with GET /requests", async () => {
    const readClarification = vi.fn(async () => ({ ok: true, state: awaitingExchange() }));
    const { app, deps } = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }), readClarification });
    expect((await get(app, 31)).status).toBe(200);
    expect(readClarification).toHaveBeenCalledTimes(1);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_read", outcome: "success" }));
  });

  it("answers 400 with the closed invalid_input body for a bad request id", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await get(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input", message: PRE_ACCEPT_QUESTION_ERRORS.invalid_input });
      expect(deps.readClarification).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off or the clarification switch is off", async () => {
    const agentsOff = makeApp({ enabled: false });
    const first = await get(agentsOff.app, 31);
    expect(first.status).toBe(404);
    expect(first.body).toEqual({ error: "Not found", code: "not_found"});
    expect(agentsOff.deps.readClarification).not.toHaveBeenCalled();

    const clarificationOff = makeApp({ clarificationEnabled: () => false });
    const second = await get(clarificationOff.app, 31);
    expect(second.status).toBe(404);
    expect(second.body).toEqual({ error: "Not found", code: "not_found"});
    expect(clarificationOff.deps.readClarification).not.toHaveBeenCalled();
  });

  it("refuses a missing key, revoked, expired and paused grants, and a call over the cap", async () => {
    const plain = makeApp();
    expect((await request(plain.app).get("/api/agent/v1/requests/31/pre-accept-question")).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await get(revoked.app, 31)).body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await get(expired.app, 31)).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await get(paused.app, 31)).body.error).toBe(AGENT_ERROR.paused);

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await get(capped.app, 31)).status).toBe(200);
    const over = await get(capped.app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.deps.readClarification).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 temporarily_unavailable through the closed error body on store failure or when unwired", async () => {
    const failing = makeApp({ readClarification: vi.fn(async () => ({ ok: false, error: "temporarily_unavailable" })) });
    const first = await get(failing.app, 31);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });
    expect(failing.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_read", outcome: "failure", detail: "request 31" }));

    const thrown = makeApp({ readClarification: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const second = await get(thrown.app, 31);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });

    const unwired = makeApp({ readClarification: false });
    expect((await get(unwired.app, 31)).status).toBe(503);
  });

  it("treats a stale referrer work-code error as unavailable without leaking anything", async () => {
    const { app } = makeApp({ readClarification: vi.fn(async () => ({ ok: false, error: "work_email_code_required" })) });
    const res = await get(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "unavailable" });
  });

  it("serves the claiming verified referrer's can_ask state with the fresh verified work-email access", async () => {
    const canAsk = { state: "can_ask", claimEventId: 44, replyDeadlineAt: REPLY_DEADLINE_AT };
    const readClarification = vi.fn(async () => ({ ok: true, state: canAsk }));
    const { app, deps } = makeApp({ readClarification });
    const res = await get(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(canAsk);
    expect(deps.clarificationAccess).toHaveBeenCalledWith(7);
    expect(readClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: true });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_read", outcome: "success", detail: "request 31" }));
  });

  it("keeps the closed unavailable state for an unverified or re-verify-required grant owner on the read", async () => {
    for (const clarificationAccess of [
      vi.fn(async () => undefined),
      vi.fn(async () => ({ workEmailDomain: "wipro.com", reverifyRequired: true })),
    ]) {
      const readClarification = vi.fn(async () => ({ ok: false, error: "work_email_code_required" }));
      const { app } = makeApp({ clarificationAccess, readClarification });
      const res = await get(app, 31);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ state: "unavailable" });
      expect(readClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: false });
    }
  });

  it("still reads a seeker's own exchange without a verified work email", async () => {
    const readClarification = vi.fn(async () => ({ ok: true, state: awaitingExchange() }));
    const { app } = makeApp({ clarificationAccess: vi.fn(async () => undefined), readClarification });
    const res = await get(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(awaitingExchange());
    expect(readClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, referrerSessionFresh: false });
  });

  it("answers 503 temporarily_unavailable when the verified work-email access check throws", async () => {
    const readClarification = vi.fn(async () => ({ ok: true, state: awaitingExchange() }));
    const { app, deps } = makeApp({ clarificationAccess: vi.fn(async () => { throw new Error("Database unavailable"); }), readClarification });
    const res = await get(app, 31);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });
    expect(readClarification).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_read", outcome: "failure", detail: "request 31" }));
  });
});

describe("POST /api/agent/v1/requests/:requestId/pre-accept-question/reply (D-443, D-627)", () => {
  const post = (app: express.Express, id: string | number = 31, body: unknown = replyBody(), key = KEY) =>
    request(app).post(`/api/agent/v1/requests/${id}/pre-accept-question/reply`).set("Authorization", `Bearer ${key}`).send(body as object);

  it("sends the reply through the person-owned store function, returns its strict mutation and records one audit event", async () => {
    const replyClarification = vi.fn(async () => ({ ok: true, result: { replayed: false, clarification: answeredExchange() } }));
    const { app, deps } = makeApp({ replyClarification });
    const res = await post(app, 31);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ replayed: false, clarification: answeredExchange() });
    expect(replyClarification).toHaveBeenCalledTimes(1);
    expect(replyClarification).toHaveBeenCalledWith({ requestId: 31, actorUserId: 7, input: replyBody() });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.clarify_reply", outcome: "success", detail: "request 31",
    }));
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("relocate");
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("Pune");
  });

  it("passes an idempotent replay through as 200 with the store's replayed flag", async () => {
    const replay = { ok: true, result: { replayed: true, clarification: answeredExchange() } };
    const replyClarification = vi.fn(async () => replay);
    const { app } = makeApp({ replyClarification });
    expect((await post(app, 31)).body).toEqual({ replayed: true, clarification: answeredExchange() });
    expect((await post(app, 31)).body).toEqual({ replayed: true, clarification: answeredExchange() });
  });

  it("answers 400 invalid_input with the fixed message and no store call for a malformed body", async () => {
    const badBodies: unknown[] = [
      [],
      "not-an-object",
      {},
      replyBody({ reply: "" }),
      replyBody({ reply: "x".repeat(501) }),
      replyBody({ questionId: "not-a-uuid" }),
      replyBody({ idempotencyKey: "not-a-uuid" }),
      replyBody({ extra: true }),
      replyBody({ reply: "   " }),
    ];
    for (const body of badBodies) {
      const { app, deps } = makeApp();
      const res = await post(app, 31, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input", message: PRE_ACCEPT_QUESTION_ERRORS.invalid_input });
      expect(deps.replyClarification).not.toHaveBeenCalled();
      expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("relocate");
    }
  });

  it("answers 403 without the send scope and never calls the store", async () => {
    const { app, deps } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await post(app, 31);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.confirmScope, code: "confirm_scope"});
    expect(deps.replyClarification).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_reply", outcome: "denied", detail: AGENT_ERROR.confirmScope }));
  });

  it("maps each store error code to its person-route status and closed body", async () => {
    const cases: Array<[string, number]> = [
      ["invalid_input", 400], ["not_found", 404], ["claim_changed", 409], ["claim_ended", 409],
      ["reply_already_sent", 409], ["idempotency_conflict", 409], ["temporarily_unavailable", 503],
    ];
    for (const [code, status] of cases) {
      const { app, deps } = makeApp({ replyClarification: vi.fn(async () => ({ ok: false, error: code })) });
      const res = await post(app, 31);
      expect(res.status, code).toBe(status);
      expect(res.body, code).toEqual({ error: code, code, message: PRE_ACCEPT_QUESTION_ERRORS[code as keyof typeof PRE_ACCEPT_QUESTION_ERRORS] });
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_reply", outcome: code === "temporarily_unavailable" ? "failure" : "denied", detail: "request 31" }));
    }
    const stale = makeApp({ replyClarification: vi.fn(async () => ({ ok: false, error: "work_email_code_required" })) });
    const staleRes = await post(stale.app, 31);
    expect(staleRes.status).toBe(404);
    expect(staleRes.body).toEqual({ error: "not_found", code: "not_found", message: PRE_ACCEPT_QUESTION_ERRORS.not_found });
  });

  it("answers 404 not_available_yet when the clarification switch is off and 404 while the agent switch is off", async () => {
    const clarificationOff = makeApp({ clarificationEnabled: () => false });
    const first = await post(clarificationOff.app, 31);
    expect(first.status).toBe(404);
    expect(first.body).toEqual({ error: "not_available_yet", code: "not_available_yet", message: PRE_ACCEPT_QUESTION_ERRORS.not_available_yet });
    expect(clarificationOff.deps.replyClarification).not.toHaveBeenCalled();

    const agentsOff = makeApp({ enabled: false });
    const second = await post(agentsOff.app, 31);
    expect(second.status).toBe(404);
    expect(second.body).toEqual({ error: "Not found", code: "not_found"});
    expect(agentsOff.deps.replyClarification).not.toHaveBeenCalled();
  });

  it("refuses an invalid request id with the closed invalid_input body before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01"]) {
      const { app, deps } = makeApp();
      const res = await post(app, id);
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input", message: PRE_ACCEPT_QUESTION_ERRORS.invalid_input });
      expect(deps.replyClarification).not.toHaveBeenCalled();
    }
  });

  it("refuses a missing or malformed key, revoked, expired and paused grants, and a call over the cap", async () => {
    const plain = makeApp();
    expect((await request(plain.app).post("/api/agent/v1/requests/31/pre-accept-question/reply").send(replyBody())).status).toBe(401);
    expect((await post(plain.app, 31, replyBody(), "nope")).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await post(revoked.app, 31)).body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await post(expired.app, 31)).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await post(paused.app, 31)).body.error).toBe(AGENT_ERROR.paused);

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(capped.app, 31)).status).toBe(200);
    const over = await post(capped.app, 31);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.deps.replyClarification).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 temporarily_unavailable when the store throws or is unwired", async () => {
    const thrown = makeApp({ replyClarification: vi.fn(async () => { throw new Error("Database unavailable"); }) });
    const res = await post(thrown.app, 31);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable", message: PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable });
    expect(thrown.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.clarify_reply", outcome: "failure", detail: "request 31" }));

    const unwired = makeApp({ replyClarification: false });
    expect((await post(unwired.app, 31)).status).toBe(503);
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
    expect(res.body).toEqual({ error: "Choose a later real progress milestone", code: "progress_conflict", currentState: { status: "interview", revision: 2 } });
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
    expect(res.body).toEqual({ error: "This private request is not available", code: "request_not_available"});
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

// ---- AGENT-ACT-share-link (D-443 (2), D-725): the waiting request's public share link ----
describe("AGENT-ACT-share-link: waiting-request share link through the agent API", () => {
  const base = "/api/agent/v1/requests/31/share-link";
  const createBody = { operationId: SHARE_OPERATION, publicationDigest: SHARE_DIGEST };
  const get = (app: express.Express, path: string) => request(app).get(path).set("Authorization", `Bearer ${KEY}`);
  const post = (app: express.Express, path: string, body: unknown = {}) => request(app).post(path).set("Authorization", `Bearer ${KEY}`).send(body);

  it("previews, creates, reads and revokes the grant owner's own waiting request share link", async () => {
    const { app, deps, shareLinks } = makeApp();
    const preview = await get(app, `${base}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual(sharePreviewFixture);
    expect(shareLinks!.preview).toHaveBeenCalledTimes(1);
    expect(shareLinks!.preview).toHaveBeenCalledWith({ userId: 7, requestId: 31 });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_preview", outcome: "success", detail: "request 31" }));

    const created = await post(app, base, createBody);
    expect(created.status).toBe(201);
    expect(created.body).toEqual(shareCreatedFixture);
    expect(shareLinks!.create).toHaveBeenCalledTimes(1);
    expect(shareLinks!.create).toHaveBeenCalledWith({ userId: 7, requestId: 31, ...createBody });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_create", outcome: "success", detail: "request 31" }));

    const metadata = await get(app, base);
    expect(metadata.status).toBe(200);
    expect(metadata.body).toEqual(shareMetadataFixture);
    expect(shareLinks!.metadata).toHaveBeenCalledWith({ userId: 7, requestId: 31 });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_read", outcome: "success", detail: "request 31" }));

    const revoked = await post(app, `${base}/revoke`, {});
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ revoked: true });
    expect(shareLinks!.revoke).toHaveBeenCalledWith({ userId: 7, requestId: 31 });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_revoke", outcome: "success", detail: "request 31" }));

    // Audit detail carries only the request id: never the token, URL, company, role or note.
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toMatch(/request-share|Wipro|Senior Designer|Anyone at/i);
  });

  it("returns already_created on an idempotent retry without creating a second link", async () => {
    const create = vi.fn(async () => ({ state: "already_created" as const, expiresAt: SHARE_EXPIRES }));
    const { app, deps, shareLinks } = makeApp({ shareLinks: { create } });
    const res = await post(app, base, createBody);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "already_created", expiresAt: SHARE_EXPIRES });
    expect(shareLinks!.create).toHaveBeenCalledTimes(1);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_create", outcome: "success", detail: "request 31" }));
  });

  it("needs the send scope to create or revoke, while any live grant may preview and read metadata", async () => {
    const { app, deps, shareLinks } = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await get(app, `${base}/preview`)).status).toBe(200);
    expect((await get(app, base)).status).toBe(200);
    const created = await post(app, base, createBody);
    expect(created.status).toBe(403);
    expect(created.body).toEqual({ error: AGENT_ERROR.shareLinkScope, code: "share_link_scope"});
    expect(shareLinks!.create).not.toHaveBeenCalled();
    const revoked = await post(app, `${base}/revoke`, {});
    expect(revoked.status).toBe(403);
    expect(revoked.body).toEqual({ error: AGENT_ERROR.shareLinkScope, code: "share_link_scope"});
    expect(shareLinks!.revoke).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_create", outcome: "denied", detail: AGENT_ERROR.shareLinkScope }));
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_revoke", outcome: "denied", detail: AGENT_ERROR.shareLinkScope }));
  });

  it("answers 404 not_available for another account's request", async () => {
    const notOwned = () => vi.fn(async () => { throw new RequestShareStoreError({ error: "not_available" }); });
    const preview = notOwned();
    const { app, deps, shareLinks } = makeApp({ shareLinks: { preview, metadata: notOwned(), create: notOwned(), revoke: notOwned() } });
    for (const res of [await get(app, `${base}/preview`), await get(app, base), await post(app, base, createBody), await post(app, `${base}/revoke`, {})]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    }
    expect(shareLinks!.preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith({ userId: 7, requestId: 31 });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_preview", outcome: "denied", detail: "request 31" }));
  });

  it("answers 400 invalid_input for a malformed body or request id without touching the store", async () => {
    const { app, deps, shareLinks } = makeApp();
    const badCreate = await post(app, base, { operationId: SHARE_OPERATION });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    const badRevoke = await post(app, `${base}/revoke`, { extra: true });
    expect(badRevoke.status).toBe(400);
    expect(badRevoke.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    const badId = await post(app, "/api/agent/v1/requests/abc/share-link", createBody);
    expect(badId.status).toBe(400);
    const badIdPreview = await get(app, "/api/agent/v1/requests/0/share-link/preview");
    expect(badIdPreview.status).toBe(400);
    expect(shareLinks!.create).not.toHaveBeenCalled();
    expect(shareLinks!.revoke).not.toHaveBeenCalled();
    expect(shareLinks!.preview).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_create", outcome: "denied" }));
  });

  it("answers 429 weekly_link_cap with Retry-After", async () => {
    const nextSlotAt = "2026-11-24T10:00:00.000Z";
    const capped = vi.fn(async () => { throw new RequestShareStoreError({ error: "weekly_link_cap", nextSlotAt }); });
    const { app, deps } = makeApp({ shareLinks: { create: capped } });
    const res = await post(app, base, createBody);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("3600");
    expect(res.body).toEqual({ error: "weekly_link_cap", code: "weekly_link_cap", nextSlotAt });
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_create", outcome: "denied", detail: "request 31" }));
  });

  it("refuses revoked, expired and paused grants and a call over the per-grant cap", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await get(revoked.app, `${base}/preview`);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.shareLinks!.preview).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await get(expired.app, `${base}/preview`)).status).toBe(401);
    expect(expired.shareLinks!.preview).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await get(paused.app, `${base}/preview`);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.shareLinks!.preview).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const limited = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await get(limited.app, `${base}/preview`)).status).toBe(200);
    const over = await get(limited.app, `${base}/preview`);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(limited.shareLinks!.preview).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 404 while the agent switch or request sharing is off, before identity or store work", async () => {
    const agentOff = makeApp({ enabled: false });
    expect((await get(agentOff.app, `${base}/preview`)).status).toBe(404);
    expect((await post(agentOff.app, base, createBody)).status).toBe(404);
    expect(agentOff.shareLinks!.preview).not.toHaveBeenCalled();
    expect(agentOff.store.findGrantByKeyHash).not.toHaveBeenCalled();

    const sharingOff = makeApp({ sharingEnabled: false });
    expect((await get(sharingOff.app, `${base}/preview`)).status).toBe(404);
    expect((await get(sharingOff.app, base)).status).toBe(404);
    expect((await post(sharingOff.app, base, createBody)).status).toBe(404);
    expect((await post(sharingOff.app, `${base}/revoke`, {})).status).toBe(404);
    expect(sharingOff.shareLinks!.preview).not.toHaveBeenCalled();
    expect(sharingOff.shareLinks!.create).not.toHaveBeenCalled();
    expect(sharingOff.store.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(sharingOff.deps.recordEvent).not.toHaveBeenCalled();
  });

  it("answers 503 temporarily_unavailable when the store is unwired or unavailable and records a failure", async () => {
    const unwired = makeApp({ shareLinks: false });
    const unwiredRes = await get(unwired.app, `${base}/preview`);
    expect(unwiredRes.status).toBe(503);
    expect(unwiredRes.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(unwired.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_preview", outcome: "failure", detail: "request 31" }));

    const downPreview = vi.fn(async () => { throw new RequestShareStoreError({ error: "temporarily_unavailable" }); });
    const down = makeApp({ shareLinks: { preview: downPreview } });
    const downRes = await get(down.app, `${base}/preview`);
    expect(downRes.status).toBe(503);
    expect(downRes.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(down.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_link_preview", outcome: "failure", detail: "request 31" }));
  });
});

// ---- AGENT-ACT-referral-share-card (D-443 (2), D-1250): the accepted request's win share card ----
describe("AGENT-ACT-referral-share-card: win share card through the agent API", () => {
  const base = "/api/agent/v1/requests/31/share-card";
  const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
  const get = (app: express.Express, path: string) => auth(request(app).get(path));
  const post = (app: express.Express, path: string) => auth(request(app).post(path));
  const del = (app: express.Express, path: string) => auth(request(app).delete(path));

  it("reads state off, creates a link (201), reuses it (200, same token), revokes it and keeps a turned-off link dead", async () => {
    const { app, deps, shareCards } = makeApp();
    const off = await get(app, base);
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ active: false, shareUrl: null });
    expect(off.headers["cache-control"]).toContain("no-store");
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_read", outcome: "success", detail: "request 31" }));

    const first = await post(app, base);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ shareToken: "b".repeat(30) + "01", companyDomain: "wipro.com", status: "accepted" });
    expect(first.body.shareUrl).toMatch(new RegExp(`/share-card/${"b".repeat(30)}01$`));
    expect(shareCards!.getOrCreate).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_create", outcome: "success", detail: "request 31" }));

    const second = await post(app, base);
    expect(second.status).toBe(200);
    expect(second.body.shareToken).toBe(first.body.shareToken);
    expect(new URL(second.body.shareUrl).pathname).toBe(new URL(first.body.shareUrl).pathname);

    const on = await get(app, base);
    expect(on.status).toBe(200);
    expect(on.body.active).toBe(true);
    expect(new URL(on.body.shareUrl).pathname).toBe(new URL(first.body.shareUrl).pathname);

    const revoked = await del(app, base);
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ revoked: true });
    expect(shareCards!.revoke).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_revoke", outcome: "success", detail: "request 31" }));

    const after = await get(app, base);
    expect(after.body).toEqual({ active: false, shareUrl: null });
    expect((await del(app, base)).body).toEqual({ revoked: false });
    expect((await get(app, `/api/referral-share-cards/public/${first.body.shareToken}`)).status).toBe(404);

    const again = await post(app, base);
    expect(again.status).toBe(201);
    expect(again.body.shareToken).not.toBe(first.body.shareToken);

    // Audit detail carries only the request id: never the token, URL, company, status or any person data.
    const audit = JSON.stringify(deps.recordEvent.mock.calls);
    expect(audit).not.toMatch(/share-card|wipro|accepted|b{10}/i);
  });

  it("needs the send scope to create or revoke, while any live grant may read state", async () => {
    const { app, deps, shareCards } = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await get(app, base)).status).toBe(200);
    const created = await post(app, base);
    expect(created.status).toBe(403);
    expect(created.body).toEqual({ error: AGENT_ERROR.shareCardScope, code: "share_card_scope"});
    const revoked = await del(app, base);
    expect(revoked.status).toBe(403);
    expect(revoked.body).toEqual({ error: AGENT_ERROR.shareCardScope, code: "share_card_scope"});
    expect(shareCards!.getOrCreate).not.toHaveBeenCalled();
    expect(shareCards!.revoke).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_create", outcome: "denied", detail: AGENT_ERROR.shareCardScope }));
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_revoke", outcome: "denied", detail: AGENT_ERROR.shareCardScope }));
  });

  it("answers 404 not_available for another account's or a missing request", async () => {
    const foreign = () => vi.fn(async () => { throw new Error("This conversation is not available to you"); });
    const { app, deps, shareCards } = makeApp({ shareCards: { getOrCreate: foreign(), state: foreign(), revoke: foreign() } });
    for (const res of [await get(app, base), await post(app, base), await del(app, base)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    }
    expect(shareCards!.state).toHaveBeenCalledWith(7, 31);
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_read", outcome: "denied", detail: "request 31" }));
    expect(JSON.stringify(deps.recordEvent.mock.calls)).not.toContain("This conversation is not available to you");
  });

  it("answers 403 with the store's own safe message for an unapproved request or a moved-away referrer", async () => {
    for (const message of ["Conversation is only available after the referral is accepted", "This request is not part of this private referral at your current employer"]) {
      const ineligible = () => vi.fn(async () => { throw new Error(message); });
      const { app, deps } = makeApp({ shareCards: { getOrCreate: ineligible(), state: ineligible(), revoke: ineligible() } });
      for (const res of [await get(app, base), await post(app, base), await del(app, base)]) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: message, code: "share_card_not_available"});
      }
      expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_read", outcome: "denied", detail: "request 31" }));
    }
  });

  it("answers 400 for a malformed or out-of-range request id without touching the store", async () => {
    const { app, deps, shareCards } = makeApp();
    for (const id of ["abc", "0", "-1", "1.5", "9999999999"]) {
      const bad = await get(app, `/api/agent/v1/requests/${id}/share-card`);
      expect(bad.status).toBe(400);
      expect((await post(app, `/api/agent/v1/requests/${id}/share-card`)).status).toBe(400);
      expect((await del(app, `/api/agent/v1/requests/${id}/share-card`)).status).toBe(400);
    }
    expect(shareCards!.getOrCreate).not.toHaveBeenCalled();
    expect(shareCards!.state).not.toHaveBeenCalled();
    expect(shareCards!.revoke).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_create", outcome: "denied", detail: "invalid request id" }));
  });

  it("refuses revoked, expired and paused grants and a call over the per-grant cap", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await get(revoked.app, base);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    expect(revoked.shareCards!.state).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await get(expired.app, base)).status).toBe(401);
    expect(expired.shareCards!.state).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await get(paused.app, base);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.shareCards!.state).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const limited = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await get(limited.app, base)).status).toBe(200);
    const over = await get(limited.app, base);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(limited.shareCards!.state).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const { app, store, shareCards, deps } = makeApp({ enabled: false });
    expect((await get(app, base)).status).toBe(404);
    expect((await post(app, base)).status).toBe(404);
    expect((await del(app, base)).status).toBe(404);
    expect(shareCards!.state).not.toHaveBeenCalled();
    expect(shareCards!.getOrCreate).not.toHaveBeenCalled();
    expect(shareCards!.revoke).not.toHaveBeenCalled();
    expect(store.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(deps.recordEvent).not.toHaveBeenCalled();
  });

  it("answers 503 when the store is unwired or unavailable and sanitises an unexpected failure as 500", async () => {
    const unwired = makeApp({ shareCards: false });
    const unwiredRes = await get(unwired.app, base);
    expect(unwiredRes.status).toBe(503);
    expect(unwiredRes.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(unwired.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_read", outcome: "failure", detail: "request 31" }));

    const down = () => vi.fn(async () => { throw new Error("Database unavailable: secret connection detail"); });
    const unavailable = makeApp({ shareCards: { getOrCreate: down(), state: down(), revoke: down() } });
    for (const res of [await get(unavailable.app, base), await post(unavailable.app, base), await del(unavailable.app, base)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    }
    expect(unavailable.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_create", outcome: "failure", detail: "request 31" }));

    const boom = () => vi.fn(async () => { throw new Error("boom secret column detail"); });
    const broken = makeApp({ shareCards: { getOrCreate: boom(), state: boom(), revoke: boom() } });
    for (const res of [await get(broken.app, base), await post(broken.app, base), await del(broken.app, base)]) {
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain("boom");
      expect(JSON.stringify(res.body)).not.toContain("secret");
    }
    expect(broken.deps.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.share_card_revoke", outcome: "failure", detail: "request 31" }));
  });
});

describe("AGENT-ACT-profile: the grant owner's own profile, setup and work items (D-443, D-764)", () => {
  const due = NOW.toISOString();
  const itemRow = (over: Record<string, unknown> = {}) => ({
    id: 41, userId: 7, title: "Checkout redesign", kind: "project", source: "Acme", url: "https://acme.com/case",
    pinned: true, visibleOnProfile: true, createdAt: NOW, updatedAt: NOW, ...over,
  });
  const itemView = (over: Record<string, unknown> = {}) => ({
    id: 41, title: "Checkout redesign", kind: "project", source: "Acme", url: "https://acme.com/case",
    pinned: true, visibleOnProfile: true, createdAt: due, updatedAt: due, ...over,
  });
  const profileResult = (over: Record<string, unknown> = {}) => ({
    displayName: "Asha Rao",
    profile: { id: 3, userId: 7, headline: "Product designer", currentTitle: "Senior Designer", location: "Pune", bio: "Designs checkouts.", skills: "Figma", openTo: "[\"Product Designer\"]", handle: "asha", profileVisibility: "link", updatedAt: NOW },
    workItems: [itemRow()],
    ...over,
  });
  const setupFixture = () => ({ goal: "Actively looking", roles: ["Product Designer"], level: "Senior", links: ["Portfolio site"], city: "Pune", countries: "India", remote: true, visa: "No sponsorship needed", resume: { id: 12, fileName: "asha-rao.pdf" } });

  function makeProfileApp(options: {
    enabled?: boolean;
    grant?: GrantRow | undefined;
    paused?: boolean;
    profileDeps?: Partial<Record<"get" | "update" | "getSetup" | "updateSetup" | "listItems" | "createItem" | "updateItem" | "deleteItem", ReturnType<typeof vi.fn>>> | false;
  } = {}) {
    const events: unknown[] = [];
    const recordEvent = vi.fn(async (input: unknown) => { events.push(input); });
    const profileDeps = {
      get: vi.fn(async () => profileResult()),
      update: vi.fn(async () => profileResult()),
      getSetup: vi.fn(async () => setupFixture()),
      updateSetup: vi.fn(async () => setupFixture()),
      listItems: vi.fn(async () => [itemRow()]),
      createItem: vi.fn(async () => itemRow()),
      updateItem: vi.fn(async () => itemRow()),
      deleteItem: vi.fn(async (_userId: number, itemId: number) => ({ deleted: true as const, id: itemId })),
      ...(typeof options.profileDeps === "object" ? options.profileDeps : {}),
    };
    const grant = "grant" in options ? options.grant : grantFor();
    const app = express();
    app.use(express.json());
    registerSeekerAgentRoutes(app, {
      enabled: () => options.enabled ?? true,
      allowedUser: userId => userId === 7,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store: {
        findGrantByKeyHash: vi.fn(async () => grant),
        touchLastUsed: vi.fn(async () => undefined),
        isPaused: vi.fn(async () => options.paused ?? false),
        recordEvent,
      } as unknown as SeekerAgentRouteDeps["store"],
      ...(options.profileDeps === false ? {} : { profile: profileDeps as unknown as SeekerAgentRouteDeps["profile"] }),
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
    });
    return { app, events, recordEvent, profileDeps };
  }
  const auth = { Authorization: `Bearer ${KEY}` };

  it("answers 404 on every profile route while the agent switch is off, reading nothing", async () => {
    const { app, profileDeps } = makeProfileApp({ enabled: false });
    expect((await request(app).get("/api/agent/v1/profile").set(auth)).status).toBe(404);
    expect((await request(app).put("/api/agent/v1/profile").set(auth).send({ headline: "Staff designer" })).status).toBe(404);
    expect((await request(app).patch("/api/agent/v1/profile/setup").set(auth).send({ city: "Pune" })).status).toBe(404);
    expect((await request(app).get("/api/agent/v1/work-items").set(auth)).status).toBe(404);
    expect((await request(app).post("/api/agent/v1/work-items").set(auth).send({ title: "Checkout redesign" })).status).toBe(404);
    expect((await request(app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2" })).status).toBe(404);
    expect((await request(app).delete("/api/agent/v1/work-items/41").set(auth)).status).toBe(404);
    expect(profileDeps.get).not.toHaveBeenCalled();
    expect(profileDeps.update).not.toHaveBeenCalled();
  });

  it("refuses a missing, malformed, revoked, expired or paused grant before reading the profile", async () => {
    resetAgentCallWindowsForTest();
    const { app, profileDeps } = makeProfileApp();
    expect((await request(app).get("/api/agent/v1/profile")).status).toBe(401);
    expect((await request(app).get("/api/agent/v1/profile").set("Authorization", "Bearer nope")).status).toBe(401);
    const revoked = makeProfileApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await request(revoked.app).get("/api/agent/v1/profile").set(auth);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeProfileApp({ grant: grantFor({ expiresAt: NOW }) });
    const expiredRes = await request(expired.app).get("/api/agent/v1/profile").set(auth);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error).toBe(AGENT_ERROR.expired);
    const paused = makeProfileApp({ paused: true });
    const pausedRes = await request(paused.app).get("/api/agent/v1/profile").set(auth);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(profileDeps.get).not.toHaveBeenCalled();
  });

  it("refuses a call over the per-grant cap with 429 and never reaches the store", async () => {
    resetAgentCallWindowsForTest();
    const { app, profileDeps } = makeProfileApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await request(app).get("/api/agent/v1/work-items").set(auth)).status).toBe(200);
    const over = await request(app).get("/api/agent/v1/work-items").set(auth);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(profileDeps.listItems).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("reads the grant owner's own profile, setup and work items with any live grant, whitelisted", async () => {
    const { app, profileDeps, recordEvent } = makeProfileApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await request(app).get("/api/agent/v1/profile").set(auth);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(profileDeps.get).toHaveBeenCalledWith(7);
    expect(profileDeps.getSetup).toHaveBeenCalledWith(7);
    expect(res.body.displayName).toBe("Asha Rao");
    expect(res.body.profile).toMatchObject({ headline: "Product designer", handle: "asha", profileVisibility: "link" });
    expect(res.body.profile).not.toHaveProperty("workEmailVerifiedAt");
    expect(res.body.setup).toEqual(setupFixture());
    expect(res.body.workItems).toEqual([itemView()]);
    expect(res.body.workItems[0]).not.toHaveProperty("userId");
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.profile", outcome: "success" }));
  });

  it("answers 503 with a plain error and records a failure when the profile read is unwired, unavailable or missing its user", async () => {
    const unwired = makeProfileApp({ profileDeps: false });
    const res = await request(unwired.app).get("/api/agent/v1/profile").set(auth);
    expect(res.status).toBe(503);
    expect(unwired.profileDeps.get).not.toHaveBeenCalled();
    expect(unwired.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile", outcome: "failure" }));
    const down = makeProfileApp({ profileDeps: { get: vi.fn(async () => { throw new Error("Database unavailable"); }) } });
    const failed = await request(down.app).get("/api/agent/v1/profile").set(auth);
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("Asha");
    expect(down.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile", outcome: "failure" }));
  });

  it("needs the send scope to change the profile and never touches the store without it", async () => {
    const { app, profileDeps, recordEvent } = makeProfileApp({ grant: grantFor({ canSend: false }) });
    const res = await request(app).put("/api/agent/v1/profile").set(auth).send({ headline: "Staff designer" });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe(AGENT_ERROR.profileScope);
    expect(profileDeps.update).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile_update", outcome: "denied", detail: AGENT_ERROR.profileScope }));
  });

  it("refuses an unknown field, over-long text, a bad visibility or over 5 open-to roles before the store", async () => {
    const { app, profileDeps } = makeProfileApp();
    const put = (body: unknown) => request(app).put("/api/agent/v1/profile").set(auth).send(body as object);
    expect((await put({ headline: "Staff designer", userId: 9 })).status).toBe(400);
    expect((await put({ headline: "x".repeat(181) })).status).toBe(400);
    expect((await put({ currentTitle: "x".repeat(181) })).status).toBe(400);
    expect((await put({ location: "x".repeat(181) })).status).toBe(400);
    expect((await put({ bio: "x".repeat(2001) })).status).toBe(400);
    expect((await put({ skills: "x".repeat(1001) })).status).toBe(400);
    expect((await put({ profileVisibility: "hidden" })).status).toBe(400);
    expect((await put({ openTo: ["a", "b", "c", "d", "e", "f"] })).status).toBe(400);
    expect((await put({ openTo: "Product Designer" })).status).toBe(400);
    expect((await put({ headline: 9 })).status).toBe(400);
    expect(profileDeps.update).not.toHaveBeenCalled();
  });

  it("saves the exact profile patch on the grant owner and returns the whitelisted profile", async () => {
    const { app, profileDeps, recordEvent } = makeProfileApp();
    const res = await request(app).put("/api/agent/v1/profile").set(auth).send({ headline: "Staff designer", handle: null, openTo: ["Product Designer"], profileVisibility: "public" });
    expect(res.status).toBe(200);
    expect(profileDeps.update).toHaveBeenCalledWith(7, { headline: "Staff designer", handle: null, openTo: ["Product Designer"], profileVisibility: "public" });
    expect(res.body).toMatchObject({ displayName: "Asha Rao", profile: { handle: "asha" } });
    expect(res.body.workItems[0]).not.toHaveProperty("userId");
    expect(res.body).not.toHaveProperty("setup");
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile_update", outcome: "success" }));
  });

  it("maps a taken or bad handle to 400 and a store failure to 503", async () => {
    const taken = makeProfileApp({ profileDeps: { update: vi.fn(async () => { throw new Error("That handle is already taken"); }) } });
    const res = await request(taken.app).put("/api/agent/v1/profile").set(auth).send({ handle: "asha" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("That handle is already taken");
    const badHandle = makeProfileApp({ profileDeps: { update: vi.fn(async () => { throw new Error("Handles use 3-40 lowercase letters, numbers, or dashes, and cannot be a reserved word"); }) } });
    expect((await request(badHandle.app).put("/api/agent/v1/profile").set(auth).send({ handle: "Admin" })).status).toBe(400);
    const down = makeProfileApp({ profileDeps: { update: vi.fn(async () => { throw new Error("Database unavailable"); }) } });
    const failed = await request(down.app).put("/api/agent/v1/profile").set(auth).send({ headline: "Staff designer" });
    expect(failed.status).toBe(503);
    expect(down.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile_update", outcome: "failure" }));
  });

  it("needs the send scope to save the setup and refuses an unknown field or a bad answer before the store", async () => {
    const denied = makeProfileApp({ grant: grantFor({ canSend: false }) });
    const refused = await request(denied.app).patch("/api/agent/v1/profile/setup").set(auth).send({ city: "Pune" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe(AGENT_ERROR.profileScope);
    expect(denied.profileDeps.updateSetup).not.toHaveBeenCalled();

    const { app, profileDeps } = makeProfileApp();
    const patch = (body: unknown) => request(app).patch("/api/agent/v1/profile/setup").set(auth).send(body as object);
    expect((await patch({ city: "Pune", userId: 9 })).status).toBe(400);
    expect((await patch({ goal: "Retired" })).status).toBe(400);
    expect((await patch({ roles: ["Software Engineer", "Product Manager", "Product Designer", "Data Analyst"] })).status).toBe(400);
    expect((await patch({ resumeAttachmentId: "12" })).status).toBe(400);
    expect(profileDeps.updateSetup).not.toHaveBeenCalled();
  });

  it("saves the exact setup patch on the grant owner, answers the setup shape and maps a foreign resume to 400", async () => {
    const { app, profileDeps, recordEvent } = makeProfileApp();
    const res = await request(app).patch("/api/agent/v1/profile/setup").set(auth).send({ city: "Pune", remote: false, resumeAttachmentId: 12 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(profileDeps.updateSetup).toHaveBeenCalledWith(7, { city: "Pune", remote: false, resumeAttachmentId: 12 });
    expect(res.body).toEqual(setupFixture());
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.profile_setup_update", outcome: "success" }));
    const resume = makeProfileApp({ profileDeps: { updateSetup: vi.fn(async () => { throw new SeekerSetupResumeError(); }) } });
    const bad = await request(resume.app).patch("/api/agent/v1/profile/setup").set(auth).send({ resumeAttachmentId: 99 });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("That resume is unavailable. Upload it again.");
    const down = makeProfileApp({ profileDeps: { updateSetup: vi.fn(async () => { throw new Error("Database unavailable"); }) } });
    expect((await request(down.app).patch("/api/agent/v1/profile/setup").set(auth).send({ city: "Pune" })).status).toBe(503);
  });

  it("lists only the grant owner's own work items with any live grant", async () => {
    const { app, profileDeps } = makeProfileApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await request(app).get("/api/agent/v1/work-items").set(auth);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(profileDeps.listItems).toHaveBeenCalledWith(7);
    expect(res.body.items).toEqual([itemView()]);
    expect(res.body.items[0]).not.toHaveProperty("userId");
  });

  it("needs the send scope to add work and refuses an unknown field, a long title, a bad kind or url before the store", async () => {
    const denied = makeProfileApp({ grant: grantFor({ canSend: false }) });
    const refused = await request(denied.app).post("/api/agent/v1/work-items").set(auth).send({ title: "Checkout redesign" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe(AGENT_ERROR.profileScope);
    expect(denied.profileDeps.createItem).not.toHaveBeenCalled();

    const { app, profileDeps } = makeProfileApp();
    const post = (body: unknown) => request(app).post("/api/agent/v1/work-items").set(auth).send(body as object);
    expect((await post({ title: "Checkout redesign", userId: 9 })).status).toBe(400);
    expect((await post({ title: "x".repeat(161) })).status).toBe(400);
    expect((await post({ title: "   " })).status).toBe(400);
    expect((await post({ title: "Checkout redesign", kind: "book" })).status).toBe(400);
    expect((await post({ title: "Checkout redesign", url: "ftp://acme.com/case" })).status).toBe(400);
    expect((await post({ title: "Checkout redesign", pinned: "yes" })).status).toBe(400);
    expect(profileDeps.createItem).not.toHaveBeenCalled();
  });

  it("adds the work on the grant owner with 201 and maps the plan's showcase limit to 409", async () => {
    const { app, profileDeps, recordEvent } = makeProfileApp();
    const res = await request(app).post("/api/agent/v1/work-items").set(auth).send({ title: "Checkout redesign", kind: "project", source: "Acme", url: "https://acme.com/case", pinned: true, visibleOnProfile: true });
    expect(res.status).toBe(201);
    expect(profileDeps.createItem).toHaveBeenCalledWith(7, { title: "Checkout redesign", kind: "project", source: "Acme", url: "https://acme.com/case", pinned: true, visibleOnProfile: true });
    expect(res.body.item).toEqual(itemView());
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.work_item_create", outcome: "success", detail: "work item 41" }));

    const limited = makeProfileApp({ profileDeps: { createItem: vi.fn(async () => { throw new PlanLimitError("showcase_pieces", 3, "Showcases hold up to 3 pieces of work."); }) } });
    const cap = await request(limited.app).post("/api/agent/v1/work-items").set(auth).send({ title: "Checkout redesign" });
    expect(cap.status).toBe(409);
    expect(cap.body).toEqual({ error: "Showcases hold up to 3 pieces of work.", code: "plan_limit", limit: "showcase_pieces", cap: 3 });
    expect(limited.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.work_item_create", outcome: "denied", detail: "work item limit" }));
  });

  it("edits only the grant owner's own work and answers 404 for a foreign item and 400 for a bad id", async () => {
    const denied = makeProfileApp({ grant: grantFor({ canSend: false }) });
    expect((await request(denied.app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2" })).status).toBe(403);
    expect(denied.profileDeps.updateItem).not.toHaveBeenCalled();

    const { app, profileDeps } = makeProfileApp();
    expect((await request(app).patch("/api/agent/v1/work-items/0").set(auth).send({ title: "Checkout v2" })).status).toBe(400);
    expect((await request(app).patch("/api/agent/v1/work-items/abc").set(auth).send({ title: "Checkout v2" })).status).toBe(400);
    expect((await request(app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2", userId: 9 })).status).toBe(400);
    expect(profileDeps.updateItem).not.toHaveBeenCalled();
    const res = await request(app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2" });
    expect(res.status).toBe(200);
    expect(profileDeps.updateItem).toHaveBeenCalledWith(7, 41, { title: "Checkout v2" });
    expect(res.body.item).toEqual(itemView());

    const foreign = makeProfileApp({ profileDeps: { updateItem: vi.fn(async () => { throw new Error("This work item is not in your account"); }) } });
    const missing = await request(foreign.app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2" });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe("This work item is not in your account");
  });

  it("removes only the grant owner's own work and answers 404 for a foreign item", async () => {
    const denied = makeProfileApp({ grant: grantFor({ canSend: false }) });
    expect((await request(denied.app).delete("/api/agent/v1/work-items/41").set(auth)).status).toBe(403);
    expect(denied.profileDeps.deleteItem).not.toHaveBeenCalled();

    const { app, profileDeps } = makeProfileApp();
    expect((await request(app).delete("/api/agent/v1/work-items/abc").set(auth)).status).toBe(400);
    const res = await request(app).delete("/api/agent/v1/work-items/41").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true, id: 41 });
    expect(profileDeps.deleteItem).toHaveBeenCalledWith(7, 41);

    const foreign = makeProfileApp({ profileDeps: { deleteItem: vi.fn(async () => { throw new Error("This work item is not in your account"); }) } });
    expect((await request(foreign.app).delete("/api/agent/v1/work-items/41").set(auth)).status).toBe(404);
  });

  it("names no profile text, handle, city or resume in any audit detail", async () => {
    const { app, events } = makeProfileApp();
    await request(app).get("/api/agent/v1/profile").set(auth);
    await request(app).put("/api/agent/v1/profile").set(auth).send({ headline: "Staff designer", handle: "asha" });
    await request(app).patch("/api/agent/v1/profile/setup").set(auth).send({ city: "Pune" });
    await request(app).post("/api/agent/v1/work-items").set(auth).send({ title: "Checkout redesign" });
    await request(app).patch("/api/agent/v1/work-items/41").set(auth).send({ title: "Checkout v2" });
    await request(app).delete("/api/agent/v1/work-items/41").set(auth);
    for (const entry of events) {
      const detail = (entry as { detail?: string | null }).detail ?? "";
      expect(detail).not.toMatch(/Asha|Staff designer|asha|Pune|Checkout|Figma|asha-rao/i);
    }
    expect(events.map((entry) => (entry as { action: string }).action)).toEqual([
      "agent.profile", "agent.profile_update", "agent.profile_setup_update",
      "agent.work_item_create", "agent.work_item_update", "agent.work_item_delete",
    ]);
  });
});

describe("AGENT-ACT-coverage-invite: the owner's company-coverage invitation link through the agent API (D-443)", () => {
  const waitingRow = (overrides: Record<string, unknown> = {}) => ({
    id: 51,
    title: "Senior Designer",
    targetRoleUrl: "https://jobs.wipro.com/role/51",
    companyDomain: "wipro.com",
    compensation: null,
    status: "pending",
    referrerId: null,
    waitingForCoverage: true,
    referrerMessage: null,
    unreadMessageCount: 0,
    attachmentCount: 0,
    createdAt: new Date("2026-12-20T10:00:00Z"),
    updatedAt: new Date("2026-12-21T10:00:00Z"),
    ...overrides,
  });
  const asReferrals = (rows: Array<Record<string, unknown>>) =>
    rows as unknown as Awaited<ReturnType<typeof db.listJobSeekerCompanyReferrals>>;

  afterEach(() => vi.restoreAllMocks());

  it("projects the owner's active coverage code onto their own waiting request row", async () => {
    vi.spyOn(db, "listJobSeekerCompanyReferrals").mockResolvedValue(asReferrals([waitingRow()]));
    const codes = vi.spyOn(db, "listActiveCoverageInviteCodesForRequests").mockResolvedValue(new Map([[51, "code-51"]]));
    const { listRequests } = createSeekerAgentSourceDeps();
    const rows = await listRequests(7);
    expect(codes).toHaveBeenCalledWith(7, [51]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 51, coverageInviteCode: "code-51" });
  });

  it("carries no code on a covered, non-waiting or referrer-assigned row", async () => {
    const rows = [
      waitingRow({ id: 51 }),
      waitingRow({ id: 52, waitingForCoverage: false }),
      waitingRow({ id: 53, status: "approved", referrerId: 88 }),
      waitingRow({ id: 54, waitingForCoverage: 0 }),
    ];
    vi.spyOn(db, "listJobSeekerCompanyReferrals").mockResolvedValue(asReferrals(rows));
    const codes = vi.spyOn(db, "listActiveCoverageInviteCodesForRequests").mockResolvedValue(
      new Map([[51, "code-51"], [52, "code-52"], [53, "code-53"], [54, "code-54"]]),
    );
    const { listRequests } = createSeekerAgentSourceDeps();
    const listed = await listRequests(7);
    expect(codes).toHaveBeenCalledWith(7, [51]);
    expect(listed.find(row => row.id === 51)).toMatchObject({ coverageInviteCode: "code-51" });
    for (const id of [52, 53, 54]) {
      expect("coverageInviteCode" in (listed.find(row => row.id === id) ?? {})).toBe(false);
    }
  });

  it("never attaches a code that is not the lookup's answer for that row", async () => {
    vi.spyOn(db, "listJobSeekerCompanyReferrals").mockResolvedValue(asReferrals([waitingRow({ id: 51 })]));
    vi.spyOn(db, "listActiveCoverageInviteCodesForRequests").mockResolvedValue(new Map([[999, "foreign-code"]]));
    const { listRequests } = createSeekerAgentSourceDeps();
    const rows = await listRequests(7);
    expect(rows).toHaveLength(1);
    expect("coverageInviteCode" in rows[0]).toBe(false);
  });

  it("does not call the invite read when no request is waiting for coverage", async () => {
    vi.spyOn(db, "listJobSeekerCompanyReferrals").mockResolvedValue(asReferrals([waitingRow({ waitingForCoverage: false })]));
    const codes = vi.spyOn(db, "listActiveCoverageInviteCodesForRequests").mockResolvedValue(new Map());
    const { listRequests } = createSeekerAgentSourceDeps();
    const rows = await listRequests(7);
    expect(codes).not.toHaveBeenCalled();
    expect("coverageInviteCode" in rows[0]).toBe(false);
  });

  it("still lists the row without a code when the invite projection fails", async () => {
    vi.spyOn(db, "listJobSeekerCompanyReferrals").mockResolvedValue(asReferrals([waitingRow()]));
    vi.spyOn(db, "listActiveCoverageInviteCodesForRequests").mockRejectedValue(new Error("coverage read failed"));
    const { listRequests } = createSeekerAgentSourceDeps();
    const rows = await listRequests(7);
    expect(rows).toHaveLength(1);
    expect("coverageInviteCode" in rows[0]).toBe(false);
  });

  it("answers the same code on GET /api/agent/v1/requests and keeps the whitelist closed", async () => {
    const withCode = makeApp({ rows: [sourceRow({ status: "pending", waitingForCoverage: true, referrerId: null, coverageInviteCode: "code-51" })] });
    const ok = await request(withCode.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(ok.status).toBe(200);
    expect(ok.body.requests[0].coverageInviteCode).toBe("code-51");
    expect(JSON.stringify(ok.body)).not.toMatch(/referrerId|referrerName|referrerTitle|Priya Sharma|Design Lead/);

    const without = makeApp({ rows: [sourceRow()] });
    const none = await request(without.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(none.status).toBe(200);
    expect("coverageInviteCode" in none.body.requests[0]).toBe(false);

    const odd = makeApp({ rows: [sourceRow({ coverageInviteCode: 12345 })] });
    const notString = await request(odd.app).get("/api/agent/v1/requests").set("Authorization", `Bearer ${KEY}`);
    expect(notString.status).toBe(200);
    expect("coverageInviteCode" in notString.body.requests[0]).toBe(false);
  });
});
