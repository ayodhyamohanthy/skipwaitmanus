// AGENT-ACT-dms (D-443 (2), D-867): an agent acting for a seeker lists and reads the person's
// own direct-message threads and sends a message through the same DM store and gates the
// person's own /api/dms routes use. Any live grant reads; sending needs the existing `send`
// scope; every call records one audit event whose detail carries only the member id, body
// length and replay flag — never the message body or the counterpart's label.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentDmSendResponseSchema, agentDmThreadResponseSchema, agentDmThreadsResponseSchema } from "../shared/seekerAgents";
import { DM_FOLLOW_REQUIRED, DM_REFERRER_ACCEPTANCE_ERROR, DM_REFERRER_ACCEPTANCE_REASON } from "../shared/directMessages";
import { DirectMessageConflictError, DirectMessageFollowRequiredError, DirectMessageRateLimitError, DirectMessageUnavailableError } from "./db";
import { DirectMessageReferrerGateError } from "./dmReferrerGate";
import { DM_REFUSAL_LIMIT_ERROR, DM_REFUSAL_LIMITED_REASON } from "./dmRefusalLimit";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const IDEMPOTENCY = "agent-dm-key-00000001";
const DM_BODY = "Thanks, I will reply tomorrow.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "dm-assistant", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const THREAD_SUMMARY = {
  counterpartUserId: 12, counterpartLabel: "Member", lastMessageBody: "Happy to help - what time works?",
  lastMessageIsMine: false, lastMessageAt: "2026-12-20T08:05:00.000Z", unreadCount: 1,
};
const THREAD = {
  counterpartUserId: 12, counterpartLabel: "Member",
  messages: [
    { id: 101, body: "Thanks for accepting the referral.", createdAt: "2026-12-20T08:00:00.000Z", isMine: true },
    { id: 102, body: "Happy to help - what time works?", createdAt: "2026-12-20T08:05:00.000Z", isMine: false },
  ],
};
const SEND_RESULT = { id: 901, replayed: false };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  listThreads: ReturnType<typeof vi.fn>;
  thread: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  threadExists: ReturnType<typeof vi.fn>;
  recipientExists: ReturnType<typeof vi.fn>;
  mutualFollow: ReturnType<typeof vi.fn>;
  referrerGate: ReturnType<typeof vi.fn>;
  recentRefusals: ReturnType<typeof vi.fn>;
  countRecentMessagesBySender: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dmsDep?: false;
  listResult?: unknown[];
  listError?: unknown;
  threadResult?: unknown;
  threadError?: unknown;
  sendResult?: { id: number; replayed: boolean };
  sendError?: unknown;
  threadExists?: boolean;
  recipientExists?: boolean;
  mutualFollow?: boolean;
  gate?: unknown;
  recentRefusals?: number;
  recentCount?: number;
} = {}): Harness {
  const events: Harness["events"] = [];
  const listThreads = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [THREAD_SUMMARY];
  });
  const thread = vi.fn(async () => {
    if (options.threadError) throw options.threadError;
    return "threadResult" in options ? options.threadResult : THREAD;
  });
  const send = vi.fn(async () => {
    if (options.sendError) throw options.sendError;
    return options.sendResult ?? SEND_RESULT;
  });
  const threadExists = vi.fn(async () => options.threadExists ?? true);
  const recipientExists = vi.fn(async () => options.recipientExists ?? true);
  const mutualFollow = vi.fn(async () => options.mutualFollow ?? false);
  const referrerGate = vi.fn(async () => options.gate ?? { kind: "accepted" });
  const recentRefusals = vi.fn(async () => options.recentRefusals ?? 0);
  const countRecentMessagesBySender = vi.fn(async () => options.recentCount ?? 0);
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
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
    countRecentMessagesBySender: countRecentMessagesBySender as unknown as SeekerAgentRouteDeps["countRecentMessagesBySender"],
    now: () => NOW.getTime(),
    ...(options.dmsDep === false ? {} : {
      dms: {
        listThreads: listThreads as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["listThreads"],
        thread: thread as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["thread"],
        send: send as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["send"],
        threadExists: threadExists as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["threadExists"],
        recipientExists: recipientExists as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["recipientExists"],
        mutualFollow: mutualFollow as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["mutualFollow"],
        referrerGate: referrerGate as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["referrerGate"],
        recentRefusals: recentRefusals as unknown as NonNullable<SeekerAgentRouteDeps["dms"]>["recentRefusals"],
      },
    }),
  });
  return { app, events, listThreads, thread, send, threadExists, recipientExists, mutualFollow, referrerGate, recentRefusals, countRecentMessagesBySender, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const sendRequest = (app: express.Express, body: unknown = { body: DM_BODY }, key: string | null = IDEMPOTENCY) => {
  const req = auth(request(app).post("/api/agent/v1/dms/threads/12")).set("Content-Type", "application/json");
  if (key !== null) req.set("Idempotency-Key", key);
  return req.send(body);
};

describe("agent direct-messages switch (D-443 (2), D-867)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/dms/threads"))).status).toBe(404);
    expect((await auth(request(off.app).get("/api/agent/v1/dms/threads/12"))).status).toBe(404);
    expect((await sendRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.listThreads).not.toHaveBeenCalled();
    expect(off.thread).not.toHaveBeenCalled();
    expect(off.send).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dms dep is not wired", async () => {
    const app = makeApp({ dmsDep: false });
    expect((await auth(request(app.app).get("/api/agent/v1/dms/threads"))).status).toBe(503);
    expect((await auth(request(app.app).get("/api/agent/v1/dms/threads/12"))).status).toBe(503);
    const sent = await sendRequest(app.app);
    expect(sent.status).toBe(503);
    expect(sent.body).toEqual({ error: AGENT_ERROR.dmsUnavailable, code: "dms_unavailable"});
  });
});

describe("GET /api/agent/v1/dms/threads (D-443 (2), D-867)", () => {
  it("lets any live grant list only the grant owner's own threads", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/dms/threads"));
    expect(res.status).toBe(200);
    expect(agentDmThreadsResponseSchema.parse(res.body)).toEqual({ threads: [THREAD_SUMMARY] });
    expect(app.listThreads).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.dms_threads", outcome: "success", detail: "threads 1" }));
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/dms/threads"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.dmsUnavailable, code: "dms_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.dms_threads", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/dms/threads/:userId (D-443 (2), D-867)", () => {
  it("reads the grant owner's thread with the money-request flag and the send block", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get("/api/agent/v1/dms/threads/12"));
    expect(res.status).toBe(200);
    expect(agentDmThreadResponseSchema.parse(res.body)).toEqual({ thread: THREAD, sendBlock: null });
    expect(app.thread).toHaveBeenCalledWith(7, 12);
    expect(app.referrerGate).toHaveBeenCalledWith(7, 12);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.dm_thread", outcome: "success", detail: "member 12, messages 2" }));
  });

  it("flags a money-request message and returns the referrer send block", async () => {
    const app = makeApp({
      threadResult: { ...THREAD, messages: [{ id: 103, body: "Can you send me money for this?", createdAt: "2026-12-20T08:10:00.000Z", isMine: false }] },
      gate: { kind: "acceptance_required", senderRole: "member" },
    });
    const res = await auth(request(app.app).get("/api/agent/v1/dms/threads/12"));
    expect(res.status).toBe(200);
    expect(res.body.thread.messages[0].moneyRequest).toBe(true);
    expect(res.body.sendBlock).toEqual({ reason: DM_REFERRER_ACCEPTANCE_REASON, error: DM_REFERRER_ACCEPTANCE_ERROR, senderRole: "member" });
  });

  it("refuses an invalid or self id with 400 and a missing thread with 404", async () => {
    const app = makeApp();
    for (const id of ["0", "abc", "-1", "12345678901", "2147483648"]) {
      resetAgentCallWindowsForTest();
      const res = await auth(request(app.app).get(`/api/agent/v1/dms/threads/${id}`));
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "Invalid member", code: "invalid_member"});
    }
    resetAgentCallWindowsForTest();
    const self = await auth(request(app.app).get("/api/agent/v1/dms/threads/7"));
    expect(self.status).toBe(400);
    expect(self.body).toEqual({ error: "You cannot message yourself", code: "cannot_message_self"});
    resetAgentCallWindowsForTest();
    const missing = makeApp({ threadResult: undefined });
    const res = await auth(request(missing.app).get("/api/agent/v1/dms/threads/12"));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "No direct messages with this member yet", code: "no_direct_messages_yet"});
    expect(app.thread).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the store fails", async () => {
    const app = makeApp({ threadError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/dms/threads/12"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.dmsUnavailable, code: "dms_unavailable"});
  });
});

describe("POST /api/agent/v1/dms/threads/:userId (D-443 (2), D-867)", () => {
  it("sends with the exact grant.userId, recipient, body and idempotency key, and replays the same key", async () => {
    const app = makeApp();
    const res = await sendRequest(app.app);
    expect(res.status).toBe(201);
    expect(agentDmSendResponseSchema.parse(res.body)).toEqual({ message: { id: 901, replayed: false } });
    expect(app.send).toHaveBeenCalledWith(7, 12, DM_BODY, IDEMPOTENCY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.dm_send", outcome: "success", detail: `member 12, bodyLength ${DM_BODY.length}, replayed false` }));
    expect(JSON.stringify(app.events)).not.toMatch(/reply tomorrow|Member/);

    resetAgentCallWindowsForTest();
    const replay = makeApp({ sendResult: { id: 901, replayed: true } });
    const replayed = await sendRequest(replay.app);
    expect(replayed.status).toBe(200);
    expect(agentDmSendResponseSchema.parse(replayed.body)).toEqual({ message: { id: 901, replayed: true } });
    expect(replay.events).toContainEqual(expect.objectContaining({ action: "agent.dm_send", outcome: "success", detail: `member 12, bodyLength ${DM_BODY.length}, replayed true` }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await sendRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.dmsScope, code: "dms_scope"});
    expect(app.send).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.dm_send", outcome: "denied", detail: AGENT_ERROR.dmsScope }));
  });

  it("requires a valid Idempotency-Key header (428) and a 1-3,000-character body (400)", async () => {
    const app = makeApp();
    const missing = await sendRequest(app.app, { body: "hi" }, null);
    expect(missing.status).toBe(428);
    expect(missing.body).toEqual({ error: AGENT_ERROR.dmsKey, code: "dms_key"});
    const short = await sendRequest(app.app, { body: "hi" }, "short");
    expect(short.status).toBe(428);
    const empty = await sendRequest(app.app, { body: "   " });
    expect(empty.status).toBe(400);
    expect(empty.body).toEqual({ error: "Write a message before sending", code: "message_required"});
    const long = await sendRequest(app.app, { body: "x".repeat(3001) });
    expect(long.status).toBe(400);
    expect(long.body).toEqual({ error: "Messages can be up to 3,000 characters", code: "message_too_long"});
    expect(app.send).not.toHaveBeenCalled();
  });

  it("refuses an invalid or self id with 400 and a missing recipient with 404", async () => {
    const app = makeApp();
    const invalid = await auth(request(app.app).post("/api/agent/v1/dms/threads/0")).set("Idempotency-Key", IDEMPOTENCY).send({ body: "hi" });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "Invalid member", code: "invalid_member"});
    const self = await auth(request(app.app).post("/api/agent/v1/dms/threads/7")).set("Idempotency-Key", IDEMPOTENCY).send({ body: "hi" });
    expect(self.status).toBe(400);
    expect(self.body).toEqual({ error: "You cannot message yourself", code: "cannot_message_self"});
    resetAgentCallWindowsForTest();
    const missing = makeApp({ recipientExists: false });
    const res = await sendRequest(missing.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This member is not available", code: "member_not_available"});
    expect(missing.send).not.toHaveBeenCalled();
  });

  it("applies the referrer gate, the mutual-follow gate and the hourly refusal limit", async () => {
    const blocked = makeApp({ gate: { kind: "acceptance_required", senderRole: "member" } });
    const blockRes = await sendRequest(blocked.app);
    expect(blockRes.status).toBe(403);
    expect(blockRes.body).toEqual({ reason: DM_REFERRER_ACCEPTANCE_REASON, error: DM_REFERRER_ACCEPTANCE_ERROR, code: "referrer_acceptance_required", senderRole: "member" });
    expect(blocked.send).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const follow = makeApp({ gate: { kind: "not_referrer_pair" }, threadExists: false, mutualFollow: false });
    const followRes = await sendRequest(follow.app);
    expect(followRes.status).toBe(403);
    expect(followRes.body).toEqual({ ...DM_FOLLOW_REQUIRED, code: "mutual_follow_required" });
    expect(follow.send).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const limited = makeApp({ gate: { kind: "not_referrer_pair" }, threadExists: false, mutualFollow: false, recentRefusals: 10 });
    const limitedRes = await sendRequest(limited.app);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error).toBe(DM_REFUSAL_LIMIT_ERROR);
    expect(limitedRes.headers["retry-after"]).toBeDefined();
    expect(limited.events).toContainEqual(expect.objectContaining({ action: "agent.dm_send", outcome: "denied", detail: expect.stringContaining(DM_REFUSAL_LIMITED_REASON) }));
  });

  it("keeps the 30-per-hour sender limit and maps store conflicts, rate limits and missing members", async () => {
    const capped = makeApp({ recentCount: 30 });
    const cappedRes = await sendRequest(capped.app);
    expect(cappedRes.status).toBe(429);
    expect(cappedRes.headers["retry-after"]).toBe("60");
    expect(capped.send).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const conflict = makeApp({ sendError: new DirectMessageConflictError() });
    const conflictRes = await sendRequest(conflict.app);
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body).toEqual({ error: "This message key was already used for different content", code: "message_key_conflict"});

    resetAgentCallWindowsForTest();
    const rate = makeApp({ sendError: new DirectMessageRateLimitError(new Date(NOW.getTime() + 120_000)) });
    const rateRes = await sendRequest(rate.app);
    expect(rateRes.status).toBe(429);
    expect(rateRes.headers["retry-after"]).toBeDefined();

    resetAgentCallWindowsForTest();
    const gone = makeApp({ sendError: new Error("This member is not available") });
    const goneRes = await sendRequest(gone.app);
    expect(goneRes.status).toBe(404);
    expect(goneRes.body).toEqual({ error: "This member is not available", code: "member_not_available"});

    resetAgentCallWindowsForTest();
    const blockedMember = makeApp({ sendError: new DirectMessageUnavailableError() });
    const blockedRes = await sendRequest(blockedMember.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: "This member is not available", code: "member_not_available"});
    expect(JSON.stringify(blockedRes.body)).not.toMatch(/block/i);
    expect(blockedMember.events).toContainEqual(expect.objectContaining({ action: "agent.dm_send", outcome: "denied", detail: "member 12" }));

    resetAgentCallWindowsForTest();
    const gateError = makeApp({ sendError: new DirectMessageReferrerGateError({ reason: DM_REFERRER_ACCEPTANCE_REASON, error: DM_REFERRER_ACCEPTANCE_ERROR, senderRole: "member" }) });
    const gateRes = await sendRequest(gateError.app);
    expect(gateRes.status).toBe(403);
    expect(gateRes.body.reason).toBe(DM_REFERRER_ACCEPTANCE_REASON);

    resetAgentCallWindowsForTest();
    const followError = makeApp({ sendError: new DirectMessageFollowRequiredError() });
    const followRes = await sendRequest(followError.app);
    expect(followRes.status).toBe(403);
    expect(followRes.body).toEqual({ ...DM_FOLLOW_REQUIRED, code: "mutual_follow_required" });

    resetAgentCallWindowsForTest();
    const broken = makeApp({ sendError: new Error("Database unavailable") });
    const brokenRes = await sendRequest(broken.app);
    expect(brokenRes.status).toBe(503);
    expect(brokenRes.body).toEqual({ error: AGENT_ERROR.dmsUnavailable, code: "dms_unavailable"});
  });
});

describe("agent direct-messages auth refusals (D-443 (2), D-867)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/dms/threads"))).status).toBe(401);
    expect((await sendRequest(revoked.app)).status).toBe(401);
    expect(revoked.listThreads).not.toHaveBeenCalled();
    expect(revoked.send).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/dms/threads"))).status).toBe(401);
    expect((await sendRequest(expired.app)).status).toBe(401);
    expect(expired.listThreads).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get("/api/agent/v1/dms/threads"))).status).toBe(403);
    expect((await sendRequest(paused.app)).status).toBe(403);
    expect(paused.listThreads).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/dms/threads"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/dms/threads"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
