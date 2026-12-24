// Pure, consumed-field projections for AGENT-release live proof (D-178.release section 8, D-444, D-544).
// This module never constructs URLs with secrets and never reads credentials; it only validates the
// public response shapes the live runner consumes.
import { moneyProblems } from "./liveQaJourneyContracts.mjs";

/** A loopback-free https callback owned by the QA client; Playwright fulfils it locally without a network call. */
export const AGENT_REDIRECT_URI = "https://qa-agent-live.invalid/callback";
export const AGENT_KEY_PATTERN = /^swa_[0-9a-f]{64}$/;
export const REQUIRED_MCP_TOOLS = ["search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes", "propose_ask"];
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Returns the JSON-RPC result only for a 200 response with no JSON-RPC error. */
export function mcpResult(response) {
  if (!object(response) || response.status !== 200 || !object(response.body)) return null;
  const { jsonrpc, error, result } = response.body;
  if (jsonrpc !== "2.0" || error !== undefined || result === undefined) return null;
  return result;
}

/** Parses the JSON text carried by a successful MCP tool result; returns null for an MCP tool error or malformed text. */
export function mcpToolPayload(response) {
  const result = mcpResult(response);
  if (!object(result) || result.isError !== false || !Array.isArray(result.content) || result.content.length < 1) return null;
  const content = result.content[0];
  if (!object(content) || typeof content.text !== "string") return null;
  try {
    const value = JSON.parse(content.text);
    return object(value) ? value : null;
  } catch {
    return null;
  }
}

/** A pending proposal from MCP `propose_ask`: nothing is sent or spent at this point. */
export function proposalFromTool(response) {
  const payload = mcpToolPayload(response);
  if (!payload) return null;
  const { approvalId, status, creditCostIfApproved, expiresAt } = payload;
  if (!positiveId(approvalId) || status !== "pending" || !positiveId(creditCostIfApproved) || !validDate(expiresAt)) return null;
  return { approvalId, status, creditCostIfApproved, expiresAt };
}

/** A 200 decision response body ({ approval: { id, status, requestId? } }) for the expected decision. */
export function decisionApproval(response, expectedStatus) {
  if (!object(response) || response.status !== 200 || !object(response.body) || !object(response.body.approval)) return null;
  const approval = response.body.approval;
  if (!positiveId(approval.id) || approval.status !== expectedStatus) return null;
  if (approval.requestId !== undefined && !positiveId(approval.requestId)) return null;
  return approval;
}

/** A 201 auto-send request response: approved immediately with one new request id. */
export function autoSendRequest(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.request)) return null;
  const request = response.body.request;
  if (request.status !== "approved" || !positiveId(request.requestId) || !positiveId(request.approvalId)) return null;
  return request;
}

/** The approval creation response from a manual grant: id plus one-time key (the key is never stored in evidence). */
export function createdGrant(response) {
  if (!object(response) || response.status !== 201 || !object(response.body)) return null;
  const { agent, key } = response.body;
  if (!object(agent) || !positiveId(agent.id) || typeof key !== "string" || !AGENT_KEY_PATTERN.test(key)) return null;
  return { grantId: agent.id, key };
}

/** The draft creation response for an agent-key REST draft. */
export function createdDraft(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.draft)) return null;
  const draft = response.body.draft;
  if (!positiveId(draft.id) || draft.status !== "draft") return null;
  return draft;
}

/** A pending REST send request response. */
export function pendingSendRequest(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.request)) return null;
  const request = response.body.request;
  if (request.status !== "pending" || !positiveId(request.approvalId)) return null;
  return request;
}

/** The referrer preview must carry the D-142 label flag for an agent-originated request. */
export function assistantLabelProblem(preview) {
  if (!object(preview) || !object(preview.request)) return "the referrer preview is missing";
  return preview.request.sentViaAssistant === true ? null : "the referrer preview does not carry the assistant label";
}

/** Exact per-request debit proof from the public ledger projection (one credit_spend -1 from the free cycle bucket). */
export function debitProblems(entries, requestId) {
  return moneyProblems({ requestId, entries, expect: { spend: true, refund: false } });
}
