import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerMcpRoutes, type McpRouteDeps } from "./mcpRoutes";
import { MCP_TOOL_NAMES, MCP_TOOLS, shapeAlert, shapeJob, shapeRequest } from "./mcpServer";
import { resetAgentCallWindowsForTest } from "./agentPortalAccess";
import { applyAgentRequestReviewState, type AgentReviewEventRow, type AgentReviewRequestRow } from "./agentRequestReviewState";

const TOKEN = `sw_${"a".repeat(32)}`;

beforeEach(() => resetAgentCallWindowsForTest());

function setup(over: Partial<McpRouteDeps> = {}) {
  const activity: Array<Record<string, unknown>> = [];
  const deps: McpRouteDeps = {
    resolveBearer: async token => (token === TOKEN
      ? { ok: true, capKey: 3, principal: { kind: "legacy", userId: 7, tokenId: 3 } }
      : { ok: false, status: 401, error: "This token is not valid. It may have been revoked." }),
    enabled: () => true,
    allowed: () => true,
    recordActivity: async input => { activity.push(input); },
    searchJobs: async () => [{ id: 1, title: "Designer", company: "Wipro", location: "Pune", seniority: "Senior", compensation: "n/a", description: "secret long text", postedBy: "hr@wipro.com" }],
    listRequests: async () => [{ id: 9, jobTitle: "Designer", company: "Wipro", status: "pending", referrerId: 88, jobSeekerId: 7, personalPitch: "my private pitch", referrerMessage: "x", createdAt: new Date("2026-10-01T00:00:00Z"), updatedAt: new Date("2026-10-02T00:00:00Z") }],
    listAlerts: async () => [{ id: 4, companyDomain: "acme.com", paused: false, notifiedAt: null, createdAt: new Date("2026-10-01T00:00:00Z"), userId: 7 }],
    listResumes: async () => [{ id: 21, fileName: "cv.pdf", createdAt: new Date("2026-10-02T00:00:00Z"), fileKey: "secret/key", ownerId: 7 }],
    proposeAsk: async () => ({ id: 55, status: "pending" as const, creditCost: 1, expiresAt: "2026-10-10T00:00:00.000Z" }),
    ...over,
  };
  const app = express();
  registerMcpRoutes(app, deps);
  return { app, activity };
}

const rpc = (app: express.Express, body: unknown, token: string | null = TOKEN) => {
  let r = request(app).post("/api/mcp");
  if (token) r = r.set("Authorization", `Bearer ${token}`);
  return r.send(body as object);
};

describe("MCP authentication", () => {
  it("rejects a missing, malformed, unknown or revoked token before doing any work", async () => {
    const { app } = setup();
    for (const token of [null, "nope", "sw_short", `sw_${"b".repeat(32)}`]) {
      const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" }, token);
      expect(res.status).toBe(401);
      expect(res.headers["www-authenticate"]).toMatch(/Bearer/);
    }
  });
  it("does not accept a cookie or a query-string token", async () => {
    const { app } = setup();
    const res = await request(app).post(`/api/mcp?token=${TOKEN}`).set("Cookie", `session=${TOKEN}`).send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(401);
  });
  it("answers 404 on every method while the agent switch is off", async () => {
    const { app } = setup({ enabled: () => false });
    expect((await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(404);
    expect((await request(app).get("/api/mcp")).status).toBe(404);
    expect((await request(app).delete("/api/mcp")).status).toBe(404);
  });
  it("answers 404 for a token whose owner is not on the allow-list, and records the denial", async () => {
    const { app, activity } = setup({ allowed: async () => false });
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
    expect(activity[0]).toMatchObject({ action: "assistant.mcp.denied", outcome: "denied" });
  });
  // D-178.grant (D-290 R1): MCP resolves the same D-141 grant an OAuth connection created.
  it("accepts a swa_ grant key and keys its cap by the grant", async () => {
    const GRANT_KEY = `swa_${"1".repeat(64)}`;
    const { app } = setup({ resolveBearer: async token => (token === GRANT_KEY ? { ok: true, capKey: 41, principal: { kind: "grant", grantId: 41, userId: 7, canLookup: true, canDraft: true } } : { ok: false, status: 401, error: "nope" }) });
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" }, GRANT_KEY);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain("propose_ask");
  });
  it("refuses an expired or revoked grant from the verifier with its plain words", async () => {
    const { app } = setup({ resolveBearer: async () => ({ ok: false, status: 401, error: "This agent's access expired. Ask your seeker for a new key." }) });
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toContain("expired");
    expect(res.headers["www-authenticate"]).toMatch(/invalid_token/);
  });
  it("refuses every agent of a paused seeker with 403", async () => {
    const { app } = setup({ resolveBearer: async () => ({ ok: false, status: 403, error: "Your seeker paused all agents" }) });
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe("Your seeker paused all agents");
  });
  it("caps a token at 20 calls an hour, below a person's rate", async () => {
    let t = 0;
    const { app } = setup({ now: () => t });
    for (let i = 0; i < 20; i += 1) expect((await rpc(app, { jsonrpc: "2.0", id: i, method: "ping" })).status).toBe(200);
    const refused = await rpc(app, { jsonrpc: "2.0", id: 21, method: "ping" });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    t = 3_600_000;
    expect((await rpc(app, { jsonrpc: "2.0", id: 22, method: "ping" })).status).toBe(200);
  });
  it("only accepts POST", async () => {
    const { app } = setup();
    expect((await request(app).get("/api/mcp")).status).toBe(405);
  });
});

describe("MCP protocol", () => {
  it("initializes and lists the tools", async () => {
    const { app } = setup();
    const init = await rpc(app, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(init.body.result).toMatchObject({ serverInfo: { name: "skipwait" }, capabilities: { tools: {} } });
    const list = await rpc(app, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).toEqual(["search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes", "propose_ask"]);
    for (const tool of MCP_TOOLS) if (tool.name !== "propose_ask") expect(tool.annotations.readOnlyHint).toBe(true);
  });
  it("offers no tool that sends, accepts, passes, spends or buys; propose_ask is the only non-read tool", () => {
    expect(MCP_TOOL_NAMES.join(" ")).not.toMatch(/send|accept|pass|approve|spend|buy|purchase|pay|credit|delete|create/i);
    expect(MCP_TOOLS.filter(t => !t.annotations.readOnlyHint).map(t => t.name)).toEqual(["propose_ask"]);
  });
  it("propose_ask only creates a pending approval and reports that nothing was sent or spent", async () => {
    const calls: unknown[] = [];
    const { app } = setup({ proposeAsk: async (userId, input) => { calls.push({ userId, input }); return { id: 55, status: "pending" as const, creditCost: 1, expiresAt: "2026-10-10T00:00:00.000Z" }; } });
    const res = await rpc(app, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "propose_ask", arguments: { targetRoleUrl: "https://boards.example.com/j/1", attachmentIds: [21], message: "hi", userId: 99, creditCost: 0 } } });
    const body = JSON.parse(res.body.result.content[0].text);
    expect(body).toMatchObject({ approvalId: 55, status: "pending", creditCostIfApproved: 1 });
    expect(body.nextStep).toMatch(/Nothing has been sent/);
    expect(calls).toEqual([{ userId: 7, input: { targetRoleUrl: "https://boards.example.com/j/1", attachmentIds: [21], message: "hi" } }]);
  });
  it("propose_ask surfaces validation errors as tool errors", async () => {
    const { app } = setup({ proposeAsk: async () => { throw new Error("Choose one to five of the member's own resume documents"); } });
    const res = await rpc(app, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "propose_ask", arguments: {} } });
    expect(res.body.result.isError).toBe(true);
  });
  it("list_my_resumes returns only ids and file names", async () => {
    const { app } = setup();
    const res = await rpc(app, { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_my_resumes" } });
    expect(JSON.parse(res.body.result.content[0].text).resumes).toEqual([{ id: 21, fileName: "cv.pdf", uploadedAt: "2026-10-02T00:00:00.000Z" }]);
  });
  it("answers notifications with 202 and no body, and unknown methods with an error", async () => {
    const { app } = setup();
    const note = await rpc(app, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    const bad = await rpc(app, { jsonrpc: "2.0", id: 5, method: "resources/list" });
    expect(bad.body.error.code).toBe(-32601);
    expect((await rpc(app, [{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
  });
  it("refuses an unknown tool as a tool error, not a crash", async () => {
    const { app } = setup();
    const res = await rpc(app, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "send_ask", arguments: {} } });
    expect(res.body.result.isError).toBe(true);
  });
});

describe("MCP data exposure", () => {
  it("returns only whitelisted job fields", async () => {
    const { app } = setup();
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_jobs", arguments: { query: "design" } } });
    const text = res.body.result.content[0].text as string;
    expect(JSON.parse(text).jobs[0]).toEqual({ id: 1, title: "Designer", company: "Wipro", location: "Pune", seniority: "Senior", compensation: "n/a" });
    expect(text).not.toMatch(/secret long text|hr@wipro/);
  });
  it("never returns referrer identities, pitches or messages from the user's requests", async () => {
    const { app } = setup();
    const res = await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_my_requests", arguments: {} } });
    const text = res.body.result.content[0].text as string;
    expect(JSON.parse(text).requests[0]).toEqual({ id: 9, jobTitle: "Designer", company: "Wipro", status: "pending", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z" });
    expect(text).not.toMatch(/referrerId|88|private pitch|referrerMessage|jobSeekerId/);
  });
  it("scopes data by the token owner, never by an argument", async () => {
    const listRequests = vi.fn(async () => []);
    const listAlerts = vi.fn(async () => []);
    const { app } = setup({ listRequests, listAlerts });
    await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_my_requests", arguments: { userId: 999 } } });
    await rpc(app, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_my_alerts", arguments: { userId: 999 } } });
    expect(listRequests).toHaveBeenCalledWith(7);
    expect(listAlerts).toHaveBeenCalledWith(7);
  });
  it("shapes drop unknown columns", () => {
    expect(shapeJob({ id: 1, title: "t", extra: "x" })).not.toHaveProperty("extra");
    expect(shapeRequest({ id: 1, referrerId: 5 })).not.toHaveProperty("referrerId");
    expect(shapeAlert({ id: 1, userId: 5 })).not.toHaveProperty("userId");
  });
  it("records each tool call in the activity log with the tool name only", async () => {
    const { app, activity } = setup();
    await rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_jobs", arguments: { query: "private words" } } });
    expect(activity[0]).toMatchObject({ actorUserId: 7, action: "assistant.mcp.tool", outcome: "success", metadata: { tool: "search_jobs" } });
    expect(JSON.stringify(activity)).not.toMatch(/private words/);
  });
});

describe("D-178.mcp-grant: a grant's MCP proposal is bound to its grant", () => {
  const GRANT_KEY = `swa_${"c".repeat(64)}`;
  const grantSetup = (principal: { canLookup: boolean; canDraft: boolean }, calls: unknown[]) => setup({
    resolveBearer: async token => (token === GRANT_KEY
      ? { ok: true, capKey: 11, principal: { kind: "grant", grantId: 11, userId: 7, ...principal } }
      : { ok: false, status: 401, error: "This token is not valid. It may have been revoked." }),
    proposeAsk: async (userId, input, grant) => { calls.push({ userId, input, grant }); return { id: 56, status: "pending" as const, creditCost: 1, expiresAt: "2026-10-10T00:00:00.000Z" }; },
  });
  const propose = { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "propose_ask", arguments: { targetRoleUrl: "https://boards.example.com/j/1", attachmentIds: [21] } } };

  it("passes the grant to the queue so revoke, pause, limits and the assistant label apply at approve", async () => {
    const calls: unknown[] = [];
    const { app } = grantSetup({ canLookup: true, canDraft: true }, calls);
    const res = await rpc(app, propose, GRANT_KEY);
    expect(JSON.parse(res.body.result.content[0].text)).toMatchObject({ approvalId: 56, status: "pending" });
    expect(calls).toEqual([{ userId: 7, input: { targetRoleUrl: "https://boards.example.com/j/1", attachmentIds: [21], message: undefined }, grant: { grantId: 11 } }]);
  });
  it("refuses a grant without the draft scope and writes nothing", async () => {
    const calls: unknown[] = [];
    const { app } = grantSetup({ canLookup: true, canDraft: false }, calls);
    const res = await rpc(app, propose, GRANT_KEY);
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toMatch(/permission/);
    expect(calls).toHaveLength(0);
  });
  it("a legacy sw_ token keeps today's unbound proposal", async () => {
    const calls: unknown[] = [];
    const { app } = setup({ proposeAsk: async (userId, input, grant) => { calls.push({ userId, grant }); return { id: 57, status: "pending" as const, creditCost: 1, expiresAt: "2026-10-10T00:00:00.000Z" }; } });
    await rpc(app, propose);
    expect(calls).toEqual([{ userId: 7, grant: undefined }]);
  });
});

describe("list_my_requests reviewState for grants (D-1157)", () => {
  const GRANT_KEY = `swa_${"d".repeat(64)}`;
  const NOW = Date.parse("2026-12-23T12:00:00.000Z");
  const HOUR = 60 * 60 * 1000;
  const OWNER = 7;
  const OTHER = 8;
  const REFERRER = 88;
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_my_requests", arguments: {} } };

  type ReviewSeed = {
    id: number; jobSeekerId: number; status: string; referrerId: number | null;
    createdAt: Date; updatedAt?: Date; jobTitle?: string; company?: string;
  };
  const reviewRow = (id: number, over: Partial<ReviewSeed> = {}): ReviewSeed => ({
    id, jobSeekerId: OWNER, status: "pending", referrerId: REFERRER,
    createdAt: new Date("2026-12-01T00:00:00.000Z"), updatedAt: new Date("2026-12-02T00:00:00.000Z"),
    jobTitle: `Role ${id}`, company: "Wipro", ...over,
  });
  const reviewDeps = (rows: ReviewSeed[], blocked: number[] = [], events: AgentReviewEventRow[] = []) => ({
    readOwnedRequests: async (ownerUserId: number, ids: readonly number[]): Promise<AgentReviewRequestRow[]> => rows
      .filter(row => ids.includes(row.id) && row.jobSeekerId === ownerUserId)
      .map(row => ({ id: row.id, jobSeekerId: row.jobSeekerId, status: row.status, referrerId: row.referrerId, waitingForCoverage: false, createdAt: row.createdAt, updatedAt: row.updatedAt })),
    readEvents: async (ids: readonly number[]) => events.filter(event => ids.includes(event.referralRequestId)),
    readBlockedIds: async (_ownerUserId: number, ids: readonly number[]) => new Set(blocked.filter(id => ids.includes(id))),
  });
  const grantSetup = (over: Partial<McpRouteDeps> = {}) => setup({
    resolveBearer: async token => (token === GRANT_KEY
      ? { ok: true, capKey: 51, principal: { kind: "grant", grantId: 51, userId: OWNER, canLookup: true, canDraft: true } }
      : { ok: false, status: 401, error: "This token is not valid. It may have been revoked." }),
    ...over,
  });

  it("returns waiting, under_review and null reviewState for a grant without identity", async () => {
    const rows = [
      reviewRow(1),
      reviewRow(2),
      reviewRow(3, { status: "approved" }),
    ];
    const events: AgentReviewEventRow[] = [
      { id: 10, referralRequestId: 2, action: "claim", actorUserId: REFERRER, resultingStatus: "pending", createdAt: new Date(NOW - HOUR) },
    ];
    const listRequests = vi.fn(async (userId: number, options?: { grant?: unknown }) => options?.grant
      ? applyAgentRequestReviewState({ ownerUserId: userId, rows, nowMs: NOW, deps: reviewDeps(rows, [], events) })
      : rows);
    const { app } = grantSetup({ listRequests });
    const res = await rpc(app, call, GRANT_KEY);
    const body = JSON.parse(res.body.result.content[0].text);
    expect(body.requests.map((row: { id: number; reviewState: unknown }) => [row.id, row.reviewState])).toEqual([[1, "waiting"], [2, "under_review"], [3, null]]);
    expect(body.truncated).toBe(false);
    expect(JSON.stringify(body)).not.toMatch(/referrerId|referrerName|actorUserId|jobSeekerId|claimedAt|"88"/);
  });

  it.each([[24, false], [25, false], [26, true]] as const)("filters hidden rows before the 25-row cap and truncated (%i visible)", async (visibleCount, expectedTruncated) => {
    const visible = Array.from({ length: visibleCount }, (_, index) => reviewRow(100 + index));
    const hidden = Array.from({ length: 6 }, (_, index) => index % 2 === 0
      ? reviewRow(500 + index, { jobSeekerId: OTHER })
      : reviewRow(600 + index));
    const blocked = hidden.filter(row => row.jobSeekerId === OWNER).map(row => row.id);
    const allRows: ReviewSeed[] = [];
    for (let index = 0; index < Math.max(visible.length, hidden.length); index += 1) {
      if (visible[index]) allRows.push(visible[index]);
      if (hidden[index]) allRows.push(hidden[index]);
    }
    const listRequests = vi.fn(async (userId: number, options?: { grant?: unknown }) => options?.grant
      ? applyAgentRequestReviewState({ ownerUserId: userId, rows: allRows, nowMs: NOW, deps: reviewDeps(allRows, blocked) })
      : allRows);
    const { app } = grantSetup({ listRequests });
    const res = await rpc(app, call, GRANT_KEY);
    const body = JSON.parse(res.body.result.content[0].text);
    expect(body.requests).toHaveLength(Math.min(visibleCount, 25));
    expect(body.truncated).toBe(expectedTruncated);
    expect(body.requests.map((row: { id: number }) => row.id)).toEqual(visible.slice(0, 25).map(row => row.id));
    expect(body.requests.every((row: { reviewState: string }) => row.reviewState === "waiting")).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/referrerId|actorUserId|jobSeekerId|"88"/);
  });

  it("keeps legacy sw_ output unchanged, without reviewState or filtering", async () => {
    const rows = Array.from({ length: 26 }, (_, index) => reviewRow(200 + index));
    const listRequests = vi.fn(async () => rows);
    const { app } = setup({ listRequests });
    const res = await rpc(app, call);
    const body = JSON.parse(res.body.result.content[0].text);
    expect(listRequests).toHaveBeenCalledWith(OWNER);
    expect(body.requests).toHaveLength(25);
    expect(body.truncated).toBe(true);
    expect("reviewState" in body.requests[0]).toBe(false);
    expect(JSON.stringify(body)).not.toMatch(/referrerId|jobSeekerId|"88"/);
  });

  it("refuses off, invalid, expired, revoked, paused and capped grants before reading requests", async () => {
    const listRequests = vi.fn(async () => []);
    const off = grantSetup({ enabled: () => false, listRequests });
    expect((await rpc(off.app, call, GRANT_KEY)).status).toBe(404);
    const invalid = grantSetup({ listRequests });
    expect((await rpc(invalid.app, call, `swa_${"0".repeat(64)}`)).status).toBe(401);
    const expired = grantSetup({ resolveBearer: async () => ({ ok: false, status: 401, error: "This agent's access expired. Ask your seeker for a new key." }), listRequests });
    expect((await rpc(expired.app, call, GRANT_KEY)).status).toBe(401);
    const revoked = grantSetup({ resolveBearer: async () => ({ ok: false, status: 401, error: "This agent's access was revoked" }), listRequests });
    expect((await rpc(revoked.app, call, GRANT_KEY)).status).toBe(401);
    const paused = grantSetup({ resolveBearer: async () => ({ ok: false, status: 403, error: "Your seeker paused all agents" }), listRequests });
    expect((await rpc(paused.app, call, GRANT_KEY)).status).toBe(403);
    let t = 0;
    const capped = grantSetup({ listRequests, now: () => t });
    for (let i = 0; i < 20; i += 1) expect((await rpc(capped.app, call, GRANT_KEY)).status).toBe(200);
    expect((await rpc(capped.app, call, GRANT_KEY)).status).toBe(429);
    expect(listRequests).toHaveBeenCalledTimes(20);
  });

  it("shapes reviewState only when it is a valid state or null", () => {
    expect(shapeRequest({ id: 1, reviewState: "waiting" })).toMatchObject({ reviewState: "waiting" });
    expect(shapeRequest({ id: 1, reviewState: null })).toMatchObject({ reviewState: null });
    expect(shapeRequest({ id: 1 })).not.toHaveProperty("reviewState");
    expect(shapeRequest({ id: 1, reviewState: "bogus" })).not.toHaveProperty("reviewState");
  });
});

describe("COPY-server-ask-words (D-32000): MCP tool descriptions use referral-request wording", () => {
  it("describes list_my_resumes and propose_ask without the noun ask", () => {
    const byName = Object.fromEntries(MCP_TOOLS.map(tool => [tool.name, tool.description]));
    expect(byName.list_my_resumes).toBe("List the signed-in member's own uploaded resume documents (ids and file names only) that can be attached to a referral request. Read-only.");
    expect(byName.propose_ask).toBe("Propose a referral request for the member. This does NOT send anything and spends nothing: it creates a pending approval the member must approve in skipwait.me, where the exact credit cost is shown. The member's approval is the only thing that sends it. You do not choose a referrer.");
  });
});
