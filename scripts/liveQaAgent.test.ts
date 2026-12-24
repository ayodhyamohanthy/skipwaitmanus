// AGENT-release live proof helpers and workflow pins (D-178.release section 8, D-444, D-544).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_KEY_PATTERN, AGENT_REDIRECT_URI, REQUIRED_MCP_TOOLS, assistantLabelProblem, autoSendRequest, createdDraft,
  createdGrant, debitProblems, decisionApproval, mcpResult, mcpToolPayload, pendingSendRequest, proposalFromTool,
} from "./liveQaAgent.mjs";

const ROOT = path.resolve(__dirname, "..");
const WORKFLOW = readFileSync(path.join(ROOT, ".github/workflows/live-qa.yml"), "utf8");
const KEY = `swa_${"a".repeat(64)}`;
const toolResponse = payload => ({
  status: 200,
  body: { jsonrpc: "2.0", id: 4, result: { isolate: false, content: [{ type: "text", text: JSON.stringify(payload) }], isError: false } },
});

describe("live agent response projections", () => {
  it("accepts only a JSON-RPC 2.0 success result and parses a successful tool payload", () => {
    expect(mcpResult(toolResponse({ jobs: [] }))).toMatchObject({ isError: false });
    expect(mcpToolPayload(toolResponse({ jobs: [] }))).toEqual({ jobs: [] });
    for (const response of [
      null, { status: 500, body: toolResponse({}).body }, { status: 200, body: { jsonrpc: "2.0", id: 1, error: { code: 1 } } },
      { status: 200, body: { jsonrpc: "2.0", id: 1 } }, { status: 401, body: null },
    ]) expect(mcpResult(response)).toBeNull();
    expect(mcpToolPayload({ status: 200, body: { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "no" }] } } })).toBeNull();
    expect(mcpToolPayload({ status: 200, body: { jsonrpc: "2.0", id: 1, result: { isError: false, content: [{ type: "text", text: "{bad" }] } } })).toBeNull();
    expect(mcpToolPayload({ status: 200, body: { jsonrpc: "2.0", id: 1, result: { isError: false, content: [{ type: "text", text: "[]" }] } } })).toBeNull();
  });

  it("accepts only a pending MCP proposal with a positive cost and expiry", () => {
    const proposal = { approvalId: 9, status: "pending", creditCostIfApproved: 1, expiresAt: "2026-12-18T00:00:00.000Z" };
    expect(proposalFromTool(toolResponse(proposal))).toEqual(proposal);
    expect(proposalFromTool(toolResponse({ ...proposal, approvalId: 0 }))).toBeNull();
    expect(proposalFromTool(toolResponse({ ...proposal, status: "approved" }))).toBeNull();
    expect(proposalFromTool(toolResponse({ ...proposal, creditCostIfApproved: 0 }))).toBeNull();
    expect(proposalFromTool(toolResponse({ ...proposal, expiresAt: "not-a-date" }))).toBeNull();
  });

  it("validates decision, auto-send, grant and draft responses without carrying secrets", () => {
    expect(decisionApproval({ status: 200, body: { approval: { id: 1, status: "approved", requestId: 5 } } }, "approved")).toEqual({ id: 1, status: "approved", requestId: 5 });
    expect(decisionApproval({ status: 403, body: { approval: { id: 1, status: "approved" } } }, "approved")).toBeNull();
    expect(decisionApproval({ status: 200, body: { approval: { id: 1, status: "approved", requestId: 0 } } }, "approved")).toBeNull();
    expect(decisionApproval({ status: 200, body: { approval: { id: 1, status: "declined" } } }, "declined")).toEqual({ id: 1, status: "declined" });
    expect(autoSendRequest({ status: 201, body: { request: { approvalId: 2, status: "approved", requestId: 6 } } })).toEqual({ approvalId: 2, status: "approved", requestId: 6 });
    expect(autoSendRequest({ status: 201, body: { request: { approvalId: 2, status: "pending" } } })).toBeNull();
    expect(createdGrant({ status: 201, body: { agent: { id: 3 }, key: KEY } })).toEqual({ grantId: 3, key: KEY });
    expect(createdGrant({ status: 201, body: { agent: { id: 3 }, key: "sw_not-valid" } })).toBeNull();
    expect(createdDraft({ status: 201, body: { draft: { id: 4, status: "draft" } } })).toEqual({ id: 4, status: "draft" });
    expect(createdDraft({ status: 201, body: { draft: { id: 4, status: "discarded" } } })).toBeNull();
    expect(pendingSendRequest({ status: 201, body: { request: { approvalId: 5, status: "pending", creditCost: 1 } } })).toMatchObject({ approvalId: 5 });
    expect(pendingSendRequest({ status: 201, body: { request: { approvalId: 5, status: "approved", requestId: 6 } } })).toBeNull();
  });

  it("requires the D-142 assistant label and the exact free-cycle debit row", () => {
    expect(assistantLabelProblem({ request: { sentViaAssistant: true } })).toBeNull();
    expect(assistantLabelProblem({ request: { sentViaAssistant: false } })).toMatch(/assistant label/);
    expect(assistantLabelProblem({})).toMatch(/missing/);
    const debit = { id: 1, kind: "credit_spend", credits: -1, bucket: "cycle", reference: { type: "referral_request", id: "71#1" }, createdAt: "2026-12-17T00:00:00.000Z" };
    expect(debitProblems([debit], 71)).toEqual([]);
    expect(debitProblems([debit, { ...debit, id: 2 }], 71).length).toBeGreaterThan(0);
    expect(debitProblems([{ ...debit, credits: -2 }], 71).length).toBeGreaterThan(0);
    expect(debitProblems([{ ...debit, bucket: "purchased" }], 71).length).toBeGreaterThan(0);
    expect(debitProblems([], 71).length).toBeGreaterThan(0);
  });

  it("uses the exact tool list, callback and key format expected by the agent product", () => {
    expect(REQUIRED_MCP_TOOLS).toEqual(["search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes", "propose_ask"]);
    expect(AGENT_REDIRECT_URI).toBe("https://qa-agent-live.invalid/callback");
    expect(AGENT_KEY_PATTERN.test(KEY)).toBe(true);
    expect(AGENT_KEY_PATTERN.test("sw_abc")).toBe(false);
  });
});

describe("live agent workflow mode", () => {
  it("is an explicit dispatch-only option that the navigate job leaves alone", () => {
    const options = WORKFLOW.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("agent");
    expect(WORKFLOW).toContain("inputs.mode != 'agent'");
    const start = WORKFLOW.indexOf("\n  agent:\n");
    const next = WORKFLOW.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
    const job = next < 0 ? WORKFLOW.slice(start) : WORKFLOW.slice(start, start + 1 + next);
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'agent'");
    expect(job).not.toMatch(/schedule|workflow_run/);
  });

  it("masks both demo passwords before the proof, uses only the existing secrets, and uploads redacted evidence", () => {
    const start = WORKFLOW.indexOf("\n  agent:\n");
    const next = WORKFLOW.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
    const job = next < 0 ? WORKFLOW.slice(start) : WORKFLOW.slice(start, start + 1 + next);
    expect(job).toContain("::add-mask::$SEEKER");
    expect(job).toContain("::add-mask::$REFERRER");
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf("node scripts/live-qa-agent.mjs"));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain("path: live-qa/agent/");
    expect(job).toContain("if: ${{ always() && hashFiles('live-qa/agent/summary.json') != '' }}");
    expect(job).toMatch(/    permissions:\n      contents: read\n/);
    expect(job).not.toMatch(/issues: write|GH_TOKEN|secrets\.REVIEWER_EMPLOYER|secrets\.REVIEWER_ADMIN/);
  });
});
