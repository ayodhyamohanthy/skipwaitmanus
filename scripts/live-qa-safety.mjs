#!/usr/bin/env node
// QA-final-safety (D-481, packet §2.2): manual-dispatch Live QA "safety" mode on https://skipwait.me.
// As the fixed D-393 demo seeker and referrer at 1280 and 390 it files a QA-marked report, blocks and
// unblocks both ways while proving a blocked referrer receives no notice for a seeker's request
// (P0-block-delivery), and files a QA-named company suggestion. Administrator dismiss/reject decisions
// run only with a signed-in administrator demo (REVIEWER_ADMIN_PASSWORD) and fail closed without one.
// Only a redacted summary and redacted captures are persisted.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  ADMIN_EMAIL, ADMIN_PROBE_ID, CAPTURE_DIR, REPORT_REASON, SafetyQaConfigError, SafetyQaError, SEEKER_EMAIL,
  REFERRER_EMAIL, SUMMARY_PATH, VIEWPORTS, adminDecisionResponseSchema, adminIdentityOk, adminReadiness, adminReportRow,
  adminReportsResponseSchema, adminSuggestionRow, adminSuggestionsResponseSchema, allowedSafetyBrowserRequest, authMeSchema,
  blockCreateResponseSchema, blockListProblems, blockListResponseSchema, blockedNoticeProblems, completenessProblems,
  inboxResponseSchema, myReportsResponseSchema, mySuggestionsResponseSchema, notificationsResponseSchema, qaBlockReason,
  qaMarker, qaReportDetails, qaSuggestionName, qaSuggestionWebsite, redactText, referralCreateResponseSchema,
  reportCreateResponseSchema, reportDismissPayload, safetyConfig, sandboxSuggestionDemandProblems,
  suggestionCreateResponseSchema, suggestionRejectPayload, unblockResponseSchema, withdrawResponseSchema,
} from "./liveQaSafety.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const RESUME = Object.freeze({
  fileName: "qa-demo-resume.png",
  mimeType: "image/png",
  dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
});
const JOB_URL = "https://careers.wipro.com/job/Software-Engineer/213488-en_US";
const sameOriginPath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === ORIGIN && parsed.pathname === pathname; } catch { return false; }
};

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  const body = target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text().catch(() => "");
  return { status: response.status, body };
}

async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready");
    const home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) {
      return { api: health.body.commitSha, web };
    }
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

export async function runSafetyQa({
  seekerPassword = "",
  referrerPassword = "",
  adminPassword = "",
  runId = "",
  launch = () => chromium.launch(),
  read = canonicalRead,
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
} = {}) {
  const sanitize = text => redactText(text, [seekerPassword, referrerPassword, adminPassword, SEEKER_EMAIL, REFERRER_EMAIL, ADMIN_EMAIL]);
  const summary = {
    origin: ORIGIN,
    mode: "safety",
    release: { api: null, web: null },
    stableRelease: false,
    signIn: {
      seeker: { ok: false, identityVerified: false, status: null },
      referrer: { ok: false, identityVerified: false, status: null },
    },
    phases: {
      report: { status: "not_started", reportId: null, dismissed: false },
      block: { status: "not_started", directions: { seekerBlocksReferrer: false, referrerBlocksSeeker: false }, noticeSuppressed: null },
      suggest: { status: "not_started", suggestionId: null, idempotentAtPhone: false, rejected: false },
      admin: { status: "not_started", provided: false, dismissSupported: null, rejectSupported: null, code: null },
    },
    steps: [],
    failureCode: null,
    failures: [],
    certification: "UI and API proof of the demo seeker's report and company suggestion, two-way demo block/unblock and blocked-referrer notice suppression only. Administrator decisions require a signed-in administrator demo; sandbox rows are excluded from real totals and demand by separate acceptance.",
  };
  let browser;
  const contexts = [];
  const activeBlocks = [];
  const ids = { seeker: null, referrer: null };
  let requestId = null;

  const fail = (code, message = code) => {
    const error = new SafetyQaError(code);
    error.message = message;
    summary.failureCode ??= code;
    throw error;
  };

  const newContext = async (contextOptions) => {
    const context = await browser.newContext(contextOptions);
    contexts.push(context);
    await context.route("**/*", async route => {
      const request = route.request();
      if (allowedSafetyBrowserRequest({ method: request.method(), url: request.url(), navigation: request.isNavigationRequest() })) await route.continue();
      else await route.abort("blockedbyclient");
    });
    return context;
  };
  const signIn = async (context, email, secret) => {
    try { return await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email, password: secret } }); }
    catch { return null; }
  };
  const authMe = async context => {
    const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options).catch(() => null);
    return response && response.status() === 200 ? trpcJson(await response.json().catch(() => null)) : null;
  };
  const visible = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT });
  const gotoAndWait = async (page, target) => {
    const response = await page.goto(`${ORIGIN}${target}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
    if (!response || response.status() !== 200) fail("page_load_failed");
    let current;
    try { current = new URL(page.url()); } catch { fail("page_load_failed"); }
    if (current.origin !== ORIGIN) fail("page_load_failed");
    try { await visible(page.locator("main").first()); } catch { fail("page_load_failed"); }
  };
  const capture = async (page, viewport, phase, step) => {
    const entry = { viewport: viewport.label, phase, step, status: 200, captures: [], snapshots: [], fails: [] };
    summary.steps.push(entry);
    try {
      await makeDir(outDir, { recursive: true });
      const name = `${phase}-${step}-${viewport.width}`;
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true, mask: [page.getByText(/@/)], timeout: TIMEOUT });
      entry.captures.push(`${name}.png`);
      await persist(path.join(outDir, `${name}.yml`), sanitize(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
      entry.snapshots.push(`${name}.yml`);
    } catch {
      entry.fails.push("evidence_failed");
      fail("capture_failed");
    }
    return entry;
  };
  const readJson = async (context, target) => {
    const response = await context.request.get(`${ORIGIN}${target}`, options).catch(() => null);
    if (!response) return { status: null, body: null };
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  const writeJson = async (context, target, data, method = "POST") => {
    const response = await context.request.fetch(`${ORIGIN}${target}`, { ...options, method, ...(data === undefined ? {} : { data }) }).catch(() => null);
    if (!response) return { status: null, body: null };
    return { status: response.status(), body: await response.json().catch(() => null) };
  };

  const runReport = async (seeker, seekerPhone) => {
    const marker = qaReportDetails(runId);
    const runForm = async (context, viewport, submit) => {
      const page = await context.newPage();
      try {
        await gotoAndWait(page, "/report");
        await visible(page.getByRole("heading", { name: "Report a problem.", exact: true }));
        const reason = page.getByRole("radio", { name: /Spam or repeated requests/ });
        await visible(reason);
        if (!submit) {
          await capture(page, viewport, "report", "report-form");
          return;
        }
        await capture(page, viewport, "report", "report-form");
        await reason.check();
        await page.getByRole("button", { name: "Continue", exact: true }).click();
        const details = page.getByLabel("Details", { exact: true });
        await visible(details);
        await details.fill(marker);
        const replyWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/safety-reports") && response.request().method() === "POST", { timeout: TIMEOUT });
        await page.getByRole("button", { name: "Submit report", exact: true }).click();
        let reply;
        try { reply = await replyWait; } catch { fail("report_request_failed"); }
        const parsed = reply.status() === 201 ? reportCreateResponseSchema.safeParse(await reply.json().catch(() => null)) : { success: false };
        if (!parsed.success) fail("report_request_failed");
        summary.phases.report.reportId = parsed.data.report.id;
        try { await visible(page.getByRole("heading", { name: "Thanks. Your report is filed.", exact: true })); } catch { fail("report_received_missing"); }
        try { await visible(page.getByText(`Report received · reference #${parsed.data.report.reference}`, { exact: false })); } catch { fail("report_received_missing"); }
        await capture(page, viewport, "report", "report-received");
        const mine = await readJson(context, "/api/safety-reports/mine");
        const parsedMine = mine.status === 200 ? myReportsResponseSchema.safeParse(mine.body) : { success: false };
        if (!parsedMine.success) fail("report_list_unavailable");
        const row = parsedMine.data.reports.find(item => item.id === parsed.data.report.id);
        if (!row || row.reason !== REPORT_REASON || row.status !== "open") fail("report_not_persisted");
      } finally {
        await page.close().catch(() => {});
      }
    };
    await runForm(seeker, VIEWPORTS[0], true);
    await runForm(seekerPhone, VIEWPORTS[1], false);
    summary.phases.report.status = "verified";
  };

  const readNotifications = async context => {
    const reply = await readJson(context, "/api/notifications");
    const parsed = reply.status === 200 ? notificationsResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success) fail("notifications_unavailable");
    return parsed.data.notifications;
  };
  const readInboxIds = async context => {
    const reply = await readJson(context, "/api/company-referrals/inbox");
    const parsed = reply.status === 200 ? inboxResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success) fail("inbox_unavailable");
    return parsed.data.requests.map(row => row.id);
  };

  const listBlocks = async (context, actor) => {
    const reply = await readJson(context, "/api/blocks/mine");
    const parsed = reply.status === 200 ? blockListResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success) fail(`${actor}_blocks_unavailable`);
    return parsed.data.blocks;
  };
  const blockAccount = async (context, actor, targetId) => {
    const reply = await writeJson(context, "/api/blocks", { blockedUserId: targetId, reason: qaBlockReason(runId) });
    const parsed = reply.status === 201 || reply.status === 200 ? blockCreateResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success || parsed.data.blockedUserId !== targetId) fail("block_create_failed");
    activeBlocks.push({ context, actor, id: parsed.data.id, blockedUserId: targetId });
    const blocks = await listBlocks(context, actor);
    const problems = blockListProblems(blocks, { id: parsed.data.id, blockedUserId: targetId, expectBlocked: true });
    if (problems.length) fail(problems[0]);
    return parsed.data.id;
  };
  const unblockAccount = async (context, actor, id, blockedUserId) => {
    const reply = await writeJson(context, `/api/blocks/${id}`, undefined, "DELETE");
    const parsed = reply.status === 200 ? unblockResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success) fail("unblock_failed");
    const blocks = await listBlocks(context, actor);
    const problems = blockListProblems(blocks, { id, blockedUserId, expectBlocked: false });
    if (problems.length) fail(problems[0]);
    const index = activeBlocks.findIndex(entry => entry.actor === actor && entry.id === id);
    if (index >= 0) activeBlocks.splice(index, 1);
  };

  const showBlockedSettings = async (context, viewport) => {
    const page = await context.newPage();
    try {
      await gotoAndWait(page, "/settings?section=privacy");
      try { await visible(page.getByText(qaBlockReason(runId), { exact: false }).first()); } catch { fail("blocked_list_ui_missing"); }
      await capture(page, viewport, "block", "blocks-blocked");
    } finally {
      await page.close().catch(() => {});
    }
  };
  const showUnblockedSettings = async (context, viewport) => {
    const page = await context.newPage();
    try {
      await gotoAndWait(page, "/settings?section=privacy");
      try { await page.getByText(qaBlockReason(runId), { exact: false }).first().waitFor({ state: "detached", timeout: TIMEOUT }); } catch { fail("blocked_list_ui_still_shows"); }
      await capture(page, viewport, "block", "blocks-unblocked");
    } finally {
      await page.close().catch(() => {});
    }
  };

  const sendBlockedRequest = async (seeker, context) => {
    const page = await seeker.newPage();
    try {
      const reasons = [
        `${qaMarker(runId)} blocked-delivery probe: request filed while the demo referrer is blocked.`,
        "I built reliable services and tested their recovery paths.",
        "This synthetic demo request is withdrawn by its own QA run.",
      ];
      const resume = Buffer.from(RESUME.dataUrl.split(",")[1], "base64");
      await gotoAndWait(page, "/ask");
      const quoted = page.waitForResponse(response => sameOriginPath(response.url(), "/api/company-referrals/quote") && response.status() === 200, { timeout: TIMEOUT }).catch(() => null);
      await page.getByLabel("Job link", { exact: true }).fill(JOB_URL);
      await page.getByLabel("Job link", { exact: true }).blur();
      for (let index = 0; index < reasons.length; index += 1) {
        await page.getByRole("textbox", { name: `Reason ${index + 1}`, exact: true }).fill(reasons[index]);
      }
      await page.locator('input[type="file"]').setInputFiles({ name: RESUME.fileName, mimeType: RESUME.mimeType, buffer: resume });
      const quoteReply = await quoted;
      if (!quoteReply) fail("blocked_request_quote_failed");
      const sendButton = page.getByRole("button", { name: "Send referral request", exact: true });
      await visible(sendButton);
      const replyWait = page.waitForResponse(response => response.request().method() === "POST" && sameOriginPath(response.url(), "/api/company-referrals"), { timeout: TIMEOUT });
      await sendButton.click();
      let reply;
      try { reply = await replyWait; } catch { fail("blocked_request_send_failed"); }
      const parsed = reply.status() === 200 || reply.status() === 201 ? referralCreateResponseSchema.safeParse(await reply.json().catch(() => null)) : { success: false };
      if (!parsed.success) fail("blocked_request_send_failed");
      requestId = parsed.data.requestId;
      if (parsed.data.notifiedEmployees !== undefined && parsed.data.notifiedEmployees !== 0) fail("blocked_referrer_notified");
      try { await visible(page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true })); } catch { fail("blocked_request_confirmation_missing"); }
      await capture(page, VIEWPORTS[0], "block", "ask-sent");
    } finally {
      await page.close().catch(() => {});
    }
  };

  const withdrawBlockedRequest = async (seeker) => {
    if (!Number.isInteger(requestId)) return;
    const reply = await writeJson(seeker, `/api/company-referrals/${requestId}/withdraw`);
    const parsed = reply.status === 200 ? withdrawResponseSchema.safeParse(reply.body) : { success: false };
    if (!parsed.success) fail("blocked_request_withdraw_failed");
    requestId = null;
  };

  const runBlock = async (seeker, referrer, seekerPhone) => {
    const marker = qaBlockReason(runId);
    const seekerId = ids.seeker;
    const referrerId = ids.referrer;
    const seekerBlockId = await blockAccount(seeker, "seeker", referrerId);
    await showBlockedSettings(seeker, VIEWPORTS[0]);
    await showBlockedSettings(seekerPhone, VIEWPORTS[1]);
    const beforeNotifications = await readNotifications(referrer);
    await sendBlockedRequest(seeker, referrer);
    const afterNotifications = await readNotifications(referrer);
    const inboxIds = await readInboxIds(referrer);
    const problems = blockedNoticeProblems({ beforeNotifications, afterNotifications, requestId, inboxIds });
    if (problems.length) fail(problems[0]);
    summary.phases.block.noticeSuppressed = true;
    await withdrawBlockedRequest(seeker);
    await unblockAccount(seeker, "seeker", seekerBlockId, referrerId);
    await showUnblockedSettings(seeker, VIEWPORTS[0]);
    await showUnblockedSettings(seekerPhone, VIEWPORTS[1]);
    summary.phases.block.directions.seekerBlocksReferrer = true;

    const seekerBefore = await readNotifications(seeker);
    const referrerBlockId = await blockAccount(referrer, "referrer", seekerId);
    const seekerAfter = await readNotifications(seeker);
    const fresh = seekerAfter.filter(entry => !seekerBefore.some(before => before.id === entry.id));
    if (fresh.some(entry => entry.kind === "ask_new" || `${entry.title ?? ""} ${entry.body ?? ""}`.includes(marker))) fail("blocked_seeker_received_notice");
    await unblockAccount(referrer, "referrer", referrerBlockId, seekerId);
    summary.phases.block.directions.referrerBlocksSeeker = true;
    summary.phases.block.status = "verified";
  };

  const runSuggest = async (seeker, seekerPhone) => {
    const name = qaSuggestionName(runId);
    const website = qaSuggestionWebsite(runId);
    const submit = async (context, viewport, expectExisting) => {
      const page = await context.newPage();
      try {
        await gotoAndWait(page, "/suggest-company");
        await visible(page.getByRole("heading", { name: "Bring a company onto skipwait.", exact: true }));
        await page.getByLabel("Company name", { exact: true }).fill(name);
        await page.getByLabel("Website", { exact: true }).fill(website);
        const replyWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/company-suggestions") && response.request().method() === "POST", { timeout: TIMEOUT });
        await page.getByRole("button", { name: "Submit for review", exact: true }).click();
        let reply;
        try { reply = await replyWait; } catch { fail("suggestion_request_failed"); }
        const parsed = reply.status() === 201 ? suggestionCreateResponseSchema.safeParse(await reply.json().catch(() => null)) : { success: false };
        if (!parsed.success || parsed.data.suggestion.companyName !== name) fail("suggestion_request_failed");
        if (expectExisting) {
          if (parsed.data.suggestion.alreadyRecorded !== true || parsed.data.suggestion.id !== summary.phases.suggest.suggestionId) fail("suggestion_idempotency_unverified");
          summary.phases.suggest.idempotentAtPhone = true;
        } else {
          if (parsed.data.suggestion.alreadyRecorded !== false || parsed.data.suggestion.id !== summary.phases.suggest.suggestionId) fail("suggestion_request_failed");
        }
        try { await visible(page.getByText(`${name} is in review.`, { exact: false })); } catch { fail("suggestion_confirmation_missing"); }
        await capture(page, viewport, "suggest", "suggest-sent");
        const mine = await readJson(context, "/api/company-suggestions/mine");
        const parsedMine = mine.status === 200 ? mySuggestionsResponseSchema.safeParse(mine.body) : { success: false };
        if (!parsedMine.success || !parsedMine.data.suggestions.some(row => row.id === parsed.data.suggestion.id)) fail("suggestion_not_persisted");
      } finally {
        await page.close().catch(() => {});
      }
    };
    // Establish the id from the desktop reply, then prove the phone view reuses the same row.
    const page = await seeker.newPage();
    let suggestionId = null;
    try {
      await gotoAndWait(page, "/suggest-company");
      await visible(page.getByRole("heading", { name: "Bring a company onto skipwait.", exact: true }));
      await page.getByLabel("Company name", { exact: true }).fill(name);
      await page.getByLabel("Website", { exact: true }).fill(website);
      const replyWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/company-suggestions") && response.request().method() === "POST", { timeout: TIMEOUT });
      await page.getByRole("button", { name: "Submit for review", exact: true }).click();
      let reply;
      try { reply = await replyWait; } catch { fail("suggestion_request_failed"); }
      const parsed = reply.status() === 201 ? suggestionCreateResponseSchema.safeParse(await reply.json().catch(() => null)) : { success: false };
      if (!parsed.success || parsed.data.suggestion.companyName !== name || parsed.data.suggestion.alreadyRecorded !== false) fail("suggestion_request_failed");
      suggestionId = parsed.data.suggestion.id;
      summary.phases.suggest.suggestionId = suggestionId;
      try { await visible(page.getByText(`${name} is in review.`, { exact: false })); } catch { fail("suggestion_confirmation_missing"); }
      await capture(page, VIEWPORTS[0], "suggest", "suggest-sent");
      const mine = await readJson(seeker, "/api/company-suggestions/mine");
      const parsedMine = mine.status === 200 ? mySuggestionsResponseSchema.safeParse(mine.body) : { success: false };
      if (!parsedMine.success || !parsedMine.data.suggestions.some(row => row.id === suggestionId)) fail("suggestion_not_persisted");
    } finally {
      await page.close().catch(() => {});
    }
    await submit(seekerPhone, VIEWPORTS[1], true);
    summary.phases.suggest.status = "verified";
  };

  const adminLiveReadiness = async () => {
    if (!summary.phases.admin.provided) return { ...adminReadiness({ adminProvided: false }), context: null };
    const adminContext = await newContext({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, serviceWorkers: "block" });
    const reply = await signIn(adminContext, ADMIN_EMAIL, adminPassword);
    const adminSignInStatus = reply ? reply.status() : null;
    let identityOk = false;
    if (adminSignInStatus === 200) identityOk = adminIdentityOk(await authMe(adminContext));
    let reportsStatus = null;
    let suggestionsStatus = null;
    let reportProbeStatus = null;
    let suggestionProbeStatus = null;
    if (identityOk) {
      const reports = await adminContext.request.get(`${ORIGIN}/api/admin/safety-reports`, options).catch(() => null);
      reportsStatus = reports ? reports.status() : null;
      const suggestions = await adminContext.request.get(`${ORIGIN}/api/admin/company-suggestions`, options).catch(() => null);
      suggestionsStatus = suggestions ? suggestions.status() : null;
      if (reportsStatus === 200 && suggestionsStatus === 200) {
        const reportProbe = await writeJson(adminContext, `/api/admin/safety-reports/${ADMIN_PROBE_ID}/decision`, reportDismissPayload(runId));
        reportProbeStatus = reportProbe.status;
        const suggestionProbe = await writeJson(adminContext, `/api/admin/company-suggestions/${ADMIN_PROBE_ID}/decision`, suggestionRejectPayload(runId));
        suggestionProbeStatus = suggestionProbe.status;
      }
    }
    return {
      ...adminReadiness({ adminProvided: true, adminSignInStatus, identityOk, reportsStatus, suggestionsStatus, reportProbeStatus, suggestionProbeStatus }),
      context: adminContext,
    };
  };

  const runAdmin = async (adminContext, seeker) => {
    const marker = qaMarker(runId);
    const seekerId = ids.seeker;
    const reportsReply = await readJson(adminContext, "/api/admin/safety-reports");
    const reports = reportsReply.status === 200 ? adminReportsResponseSchema.safeParse(reportsReply.body) : { success: false };
    if (!reports.success) fail("admin_reports_unavailable");
    const report = adminReportRow(reports.data.reports, { marker: qaReportDetails(runId), seekerId });
    if (!report) fail("admin_report_missing");
    if (report.status !== "open") fail("admin_report_state_unexpected");
    if (report.reason !== REPORT_REASON) fail("admin_report_state_unexpected");
    const reportDecision = await writeJson(adminContext, `/api/admin/safety-reports/${report.id}/decision`, reportDismissPayload(runId));
    const parsedReportDecision = reportDecision.status === 200 ? adminDecisionResponseSchema.safeParse(reportDecision.body) : { success: false };
    if (!parsedReportDecision.success || parsedReportDecision.data.id !== report.id || parsedReportDecision.data.status !== "dismissed") fail("admin_report_dismiss_failed");
    const reportsAfter = await readJson(adminContext, "/api/admin/safety-reports");
    const parsedAfter = reportsAfter.status === 200 ? adminReportsResponseSchema.safeParse(reportsAfter.body) : { success: false };
    const dismissedReport = parsedAfter.success ? adminReportRow(parsedAfter.data.reports, { marker: qaReportDetails(runId), seekerId }) : null;
    if (!dismissedReport || dismissedReport.status !== "dismissed") fail("admin_report_dismiss_unverified");
    summary.phases.admin.dismissSupported = true;
    summary.phases.report.dismissed = true;

    const suggestionsReply = await readJson(adminContext, "/api/admin/company-suggestions");
    const suggestions = suggestionsReply.status === 200 ? adminSuggestionsResponseSchema.safeParse(suggestionsReply.body) : { success: false };
    if (!suggestions.success) fail("admin_suggestions_unavailable");
    const name = qaSuggestionName(runId);
    const suggestion = adminSuggestionRow(suggestions.data.suggestions, { name, seekerId });
    if (!suggestion) fail("admin_suggestion_missing");
    const demandProblems = sandboxSuggestionDemandProblems(suggestion);
    const suggestionDecision = await writeJson(adminContext, `/api/admin/company-suggestions/${suggestion.id}/decision`, suggestionRejectPayload(runId));
    const parsedSuggestionDecision = suggestionDecision.status === 200 ? adminDecisionResponseSchema.safeParse(suggestionDecision.body) : { success: false };
    if (!parsedSuggestionDecision.success || parsedSuggestionDecision.data.id !== suggestion.id || parsedSuggestionDecision.data.status !== "dismissed") fail("admin_suggestion_reject_failed");
    const suggestionsAfter = await readJson(adminContext, "/api/admin/company-suggestions");
    const parsedSuggestionsAfter = suggestionsAfter.status === 200 ? adminSuggestionsResponseSchema.safeParse(suggestionsAfter.body) : { success: false };
    const rejectedSuggestion = parsedSuggestionsAfter.success ? adminSuggestionRow(parsedSuggestionsAfter.data.suggestions, { name, seekerId }) : null;
    if (!rejectedSuggestion || rejectedSuggestion.status !== "dismissed") fail("admin_suggestion_reject_unverified");
    const mine = await readJson(seeker, "/api/company-suggestions/mine");
    const parsedMine = mine.status === 200 ? mySuggestionsResponseSchema.safeParse(mine.body) : { success: false };
    if (!parsedMine.success) fail("suggestion_status_unverified");
    const mineRow = parsedMine.data.suggestions.find(row => row.id === suggestion.id);
    if (!mineRow || mineRow.status !== "dismissed") fail("suggestion_status_unverified");
    summary.phases.admin.rejectSupported = true;
    summary.phases.suggest.rejected = true;
    summary.phases.admin.status = "verified";
    // D-393: a sandbox seeker's suggestion must not move demand. Report the defect without hiding the done decisions.
    if (demandProblems.length) summary.failureCode ??= demandProblems[0];
  };

  let config = null;
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    try { config = safetyConfig({ REVIEWER_SEEKER_PASSWORD: seekerPassword, REVIEWER_REFERRER_PASSWORD: referrerPassword, ...(adminPassword ? { REVIEWER_ADMIN_PASSWORD: adminPassword } : {}) }); }
    catch (error) {
      if (error instanceof SafetyQaConfigError) {
        if (error.missing.length) fail("demo_credentials_missing");
        if (error.invalid.length) fail("demo_credentials_invalid");
      }
      fail("demo_credentials_missing");
    }
    if (!config) fail("demo_credentials_missing");
    summary.phases.admin.provided = config.adminProvided;
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();

    const signInRole = async (role, email, password) => {
      const context = await newContext({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, serviceWorkers: "block" });
      const reply = await signIn(context, email, password);
      if (!reply) fail("sign_in_request_failed");
      summary.signIn[role].status = reply.status();
      if (reply.status() !== 200) fail("sign_in_rejected");
      const me = await authMe(context);
      const parsed = authMeSchema.safeParse(me);
      if (!parsed.success || identityProblem(role, parsed.data.email)) fail("identity_unverified");
      summary.signIn[role].ok = true;
      summary.signIn[role].identityVerified = true;
      ids[role] = parsed.data.id;
      return context;
    };
    const seeker = await signInRole("seeker", SEEKER_EMAIL, config.seekerPassword);
    const referrer = await signInRole("referrer", REFERRER_EMAIL, config.referrerPassword);
    const seekerPhone = await newContext({ viewport: { width: VIEWPORTS[1].width, height: VIEWPORTS[1].height }, storageState: await seeker.storageState(), serviceWorkers: "block" });

    await runReport(seeker, seekerPhone);
    await runBlock(seeker, referrer, seekerPhone);
    await runSuggest(seeker, seekerPhone);

    const readiness = await adminLiveReadiness();
    if (!readiness.ready) {
      summary.phases.admin.status = "blocked";
      summary.phases.admin.code = readiness.code;
      summary.failureCode ??= readiness.code;
    } else {
      await runAdmin(readiness.context, seeker);
    }
  } catch (error) {
    if (error instanceof SafetyQaError) summary.failureCode ??= error.code;
    else summary.failureCode ??= "journey_failed";
  } finally {
    if (Number.isInteger(requestId)) {
      try {
        const seekerContext = contexts[0];
        if (seekerContext) {
          const reply = await seekerContext.request.post(`${ORIGIN}/api/company-referrals/${requestId}/withdraw`, options).catch(() => null);
          if (!reply || reply.status() !== 200) summary.failureCode ??= "cleanup_failed";
        } else summary.failureCode ??= "cleanup_failed";
      } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    for (const block of [...activeBlocks]) {
      try {
        const reply = await block.context.request.fetch(`${ORIGIN}/api/blocks/${block.id}`, { ...options, method: "DELETE" }).catch(() => null);
        if (!reply || ![200, 404].includes(reply.status())) summary.failureCode ??= "cleanup_failed";
      } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    for (const context of contexts) {
      try { await context.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  if (summary.failureCode && !summary.failures.some(value => value.includes(summary.failureCode))) summary.failures.push(summary.failureCode);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(`## Live QA (safety)\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "All required demo safety scenarios passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runSafetyQa({
      seekerPassword: process.env.REVIEWER_SEEKER_PASSWORD ?? "",
      referrerPassword: process.env.REVIEWER_REFERRER_PASSWORD ?? "",
      adminPassword: process.env.REVIEWER_ADMIN_PASSWORD ?? "",
      runId: process.env.GITHUB_RUN_ID ?? "",
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`safety QA: ${result.code ? "FAIL (incomplete evidence)" : "PASS (report, two-way block and suggestion verified)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Safety QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
