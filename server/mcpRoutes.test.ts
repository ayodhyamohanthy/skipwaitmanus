import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerMcpRoutes, type McpRouteDeps } from "./mcpRoutes";
import { MCP_TOOL_NAMES, MCP_TOOLS, shapeAlert, shapeJob, shapeRequest } from "./mcpServer";
import { resetAgentCallWindowsForTest } from "./agentPortalAccess";
import { applyAgentRequestReviewState, type AgentReviewEventRow, type AgentReviewRequestRow } from "./agentRequestReviewState";
import {
  agentCreditsResponseSchema,
  agentJobAlertsListResponseSchema,
  agentNotificationListResponseSchema,
  agentProfileResponseSchema,
  agentSavedRolesListResponseSchema,
} from "../shared/seekerAgents";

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
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).toEqual([
      "search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes",
      "get_my_allowance", "get_my_profile", "list_my_notifications", "list_my_job_alerts", "list_my_saved_roles",
      "propose_ask",
    ]);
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

describe("AGENT-MCP-read-tools (D-800000): five read-only member reads", () => {
  const NEW_TOOLS = ["get_my_allowance", "get_my_profile", "list_my_notifications", "list_my_job_alerts", "list_my_saved_roles"] as const;
  const OWNER = 7;
  const SLOTS = { plan: "free" as const, planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
  const ALLOWANCE_RAW = {
    summary: {
      plan: "free" as const, monthlyAllowance: 3, monthlyCreditsRemaining: 2, purchasedCreditsRemaining: 1,
      promoCreditsRemaining: 0, promoExpiresAt: new Date("2027-01-01T00:00:00.000Z"), promoStatus: null,
      promoOfferActive: false, totalAvailable: 3, cycleKey: "2026-12", subscriptionStatus: null,
      subscriptionCurrentTermEnd: null, cardValidated: true, freeCreditsLocked: false,
    },
    slots: SLOTS,
  };
  const SETUP = { goal: "Actively looking", roles: ["Product Designer"], level: "Senior", links: ["Portfolio site"], city: "Pune", countries: "India", remote: true, visa: "No sponsorship needed", resume: { id: 12, fileName: "asha-rao.pdf" } };
  const WORK_ITEM_VIEW = {
    id: 41, title: "Checkout redesign", kind: "case_study", source: null, url: null,
    pinned: true, visibleOnProfile: true, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z",
  };
  const PROFILE_RAW = {
    displayName: "Asha Rao",
    profile: {
      id: 3, userId: OWNER, headline: "Product designer", currentTitle: "Senior Designer", location: "Pune",
      bio: "Designs checkouts.", skills: "Figma", openTo: "[\"Product Designer\"]", handle: "asha", profileVisibility: "link",
      workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-12-20T00:00:00.000Z"),
    },
    workItems: [{ ...WORK_ITEM_VIEW, userId: OWNER, createdAt: new Date(WORK_ITEM_VIEW.createdAt), updatedAt: new Date(WORK_ITEM_VIEW.updatedAt) }],
    setup: SETUP,
  };
  const NOTIFICATION_RAW = {
    id: 5, userId: OWNER, category: "status", title: "Update", body: "Your request changed.",
    readAt: null, createdAt: new Date("2026-12-20T00:00:00.000Z"), kind: "ask_update", refId: 9,
    eventKey: "secret", requestWithdrawn: true,
  };
  const JOB_ALERT_RAW = {
    id: 1, query: "designer", location: "Pune", workMode: "hybrid", companySlug: null,
    paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-20T00:00:00.000Z",
  };
  const SAVED_ROLE_RAW = {
    savedId: 3, createdAt: new Date("2026-12-20T00:00:00.000Z"), jobId: 44, title: "Designer",
    company: "Wipro", location: "Pune", seniority: "Senior", workMode: "Hybrid", userId: OWNER, description: "secret",
  };
  const newReadDeps = (over: Record<string, unknown> = {}) => ({
    getAllowance: vi.fn(async () => ALLOWANCE_RAW),
    getProfile: vi.fn(async () => PROFILE_RAW),
    listNotifications: vi.fn(async () => [NOTIFICATION_RAW]),
    listJobAlerts: vi.fn(async () => [JOB_ALERT_RAW]),
    listSavedRoles: vi.fn(async () => [SAVED_ROLE_RAW]),
    jobAlertsEnabled: () => true,
    ...over,
  });
  const readCall = (name: string, args: Record<string, unknown> = {}) => ({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
  });
  const payloadOf = (res: request.Response) => JSON.parse(res.body.result.content[0].text);

  it("lists the five new tools as read-only with empty strict input schemas", () => {
    for (const name of NEW_TOOLS) {
      const tool = MCP_TOOLS.find(entry => entry.name === name);
      expect(tool, name).toBeDefined();
      expect(tool?.annotations, name).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(tool?.inputSchema, name).toEqual({ type: "object", properties: {}, additionalProperties: false });
    }
  });

  it("reads the owner's allowance and profile with strict shapes and no private fields", async () => {
    const deps = newReadDeps();
    const { app } = setup(deps as unknown as Partial<McpRouteDeps>);
    const allowanceRes = await rpc(app, readCall("get_my_allowance", { userId: 99 }));
    const allowance = payloadOf(allowanceRes);
    expect(agentCreditsResponseSchema.parse(allowance)).toEqual(allowance);
    expect(allowance.summary).toMatchObject({
      plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 2, purchasedCreditsRemaining: 1,
      totalAvailable: 3, cardValidated: true, freeCreditsLocked: false, slots: SLOTS,
    });
    expect(deps.getAllowance).toHaveBeenCalledWith(OWNER);
    const profileRes = await rpc(app, readCall("get_my_profile", { userId: 99 }));
    const profile = payloadOf(profileRes);
    expect(agentProfileResponseSchema.parse(profile)).toEqual(profile);
    expect(profile.displayName).toBe("Asha Rao");
    expect(profile.profile).toMatchObject({
      headline: "Product designer", currentTitle: "Senior Designer", location: "Pune", bio: "Designs checkouts.",
      skills: "Figma", openTo: "[\"Product Designer\"]", handle: "asha", profileVisibility: "link",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    expect(profile.profile).not.toHaveProperty("userId");
    expect(profile.profile).not.toHaveProperty("workEmailDomain");
    expect(profile.profile).not.toHaveProperty("workEmailVerifiedAt");
    expect(profile.workItems).toEqual([WORK_ITEM_VIEW]);
    expect(profile.setup).toEqual(SETUP);
    expect(deps.getProfile).toHaveBeenCalledWith(OWNER);
    expect(JSON.stringify({ allowance, profile })).not.toMatch(/workEmail|acme\.com|"userId"|secret/);
  });

  it("lists notifications, job alerts and saved roles with strict allow-listed shapes", async () => {
    const deps = newReadDeps();
    const { app } = setup(deps as unknown as Partial<McpRouteDeps>);
    const notifications = payloadOf(await rpc(app, readCall("list_my_notifications")));
    expect(agentNotificationListResponseSchema.parse(notifications)).toEqual(notifications);
    expect(notifications.notifications[0]).toEqual({
      id: 5, category: "status", title: "Update", body: "Your request changed.",
      readAt: null, createdAt: "2026-12-20T00:00:00.000Z", kind: "ask_update", refId: 9, requestWithdrawn: true,
    });
    expect(JSON.stringify(notifications)).not.toMatch(/eventKey|userId/);
    const alerts = payloadOf(await rpc(app, readCall("list_my_job_alerts")));
    expect(agentJobAlertsListResponseSchema.parse(alerts)).toEqual(alerts);
    expect(alerts.alerts[0]).toEqual(JOB_ALERT_RAW);
    expect(alerts.truncated).toBe(false);
    const saved = payloadOf(await rpc(app, readCall("list_my_saved_roles")));
    expect(agentSavedRolesListResponseSchema.parse(saved)).toEqual(saved);
    expect(saved.saved[0]).toEqual({
      savedId: 3, createdAt: "2026-12-20T00:00:00.000Z", jobId: 44, title: "Designer",
      company: "Wipro", location: "Pune", seniority: "Senior", workMode: "Hybrid",
    });
    expect(JSON.stringify(saved)).not.toMatch(/userId|description|secret/);
    expect(deps.listNotifications).toHaveBeenCalledWith(OWNER);
    expect(deps.listJobAlerts).toHaveBeenCalledWith(OWNER);
    expect(deps.listSavedRoles).toHaveBeenCalledWith(OWNER);
  });

  it("slices notifications, job alerts and saved roles to 25 with truncated", async () => {
    const many = (count: number, make: (index: number) => unknown) => Array.from({ length: count }, (_, index) => make(index));
    const deps = newReadDeps({
      listNotifications: vi.fn(async () => many(26, index => ({ ...NOTIFICATION_RAW, id: index + 1 }))),
      listJobAlerts: vi.fn(async () => many(26, index => ({ ...JOB_ALERT_RAW, id: index + 1 }))),
      listSavedRoles: vi.fn(async () => many(26, index => ({ ...SAVED_ROLE_RAW, savedId: index + 1, jobId: index + 100 }))),
    });
    const { app } = setup(deps as unknown as Partial<McpRouteDeps>);
    const notifications = payloadOf(await rpc(app, readCall("list_my_notifications")));
    expect(notifications.notifications).toHaveLength(25);
    expect(notifications.truncated).toBe(true);
    const alerts = payloadOf(await rpc(app, readCall("list_my_job_alerts")));
    expect(alerts.alerts).toHaveLength(25);
    expect(alerts.truncated).toBe(true);
    const saved = payloadOf(await rpc(app, readCall("list_my_saved_roles")));
    expect(saved.saved).toHaveLength(25);
    expect(saved.truncated).toBe(true);
  });

  it("scopes every new read to the token owner and ignores a userId argument", async () => {
    const deps = newReadDeps();
    const { app } = setup(deps as unknown as Partial<McpRouteDeps>);
    for (const name of NEW_TOOLS) {
      const res = await rpc(app, readCall(name, { userId: 99 }));
      expect(res.body.result.isError, name).toBe(false);
    }
    for (const fn of [deps.getAllowance, deps.getProfile, deps.listNotifications, deps.listJobAlerts, deps.listSavedRoles]) {
      expect(fn).toHaveBeenCalledWith(OWNER);
      expect(fn).not.toHaveBeenCalledWith(99);
    }
  });

  it("lets a grant bearer with no extra scope read the new tools", async () => {
    const GRANT_KEY = `swa_${"e".repeat(64)}`;
    const deps = newReadDeps();
    const { app } = setup({
      ...deps,
      resolveBearer: async (token: string) => token === GRANT_KEY
        ? { ok: true, capKey: 61, principal: { kind: "grant", grantId: 61, userId: OWNER, canLookup: false, canDraft: false } }
        : { ok: false, status: 401, error: "This token is not valid. It may have been revoked." },
    } as unknown as Partial<McpRouteDeps>);
    const res = await rpc(app, readCall("get_my_allowance"), GRANT_KEY);
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(false);
    expect(deps.getAllowance).toHaveBeenCalledWith(OWNER);
  });

  it("answers honest tool errors when a dep is missing, a store fails, or job alerts are off", async () => {
    const cases: Array<[string, string]> = [
      ["get_my_allowance", "getAllowance"],
      ["get_my_profile", "getProfile"],
      ["list_my_notifications", "listNotifications"],
      ["list_my_job_alerts", "listJobAlerts"],
      ["list_my_saved_roles", "listSavedRoles"],
    ];
    for (const [tool, dep] of cases) {
      const { app } = setup(newReadDeps({ [dep]: undefined }) as unknown as Partial<McpRouteDeps>);
      const res = await rpc(app, readCall(tool));
      expect(res.body.result.isError, tool).toBe(true);
      expect(res.body.result.content[0].text).toMatch(/could not load|unavailable|not available/i);
    }
    const failing = newReadDeps({ listNotifications: vi.fn(async () => { throw new Error("db password=secret"); }) });
    const failed = await rpc(setup(failing as unknown as Partial<McpRouteDeps>).app, readCall("list_my_notifications"));
    expect(failed.body.result.isError).toBe(true);
    expect(failed.body.result.content[0].text).not.toMatch(/secret|password/);
    const off = newReadDeps({ jobAlertsEnabled: () => false });
    const offRes = await rpc(setup(off as unknown as Partial<McpRouteDeps>).app, readCall("list_my_job_alerts"));
    expect(offRes.body.result.isError).toBe(true);
    expect(offRes.body.result.content[0].text).toBe("Saved job searches are not available.");
  });

  it("keeps forbidden internal keys out of all five tool outputs", async () => {
    const { app } = setup(newReadDeps() as unknown as Partial<McpRouteDeps>);
    for (const name of NEW_TOOLS) {
      const res = await rpc(app, readCall(name));
      expect(res.body.result.isError, name).toBe(false);
      expect(res.body.result.content[0].text, name).not.toMatch(/userId|email|fileKey|referrerId|jobSeekerId|personalPitch|referrerMessage/);
    }
  });
});
