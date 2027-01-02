// AGENT-ACT-blocks (D-443 (2), D-722): an agent acting for a seeker can list the person's own
// blocks, add a block on the other participant of the person's own conversation and remove the
// person's own block through the exact same store functions the person's /api/blocks routes call.
// No member id, name or email reaches the agent; no reason text or other account id reaches the audit.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { BlockCheckUnavailableError } from "./blocksRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const BLOCK_ROW = { id: 51, blockedUserId: 88, reason: "Unwanted contact", createdAt: new Date("2026-12-18T10:00:00.000Z") };
const UNAVAILABLE = "Blocking is temporarily unavailable";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  block: ReturnType<typeof vi.fn>;
  unblock: ReturnType<typeof vi.fn>;
  findCounterpart: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  blocksDep?: false;
  listResult?: unknown;
  listError?: unknown;
  blockResult?: unknown;
  blockError?: unknown;
  unblockResult?: unknown;
  unblockError?: unknown;
  counterpartResult?: unknown;
  counterpartError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [BLOCK_ROW];
  });
  const findCounterpart = vi.fn(async () => {
    if (options.counterpartError) throw options.counterpartError;
    return options.counterpartResult ?? { counterpartUserId: 88 };
  });
  const block = vi.fn(async (_blockerUserId: number, blockedUserId: number, _reason: string | null) => {
    if (options.blockError) throw options.blockError;
    return options.blockResult ?? { id: 52, blockedUserId, created: true };
  });
  const unblock = vi.fn(async () => {
    if (options.unblockError) throw options.unblockError;
    return options.unblockResult ?? { unblocked: true as const };
  });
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
    now: () => NOW.getTime(),
    ...(options.blocksDep === false ? {} : {
      blocks: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["blocks"]>["list"],
        block: block as unknown as NonNullable<SeekerAgentRouteDeps["blocks"]>["block"],
        unblock: unblock as unknown as NonNullable<SeekerAgentRouteDeps["blocks"]>["unblock"],
        findCounterpart: findCounterpart as unknown as NonNullable<SeekerAgentRouteDeps["blocks"]>["findCounterpart"],
      },
    }),
  });
  return { app, events, list, block, unblock, findCounterpart, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getBlocks = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/blocks").set("Authorization", `Bearer ${key}`);
const postBlock = (app: express.Express, body: unknown = { referralRequestId: 31 }) =>
  auth(request(app).post("/api/agent/v1/blocks")).send(body as object);
const deleteBlock = (app: express.Express, id: string | number = 52, key = KEY) =>
  request(app).delete(`/api/agent/v1/blocks/${id}`).set("Authorization", `Bearer ${key}`);

describe("GET /api/agent/v1/blocks (D-443 (2), D-722)", () => {
  it("lists only the grant owner's own blocks with the strict whitelist and no member id, name or email", async () => {
    const h = makeApp();
    const res = await getBlocks(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledTimes(1);
    expect(h.list).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({ blocks: [{ id: 51, reason: "Unwanted contact", createdAt: "2026-12-18T10:00:00.000Z" }] });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("blockedUserId");
    expect(text).not.toContain("88");
    expect(text).not.toMatch(/@|email|name/i);
    expect(h.events).toContainEqual(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.blocks_list", outcome: "success" }));
  });

  it("needs no scope: a read-only grant may list the owner's own blocks", async () => {
    const h = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await getBlocks(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledWith(7);
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await getBlocks(h.app);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("refuses a bad key, revoked, expired and paused grants and a call over the per-grant cap without reading blocks", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/blocks")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getBlocks(h.app)).status).toBe(status);
      expect(h.list).not.toHaveBeenCalled();
    }

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getBlocks(capped.app)).status).toBe(200);
    const over = await getBlocks(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 and records a failure when blocks are unavailable or unwired", async () => {
    const unavailable = makeApp({ listError: new BlockCheckUnavailableError() });
    const first = await getBlocks(unavailable.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "blocking_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.blocks_list", outcome: "failure" }));

    const failing = makeApp({ listError: new Error("Database unavailable") });
    const second = await getBlocks(failing.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "blocking_unavailable"});

    const unwired = makeApp({ blocksDep: false });
    expect((await getBlocks(unwired.app)).status).toBe(503);
  });
});

describe("POST /api/agent/v1/blocks (D-443 (2), D-722)", () => {
  it("blocks the counterpart of the grant owner's own request through the shared block transaction and records one audit event", async () => {
    const h = makeApp();
    const res = await postBlock(h.app, { referralRequestId: 31, reason: "  Unwanted contact  " });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ blocked: true, created: true, id: 52 });
    expect(h.findCounterpart).toHaveBeenCalledTimes(1);
    expect(h.findCounterpart).toHaveBeenCalledWith(7, 31);
    expect(h.block).toHaveBeenCalledTimes(1);
    expect(h.block).toHaveBeenCalledWith(7, 88, "Unwanted contact");
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.block_create", outcome: "success", detail: "request 31 created true",
    }));
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Unwanted contact");
    expect(audit).not.toContain("88");
    expect(JSON.stringify(res.body)).not.toContain("88");
  });

  it("answers 200 with created:false on an idempotent re-block and never creates a second block", async () => {
    const h = makeApp({ blockResult: { id: 52, blockedUserId: 88, created: false } });
    const res = await postBlock(h.app, { referralRequestId: 31 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ blocked: true, created: false, id: 52 });
    expect(h.block).toHaveBeenCalledTimes(1);
    expect(h.block).toHaveBeenCalledWith(7, 88, null);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.block_create", outcome: "success", detail: "request 31 created false",
    }));
  });

  it("answers 403 without the send scope and never touches the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postBlock(h.app, { referralRequestId: 31 });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.blocksScope, code: "blocks_scope"});
    expect(h.findCounterpart).not.toHaveBeenCalled();
    expect(h.block).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.block_create", outcome: "denied", detail: AGENT_ERROR.blocksScope,
    }));
  });

  it("rejects an invalid body with the person's plain messages and no store call", async () => {
    const cases: Array<[unknown, string]> = [
      [{}, "Choose who to block"],
      [[], "Choose who to block"],
      ["not-an-object", "Choose who to block"],
      [{ blockedUserId: 88 }, "Choose who to block"],
      [{ referralRequestId: 31, blockedUserId: 88 }, "Choose who to block"],
      [{ referralRequestId: 31, extra: true }, "Choose who to block"],
      [{ referralRequestId: "31" }, "Invalid conversation reference"],
      [{ referralRequestId: 0 }, "Invalid conversation reference"],
      [{ referralRequestId: -1 }, "Invalid conversation reference"],
      [{ referralRequestId: 1.5 }, "Invalid conversation reference"],
      [{ referralRequestId: "abc" }, "Invalid conversation reference"],
      [{ referralRequestId: 2_147_483_648 }, "Invalid conversation reference"],
      [{ referralRequestId: 31, reason: "x".repeat(256) }, "Keep the reason under 255 characters"],
      [{ referralRequestId: 31, reason: 42 }, "Keep the reason under 255 characters"],
    ];
    for (const [body, error] of cases) {
      const h = makeApp();
      const res = await postBlock(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error, code: "invalid_block_input"});
      expect(h.findCounterpart).not.toHaveBeenCalled();
      expect(h.block).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.block_create", outcome: "denied" }));
    }

    const blank = makeApp();
    const blankRes = await postBlock(blank.app, { referralRequestId: 31, reason: "   " });
    expect(blankRes.status).toBe(201);
    expect(blank.block).toHaveBeenCalledWith(7, 88, null);
  });

  it("maps the store's conversation refusals to the person's plain 400/404 messages", async () => {
    for (const [options, status, message] of [
      [{ counterpartError: new Error("This conversation is not available") }, 404, "This conversation is not available"],
      [{ counterpartError: new Error("This conversation does not have another participant yet") }, 400, "This conversation does not have another participant yet"],
      [{ blockError: new Error("You cannot block yourself") }, 400, "You cannot block yourself"],
      [{ blockError: new Error("This member is not available") }, 404, "This member is not available"],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      const res = await postBlock(h.app, { referralRequestId: 31 });
      expect(res.status, message).toBe(status);
      expect(res.body).toEqual({ error: message, code: status === 404 ? "conversation_not_found" : "block_refused" });
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.block_create", outcome: "denied", detail: "request 31" }));
    }
  });

  it("answers 503 when blocks are unavailable or unwired", async () => {
    const unavailable = makeApp({ counterpartError: new BlockCheckUnavailableError() });
    const first = await postBlock(unavailable.app, { referralRequestId: 31 });
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "blocking_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.block_create", outcome: "failure" }));

    const failing = makeApp({ blockError: new BlockCheckUnavailableError() });
    const second = await postBlock(failing.app, { referralRequestId: 31 });
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "blocking_unavailable"});

    const unwired = makeApp({ blocksDep: false });
    expect((await postBlock(unwired.app, { referralRequestId: 31 })).status).toBe(503);
  });

  it("answers 404 while the agent switch is off and refuses a revoked, expired or paused grant before the store", async () => {
    const off = makeApp({ enabled: false });
    expect((await postBlock(off.app, { referralRequestId: 31 })).status).toBe(404);
    expect(off.findCounterpart).not.toHaveBeenCalled();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postBlock(revoked.app, { referralRequestId: 31 })).status).toBe(401);
    expect(revoked.findCounterpart).not.toHaveBeenCalled();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postBlock(expired.app, { referralRequestId: 31 })).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await postBlock(paused.app, { referralRequestId: 31 })).status).toBe(403);
    expect(paused.findCounterpart).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/agent/v1/blocks/:blockId (D-443 (2), D-722)", () => {
  it("removes the grant owner's own block through the shared ownership delete and records one audit event", async () => {
    const h = makeApp();
    const res = await deleteBlock(h.app, 52);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unblocked: true });
    expect(h.unblock).toHaveBeenCalledTimes(1);
    expect(h.unblock).toHaveBeenCalledWith(7, 52);
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.block_remove", outcome: "success", detail: "block 52",
    }));
  });

  it("answers 404 when the block is another account's or missing", async () => {
    const h = makeApp({ unblockError: new Error("This block could not be found") });
    const res = await deleteBlock(h.app, 52);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This block could not be found", code: "block_not_found"});
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.block_remove", outcome: "denied", detail: "block 52",
    }));
  });

  it("answers 403 without the send scope and never calls the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await deleteBlock(h.app, 52);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.blocksScope, code: "blocks_scope"});
    expect(h.unblock).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.block_remove", outcome: "denied", detail: AGENT_ERROR.blocksScope,
    }));
  });

  it("refuses an invalid block id with 400 before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01", "2147483648"]) {
      const h = makeApp();
      const res = await deleteBlock(h.app, id);
      expect(res.status, id).toBe(400);
      expect(res.body, id).toEqual({ error: "Invalid block reference", code: "invalid_block_reference"});
      expect(h.unblock).not.toHaveBeenCalled();
    }
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await deleteBlock(h.app, 52);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.unblock).not.toHaveBeenCalled();
  });

  it("answers 503 and records a failure when blocks are unavailable or unwired", async () => {
    const unavailable = makeApp({ unblockError: new BlockCheckUnavailableError() });
    const first = await deleteBlock(unavailable.app, 52);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "blocking_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({
      action: "agent.block_remove", outcome: "failure", detail: "block 52",
    }));

    const failing = makeApp({ unblockError: new Error("Database unavailable") });
    expect((await deleteBlock(failing.app, 52)).status).toBe(503);

    const unwired = makeApp({ blocksDep: false });
    expect((await deleteBlock(unwired.app, 52)).status).toBe(503);
  });

  it("records only the request or block id and never a reason text, other account id, name or email", async () => {
    const h = makeApp();
    await getBlocks(h.app);
    await postBlock(h.app, { referralRequestId: 31, reason: "Harassment details" });
    await deleteBlock(h.app, 52);
    expect(h.events.map(event => event.detail)).toEqual([
      undefined,
      "request 31 created true",
      "block 52",
    ]);
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Harassment");
    expect(audit).not.toContain("88");
    expect(audit).not.toMatch(/@|email/i);
  });
});
