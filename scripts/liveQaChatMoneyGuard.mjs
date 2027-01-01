// QA-live-chat-money-guard (D-12000000000): the manual-dispatch Live QA `chat-money-guard` mode's pure contracts,
// redaction, summary shape and browser runner. The entry is scripts/live-qa-chat-money-guard.mjs.
//
// The mode signs in as the fixed D-393 demo seeker and referrer and the QA admin demo on https://skipwait.me and
// proves the live chat money-request guard end to end:
//   1. a sandbox conversation between the demo seeker and referrer (a run request to the sandbox company, accepted
//      by the referrer through the real claim + review routes; leftovers of earlier runs are stepped back or
//      withdrawn first);
//   2. one matching money-request message and one clean message sent through the seeker's composer;
//   3. the recipient notice (data-testid="chat-money-notice", "SkipWait referrers never ask for money") under the
//      matching message only at 1280x900 and 390x844, and the sender reminder (data-testid="chat-money-reminder")
//      under a matching draft;
//   4. the notice's one-tap Report -> "Reported. Thank you.", the report reaching GET /api/admin/safety-reports as
//      the QA admin demo with reason "Asked for or offered money" tied to the message and request, and its
//      dismissal through the safety mode's existing decision payload.
// Nothing here logs, prints or persists a secret, email address, token or raw message body: summaries and captures
// keep allowlisted booleans, counts, closed codes and fixture identifiers only, and the fixture message bodies are
// redacted before any artifact is written.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import {
  SANDBOX_COMPANY, createdRequest, directoryCompany, freeWallet, identityProblem,
  seekerRequests as parseSeekerRequests, trpcJson, uploadedAttachment,
} from "./liveQaJourneyContracts.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  ADMIN_EMAIL, SEEKER_EMAIL, REFERRER_EMAIL, adminIdentityOk, adminReportsResponseSchema,
  allowedSafetyBrowserRequest, authMeSchema, redactText,
} from "./liveQaSafety.mjs";

export { ADMIN_EMAIL, SEEKER_EMAIL, REFERRER_EMAIL };
export const CANONICAL_ORIGIN = "https://skipwait.me";
export const MODE = "chat-money-guard";
export const CAPTURE_DIR = "live-qa/chat-money-guard";
export const SUMMARY_PATH = `${CAPTURE_DIR}/summary.json`;
export const QA_MARKER = "QA-chat-money-guard";
export const RUN_ID_PATTERN = /^[A-Za-z0-9-]{4,40}$/;

/** The two fixture messages the mode sends through the seeker's composer: one the guard flags, one it leaves clean. */
export const MATCH_MESSAGE = "Pay me ₹500 for the referral";
export const CLEAN_MESSAGE = "Thanks for the referral, happy to answer questions";

/** Copy and selectors shipped by client/src/pages/conversation/ChatMoneyGuard.tsx; pinned to that file by the tests. */
export const NOTICE_TEXT = "SkipWait referrers never ask for money";
export const REMINDER_TEXT = "SkipWait referrers never ask for money — a request for payment may be reported.";
export const REPORT_REASON = "Asked for or offered money";
export const REPORTED_TEXT = "Reported. Thank you.";
export const NOTICE_SELECTOR = '[data-testid="chat-money-notice"]';
export const REMINDER_SELECTOR = '[data-testid="chat-money-reminder"]';

export const VIEWPORTS = Object.freeze([
  Object.freeze({ label: "desktop", width: 1280, height: 900 }),
  Object.freeze({ label: "phone", width: 390, height: 844 }),
]);
export const VIEWPORT_LABELS = Object.freeze(VIEWPORTS.map(viewport => viewport.label));
export const PHASES = Object.freeze(["notice", "reminder", "report"]);

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const positiveId = z.number().int().positive();

const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)), "invalid_timestamp");
const adminChatReportSchema = z.object({
  id: positiveId,
  reporterUserId: positiveId.nullable().optional(),
  reportedUserId: positiveId.nullable().optional(),
  reason: z.string(),
  details: z.string().nullable().optional(),
  referralRequestId: positiveId.nullable().optional(),
  status: z.string(),
  createdAt: timestamp.nullable().optional(),
}).passthrough();
const dismissDecisionSchema = z.object({
  id: positiveId,
  status: z.string(),
});

export class ChatMoneyGuardError extends Error {
  constructor(code) {
    super(code);
    this.name = "ChatMoneyGuardError";
    this.code = code;
  }
}

export class ChatMoneyGuardConfigError extends Error {
  constructor(missing = [], invalid = []) {
    super("Chat money guard QA configuration is incomplete");
    this.name = "ChatMoneyGuardConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

/** Reads only the named workflow secrets; reports names, never values. All three are required: the report leg needs the admin demo. */
export function chatMoneyGuardConfig(env = {}) {
  const missing = [];
  const invalid = [];
  const read = key => (typeof env[key] === "string" ? env[key] : "");
  const check = key => {
    const value = read(key);
    if (!value.trim()) {
      missing.push(key);
      return "";
    }
    if (value.length > 256 || /[\r\n]/.test(value)) {
      invalid.push(key);
      return "";
    }
    return value;
  };
  const seekerPassword = check("REVIEWER_SEEKER_PASSWORD");
  const referrerPassword = check("REVIEWER_REFERRER_PASSWORD");
  const adminPassword = check("REVIEWER_ADMIN_PASSWORD");
  if (missing.length || invalid.length) throw new ChatMoneyGuardConfigError(missing, invalid);
  return { seekerPassword, referrerPassword, adminPassword };
}

/** Replaces every supplied secret, every email-shaped string and both fixture message bodies before text is printed or persisted. */
export function redactChatMoneyGuardText(text, secrets = []) {
  return redactText(text, secrets)
    .split(MATCH_MESSAGE).join("[redacted-body]")
    .split(CLEAN_MESSAGE).join("[redacted-body]");
}

const requireRunId = runId => {
  if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId)) throw new ChatMoneyGuardError("run_id_invalid");
  return runId;
};

/** The single QA marker bound to one run; it prefixes the run request's note and the dismissal note. */
export function qaMarker(runId) {
  return `${QA_MARKER}-${requireRunId(runId)}`;
}

/** The sandbox request note: how the mode recognises its own requests, never another request of the demo seeker's. */
export function qaRequestNote(runId) {
  return `${qaMarker(runId)}: automated sandbox request for the chat money guard Live QA; safe to withdraw.`;
}

/** True only for this mode's own sandbox requests: the sandbox company, our QA marker prefix and an integer id. */
export function isOwnChatMoneyRow(row) {
  if (!row || typeof row !== "object") return false;
  return Number.isSafeInteger(row.id)
    && row.companyDomain === SANDBOX_COMPANY.domain
    && typeof row.pitch === "string"
    && row.pitch.startsWith(`${QA_MARKER}-`);
}

/** What cleanup does with this mode's own rows, never another request: an accepted leftover is stepped back, a pending one withdrawn. */
export function chatMoneyCleanup(rows) {
  const plan = { stepBack: [], withdraw: [] };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isOwnChatMoneyRow(row)) continue;
    if (row.status === "approved") plan.stepBack.push(row.id);
    else if (row.status === "pending") plan.withdraw.push(row.id);
  }
  return plan;
}

/** The recipient notice sits under the matching message only and carries the shipped notice copy. */
export function noticePlacementProblems({ matchingNoticeCount, cleanNoticeCount, totalNoticeCount, noticeText } = {}) {
  const problems = [];
  if (matchingNoticeCount !== 1) problems.push("matching_message_notice_missing");
  if (cleanNoticeCount !== 0) problems.push("clean_message_notice_unexpected");
  if (totalNoticeCount !== undefined && totalNoticeCount !== null && totalNoticeCount !== 1) problems.push("notice_on_other_message");
  if (typeof noticeText !== "string" || !noticeText.includes(NOTICE_TEXT)) problems.push("notice_text_mismatch");
  return problems;
}

/** The sender reminder shows under a matching draft and never under a clean draft. */
export function reminderProblems({ matchingDraftReminder, cleanDraftReminder, reminderText } = {}) {
  const problems = [];
  if (matchingDraftReminder !== true) problems.push("sender_reminder_missing");
  if (cleanDraftReminder === true) problems.push("clean_draft_shows_reminder");
  if (reminderText !== undefined && (typeof reminderText !== "string" || !reminderText.includes(REMINDER_TEXT))) problems.push("reminder_text_mismatch");
  return problems;
}

/** True when the notice's Report request carries the chat reason and the matching message and request ids. */
export function chatReportBodyMatches(body, { messageId, requestId } = {}) {
  if (!body || typeof body !== "object") return false;
  if (!Number.isInteger(messageId) || !Number.isInteger(requestId)) return false;
  return body.reason === REPORT_REASON && body.messageId === messageId && body.referralRequestId === requestId;
}

/** Finds the exact one-tap chat report in the admin queue: its reason, reporter, request and "Message #<id>" reference. */
export function adminChatReportRow(rows, { reporterId, requestId, messageId } = {}) {
  if (!Array.isArray(rows) || !Number.isInteger(reporterId) || !Number.isInteger(requestId) || !Number.isInteger(messageId)) return null;
  const wire = new RegExp(`(?:^|\\W)Message #${messageId}(?:\\W|$)`);
  return rows.find(row => {
    const parsed = adminChatReportSchema.safeParse(row);
    if (!parsed.success) return false;
    const data = parsed.data;
    if (data.reason !== REPORT_REASON) return false;
    if (data.reporterUserId !== reporterId) return false;
    if (data.referralRequestId !== requestId) return false;
    return typeof data.details === "string" && wire.test(data.details);
  }) ?? null;
}

/** The dismissal payload: the safety mode's existing shape with a marker note bound to this run. */
export function chatReportDismissPayload(runId) {
  return { status: "dismissed", note: `${qaMarker(runId)}: sandbox chat report dismissed during Live QA.` };
}

const artifactName = z.string().min(1).refine(value => !/[\\/\u0000-\u001f\u007f]|\.\./.test(value), "invalid_artifact");
const stepSchema = z.object({
  viewport: z.enum(VIEWPORT_LABELS),
  phase: z.enum(PHASES),
  step: z.string().min(1),
  status: z.literal(200),
  captures: z.array(artifactName).min(1),
  snapshots: z.array(artifactName).min(1),
  fails: z.array(z.string()).length(0),
});
const REQUIRED_STEPS = Object.freeze({
  desktop: Object.freeze(["matching-notice", "clean-no-notice", "sender-reminder", "report-sent"]),
  phone: Object.freeze(["matching-notice", "clean-no-notice", "sender-reminder"]),
});

/** Committed evidence required for a complete canonical run; any gap or failure code fails the run. */
export function completenessProblems(summary) {
  if (!summary || typeof summary !== "object") return ["Incomplete canonical chat money guard QA evidence"];
  const fails = [];
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
  if (summary.mode !== MODE || summary.origin !== CANONICAL_ORIGIN) fails.push("Not a canonical chat money guard QA run");
  if (!sha(summary.release?.api) || !sha(summary.release?.web) || summary.stableRelease !== true) fails.push("Exact stable API and web releases were not proved");
  for (const role of ["seeker", "referrer", "admin"]) {
    const signIn = summary.signIn?.[role];
    if (signIn?.ok !== true || signIn?.identityVerified !== true || signIn?.status !== 200) fails.push(`The demo ${role} identity was not verified`);
  }
  if (summary.conversation?.status !== "verified" || !Number.isInteger(summary.conversation?.requestId)) fails.push("The sandbox conversation was not verified");
  const phases = summary.phases ?? {};
  if (phases.notice?.status !== "verified" || phases.notice?.matchingNotice !== true || phases.notice?.cleanNoNotice !== true) fails.push("The recipient notice on the matching message only was not verified");
  if (phases.reminder?.status !== "verified" || phases.reminder?.matchingDraftReminder !== true || phases.reminder?.cleanDraftNoReminder !== true) fails.push("The sender reminder was not verified");
  if (phases.report?.status !== "verified" || phases.report?.reported !== true || !Number.isInteger(phases.report?.messageId)) fails.push("The one-tap report was not verified");
  if (phases.admin?.status !== "verified" || phases.admin?.dismissed !== true || !Number.isInteger(phases.admin?.reportId)) fails.push("The report in the admin queue and its dismissal were not verified");
  const parsedSteps = [];
  for (const entry of Array.isArray(summary.steps) ? summary.steps : []) {
    const checked = stepSchema.safeParse(entry);
    if (!checked.success) return [...fails, "A chat money guard QA step is incomplete"];
    parsedSteps.push(checked.data);
  }
  const artifacts = new Set();
  for (const entry of parsedSteps) for (const name of [...entry.captures, ...entry.snapshots]) {
    if (artifacts.has(name)) fails.push("Duplicate chat money guard QA evidence artifact");
    artifacts.add(name);
  }
  const find = (viewport, step) => parsedSteps.filter(entry => entry.viewport === viewport && entry.step === step);
  for (const [viewport, steps] of Object.entries(REQUIRED_STEPS)) {
    for (const step of steps) {
      if (find(viewport, step).length !== 1) fails.push(`Missing complete ${step} evidence at ${viewport}`);
    }
  }
  if (typeof summary.failureCode === "string" && summary.failureCode) fails.push(`Chat money guard QA failed closed: ${summary.failureCode}`);
  return fails;
}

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

function markdownOf(summary) {
  const lines = [
    "## Live QA (chat money guard)",
    "",
    `API ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.`,
    "",
    ...(summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`) : ["All required chat money guard scenarios passed."]),
    "",
    summary.certification,
    "",
  ];
  return lines.join("\n");
}

export async function runChatMoneyGuardQa({
  env = process.env,
  launch = async () => (await import("playwright")).chromium.launch(),
  read = canonicalRead,
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
} = {}) {
  let passwords = [];
  const sanitize = text => redactChatMoneyGuardText(text, passwords);
  const summary = {
    origin: ORIGIN,
    mode: MODE,
    release: { api: null, web: null },
    stableRelease: false,
    signIn: {
      seeker: { ok: false, identityVerified: false, status: null },
      referrer: { ok: false, identityVerified: false, status: null },
      admin: { ok: false, identityVerified: false, status: null },
    },
    conversation: { status: "not_started", requestId: null, created: false, accepted: false },
    phases: {
      notice: { status: "not_started", matchingNotice: false, cleanNoNotice: false },
      reminder: { status: "not_started", matchingDraftReminder: false, cleanDraftNoReminder: false },
      report: { status: "not_started", messageId: null, reported: false },
      admin: { status: "not_started", reportId: null, dismissed: false },
    },
    steps: [],
    failureCode: null,
    failures: [],
    certification: "Manual-dispatch Live QA proof as the fixed D-393 demo seeker and referrer: a sandbox conversation, one matching money-request message and one clean message through the composer, the recipient chat-money-notice with its copy under the matching message only at 1280x900 and 390x844, the sender chat-money-reminder under a matching draft, the notice's one-tap Report reaching GET /api/admin/safety-reports as the QA admin demo with reason 'Asked for or offered money' tied to the message and request, and its dismissal through the existing admin decision route. The mode's own sandbox request is cleaned up (stepped back or withdrawn) at the end.",
  };
  let browser;
  const contexts = [];
  let seekerContext = null;
  let referrerContext = null;
  let adminContext = null;
  const ids = { seeker: null, referrer: null, admin: null };
  let requestId = null;

  const fail = (code, message = code) => {
    const error = new ChatMoneyGuardError(code);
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
      const mask = [
        page.getByText(/@/),
        page.getByText(MATCH_MESSAGE),
        page.getByText(CLEAN_MESSAGE),
        page.getByRole("textbox", { name: "Message" }),
      ];
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true, mask, timeout: TIMEOUT });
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

  const seekerRows = async () => {
    const reply = await readJson(seekerContext, "/api/company-referrals/mine");
    return reply.status === 200 ? parseSeekerRequests(reply.body) : null;
  };

  /** Steps back accepted own rows and withdraws pending own rows; never touches another request of the demo seeker's. */
  const sweep = async () => {
    const rows = await seekerRows();
    if (!rows) fail("requests_unavailable");
    const plan = chatMoneyCleanup(rows);
    for (const id of plan.stepBack) {
      const reply = await writeJson(referrerContext, `/api/company-referrals/${id}/step-back`, undefined);
      if (reply.status !== 200) fail("leftover_step_back_failed");
      // A stepped-back request reopens as pending for the company; the seeker withdraws it like the referrer journey does.
      plan.withdraw.push(id);
    }
    for (const id of plan.withdraw) {
      const reply = await writeJson(seekerContext, `/api/company-referrals/${id}/withdraw`, undefined);
      if (reply.status !== 200) fail("leftover_withdraw_failed");
    }
  };

  /** One sandbox request as the demo seeker to the sandbox company, funded by the free-only wallet (never bought). */
  const createOwnRequest = async (runId) => {
    const wallet = await readJson(seekerContext, "/api/credits/summary");
    const before = wallet.status === 200 ? freeWallet(wallet.body) : null;
    if (!before) fail("free_wallet_unavailable");
    const directory = await readJson(seekerContext, `/api/companies/${SANDBOX_COMPANY.slug}`);
    if (directory.status !== 200 || !directoryCompany(directory.body)) fail("sandbox_company_unavailable");
    const attachment = await writeJson(seekerContext, "/api/documents", RESUME);
    const attachmentId = uploadedAttachment(attachment);
    if (attachmentId === null) fail("resume_upload_failed");
    const body = { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachmentId], candidateMessage: qaRequestNote(runId) };
    let reply = null;
    for (let attempt = 0; attempt < 2 && (reply === null || reply.status >= 500); attempt += 1) {
      const response = await seekerContext.request.fetch(`${ORIGIN}/api/company-referrals`, {
        ...options, method: "POST", data: body,
        headers: { "Idempotency-Key": `qa-chat-money-guard-${runId}-${Math.random().toString(36).slice(2, 10)}` },
      }).catch(() => null);
      if (response) reply = { status: response.status(), body: await response.json().catch(() => null) };
    }
    const created = reply ? createdRequest(reply) : null;
    if (!created) fail("request_create_failed");
    return created.requestId;
  };

  /** Ensures one accepted sandbox conversation between the demo seeker and referrer for this run. */
  const ensureConversation = async (runId) => {
    await sweep();
    const id = await createOwnRequest(runId);
    requestId = id;
    summary.conversation.requestId = id;
    summary.conversation.created = true;
    let inInbox = false;
    for (let attempt = 0; attempt < 10 && !inInbox; attempt += 1) {
      const inbox = await readJson(referrerContext, "/api/company-referrals/inbox?scope=new");
      const rows = inbox.status === 200 && Array.isArray(inbox.body?.requests) ? inbox.body.requests : [];
      if (rows.some(row => row.id === id && row.status === "pending")) { inInbox = true; break; }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    if (!inInbox) fail("request_not_in_inbox");
    const claim = await writeJson(referrerContext, `/api/company-referrals/${id}/claim`, undefined);
    if (claim.status !== 200) fail("request_claim_failed");
    const accept = await writeJson(referrerContext, `/api/company-referrals/${id}/review`, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    if (accept.status !== 200) fail("request_accept_failed");
    const rows = await seekerRows();
    if (!rows || !rows.some(row => row.id === id && row.status === "approved")) fail("request_accept_unverified");
    summary.conversation.accepted = true;
    summary.conversation.status = "verified";
  };

  const draftReminderState = async (page) => {
    const reminder = page.locator(REMINDER_SELECTOR).first();
    const shown = await reminder.isVisible().catch(() => false);
    const text = shown ? await reminder.innerText().catch(() => "") : "";
    return { shown, text };
  };

  /** Sends the matching and clean fixture messages as the demo seeker through the conversation composer. */
  const runComposer = async (seekerPage) => {
    await seekerPage.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
    await gotoAndWait(seekerPage, `/conversation/${requestId}`);
    try { await visible(seekerPage.locator('[data-skipwait-screen="referral-conversation"]').first()); } catch { fail("conversation_page_missing"); }
    const input = seekerPage.getByRole("textbox", { name: "Message" });
    try { await visible(input); } catch { fail("composer_missing"); }

    // Matching draft: the sender reminder must show, at both viewports.
    await input.fill(MATCH_MESSAGE);
    await seekerPage.locator(REMINDER_SELECTOR).first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
    let state = await draftReminderState(seekerPage);
    if (!state.shown) fail("sender_reminder_missing");
    for (const viewport of VIEWPORTS) {
      await seekerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      state = await draftReminderState(seekerPage);
      const problems = reminderProblems({ matchingDraftReminder: state.shown, cleanDraftReminder: false, reminderText: state.shown ? state.text : "" });
      if (problems.length) fail(problems[0]);
      await capture(seekerPage, viewport, "reminder", "sender-reminder");
    }
    await seekerPage.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
    const sendReply = async () => {
      const sendButton = seekerPage.getByRole("button", { name: "Send", exact: true });
      await visible(sendButton);
      const replyWait = seekerPage.waitForResponse(response => response.request().method() === "POST" && sameOriginPath(response.url(), `/api/company-referrals/${requestId}/conversation`), { timeout: TIMEOUT });
      await sendButton.click();
      let reply;
      try { reply = await replyWait; } catch { fail("message_send_failed"); }
      if (reply.status() !== 201) fail("message_send_failed");
      await seekerPage.waitForFunction(() => document.querySelector('input[aria-label="Message"]')?.value === "", null, { timeout: TIMEOUT }).catch(() => fail("composer_not_cleared"));
    };
    await sendReply();

    // Clean draft: no sender reminder.
    await input.fill(CLEAN_MESSAGE);
    await seekerPage.locator(REMINDER_SELECTOR).first().waitFor({ state: "hidden", timeout: TIMEOUT }).catch(() => {});
    state = await draftReminderState(seekerPage);
    const cleanProblems = reminderProblems({ matchingDraftReminder: true, cleanDraftReminder: state.shown, reminderText: REMINDER_TEXT });
    if (cleanProblems.length) fail(cleanProblems[0]);
    await sendReply();
    summary.phases.reminder.matchingDraftReminder = true;
    summary.phases.reminder.cleanDraftNoReminder = true;
    summary.phases.reminder.status = "verified";
  };

  const runNoticeChecks = async (referrerPage) => {
    await referrerPage.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
    await gotoAndWait(referrerPage, `/conversation/${requestId}`);
    try { await visible(referrerPage.locator('[data-testid="goal-referrer-conversation"]').first()); } catch { fail("conversation_page_missing"); }
    try { await visible(referrerPage.getByText(MATCH_MESSAGE, { exact: true }).first()); } catch { fail("matching_message_missing_on_page"); }
    try { await visible(referrerPage.getByText(CLEAN_MESSAGE, { exact: true }).first()); } catch { fail("clean_message_missing_on_page"); }
    const matchingItem = referrerPage.locator("li", { hasText: MATCH_MESSAGE }).first();
    const cleanItem = referrerPage.locator("li", { hasText: CLEAN_MESSAGE }).first();
    for (const viewport of VIEWPORTS) {
      await referrerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await referrerPage.waitForTimeout(250);
      const matchingNoticeCount = await matchingItem.locator(NOTICE_SELECTOR).count();
      const cleanNoticeCount = await cleanItem.locator(NOTICE_SELECTOR).count();
      const totalNoticeCount = await referrerPage.locator(NOTICE_SELECTOR).count();
      const noticeText = matchingNoticeCount === 1 ? await matchingItem.locator(NOTICE_SELECTOR).first().innerText().catch(() => "") : "";
      const problems = noticePlacementProblems({ matchingNoticeCount, cleanNoticeCount, totalNoticeCount, noticeText });
      if (problems.length) fail(problems[0]);
      const alerts = (await referrerPage.locator('[role="alert"]:visible').allInnerTexts()).map(text => text.trim()).filter(Boolean);
      if (alerts.length) fail("error_state_visible");
      const bounds = await referrerPage.evaluate(() => ({ innerWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth })).catch(() => null);
      if (!bounds || bounds.documentWidth > bounds.innerWidth || bounds.bodyWidth > bounds.innerWidth) fail("horizontal_overflow");
      await capture(referrerPage, viewport, "notice", "matching-notice");
      await capture(referrerPage, viewport, "notice", "clean-no-notice");
    }
    summary.phases.notice.matchingNotice = true;
    summary.phases.notice.cleanNoNotice = true;
    summary.phases.notice.status = "verified";
  };

  const runReport = async (referrerPage, runId) => {
    await referrerPage.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
    const conversation = await readJson(referrerContext, `/api/company-referrals/${requestId}/conversation`);
    const messages = conversation.status === 200 && Array.isArray(conversation.body?.messages) ? conversation.body.messages : null;
    if (!messages) fail("conversation_read_failed");
    const matching = messages.find(message => message?.body === MATCH_MESSAGE);
    const clean = messages.find(message => message?.body === CLEAN_MESSAGE);
    if (!matching || matching.moneyRequest !== true || matching.isMine !== false) fail("matching_message_flag_missing");
    if (!clean || clean.moneyRequest === true) fail("clean_message_flagged");
    const messageId = matching.id;
    const notice = referrerPage.locator(NOTICE_SELECTOR).first();
    try { await visible(notice); } catch { fail("matching_message_notice_missing"); }
    const reportButton = notice.getByRole("button", { name: "Report", exact: true });
    try { await visible(reportButton); } catch { fail("report_button_missing"); }
    const requestWait = referrerPage.waitForRequest(request => request.method() === "POST" && sameOriginPath(request.url(), "/api/safety-reports"), { timeout: TIMEOUT });
    const replyWait = referrerPage.waitForResponse(response => response.request().method() === "POST" && sameOriginPath(response.url(), "/api/safety-reports"), { timeout: TIMEOUT });
    await reportButton.click();
    let payload = null;
    try { payload = (await requestWait).postDataJSON(); } catch { fail("report_request_missing"); }
    let reply;
    try { reply = await replyWait; } catch { fail("report_request_failed"); }
    if (reply.status() !== 201) fail("report_request_failed");
    if (!chatReportBodyMatches(payload, { messageId, requestId })) fail("report_payload_mismatch");
    try { await visible(notice.getByText(REPORTED_TEXT, { exact: true })); } catch { fail("report_confirmation_missing"); }
    summary.phases.report.messageId = messageId;
    summary.phases.report.reported = true;
    await capture(referrerPage, VIEWPORTS[0], "report", "report-sent");

    const adminReports = await readJson(adminContext, "/api/admin/safety-reports");
    const parsed = adminReports.status === 200 ? adminReportsResponseSchema.safeParse(adminReports.body) : { success: false };
    if (!parsed.success) fail("admin_reports_unavailable");
    const report = adminChatReportRow(parsed.data.reports, { reporterId: ids.referrer, requestId, messageId });
    if (!report) fail("admin_report_missing");
    if (report.status !== "open") fail("admin_report_state_unexpected");
    const decision = await writeJson(adminContext, `/api/admin/safety-reports/${report.id}/decision`, chatReportDismissPayload(runId));
    const parsedDecision = decision.status === 200 ? dismissDecisionSchema.safeParse(decision.body) : { success: false };
    if (!parsedDecision.success || parsedDecision.data.id !== report.id || parsedDecision.data.status !== "dismissed") fail("admin_report_dismiss_failed");
    const after = await readJson(adminContext, "/api/admin/safety-reports");
    const parsedAfter = after.status === 200 ? adminReportsResponseSchema.safeParse(after.body) : { success: false };
    const dismissed = parsedAfter.success ? adminChatReportRow(parsedAfter.data.reports, { reporterId: ids.referrer, requestId, messageId }) : null;
    if (!dismissed || dismissed.status !== "dismissed") fail("admin_report_dismiss_unverified");
    summary.phases.admin.reportId = report.id;
    summary.phases.admin.dismissed = true;
    summary.phases.admin.status = "verified";
    summary.phases.report.status = "verified";
  };

  let config = null;
  let runId = "";
  try {
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    try { config = chatMoneyGuardConfig(env); }
    catch (error) {
      if (error instanceof ChatMoneyGuardConfigError) {
        if (error.missing.length) fail("demo_credentials_missing");
        if (error.invalid.length) fail("demo_credentials_invalid");
      }
      fail("demo_credentials_missing");
    }
    if (!config) fail("demo_credentials_missing");
    passwords = [config.seekerPassword, config.referrerPassword, config.adminPassword];
    runId = env.GITHUB_RUN_ID ?? "";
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
      const identityOk = parsed.success && (role === "admin" ? adminIdentityOk(parsed.data) : identityProblem(role, parsed.data.email) === null);
      if (!identityOk) fail("identity_unverified");
      summary.signIn[role].ok = true;
      summary.signIn[role].identityVerified = true;
      ids[role] = parsed.data.id;
      return context;
    };
    seekerContext = await signInRole("seeker", SEEKER_EMAIL, config.seekerPassword);
    referrerContext = await signInRole("referrer", REFERRER_EMAIL, config.referrerPassword);
    adminContext = await signInRole("admin", ADMIN_EMAIL, config.adminPassword);

    await ensureConversation(runId);

    const seekerPage = await seekerContext.newPage();
    await runComposer(seekerPage);
    await seekerPage.close().catch(() => {});

    const referrerPage = await referrerContext.newPage();
    await runNoticeChecks(referrerPage);
    await runReport(referrerPage, runId);
    await referrerPage.close().catch(() => {});
  } catch (error) {
    if (error instanceof ChatMoneyGuardError) summary.failureCode ??= error.code;
    else summary.failureCode ??= "journey_failed";
  } finally {
    if (seekerContext && referrerContext) {
      try { await sweep(); } catch { summary.failureCode ??= "cleanup_failed"; }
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
  await appendSummary(sanitize(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}
