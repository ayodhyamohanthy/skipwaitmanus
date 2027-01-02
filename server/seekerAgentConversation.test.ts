// D-443 (2), D-634 (AGENT-ACT-conversation): an agent holding the grant
// owner's live key reads the accepted referral conversation and replies on the
// exact same participant, block, rate-limit, money-guard and idempotency rules
// as the person's own /api/company-referrals/:requestId/conversation routes.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages, notifications, referralRequests } from "../drizzle/schema";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { listReferralConversation, ReferralConversationConflictError, sendReferralConversationMessage } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const IDEMPOTENCY = "agent-conversation-key-0001";
const MESSAGE_TIME = new Date("2026-12-19T08:05:00.000Z");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "conversation-assistant", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type MessageRow = { id: number; body: string; createdAt: Date; isMine: boolean };

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  messages?: MessageRow[];
  progress?: { status: string; referenceId?: string | null };
  sendResult?: { id: number; createdAt: Date; replayed: boolean };
  recentCount?: number;
  blockedIds?: number[];
  blockedThrows?: boolean;
  listError?: Error;
  progressError?: Error;
  sendError?: Error;
  omit?: ("block" | "list" | "progress" | "send" | "count")[];
} = {}) {
  const messages: MessageRow[] = options.messages ?? [
    { id: 101, body: "Thanks for accepting the referral.", createdAt: new Date("2026-12-19T08:00:00.000Z"), isMine: true },
    { id: 102, body: "Happy to help - what time works?", createdAt: MESSAGE_TIME, isMine: false },
  ];
  const recordEvent = vi.fn(async () => undefined);
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const deps = {
    listReferralConversation: vi.fn(async () => { if (options.listError) throw options.listError; return messages; }),
    getApprovedReferralProgressStatus: vi.fn(async () => { if (options.progressError) throw options.progressError; return options.progress ?? { status: "intro_made", referenceId: "TC-4410" }; }),
    sendReferralConversationMessage: vi.fn(async () => {
      if (options.sendError) throw options.sendError;
      return options.sendResult ?? { id: 901, createdAt: new Date("2026-12-19T08:59:00.000Z"), replayed: false };
    }),
    countRecentMessagesBySender: vi.fn(async () => options.recentCount ?? 0),
    getBlockedReferralRequestIds: vi.fn(async (_userId: number, ids: number[]) => {
      if (options.blockedThrows) throw new Error("userBlocks missing");
      return new Set(ids.filter(id => (options.blockedIds ?? []).includes(id)));
    }),
  };
  const omit = new Set(options.omit ?? []);
  const grant = "grant" in options ? options.grant : grantFor();
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    ...(omit.has("list") ? {} : { listReferralConversation: deps.listReferralConversation }),
    ...(omit.has("progress") ? {} : { getApprovedReferralProgressStatus: deps.getApprovedReferralProgressStatus }),
    ...(omit.has("send") ? {} : { sendReferralConversationMessage: deps.sendReferralConversationMessage }),
    ...(omit.has("count") ? {} : { countRecentMessagesBySender: deps.countRecentMessagesBySender }),
    ...(omit.has("block") ? {} : { getBlockedReferralRequestIds: deps.getBlockedReferralRequestIds }),
    now: () => NOW.getTime(),
  });
  return { app, deps, recordEvent, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const getConversation = (app: express.Express, requestId = "31") =>
  request(app).get(`/api/agent/v1/requests/${requestId}/conversation`).set("Authorization", `Bearer ${KEY}`);

const postConversation = (app: express.Express, body: unknown = { body: "Hello referrer" }, key = IDEMPOTENCY, requestId = "31") =>
  request(app).post(`/api/agent/v1/requests/${requestId}/conversation`).set("Authorization", `Bearer ${KEY}`).set("Idempotency-Key", key).send(body as object);

describe("GET /api/agent/v1/requests/:requestId/conversation (D-443, D-634)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const { app, deps, findGrantByKeyHash, recordEvent } = makeApp({ enabled: false });
    const res = await getConversation(app);
    expect(res.status).toBe(404);
    expect(findGrantByKeyHash).not.toHaveBeenCalled();
    expect(deps.listReferralConversation).not.toHaveBeenCalled();
    expect(recordEvent).not.toHaveBeenCalled();
  });

  it("reads the grant owner's own accepted conversation with the whitelisted view, progress and a body-free audit event", async () => {
    const { app, deps, recordEvent } = makeApp({
      messages: [
        { id: 101, body: "Thanks for accepting the referral.", createdAt: new Date("2026-12-19T08:00:00.000Z"), isMine: true },
        { id: 102, body: "Please pay me ₹500 before I refer you.", createdAt: MESSAGE_TIME, isMine: false },
      ],
    });
    const res = await getConversation(app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(deps.getBlockedReferralRequestIds).toHaveBeenCalledWith(7, [31]);
    expect(deps.listReferralConversation).toHaveBeenCalledWith(7, 31);
    expect(deps.getApprovedReferralProgressStatus).toHaveBeenCalledWith(7, 31);
    expect(res.body).toEqual({
      messages: [
        { id: 101, body: "Thanks for accepting the referral.", createdAt: "2026-12-19T08:00:00.000Z", isMine: true },
        { id: 102, body: "Please pay me ₹500 before I refer you.", createdAt: MESSAGE_TIME.toISOString(), isMine: false, moneyRequest: true },
      ],
      progressStatus: "intro_made",
      referenceId: "TC-4410",
    });
    expect(Object.keys(res.body.messages[0]).sort()).toEqual(["body", "createdAt", "id", "isMine"]);
    expect(res.body.messages[0]).not.toHaveProperty("senderId");
    expect(res.body.messages[0]).not.toHaveProperty("recipientId");

    const events = recordEvent.mock.calls.map(([event]) => event as { action: string; outcome: string; detail?: string });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "agent.conversation_read", outcome: "success" });
    expect(events[0].detail).toContain("request 31");
    expect(events[0].detail).toContain("messages 2");
    expect(JSON.stringify(events)).not.toContain("Thanks for accepting");
    expect(JSON.stringify(events)).not.toContain("pay me");
  });

  it("answers a blocked pair with the person route's neutral 404 and a block-check failure with 503", async () => {
    const blocked = makeApp({ blockedIds: [31] });
    const blockedRes = await getConversation(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: AGENT_ERROR.conversationBlocked, code: "conversation_blocked"});
    expect(blocked.deps.listReferralConversation).not.toHaveBeenCalled();
    const blockedEvents = blocked.recordEvent.mock.calls.map(([event]) => event as { action: string; outcome: string });
    expect(blockedEvents).toContainEqual(expect.objectContaining({ action: "agent.conversation_read", outcome: "denied" }));

    const unavailable = makeApp({ blockedThrows: true });
    const unavailableRes = await getConversation(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: "This private request is unavailable right now", code: "conversation_block_check_unavailable"});
    expect(unavailableRes.headers["cache-control"]).toBe("private, no-store");
    expect(unavailable.deps.listReferralConversation).not.toHaveBeenCalled();
  });

  it("maps foreign/unknown requests to 404, unaccepted ones to 409, and an unavailable store to 503", async () => {
    const foreign = makeApp({ listError: new Error("This conversation is not available to you") });
    const foreignRes = await getConversation(foreign.app);
    expect(foreignRes.status).toBe(404);
    expect(foreignRes.body.error).toMatch(/not available to you/i);
    expect(foreign.deps.getApprovedReferralProgressStatus).not.toHaveBeenCalled();

    const unaccepted = makeApp({ listError: new Error("Conversation is only available after the referral is accepted") });
    const unacceptedRes = await getConversation(unaccepted.app);
    expect(unacceptedRes.status).toBe(409);
    expect(unacceptedRes.body.error).toMatch(/only available after the referral is accepted/i);

    const unavailable = makeApp({ listError: new Error("Database unavailable") });
    const unavailableRes = await getConversation(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.conversationUnavailable, code: "conversation_unavailable"});

    const missing = makeApp({ omit: ["list"] });
    expect((await getConversation(missing.app)).status).toBe(503);
    const missingProgress = makeApp({ omit: ["progress"] });
    expect((await getConversation(missingProgress.app)).status).toBe(503);
  });

  it("rejects an invalid request id with 400 and enforces the existing grant guard", async () => {
    const { app, deps } = makeApp();
    for (const bad of ["0", "-2", "abc", "12.5"]) {
      const res = await getConversation(app, bad);
      expect(res.status, bad).toBe(400);
    }
    expect(deps.listReferralConversation).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1000) }) });
    const revokedRes = await getConversation(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.deps.listReferralConversation).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1000) }) });
    expect((await getConversation(expired.app)).status).toBe(401);

    const paused = makeApp({ paused: true });
    expect((await getConversation(paused.app)).status).toBe(403);

    const disallowed = makeApp({ allowed: false });
    expect((await getConversation(disallowed.app)).status).toBe(404);
  });

  it("refuses an over-cap grant call exactly as the other agent routes do", async () => {
    const { app } = makeApp({ grant: grantFor({ id: 4242 }) });
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) {
      const res = await getConversation(app);
      expect(res.status, `call ${call + 1}`).toBe(200);
    }
    const over = await getConversation(app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("POST /api/agent/v1/requests/:requestId/conversation (D-443, D-634)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const { app, deps, findGrantByKeyHash, recordEvent } = makeApp({ enabled: false });
    const res = await postConversation(app);
    expect(res.status).toBe(404);
    expect(findGrantByKeyHash).not.toHaveBeenCalled();
    expect(deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(recordEvent).not.toHaveBeenCalled();
  });

  it("requires the send scope before touching the store", async () => {
    const { app, deps, recordEvent } = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postConversation(app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.conversationScope, code: "conversation_scope"});
    expect(deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(deps.countRecentMessagesBySender).not.toHaveBeenCalled();
    expect(deps.getBlockedReferralRequestIds).not.toHaveBeenCalled();
    expect(recordEvent.mock.calls.map(([event]) => event as { action: string }).some(event => event.action === "agent.conversation_message_sent")).toBe(true);
  });

  it("requires a valid Idempotency-Key header before body or store work", async () => {
    const { app, deps } = makeApp();
    for (const key of ["", "short-key", "has spaces in the key", "x".repeat(65)]) {
      const res = await request(app).post("/api/agent/v1/requests/31/conversation").set("Authorization", `Bearer ${KEY}`).set("Idempotency-Key", key).send({ body: "Hello referrer" });
      expect(res.status, JSON.stringify(key)).toBe(428);
      expect(res.body).toEqual({ error: AGENT_ERROR.conversationKey, code: "conversation_key"});
    }
    const missing = await request(app).post("/api/agent/v1/requests/31/conversation").set("Authorization", `Bearer ${KEY}`).send({ body: "Hello referrer" });
    expect(missing.status).toBe(428);
    expect(deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(deps.countRecentMessagesBySender).not.toHaveBeenCalled();
  });

  it("rejects an invalid request id or body with the person route's plain messages", async () => {
    const { app, deps } = makeApp();
    expect((await postConversation(app, { body: "Hello referrer" }, IDEMPOTENCY, "0")).status).toBe(400);
    for (const bad of [{}, { body: "   " }, { body: 42 }, { body: null }]) {
      const res = await postConversation(app, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body).toEqual({ error: "Write a message before sending", code: "message_required"});
    }
    const tooLong = await postConversation(app, { body: "x".repeat(3001) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toEqual({ error: "Messages can be up to 3,000 characters", code: "message_too_long"});
    expect(deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(deps.countRecentMessagesBySender).not.toHaveBeenCalled();
  });

  it("answers a blocked pair with the person route's neutral 404 and a block-check failure with 503", async () => {
    const blocked = makeApp({ blockedIds: [31] });
    const blockedRes = await postConversation(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: AGENT_ERROR.conversationBlocked, code: "conversation_blocked"});
    expect(blocked.deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(blocked.deps.countRecentMessagesBySender).not.toHaveBeenCalled();

    const unavailable = makeApp({ blockedThrows: true });
    const unavailableRes = await postConversation(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: "This private request is unavailable right now", code: "conversation_block_check_unavailable"});
    expect(unavailableRes.headers["cache-control"]).toBe("private, no-store");
    expect(unavailable.deps.sendReferralConversationMessage).not.toHaveBeenCalled();
  });

  it("applies the 30-messages-per-hour sender limit with Retry-After", async () => {
    const { app, deps, recordEvent } = makeApp({ recentCount: 30 });
    const res = await postConversation(app);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: AGENT_ERROR.conversationRateLimited, code: "conversation_rate_limited"});
    expect(res.headers["retry-after"]).toBe("60");
    expect(deps.countRecentMessagesBySender).toHaveBeenCalledWith(7, new Date(NOW.getTime() - HOUR));
    expect(deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    expect(recordEvent.mock.calls.map(([event]) => event as { action: string }).some(event => event.action === "agent.conversation_message_sent")).toBe(true);
  });

  it("sends one message with the person's own body rules, key and audit evidence without the text", async () => {
    const { app, deps, recordEvent } = makeApp();
    const res = await postConversation(app, { body: "  Hello referrer, Tuesday works.  " });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(deps.sendReferralConversationMessage).toHaveBeenCalledWith(7, 31, "Hello referrer, Tuesday works.", IDEMPOTENCY);
    expect(res.body).toEqual({
      message: { id: 901, body: "Hello referrer, Tuesday works.", createdAt: "2026-12-19T08:59:00.000Z", isMine: true },
      replayed: false,
    });
    const events = recordEvent.mock.calls.map(([event]) => event as { action: string; outcome: string; detail?: string });
    const sentEvent = events.find(event => event.action === "agent.conversation_message_sent");
    expect(sentEvent).toMatchObject({ outcome: "success" });
    expect(sentEvent?.detail).toContain("request 31");
    expect(sentEvent?.detail).toContain(`bodyLength ${"Hello referrer, Tuesday works.".length}`);
    expect(sentEvent?.detail).toContain("replayed false");
    expect(JSON.stringify(events)).not.toContain("Tuesday works");
  });

  it("replays the same message on the same key and body as 200 without another money-guard event", async () => {
    const body = "Please pay me ₹500 before I refer you.";
    const { app, deps, recordEvent } = makeApp({ sendResult: { id: 901, createdAt: new Date("2026-12-19T08:59:00.000Z"), replayed: true } });
    const res = await postConversation(app, { body });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: { id: 901, body, createdAt: "2026-12-19T08:59:00.000Z", isMine: true },
      replayed: true,
    });
    expect(deps.sendReferralConversationMessage).toHaveBeenCalledTimes(1);
    const events = recordEvent.mock.calls.map(([event]) => event as { action: string; detail?: string });
    const sentEvent = events.find(event => event.action === "agent.conversation_message_sent");
    expect(sentEvent?.detail).toContain("replayed true");
    expect(events.some(event => event.action === "chat.money_request_detected")).toBe(false);
  });

  it("records the money-request guard for a money-asking message with bodyLength only", async () => {
    const body = "Please pay me ₹500 before I refer you.";
    const { app, recordEvent } = makeApp();
    const res = await postConversation(app, { body });
    expect(res.status).toBe(201);
    const events = recordEvent.mock.calls.map(([event]) => event as { action: string; outcome: string; detail?: string });
    const guard = events.filter(event => event.action === "chat.money_request_detected");
    expect(guard).toHaveLength(1);
    expect(guard[0]).toMatchObject({ outcome: "success" });
    expect(guard[0].detail).toContain(`bodyLength ${body.length}`);
    expect(JSON.stringify(events)).not.toContain("pay me");
    expect(JSON.stringify(events)).not.toContain("₹500");
  });

  it("maps conflicts to 409, foreign or unaccepted requests to 404/409, and an unavailable store to 503", async () => {
    const conflict = makeApp({ sendError: new ReferralConversationConflictError() });
    const conflictRes = await postConversation(conflict.app);
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body).toEqual({ error: AGENT_ERROR.conversationConflict, code: "conversation_conflict"});

    const foreign = makeApp({ sendError: new Error("This conversation is not available to you") });
    const foreignRes = await postConversation(foreign.app);
    expect(foreignRes.status).toBe(404);
    expect(foreignRes.body.error).toMatch(/not available to you/i);

    const unaccepted = makeApp({ sendError: new Error("Conversation is only available after the referral is accepted") });
    const unacceptedRes = await postConversation(unaccepted.app);
    expect(unacceptedRes.status).toBe(409);
    expect(unacceptedRes.body.error).toMatch(/only available after the referral is accepted/i);

    const unavailable = makeApp({ sendError: new Error("Database unavailable") });
    const unavailableRes = await postConversation(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.conversationUnavailable, code: "conversation_unavailable"});

    const missing = makeApp({ omit: ["send"] });
    expect((await postConversation(missing.app)).status).toBe(503);
    const missingCount = makeApp({ omit: ["count"] });
    expect((await postConversation(missingCount.app)).status).toBe(503);
    const missingBlock = makeApp({ omit: ["block"] });
    expect((await postConversation(missingBlock.app)).status).toBe(503);
  });

  it("refuses a revoked or expired grant with 401 before reading or sending", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1000) }) });
    const revokedRes = await postConversation(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revoked.deps.sendReferralConversationMessage).not.toHaveBeenCalled();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1000) }) });
    expect((await postConversation(expired.app)).status).toBe(401);
    expect(expired.deps.sendReferralConversationMessage).not.toHaveBeenCalled();
  });
});

describe("conversation store idempotency (D-443, D-634)", () => {
  const store = createInMemoryDrizzle();
  const seed = (requestStatus: string) => store.reset([
    [referralRequests, [
      { id: 31, jobSeekerId: 7, referrerId: 8, status: requestStatus } as Row,
      { id: 32, jobSeekerId: 7, referrerId: 8, status: "approved" } as Row,
    ]],
    [messages, []],
    [notifications, []],
  ]);

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    dbMocks.createPool.mockResolvedValue({});
    dbMocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("creates one message and one notification on the first keyed send, storing the key and fingerprint", async () => {
    seed("approved");
    const result = await sendReferralConversationMessage(7, 31, "  Hello referrer  ", IDEMPOTENCY);
    expect(result).toMatchObject({ replayed: false });
    expect(result.createdAt).toBeInstanceOf(Date);
    const rows = store.rows(messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: result.id, senderId: 7, recipientId: 8, body: "Hello referrer", referralRequestId: 31, idempotencyKey: IDEMPOTENCY });
    expect(String(rows[0]?.requestFingerprint)).toMatch(/^[a-f0-9]{64}$/);
    const notices = store.rows(notifications);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ userId: 8, kind: "message_new", refId: 31 });
  });

  it("replays the same key and body as the stored message with no second message or notification", async () => {
    seed("approved");
    const first = await sendReferralConversationMessage(7, 31, "Hello referrer", IDEMPOTENCY);
    const replay = await sendReferralConversationMessage(7, 31, "  Hello referrer  ", IDEMPOTENCY);
    expect(replay).toMatchObject({ id: first.id, replayed: true });
    expect(store.rows(messages)).toHaveLength(1);
    expect(store.rows(notifications)).toHaveLength(1);
  });

  it("conflicts on the same key with another body or another request, leaving the first message untouched", async () => {
    seed("approved");
    await sendReferralConversationMessage(7, 31, "Hello referrer", IDEMPOTENCY);
    await expect(sendReferralConversationMessage(7, 31, "Different body", IDEMPOTENCY)).rejects.toBeInstanceOf(ReferralConversationConflictError);
    await expect(sendReferralConversationMessage(7, 32, "Hello referrer", IDEMPOTENCY)).rejects.toBeInstanceOf(ReferralConversationConflictError);
    expect(store.rows(messages)).toHaveLength(1);
    expect(store.rows(notifications)).toHaveLength(1);
  });

  it("keeps the person's unkeyed send unchanged and allows repeated null keys", async () => {
    seed("approved");
    const first = await sendReferralConversationMessage(7, 31, "Hello");
    expect(first).toEqual({ id: expect.any(Number) });
    expect(first).not.toHaveProperty("replayed");
    await sendReferralConversationMessage(7, 31, "Hello again");
    const rows = store.rows(messages);
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.idempotencyKey === null && row.requestFingerprint === null)).toBe(true);
    expect(store.rows(notifications)).toHaveLength(2);
  });

  it("refuses a foreign or unaccepted request with no message or notification written", async () => {
    seed("approved");
    await expect(sendReferralConversationMessage(9, 31, "Hi", IDEMPOTENCY)).rejects.toThrow(/not available to you/i);
    expect(store.rows(messages)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);

    seed("pending");
    await expect(sendReferralConversationMessage(7, 31, "Hi", IDEMPOTENCY)).rejects.toThrow(/only available after the referral is accepted/i);
    expect(store.rows(messages)).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("marks only the reader's received messages read on list and returns the whitelisted isMine view", async () => {
    const earlier = new Date("2026-12-19T08:00:00.000Z");
    const later = new Date("2026-12-19T08:10:00.000Z");
    store.reset([
      [referralRequests, [{ id: 31, jobSeekerId: 7, referrerId: 8, status: "approved" } as Row]],
      [messages, [
        { id: 501, senderId: 8, recipientId: 7, body: "Question for you", referralRequestId: 31, readAt: null, createdAt: earlier, idempotencyKey: null, requestFingerprint: null } as Row,
        { id: 502, senderId: 7, recipientId: 8, body: "My reply", referralRequestId: 31, readAt: null, createdAt: later, idempotencyKey: null, requestFingerprint: null } as Row,
      ]],
      [notifications, []],
    ]);
    const listed = await listReferralConversation(7, 31);
    expect(listed).toEqual([
      { id: 501, body: "Question for you", createdAt: earlier, isMine: false },
      { id: 502, body: "My reply", createdAt: later, isMine: true },
    ]);
    const rows = store.rows(messages);
    expect(rows.find(row => row.id === 501)?.readAt).toBeInstanceOf(Date);
    expect(rows.find(row => row.id === 502)?.readAt).toBeNull();
  });
});
