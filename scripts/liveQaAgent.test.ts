// AGENT-release live proof helpers and workflow pins (D-178.release section 8, D-444, D-544).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_KEY_PATTERN, AGENT_REDIRECT_URI, REQUIRED_MCP_TOOLS, assistantLabelProblem, autoSendRequest, createdDraft,
  createdGrant, debitProblems, decisionApproval, decisionFailure, isOAuthAuthCode, mcpResult, mcpToolPayload, pendingSendRequest, proposalFromTool,
  resumeAutofillAuditProblem, resumeAutofillErrorProblem, resumeAutofillSuggestions, resumePdfDataUrl,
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

  it("names the refusal status and code in a short redacted detail (QA-live-agent-seeker-approves)", () => {
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "approved", requestId: 5 } } })).toBe("HTTP 200, approval approved");
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "declined" } } })).toBe("HTTP 200, approval declined");
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "pending" } } })).toBe("HTTP 200, approval pending");
    expect(decisionFailure({ status: 409, body: { error: "The cost changed. Nothing was spent.", code: "cost_changed", cost: { level: 5, cost: 5 } } })).toBe("HTTP 409 cost_changed — The cost changed. Nothing was spent.");
    expect(decisionFailure({ status: 409, body: { error: "Paid spending is not allowed for this agent.", code: "payment" } })).toBe("HTTP 409 payment — Paid spending is not allowed for this agent.");
    expect(decisionFailure({ status: 409, body: { error: "You already have two open referral requests with this company." } })).toBe("HTTP 409 — You already have two open referral requests with this company.");
    expect(decisionFailure({ status: 409, body: { code: "cost_changed" } })).toBe("HTTP 409 cost_changed");
    expect(decisionFailure({ status: 500, body: null })).toBe("HTTP 500");
    expect(decisionFailure({ status: 502, body: "<html>Bad gateway</html>" })).toBe("HTTP 502");
    expect(decisionFailure(null)).toBe("no response");
    const detail = decisionFailure({
      status: 409, body: {
        error: "This approval is not in your account", code: "not_yours", token: "swa_secret_token_value", cookie: "app_session_id=secret-session",
        email: "seeker@example.com", jobUrl: "https://jobs.example.com/private-role", note: "My private note text", personalPitch: "private pitch",
        trace: "<html>internal stack</html>",
      },
    });
    expect(detail).toBe("HTTP 409 not_yours — This approval is not in your account");
    for (const hidden of ["swa_secret_token_value", "app_session_id=secret-session", "seeker@example.com", "https://jobs.example.com/private-role", "My private note text", "private pitch", "internal stack"]) {
      expect(detail).not.toContain(hidden);
    }
    expect(decisionFailure({ status: 409, body: { error: "Contact seeker@example.com about https://jobs.example.com/private-role or " + "swa_" + "a".repeat(64), code: "Bad Code!" } })).toBe("HTTP 409 — Contact [redacted] about [link] or [redacted]");
    expect(decisionFailure({ status: 404, body: { error: "x".repeat(400), code: "missing" } })).toBe(`HTTP 404 missing — ${"x".repeat(120)}`);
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
    expect(REQUIRED_MCP_TOOLS).toEqual([
      "search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes",
      "get_my_allowance", "get_my_profile", "list_my_notifications", "list_my_job_alerts", "list_my_saved_roles",
      "propose_ask",
    ]);
    expect(AGENT_REDIRECT_URI).toBe("https://qa-agent-live.invalid/callback");
    expect(AGENT_KEY_PATTERN.test(KEY)).toBe(true);
    expect(AGENT_KEY_PATTERN.test("sw_abc")).toBe(false);
  });
});

describe("live agent decision failure detail", () => {
  it("accepts a 200 approved decision and names the state when a 200 is not the expected one", () => {
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "approved", requestId: 5 } } }, "approved")).toBeNull();
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "declined" } } }, "approved")).toBe("HTTP 200, approval declined, expected approved");
    expect(decisionFailure({ status: 200, body: { approval: { id: 1 } } }, "approved")).toBe("HTTP 200, approval missing, expected approved");
    expect(decisionFailure({ status: 200, body: { approval: { id: 1, status: "declined" } } }, "declined")).toBeNull();
  });

  it("names the status, the server code and the error sentence for a refused decision", () => {
    expect(decisionFailure({ status: 409, body: { error: "This referral request now costs 2 referrals. Approve again to send it at that cost.", code: "cost_changed", cost: { level: 4, cost: 2 } } }))
      .toBe("HTTP 409 cost_changed — This referral request now costs 2 referrals. Approve again to send it at that cost.");
    expect(decisionFailure({ status: 409, body: { error: "Paid spending is not allowed for this agent.", code: "payment" } }))
      .toBe("HTTP 409 payment — Paid spending is not allowed for this agent.");
    expect(decisionFailure({ status: 409, body: { error: "The cost changed. Nothing was spent.", code: "cost" } }))
      .toBe("HTTP 409 cost — The cost changed. Nothing was spent.");
  });

  it("keeps the status when the refusal carries no code, an HTML page or a non-JSON body", () => {
    expect(decisionFailure({ status: 409, body: { error: "This request has no job link" } })).toBe("HTTP 409 — This request has no job link");
    expect(decisionFailure({ status: 409, body: { code: "slot_cap_reached" } })).toBe("HTTP 409 slot_cap_reached");
    expect(decisionFailure({ status: 500, body: null })).toBe("HTTP 500");
    expect(decisionFailure({ status: 502, body: "<html>Bad gateway</html>" })).toBe("HTTP 502");
    expect(decisionFailure({ status: 503, body: "<!doctype html><title>Service unavailable</title>" })).toBe("HTTP 503");
    expect(decisionFailure(null)).toBe("no decision response");
  });

  it("never echoes private body fields, links or emails", () => {
    const detail = decisionFailure({
      status: 409,
      body: {
        error: "See https://jobs.example.com/role/1 for a.seeker@example.com", code: "Bad Code!",
        token: "swa_secret", cookie: "app_session_id=abc", email: "seeker@example.com", jobUrl: "https://jobs.example.com/role/1",
        note: "my private note", attachmentIds: [12], resume: "qa-demo-resume.pdf",
      },
    });
    expect(detail).toBe("HTTP 409 — See [link] for [email]");
    for (const secret of ["swa_secret", "app_session_id", "seeker@example.com", "jobs.example.com", "private note", "Bad Code", "qa-demo-resume"]) {
      expect(detail).not.toContain(secret);
    }
  });

  it("wires the failure detail into the live journey's seeker-approves step", () => {
    const script = readFileSync(path.join(ROOT, "scripts/live-qa-agent.mjs"), "utf8");
    expect(script).toContain("decisionFailure");
  });
});

describe("resume autofill live proof helpers (AGENT-ACT-resume-autofill)", () => {
  it("accepts the expiry-suffixed OAuth consent code (D-178.screen)", () => {
    const body = "a".repeat(43);
    for (const days of [1, 7, 30]) expect(isOAuthAuthCode(`${body}.${days}`)).toBe(true);
    for (const value of [body, `${body}.0`, `${body}.31`, `${body}.`, "", null, undefined, 7, `${body}.7 extra`, `${"a".repeat(19)}.7`]) expect(isOAuthAuthCode(value)).toBe(false);
  });

  it("builds a valid PDF data URL with extractable text", () => {
    const dataUrl = resumePdfDataUrl(["Software Engineer", "TypeScript SQL React"]);
    expect(dataUrl.startsWith("data:application/pdf;base64,")).toBe(true);
    const bytes = Buffer.from(dataUrl.slice("data:application/pdf;base64,".length), "base64");
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const latin = bytes.toString("latin1");
    expect(latin).toContain("Software Engineer");
    expect(latin).toContain("TypeScript SQL React");
    expect(latin).toContain("%%EOF");
  });

  it("accepts only the strict five-field suggestion shape", () => {
    const good = { jobFunction: "Engineering", levelBand: "mid", yearsExperience: 5, topSkills: ["TypeScript", "SQL"], suggestedHighlights: ["Built reliable systems"] };
    expect(resumeAutofillSuggestions({ status: 200, body: good })).toEqual(good);
    expect(resumeAutofillSuggestions({ status: 200, body: { ...good, jobFunction: null, levelBand: null, yearsExperience: null } })).not.toBeNull();
    for (const body of [
      null, {}, { ...good, extra: true }, { ...good, jobFunction: "" }, { ...good, yearsExperience: -1 },
      { ...good, topSkills: ["TypeScript", "typescript"] }, { ...good, suggestedHighlights: ["a", "b", "c", "d"] },
      { ...good, topSkills: "TypeScript" },
    ]) expect(resumeAutofillSuggestions({ status: 200, body })).toBeNull();
    expect(resumeAutofillSuggestions({ status: 201, body: good })).toBeNull();
  });

  it("matches typed error answers and rejects anything else", () => {
    expect(resumeAutofillErrorProblem({ status: 415, body: { error: "Choose a PDF resume, or enter your details yourself." } }, 415, "Choose a PDF resume, or enter your details yourself.")).toBeNull();
    expect(resumeAutofillErrorProblem({ status: 404, body: { error: "x" } }, 415, "x")).toMatch(/HTTP 404/);
    expect(resumeAutofillErrorProblem({ status: 415, body: { error: "y" } }, 415, "x")).toMatch(/error/);
    expect(resumeAutofillErrorProblem(null, 415, "x")).toBe("no response");
  });

  it("requires audit events that name only the attachment id", () => {
    const events = [
      { action: "agent.me", outcome: "success", detail: null },
      { action: "agent.resume_autofill", outcome: "success", detail: "attachment 12" },
      { action: "agent.resume_autofill", outcome: "denied", detail: "attachment 13" },
    ];
    expect(resumeAutofillAuditProblem(events, 12)).toBeNull();
    expect(resumeAutofillAuditProblem([], 12)).toMatch(/no agent.resume_autofill/);
    expect(resumeAutofillAuditProblem([{ action: "agent.resume_autofill", outcome: "denied", detail: "attachment 12" }], 12)).toMatch(/no success/);
    expect(resumeAutofillAuditProblem([...events, { action: "agent.resume_autofill", outcome: "success", detail: "attachment 12 qa-demo-resume.pdf" }], 12)).toMatch(/more than the attachment id/);
    expect(resumeAutofillAuditProblem(null, 12)).toMatch(/missing/);
  });

  it("wires the resume-autofill steps into the live agent journey", () => {
    const script = readFileSync(path.join(ROOT, "scripts/live-qa-agent.mjs"), "utf8");
    expect(script).toContain("/api/agent/v1/resume-autofill");
    expect(script).toContain("/api/profile/resume-autofill");
    expect(script).toContain("resume-autofill-shared-budget");
    expect(script).toContain("resume-autofill-audit");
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
