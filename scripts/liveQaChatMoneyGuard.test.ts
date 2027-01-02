// QA-live-chat-money-guard: the manual-dispatch Live QA `chat-money-guard` mode's pure contracts. The guard
// fixtures, the notice and reminder selectors and copy, and the Report flow are pinned to the shipped code so the
// live mode cannot drift from what the page renders; the workflow is pinned manual-dispatch only and the Playwright
// job inventory is updated for the new job.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isChatMoneyRequest } from "../shared/chatMoneyGuard";
import {
  ADMIN_EMAIL, CANONICAL_ORIGIN, CLEAN_MESSAGE, MATCH_MESSAGE, MODE, NOTICE_SELECTOR, NOTICE_TEXT, QA_MARKER,
  REFERRER_EMAIL, REMINDER_SELECTOR, REMINDER_TEXT, REPORT_REASON, REPORTED_TEXT, SEEKER_EMAIL, SUMMARY_PATH, VIEWPORTS,
  ChatMoneyGuardConfigError, adminChatReportRow, chatMoneyCleanup, chatMoneyGuardConfig, chatReportBodyMatches,
  chatReportDismissPayload, completenessProblems, noticePlacementProblems, qaMarker, qaRequestNote,
  redactChatMoneyGuardText, reminderProblems,
} from "./liveQaChatMoneyGuard.mjs";

const root = path.resolve(__dirname, "..");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");
const GUARD = readFileSync(path.join(root, "client/src/pages/conversation/ChatMoneyGuard.tsx"), "utf8");
const RUN_ID = "123456-1";
const MARKER = qaMarker(RUN_ID);

describe("chat money guard QA configuration", () => {
  it("requires the demo seeker, demo referrer and QA admin passwords", () => {
    const config = chatMoneyGuardConfig({
      REVIEWER_SEEKER_PASSWORD: "a".repeat(20),
      REVIEWER_REFERRER_PASSWORD: "b".repeat(20),
      REVIEWER_ADMIN_PASSWORD: "c".repeat(20),
    });
    expect(config).toEqual({ seekerPassword: "a".repeat(20), referrerPassword: "b".repeat(20), adminPassword: "c".repeat(20) });
  });

  it("fails closed naming missing or invalid secrets without echoing any value", () => {
    try {
      chatMoneyGuardConfig({});
      throw new Error("expected config error");
    } catch (error) {
      expect(error).toBeInstanceOf(ChatMoneyGuardConfigError);
      expect(error.missing).toEqual(["REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD", "REVIEWER_ADMIN_PASSWORD"]);
      expect(JSON.stringify(error)).not.toContain("password=");
    }
    for (const env of [
      { REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "line\nbreak", REVIEWER_ADMIN_PASSWORD: "c".repeat(20) },
      { REVIEWER_SEEKER_PASSWORD: "a".repeat(20), REVIEWER_REFERRER_PASSWORD: "b".repeat(20), REVIEWER_ADMIN_PASSWORD: "x".repeat(257) },
    ]) {
      try {
        chatMoneyGuardConfig(env);
        throw new Error("expected config error");
      } catch (error) {
        expect(error).toBeInstanceOf(ChatMoneyGuardConfigError);
        expect(error.invalid.length).toBeGreaterThan(0);
        expect(JSON.stringify(error)).not.toContain(env.REVIEWER_REFERRER_PASSWORD);
        expect(JSON.stringify(error)).not.toContain(env.REVIEWER_ADMIN_PASSWORD);
      }
    }
  });
});

describe("chat money guard QA viewports and identities", () => {
  it("drives the referrer notice and the sender reminder at desktop 1280x900 and phone 390x844", () => {
    expect(VIEWPORTS).toEqual([
      { label: "desktop", width: 1280, height: 900 },
      { label: "phone", width: 390, height: 844 },
    ]);
  });

  it("uses the fixed D-393 demo identities and the QA admin demo on the canonical origin", () => {
    expect(SEEKER_EMAIL).toBe("seeker@reviewer.skipwait.me");
    expect(REFERRER_EMAIL).toBe("referrer@reviewer.skipwait.me");
    expect(ADMIN_EMAIL).toBe("admin@reviewer.skipwait.me");
    expect(CANONICAL_ORIGIN).toBe("https://skipwait.me");
    expect(MODE).toBe("chat-money-guard");
    expect(SUMMARY_PATH).toBe("live-qa/chat-money-guard/summary.json");
  });
});

describe("chat money guard fixtures, selectors and Report flow contract", () => {
  it("classifies the matching fixture as a money request and the clean fixture as clean", () => {
    expect(MATCH_MESSAGE).toBe("Pay me ₹500 for the referral");
    expect(CLEAN_MESSAGE).toBe("Thanks for the referral, happy to answer questions");
    expect(isChatMoneyRequest(MATCH_MESSAGE)).toBe(true);
    expect(isChatMoneyRequest(CLEAN_MESSAGE)).toBe(false);
  });

  it("pins the notice and reminder selectors and copy to the shipped guard", () => {
    expect(NOTICE_SELECTOR).toBe('[data-testid="chat-money-notice"]');
    expect(REMINDER_SELECTOR).toBe('[data-testid="chat-money-reminder"]');
    expect(GUARD).toContain('data-testid="chat-money-notice"');
    expect(GUARD).toContain('data-testid="chat-money-reminder"');
    expect(NOTICE_TEXT).toBe("SkipWait referrers never ask for money");
    expect(GUARD).toContain(`CHAT_MONEY_NOTICE = "${NOTICE_TEXT}"`);
    expect(REMINDER_TEXT).toBe("SkipWait referrers never ask for money — a request for payment may be reported.");
    expect(GUARD).toContain(`CHAT_MONEY_REMINDER = "${REMINDER_TEXT}"`);
    expect(REPORT_REASON).toBe("Asked for or offered money");
    expect(GUARD).toContain(`REPORT_REASON = "${REPORT_REASON}"`);
    expect(REPORTED_TEXT).toBe("Reported. Thank you.");
    expect(GUARD).toContain(REPORTED_TEXT);
  });

  it("accepts only the notice's report payload for the matching message and request", () => {
    const body = { reason: REPORT_REASON, messageId: 7, referralRequestId: 12 };
    expect(chatReportBodyMatches(body, { messageId: 7, requestId: 12 })).toBe(true);
    expect(chatReportBodyMatches({ ...body, reason: "Spam or repeated asks" }, { messageId: 7, requestId: 12 })).toBe(false);
    expect(chatReportBodyMatches({ ...body, messageId: 8 }, { messageId: 7, requestId: 12 })).toBe(false);
    expect(chatReportBodyMatches({ ...body, referralRequestId: 13 }, { messageId: 7, requestId: 12 })).toBe(false);
    expect(chatReportBodyMatches({ reason: REPORT_REASON }, { messageId: 7, requestId: 12 })).toBe(false);
    expect(chatReportBodyMatches(null, { messageId: 7, requestId: 12 })).toBe(false);
  });

  it("reports notice placement problems for the matching message only", () => {
    expect(noticePlacementProblems({ matchingNoticeCount: 1, cleanNoticeCount: 0, totalNoticeCount: 1, noticeText: NOTICE_TEXT })).toEqual([]);
    expect(noticePlacementProblems({ matchingNoticeCount: 0, cleanNoticeCount: 0, totalNoticeCount: 0, noticeText: "" })).toContain("matching_message_notice_missing");
    expect(noticePlacementProblems({ matchingNoticeCount: 1, cleanNoticeCount: 1, totalNoticeCount: 2, noticeText: NOTICE_TEXT })).toContain("clean_message_notice_unexpected");
    expect(noticePlacementProblems({ matchingNoticeCount: 1, cleanNoticeCount: 0, totalNoticeCount: 2, noticeText: NOTICE_TEXT })).toContain("notice_on_other_message");
    expect(noticePlacementProblems({ matchingNoticeCount: 1, cleanNoticeCount: 0, totalNoticeCount: 1, noticeText: "other" })).toContain("notice_text_mismatch");
  });

  it("requires the sender reminder on a matching draft and none on a clean draft", () => {
    expect(reminderProblems({ matchingDraftReminder: true, cleanDraftReminder: false, reminderText: REMINDER_TEXT })).toEqual([]);
    expect(reminderProblems({ matchingDraftReminder: false, cleanDraftReminder: false, reminderText: "" })).toContain("sender_reminder_missing");
    expect(reminderProblems({ matchingDraftReminder: true, cleanDraftReminder: true, reminderText: REMINDER_TEXT })).toContain("clean_draft_shows_reminder");
    expect(reminderProblems({ matchingDraftReminder: true, cleanDraftReminder: false, reminderText: "other" })).toContain("reminder_text_mismatch");
  });
});

describe("chat money guard admin queue match", () => {
  const report = { id: 31, reporterUserId: 5, reportedUserId: null, reason: REPORT_REASON, details: "Message #7", referralRequestId: 12, status: "open" };

  it("finds the one-tap report by reason, reporter, request and message reference", () => {
    expect(adminChatReportRow([report], { reporterId: 5, requestId: 12, messageId: 7 })?.id).toBe(31);
  });

  it("rejects another reason, another reporter, another request or another message", () => {
    expect(adminChatReportRow([{ ...report, reason: "Spam or repeated asks" }], { reporterId: 5, requestId: 12, messageId: 7 })).toBeNull();
    expect(adminChatReportRow([{ ...report, reporterUserId: 6 }], { reporterId: 5, requestId: 12, messageId: 7 })).toBeNull();
    expect(adminChatReportRow([{ ...report, referralRequestId: 13 }], { reporterId: 5, requestId: 12, messageId: 7 })).toBeNull();
    expect(adminChatReportRow([{ ...report, details: "Message #8" }], { reporterId: 5, requestId: 12, messageId: 7 })).toBeNull();
    expect(adminChatReportRow([], { reporterId: 5, requestId: 12, messageId: 7 })).toBeNull();
  });

  it("dismisses with the safety mode's payload shape and a bound marker note", () => {
    expect(chatReportDismissPayload(RUN_ID)).toEqual({ status: "dismissed", note: `${MARKER}: sandbox chat report dismissed during Live QA.` });
  });
});

describe("chat money guard redaction", () => {
  it("never prints the passwords, emails or the fixture message bodies", () => {
    const password = "s".repeat(20);
    const text = `password=${password} ${SEEKER_EMAIL} ${REFERRER_EMAIL} ${ADMIN_EMAIL} said: ${MATCH_MESSAGE} then ${CLEAN_MESSAGE}`;
    const clean = redactChatMoneyGuardText(text, [password]);
    expect(clean).not.toContain(password);
    expect(clean).not.toContain(SEEKER_EMAIL);
    expect(clean).not.toContain(REFERRER_EMAIL);
    expect(clean).not.toContain(ADMIN_EMAIL);
    expect(clean).not.toContain(MATCH_MESSAGE);
    expect(clean).not.toContain(CLEAN_MESSAGE);
    expect(clean).toContain("[redacted-email]");
    expect(clean).toContain("[redacted-body]");
  });
});

describe("chat money guard request cleanup", () => {
  const note = qaRequestNote(RUN_ID);

  it("builds one bound marker and request note and rejects an unsafe run id", () => {
    expect(QA_MARKER).toBe("QA-chat-money-guard");
    expect(MARKER).toBe("QA-chat-money-guard-123456-1");
    expect(note.startsWith(`${MARKER}:`)).toBe(true);
    for (const value of ["", "abc", "has space", "line\nbreak", "../x", "a".repeat(41)]) expect(() => qaMarker(value)).toThrow();
  });

  it("steps back accepted own rows, withdraws pending own rows and never touches another request", () => {
    const plan = chatMoneyCleanup([
      { id: 1, status: "approved", pitch: note, companyDomain: "wipro.com" },
      { id: 2, status: "pending", pitch: note, companyDomain: "wipro.com" },
      { id: 3, status: "withdrawn", pitch: note, companyDomain: "wipro.com" },
      { id: 4, status: "approved", pitch: "QA-safety note another mode made", companyDomain: "wipro.com" },
      { id: 5, status: "approved", pitch: note, companyDomain: "acme.example" },
    ]);
    expect(plan).toEqual({ stepBack: [1], withdraw: [2] });
  });
});

function completeSummary() {
  const step = (viewport: string, phase: string, name: string) => ({
    viewport, phase, step: name, status: 200,
    captures: [`${phase}-${name}-${viewport}.png`],
    snapshots: [`${phase}-${name}-${viewport}.yml`],
    fails: [],
  });
  const steps = [];
  for (const { label } of VIEWPORTS) {
    steps.push(step(label, "notice", "matching-notice"));
    steps.push(step(label, "notice", "clean-no-notice"));
    steps.push(step(label, "reminder", "sender-reminder"));
  }
  steps.push(step("desktop", "report", "report-sent"));
  return {
    origin: CANONICAL_ORIGIN,
    mode: MODE,
    release: { api: "a".repeat(40), web: "b".repeat(40) },
    stableRelease: true,
    signIn: {
      seeker: { ok: true, identityVerified: true, status: 200 },
      referrer: { ok: true, identityVerified: true, status: 200 },
      admin: { ok: true, identityVerified: true, status: 200 },
    },
    conversation: { status: "verified", requestId: 41, created: true, accepted: true },
    phases: {
      notice: { status: "verified", matchingNotice: true, cleanNoNotice: true },
      reminder: { status: "verified", matchingDraftReminder: true, cleanDraftNoReminder: true },
      report: { status: "verified", messageId: 7, reported: true },
      admin: { status: "verified", reportId: 31, dismissed: true },
    },
    steps,
    failureCode: null,
  };
}

describe("chat money guard completeness", () => {
  it("accepts a complete verified run", () => {
    expect(completenessProblems(completeSummary())).toEqual([]);
  });

  it("fails when any required proof is missing", () => {
    expect(completenessProblems(null)).toEqual(["Incomplete canonical chat money guard QA evidence"]);
    for (const mutate of [
      summary => { summary.release.api = null; },
      summary => { summary.signIn.admin.identityVerified = false; },
      summary => { summary.signIn.referrer.ok = false; },
      summary => { summary.conversation.status = "failed"; },
      summary => { summary.phases.notice.status = "failed"; },
      summary => { summary.phases.notice.cleanNoNotice = false; },
      summary => { summary.phases.reminder.status = "failed"; },
      summary => { summary.phases.reminder.matchingDraftReminder = false; },
      summary => { summary.phases.report.status = "failed"; },
      summary => { summary.phases.report.reported = false; },
      summary => { summary.phases.admin.status = "failed"; },
      summary => { summary.phases.admin.dismissed = false; },
      summary => { summary.steps = summary.steps.filter(entry => entry.step !== "report-sent"); },
      summary => { summary.steps = summary.steps.filter(entry => !(entry.viewport === "phone" && entry.step === "clean-no-notice")); },
      summary => { summary.steps.push({ ...summary.steps[0] }); },
      summary => { summary.failureCode = "report_request_failed"; },
    ]) {
      const summary = completeSummary();
      mutate(summary);
      expect(completenessProblems(summary).length).toBeGreaterThan(0);
    }
  });
});

describe("Live QA chat-money-guard workflow", () => {
  const start = WORKFLOW.indexOf("\n  chat-money-guard:\n");
  const end = start < 0 ? -1 : WORKFLOW.indexOf("\n  demo-accounts-lease-release:\n", start + 1);
  const job = start < 0 ? "" : WORKFLOW.slice(start, end < 0 ? undefined : end);

  it("is a manual dispatch option isolated from the scheduled, deploy and default jobs", () => {
    const options = WORKFLOW.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("chat-money-guard");
    expect(WORKFLOW).toContain("inputs.mode != 'chat-money-guard'");
    expect(job.length).toBeGreaterThan(0);
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'chat-money-guard'");
    expect(job).toContain("needs: demo-accounts-lease");
    expect(job).toContain("runs-on: ubuntu-24.04");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks the seeker, referrer and admin passwords before running and uploads redacted evidence", () => {
    const command = "node scripts/live-qa-chat-money-guard.mjs";
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(job.indexOf("::add-mask::$SEEKER"));
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(job.indexOf("::add-mask::$REFERRER"));
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).toContain("always() && hashFiles('live-qa/chat-money-guard/summary.json') != ''");
    expect(job).toContain("path: live-qa/chat-money-guard/");
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).not.toMatch(/run:.*\$\{\{ secrets\./);
  });

  it("is listed in the lease release needs and in the Playwright job inventory", () => {
    expect(WORKFLOW).toContain("request-sharing, chat-money-guard]");
    const inventory = readFileSync(path.join(root, "scripts/ciMarkerSkip.test.ts"), "utf8");
    expect(inventory).toContain("chat-money-guard");
    expect(inventory).toContain("expect(playwrightJobs).toBe(21)");
  });

  it("pins the production origin and requires a manual workflow_dispatch context in the runner", () => {
    const runner = readFileSync(path.join(root, "scripts/liveQaChatMoneyGuard.mjs"), "utf8");
    const entry = readFileSync(path.join(root, "scripts/live-qa-chat-money-guard.mjs"), "utf8");
    expect(runner).toContain('env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch"');
    expect(runner).not.toContain("REVIEWER_ADMIN_PASSWORD_HASH");
    expect(entry).toContain('from "./liveQaChatMoneyGuard.mjs"');
    expect(entry).not.toMatch(/REVIEWER_(SEEKER|REFERRER|ADMIN)_PASSWORD\s*=/);
  });
});
