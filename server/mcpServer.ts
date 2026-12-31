/**
 * MCP server (Streamable HTTP, stateless, JSON responses) for connected assistants.
 *
 * Hard limits, enforced here and not only in copy:
 * - Every tool reads, except propose_ask, which only creates a PENDING approval. Nothing is sent and no
 *   credit moves until the owner approves it in the app. There is no tool that sends, accepts, passes,
 *   refers, spends or buys, and a tool never chooses a referrer.
 * - A tool only ever reads the token owner's own data, or the public jobs catalog.
 * - Responses are whitelisted field by field. Nothing about referrers (names, emails, ids) or
 *   other people leaves this file.
 */
import {
  agentCreditsResponseSchema,
  agentCreditsSummaryView,
  agentJobAlertsListResponseSchema,
  agentMcpRequestsResponseSchema,
  agentNotificationListResponseSchema,
  agentNotificationView,
  agentProfileResponseSchema,
  agentProfileResponseView,
  agentSavedRoleView,
  agentSavedRolesListResponseSchema,
  type AgentCreditsSummaryInput,
} from "../shared/seekerAgents";
import { ALERTS_DIGEST_ENABLED } from "../shared/seekerJobAlerts";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

/**
 * D-178.mcp-grant: `grant` is set when the bearer is a D-141 grant key. A
 * legacy `sw_` token has none and keeps today's unbound proposal (D-290 R1).
 */
export type McpContext = { userId: number; grant?: { grantId: number; canDraft: boolean } };

export type McpDeps = {
  searchJobs: (input: { query?: string; company?: string }) => Promise<Array<Record<string, unknown>>>;
  /** D-1157: a grant-backed call passes its grant so the adapter can attach reviewState and filter hidden rows. */
  listRequests: (userId: number, options?: { grant?: { grantId: number; canDraft: boolean } }) => Promise<Array<Record<string, unknown>>>;
  listAlerts: (userId: number) => Promise<Array<Record<string, unknown>>>;
  listResumes: (userId: number) => Promise<Array<Record<string, unknown>>>;
  proposeAsk: (userId: number, input: { targetRoleUrl?: unknown; attachmentIds?: unknown; message?: unknown }, grant?: { grantId: number }) => Promise<{ id: number; status: "pending"; creditCost: number; expiresAt: string }>;
  /** D-443 (2), AGENT-MCP-read-tools: the member's own reads through the same source deps the REST grant routes use. */
  getAllowance?: (userId: number) => Promise<{ summary: AgentCreditsSummaryInput; slots?: unknown }>;
  getProfile?: (userId: number) => Promise<{ displayName: unknown; profile: unknown; workItems: unknown[]; setup: unknown }>;
  listNotifications?: (userId: number) => Promise<unknown[]>;
  listJobAlerts?: (userId: number) => Promise<unknown[]>;
  listSavedRoles?: (userId: number) => Promise<unknown[]>;
  /** Defaults to ALERTS_DIGEST_ENABLED when omitted. */
  jobAlertsEnabled?: () => boolean;
};

type RpcId = string | number | null;
export type RpcResponse = { jsonrpc: "2.0"; id: RpcId; result?: unknown; error?: { code: number; message: string } } | null;

const MAX_RESULTS = 25;

export const MCP_TOOLS = [
  {
    name: "search_jobs",
    description: "Search the public skipwait.me catalog of roles at companies open to referrals. Read-only.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Words in the title, company or description" }, company: { type: "string", description: "Exact company name" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_requests",
    description: "List the signed-in member's own referral requests and their status. Read-only. Never includes referrer identities.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_alerts",
    description: "List the signed-in member's own company-opening alerts. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_resumes",
    description: "List the signed-in member's own uploaded resume documents (ids and file names only) that can be attached to a referral request. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "get_my_allowance",
    description: "Read the member's own referral allowance: plan, monthly allowance remaining, purchased balance and open request slots. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "get_my_profile",
    description: "Read the member's own profile, work items and setup state. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_notifications",
    description: "List the member's own recent notifications: replies, request status changes and updates. Read-only. Never includes another person's data.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_job_alerts",
    description: "List the member's own saved job-search alerts. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_my_saved_roles",
    description: "List the member's own saved roles. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "propose_ask",
    description: "Propose a referral request for the member. This does NOT send anything and spends nothing: it creates a pending approval the member must approve in skipwait.me, where the exact credit cost is shown. The member's approval is the only thing that sends it. You do not choose a referrer.",
    inputSchema: { type: "object", properties: { targetRoleUrl: { type: "string", description: "Public link to the job posting" }, attachmentIds: { type: "array", items: { type: "number" }, description: "Ids from list_my_resumes (1 to 5)" }, message: { type: "string", description: "Optional note to the referrer, up to 600 characters" } }, required: ["targetRoleUrl", "attachmentIds"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
] as const;

export const MCP_TOOL_NAMES: readonly string[] = MCP_TOOLS.map(tool => tool.name);

const str = (value: unknown, max: number): string | null => (typeof value === "string" ? value.slice(0, max) : null);
const iso = (value: unknown): string | null => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && !Number.isNaN(new Date(value).getTime())) return new Date(value).toISOString();
  return null;
};

/** Field whitelists. A new column added to a table never reaches an assistant by accident. */
export const shapeJob = (row: Record<string, unknown>) => ({
  id: typeof row.id === "number" ? row.id : null,
  title: str(row.title, 200), company: str(row.company, 200), location: str(row.location, 200),
  seniority: str(row.seniority, 80), compensation: str(row.compensation, 200),
});
export const shapeRequest = (row: Record<string, unknown>) => ({
  id: typeof row.id === "number" ? row.id : null,
  jobTitle: str(row.jobTitle, 200), company: str(row.company, 200), status: str(row.status, 40),
  createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  ...(row.reviewState === "waiting" || row.reviewState === "under_review" || row.reviewState === null ? { reviewState: row.reviewState } : {}),
});
export const shapeAlert = (row: Record<string, unknown>) => ({
  id: typeof row.id === "number" ? row.id : null,
  companyDomain: str(row.companyDomain, 255), paused: row.paused === true, notified: Boolean(row.notifiedAt), createdAt: iso(row.createdAt),
});

export const shapeResume = (row: Record<string, unknown>) => ({
  id: typeof row.id === "number" ? row.id : null, fileName: str(row.fileName, 200), uploadedAt: iso(row.createdAt),
});

const textResult = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }], isError: false });
const toolError = (message: string) => ({ content: [{ type: "text", text: message }], isError: true });

export async function callMcpTool(name: unknown, args: unknown, ctx: McpContext, deps: McpDeps) {
  const input = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  if (name === "search_jobs") {
    const query = typeof input.query === "string" ? input.query.trim().slice(0, 120) : undefined;
    const company = typeof input.company === "string" ? input.company.trim().slice(0, 120) : undefined;
    const rows = await deps.searchJobs({ query: query || undefined, company: company || undefined });
    return textResult({ jobs: rows.slice(0, MAX_RESULTS).map(shapeJob), truncated: rows.length > MAX_RESULTS });
  }
  if (name === "list_my_requests") {
    // D-1157: only a grant-backed call carries reviewState and the filtered visible rows;
    // a legacy sw_ token keeps its old output. The adapter filters hidden rows before the cap.
    const rows = ctx.grant ? await deps.listRequests(ctx.userId, { grant: ctx.grant }) : await deps.listRequests(ctx.userId);
    return textResult(agentMcpRequestsResponseSchema.parse({
      requests: rows.slice(0, MAX_RESULTS).map(shapeRequest),
      truncated: rows.length > MAX_RESULTS,
    }));
  }
  if (name === "list_my_alerts") {
    const rows = await deps.listAlerts(ctx.userId);
    return textResult({ alerts: rows.slice(0, MAX_RESULTS).map(shapeAlert), truncated: rows.length > MAX_RESULTS });
  }
  if (name === "list_my_resumes") {
    const rows = await deps.listResumes(ctx.userId);
    return textResult({ resumes: rows.slice(0, MAX_RESULTS).map(shapeResume) });
  }
  if (name === "get_my_allowance") {
    if (!deps.getAllowance) return toolError("We could not load your referral allowance. Try again in a moment.");
    try {
      const { summary, slots } = await deps.getAllowance(ctx.userId);
      return textResult(agentCreditsResponseSchema.parse({ summary: agentCreditsSummaryView(summary, slots) }));
    } catch {
      return toolError("We could not load your referral allowance. Try again in a moment.");
    }
  }
  if (name === "get_my_profile") {
    if (!deps.getProfile) return toolError("We could not load your profile. Try again in a moment.");
    try {
      const mine = await deps.getProfile(ctx.userId);
      return textResult(agentProfileResponseSchema.parse(agentProfileResponseView(mine)));
    } catch {
      return toolError("We could not load your profile. Try again in a moment.");
    }
  }
  if (name === "list_my_notifications") {
    if (!deps.listNotifications) return toolError("We could not load your notifications. Try again in a moment.");
    try {
      const rows = await deps.listNotifications(ctx.userId);
      return textResult(agentNotificationListResponseSchema.parse({
        notifications: rows.slice(0, MAX_RESULTS).map(agentNotificationView),
        truncated: rows.length > MAX_RESULTS,
      }));
    } catch {
      return toolError("We could not load your notifications. Try again in a moment.");
    }
  }
  if (name === "list_my_job_alerts") {
    if (!(deps.jobAlertsEnabled ? deps.jobAlertsEnabled() : ALERTS_DIGEST_ENABLED)) return toolError("Saved job searches are not available.");
    if (!deps.listJobAlerts) return toolError("We could not load your saved job searches. Try again in a moment.");
    try {
      const rows = await deps.listJobAlerts(ctx.userId);
      return textResult(agentJobAlertsListResponseSchema.parse({
        alerts: rows.slice(0, MAX_RESULTS),
        truncated: rows.length > MAX_RESULTS,
      }));
    } catch {
      return toolError("We could not load your saved job searches. Try again in a moment.");
    }
  }
  if (name === "list_my_saved_roles") {
    if (!deps.listSavedRoles) return toolError("We could not load your saved roles. Try again in a moment.");
    try {
      const rows = await deps.listSavedRoles(ctx.userId);
      return textResult(agentSavedRolesListResponseSchema.parse({
        saved: rows.slice(0, MAX_RESULTS).map(agentSavedRoleView),
        truncated: rows.length > MAX_RESULTS,
      }));
    } catch {
      return toolError("We could not load your saved roles. Try again in a moment.");
    }
  }
  if (name === "propose_ask") {
    // A grant proposes under its draft scope (D-290 A5); the row carries the
    // grant so the approve path re-checks revoke, expiry, pause and limits and
    // labels the ask as the assistant's (D-142).
    if (ctx.grant && !ctx.grant.canDraft) return toolError("This agent does not have that permission");
    try {
      const fields = { targetRoleUrl: input.targetRoleUrl, attachmentIds: input.attachmentIds, message: input.message };
      const created = ctx.grant ? await deps.proposeAsk(ctx.userId, fields, { grantId: ctx.grant.grantId }) : await deps.proposeAsk(ctx.userId, fields);
      return textResult({ approvalId: created.id, status: created.status, creditCostIfApproved: created.creditCost, expiresAt: created.expiresAt, nextStep: "Nothing has been sent and no credit has been spent. Tell the member to open skipwait.me > Approve and approve it there." });
    } catch (error) {
      return toolError(error instanceof Error ? error.message.slice(0, 200) : "We could not create that proposal.");
    }
  }
  return toolError("Unknown tool.");
}

const rpcError = (id: RpcId, code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

/** One JSON-RPC message in, one response out (null for notifications). */
export async function handleMcpMessage(message: unknown, ctx: McpContext, deps: McpDeps): Promise<RpcResponse> {
  if (!message || typeof message !== "object" || Array.isArray(message)) return rpcError(null, -32600, "Invalid request");
  const { id, method, params } = message as { id?: unknown; method?: unknown; params?: unknown };
  const hasId = typeof id === "string" || typeof id === "number";
  if (typeof method !== "string") return rpcError(hasId ? (id as RpcId) : null, -32600, "Invalid request");
  if (!hasId) return null; // notifications (e.g. notifications/initialized) get no response
  const rpcId = id as RpcId;
  if (method === "initialize") {
    return { jsonrpc: "2.0", id: rpcId, result: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "skipwait", version: "1.0.0" }, instructions: "Read your skipwait.me requests, alerts, allowance, profile, notifications, saved job searches and saved roles, and search roles. propose_ask only creates a pending approval: the member approves it in skipwait.me, where the exact credit cost is shown, and nothing is sent or spent before that." } };
  }
  if (method === "ping") return { jsonrpc: "2.0", id: rpcId, result: {} };
  if (method === "tools/list") return { jsonrpc: "2.0", id: rpcId, result: { tools: MCP_TOOLS } };
  if (method === "tools/call") {
    const p = params && typeof params === "object" ? (params as { name?: unknown; arguments?: unknown }) : {};
    try {
      return { jsonrpc: "2.0", id: rpcId, result: await callMcpTool(p.name, p.arguments, ctx, deps) };
    } catch {
      return { jsonrpc: "2.0", id: rpcId, result: toolError("We could not complete that. Try again in a moment.") };
    }
  }
  return rpcError(rpcId, -32601, "Method not found");
}
