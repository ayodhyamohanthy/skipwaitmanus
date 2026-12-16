import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_EMAIL, ADMIN_PROBE_ID, CANONICAL_ORIGIN, REFERRER_EMAIL, SEEKER_EMAIL, SafetyQaConfigError, VIEWPORTS,
  adminIdentityOk, adminReadiness, adminReportRow, adminReportsResponseSchema, adminSuggestionRow,
  adminSuggestionsResponseSchema, allowedSafetyBrowserRequest, blockCreateResponseSchema, blockListProblems,
  blockListResponseSchema, blockedNoticeProblems, completenessProblems, inboxResponseSchema, myReportsResponseSchema,
  mySuggestionsResponseSchema, notificationSchema, notificationsResponseSchema, qaBlockReason, qaMarker, qaReportDetails,
  qaSuggestionName, qaSuggestionWebsite, redactText, referralCreateResponseSchema, reportCreateResponseSchema,
  reportDismissPayload, safetyConfig, sandboxSuggestionDemandProblems,
  suggestionCreateResponseSchema, suggestionRejectPayload, unblockResponseSchema, withdrawResponseSchema,
} from "./liveQaSafety.mjs";

const root = path.resolve(__dirname, "..");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");
const RUN_ID = "123456-1";
const MARKER = qaMarker(RUN_ID);

describe("safety QA configuration", () => {
  it("requires the two demo passwords and keeps the administrator demo optional", () => {
    expect(safetyConfig({ REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "b".repeat(20) }))
      .toEqual({ seekerPassword: "a".repeat(20), referrerPassword: "b".repeat(20), adminPassword: null, adminProvided: false });
    expect(safetyConfig({ REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "b".repeat(20), REVIEWER_ADMIN_PASSWORD: "c".repeat(20) }))
      .toMatchObject({ adminProvided: true, adminPassword: "c".repeat(20) });
  });

  it("names missing or invalid secrets without echoing any value", () => {
    try {
      safetyConfig({});
      throw new Error("expected config error");
    } catch (error) {
      expect(error).toBeInstanceOf(SafetyQaConfigError);
      expect(error.missing).toEqual(["REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD"]);
      expect(JSON.stringify(error)).not.toContain("password=");
    }
    for (const env of [
      { REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "line\nbreak" },
      { REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "b".repeat(20), REVIEWER_ADMIN_PASSWORD: "x".repeat(257) },
    ]) {
      try {
        safetyConfig(env);
        throw new Error("expected config error");
      } catch (error) {
        expect(error).toBeInstanceOf(SafetyQaConfigError);
        expect(error.invalid.length).toBeGreaterThan(0);
        expect(JSON.stringify(error)).not.toContain(env.REVIEWER_REFERRER_PASSWORD);
        expect(JSON.stringify(error)).not.toContain(env.REVIEWER_ADMIN_PASSWORD);
      }
    }
  });
});

describe("safety QA fixtures and redaction", () => {
  it("builds one bound QA marker, reason text, company name, website and decision notes", () => {
    expect(MARKER).toBe("QA-safety-123456-1");
    expect(qaReportDetails(RUN_ID)).toContain(MARKER);
    expect(qaBlockReason(RUN_ID)).toBe(MARKER);
    expect(qaSuggestionName(RUN_ID)).toBe("QA-safety 123456-1 Co");
    expect(qaSuggestionWebsite(RUN_ID)).toBe("https://qa-safety-123456-1.example");
    expect(reportDismissPayload(RUN_ID)).toEqual({ status: "dismissed", note: `${MARKER}: sandbox report dismissed during Live QA.` });
    expect(suggestionRejectPayload(RUN_ID)).toEqual({ status: "dismissed", note: `${MARKER}: sandbox suggestion rejected during Live QA.` });
  });

  it("rejects an unsafe run id before any marker or URL is built", () => {
    for (const value of ["", "abc", "has space", "line\nbreak", "../x", "a".repeat(41)]) {
      expect(() => qaMarker(value)).toThrow();
      expect(() => qaSuggestionWebsite(value)).toThrow();
    }
  });

  it("redacts supplied secrets and every email-shaped string", () => {
    const text = `password=${"s".repeat(20)} ${SEEKER_EMAIL} other@example.com`;
    const clean = redactText(text, ["s".repeat(20)]);
    expect(clean).not.toContain("s".repeat(20));
    expect(clean).not.toContain(SEEKER_EMAIL);
    expect(clean).not.toContain("other@example.com");
    expect(clean).toContain("[redacted-email]");
  });
});

describe("safety QA response contracts", () => {
  it("parses the report, block, suggestion and notice payloads it relies on", () => {
    expect(reportCreateResponseSchema.parse({ report: { id: 9, reference: "R-1009", urgent: false } }).report.id).toBe(9);
    expect(myReportsResponseSchema.parse({ reports: [{ id: 9, reason: "Spam or repeated asks", status: "open" }] }).reports).toHaveLength(1);
    expect(blockCreateResponseSchema.parse({ blocked: true, created: true, id: 4, blockedUserId: 2 })).toMatchObject({ id: 4 });
    expect(blockListResponseSchema.parse({ blocks: [{ id: 4, blockedUserId: 2, reason: MARKER }] }).blocks).toHaveLength(1);
    expect(unblockResponseSchema.parse({ unblocked: true })).toEqual({ unblocked: true });
    expect(suggestionCreateResponseSchema.parse({ suggestion: { id: 3, companyName: "QA-safety 123456-1 Co", jobFunction: null, alreadyRecorded: false } }).suggestion.id).toBe(3);
    expect(mySuggestionsResponseSchema.parse({ suggestions: [{ id: 3, companyName: "QA-safety 123456-1 Co", status: "open" }] }).suggestions).toHaveLength(1);
    expect(notificationsResponseSchema.parse({ notifications: [{ id: 1, kind: "ask_new", refId: 5 }] }).notifications).toHaveLength(1);
    expect(notificationSchema.safeParse({ id: 1, refId: "5" }).success).toBe(true);
    expect(inboxResponseSchema.parse({ requests: [{ id: 5, status: "pending" }] }).requests).toHaveLength(1);
    expect(referralCreateResponseSchema.parse({ requestId: 5, notifiedEmployees: 0 }).requestId).toBe(5);
    expect(withdrawResponseSchema.parse({ withdrawn: true, requestId: 5, status: "withdrawn" }).withdrawn).toBe(true);
  });

  it("parses admin rows with their exact fields", () => {
    expect(adminReportsResponseSchema.parse({ reports: [{ id: 7, reporterUserId: 2, reason: "Spam or repeated asks", details: `x ${MARKER}`, status: "open" }] }).reports).toHaveLength(1);
    expect(adminSuggestionsResponseSchema.parse({ suggestions: [{ id: 3, submitterUserId: 2, companyName: "QA-safety 123456-1 Co", status: "open", votes: 0 }] }).suggestions).toHaveLength(1);
  });
});

describe("administrator preconditions", () => {
  it("fails closed until a signed-in admin can list both queues and both decision routes accept a dismissal", () => {
    expect(adminReadiness({ adminProvided: false })).toEqual({ ready: false, code: "admin_credentials_missing" });
    expect(adminReadiness({ adminProvided: true, adminSignInStatus: 404 }).code).toBe("admin_sign_in_unavailable");
    expect(adminReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: false }).code).toBe("admin_identity_unverified");
    expect(adminReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, reportsStatus: 200, suggestionsStatus: 403 }).code).toBe("admin_access_unverified");
    expect(adminReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, reportsStatus: 200, suggestionsStatus: 200, reportProbeStatus: 400, suggestionProbeStatus: 404 }).code).toBe("admin_decision_probe_failed");
    expect(adminReadiness({ adminProvided: true, adminSignInStatus: 200, identityOk: true, reportsStatus: 200, suggestionsStatus: 200, reportProbeStatus: 404, suggestionProbeStatus: 404 }))
      .toEqual({ ready: true, code: null });
  });

  it("requires the exact administrator demo identity and admin role", () => {
    expect(adminIdentityOk({ id: 1, email: ADMIN_EMAIL, role: "admin" })).toBe(true);
    expect(adminIdentityOk({ id: 1, email: ADMIN_EMAIL.toUpperCase(), role: "admin" })).toBe(true);
    expect(adminIdentityOk({ id: 1, email: ADMIN_EMAIL, role: "user" })).toBe(false);
    expect(adminIdentityOk({ id: 1, email: SEEKER_EMAIL, role: "admin" })).toBe(false);
    expect(adminIdentityOk(null)).toBe(false);
  });

  it("matches only the exact QA report marker and seeker, and the exact QA suggestion name and submitter", () => {
    const reports = [{ id: 1, reporterUserId: 2, reason: "Spam or repeated asks", details: "other", status: "open" }, { id: 2, reporterUserId: 2, reason: "Spam or repeated asks", details: `QA ${MARKER} text`, status: "open" }];
    expect(adminReportRow(reports, { marker: MARKER, seekerId: 2 })?.id).toBe(2);
    expect(adminReportRow(reports, { marker: MARKER, seekerId: 3 })).toBeNull();
    expect(adminReportRow(reports, { marker: "QA-safety-other", seekerId: 2 })).toBeNull();
    const suggestions = [{ id: 5, submitterUserId: 2, companyName: qaSuggestionName(RUN_ID).toUpperCase(), status: "open", votes: 0 }];
    expect(adminSuggestionRow(suggestions, { name: qaSuggestionName(RUN_ID), seekerId: 2 })?.id).toBe(5);
    expect(adminSuggestionRow(suggestions, { name: qaSuggestionName(RUN_ID), seekerId: 3 })).toBeNull();
    expect(adminSuggestionRow([{ id: 6, submitterUserId: 2, companyName: "Other Co", status: "open" }], { name: qaSuggestionName(RUN_ID) })).toBeNull();
  });

  it("reports a sandbox suggestion counted in demand votes", () => {
    expect(sandboxSuggestionDemandProblems({ id: 3, submitterUserId: 2, companyName: "QA-safety 123456-1 Co", status: "open", votes: 0 })).toEqual([]);
    expect(sandboxSuggestionDemandProblems({ id: 3, submitterUserId: 2, companyName: "QA-safety 123456-1 Co", status: "open", votes: 1 })).toEqual(["sandbox_suggestion_counted_in_demand"]);
    expect(sandboxSuggestionDemandProblems(null)).toEqual(["suggestion_row_missing"]);
    expect(sandboxSuggestionDemandProblems({ id: 3 })).toEqual(["suggestion_row_invalid"]);
  });
});

describe("block delivery and unblock proof", () => {
  it("flags any new ask notice, matching notice or inbox row for the blocked referrer", () => {
    const before = [{ id: 1, kind: "ask_new", refId: null }];
    expect(blockedNoticeProblems({ beforeNotifications: before, afterNotifications: before, requestId: 5, inboxIds: [] })).toEqual([]);
    expect(blockedNoticeProblems({ beforeNotifications: before, afterNotifications: [...before, { id: 2, kind: "ask_new", refId: null }], requestId: 5, inboxIds: [] }))
      .toEqual(["blocked_referrer_received_ask_notice"]);
    expect(blockedNoticeProblems({ beforeNotifications: before, afterNotifications: [...before, { id: 2, kind: "message_new", refId: 5 }], requestId: 5, inboxIds: [] }))
      .toEqual(["blocked_referrer_received_request_notice"]);
    expect(blockedNoticeProblems({ beforeNotifications: before, afterNotifications: before, requestId: 5, inboxIds: [5] }))
      .toEqual(["blocked_referrer_inbox_lists_request"]);
  });

  it("proves the exact block row is present while blocked and absent after unblock", () => {
    const blocks = [{ id: 7, blockedUserId: 2, reason: MARKER }];
    expect(blockListProblems(blocks, { id: 7, blockedUserId: 2, expectBlocked: true })).toEqual([]);
    expect(blockListProblems(blocks, { id: 7, blockedUserId: 2, expectBlocked: false })).toEqual(["block_still_present"]);
    expect(blockListProblems([], { id: 7, blockedUserId: 2, expectBlocked: true })).toEqual(["block_missing"]);
    expect(blockListProblems(null, { id: 7, blockedUserId: 2, expectBlocked: true })).toEqual(["blocks_malformed"]);
  });
});

describe("safety QA browser boundary", () => {
  it("allows only same-origin app traffic plus read-only https assets", () => {
    expect(allowedSafetyBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/report`, navigation: true })).toBe(true);
    expect(allowedSafetyBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/safety-reports`, navigation: false })).toBe(true);
    expect(allowedSafetyBrowserRequest({ method: "GET", url: "https://fonts.gstatic.com/s/a.woff2", navigation: false })).toBe(true);
    expect(allowedSafetyBrowserRequest({ method: "POST", url: "https://example.com/api", navigation: false })).toBe(false);
    expect(allowedSafetyBrowserRequest({ method: "GET", url: "https://example.com/", navigation: true })).toBe(false);
    expect(allowedSafetyBrowserRequest({ method: "GET", url: "https://user:pass@skipwait.me/", navigation: false })).toBe(false);
    expect(allowedSafetyBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/report\n`, navigation: false })).toBe(false);
  });
});

function completeSummary() {
  const step = (viewport, phase, name) => ({ viewport, phase, step: name, status: 200, captures: [`${phase}-${name}-${viewport}.png`], snapshots: [`${phase}-${name}-${viewport}.yml`], fails: [] });
  const steps = [];
  for (const { label } of VIEWPORTS) {
    steps.push(step(label, "report", "report-form"));
    steps.push(step(label, "block", "blocks-blocked"));
    steps.push(step(label, "block", "blocks-unblocked"));
    steps.push(step(label, "suggest", "suggest-sent"));
  }
  steps.push(step("desktop", "report", "report-received"));
  steps.push(step("desktop", "block", "ask-sent"));
  return {
    origin: CANONICAL_ORIGIN,
    mode: "safety",
    release: { api: "a".repeat(40), web: "b".repeat(40) },
    stableRelease: true,
    signIn: {
      seeker: { ok: true, identityVerified: true, status: 200 },
      referrer: { ok: true, identityVerified: true, status: 200 },
    },
    phases: {
      report: { status: "verified", reportId: 5, dismissed: true },
      block: { status: "verified", directions: { seekerBlocksReferrer: true, referrerBlocksSeeker: true }, noticeSuppressed: true },
      suggest: { status: "verified", suggestionId: 4, idempotentAtPhone: true, rejected: true },
      admin: { status: "verified", provided: true, dismissSupported: true, rejectSupported: true, code: null },
    },
    steps,
    failureCode: null,
  };
}

describe("safety QA completeness", () => {
  it("accepts a complete verified run", () => {
    expect(completenessProblems(completeSummary())).toEqual([]);
  });

  it("fails when any required proof is missing", () => {
    expect(completenessProblems(null)).toEqual(["Incomplete canonical safety QA evidence"]);
    for (const mutate of [
      summary => { summary.release.api = null; },
      summary => { summary.signIn.referrer.identityVerified = false; },
      summary => { summary.phases.report.status = "failed"; },
      summary => { summary.phases.block.directions.referrerBlocksSeeker = false; },
      summary => { summary.phases.block.noticeSuppressed = false; },
      summary => { summary.phases.suggest.status = "failed"; },
      summary => { summary.steps = summary.steps.filter(entry => entry.step !== "report-received"); },
      summary => { summary.steps = summary.steps.filter(entry => !(entry.viewport === "phone" && entry.step === "suggest-sent")); },
      summary => { summary.steps.push({ ...summary.steps[0] }); },
      summary => { summary.phases.admin.status = "blocked"; summary.phases.admin.code = "admin_credentials_missing"; },
      summary => { summary.phases.admin.dismissSupported = false; },
      summary => { summary.failureCode = "sandbox_suggestion_counted_in_demand"; },
    ]) {
      const summary = completeSummary();
      mutate(summary);
      expect(completenessProblems(summary).length).toBeGreaterThan(0);
    }
  });
});

describe("Live QA safety workflow", () => {
  const start = WORKFLOW.indexOf("\n  safety:\n");
  const nextJob = WORKFLOW.slice(start + 1).search(/\n  # [A-Za-z0-9-]+:/);
  const job = nextJob < 0 ? WORKFLOW.slice(start) : WORKFLOW.slice(start, start + 1 + nextJob);

  it("is a manual dispatch option isolated from scheduled navigation and deploy runs", () => {
    const options = WORKFLOW.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("safety");
    expect(WORKFLOW).toContain("inputs.mode != 'safety'");
    expect(job.length).toBeGreaterThan(0);
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'safety'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks the seeker, referrer and optional admin passwords before running and uploads redacted evidence", () => {
    const command = "node scripts/live-qa-safety.mjs";
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(job.indexOf("::add-mask::$SEEKER"));
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(job.indexOf("::add-mask::$REFERRER"));
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).toContain("always() && hashFiles('live-qa/safety/summary.json') != ''");
    expect(job).toContain("path: live-qa/safety/");
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).not.toMatch(/run:.*\$\{\{ secrets\./);
  });

  it("pins the production origin and requires a manual workflow_dispatch context", () => {
    const runner = readFileSync(path.join(root, "scripts/live-qa-safety.mjs"), "utf8");
    expect(runner).toContain('from "./live-qa-signed-in.mjs"');
    expect(runner).toContain("process.env.GITHUB_ACTIONS !== \"true\" || process.env.GITHUB_EVENT_NAME !== \"workflow_dispatch\"");
    expect(runner).not.toContain("REVIEWER_ADMIN_PASSWORD_HASH");
  });
});

// Keep the exact public demo emails pinned to the server identity file.
describe("safety QA identities", () => {
  it("uses the fixed D-393 demo identities and the reserved admin probe id", () => {
    expect(SEEKER_EMAIL).toBe("seeker@reviewer.skipwait.me");
    expect(REFERRER_EMAIL).toBe("referrer@reviewer.skipwait.me");
    expect(ADMIN_EMAIL).toBe("admin@reviewer.skipwait.me");
    expect(ADMIN_PROBE_ID).toBe(2_147_483_647);
  });
});
