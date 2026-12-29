#!/usr/bin/env node
// QA-admin-ops-mode (D-1228): manual-dispatch Live QA "admin-ops" mode on https://skipwait.me. Signs in as the QA
// admin demo (admin@reviewer.skipwait.me, D-542; never the founder, D-400) and opens /admin/flow-health at 1280, 390
// and 320. At each width it proves the "First answers after delivery — last 90 days" section (D-438, SEEKER-wait-ui):
//  - ready: every figure and caption equals the live API answer, and the baseline above it is shown;
//  - empty (simulated in this browser only): a zero report reads as "No first answer…", never as 0;
//  - error (simulated in this browser only): a failed read shows the unavailable note, never a zero, and the
//    baseline stays;
//  - retry: "Re-check the flow" reads the live answer again and the section recovers, the baseline still shown.
// The browser sends only GET and HEAD to the canonical origin, so nothing on the server changes. Captures are of the
// section alone, never the whole admin page (which carries revenue and company corridors), because the artifact is
// readable by anyone who can read this public repository.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { trpcJson } from "./liveQaJourneyContracts.mjs";
import { redactText } from "./liveQaPrivacy.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

export const ADMIN_EMAIL = "admin@reviewer.skipwait.me";
export const CAPTURE_DIR = "live-qa/admin-ops";
export const SUMMARY_PATH = `${CAPTURE_DIR}/summary.json`;
export const PAGE_PATH = "/admin/flow-health";
export const FLOW_HEALTH_API = "/api/admin/flow-health";
export const RESPONSE_TIME_API = "/api/admin/company-response-time";
export const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1280, height: 900 }),
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 320, height: 640 }),
]);
export const STATES = Object.freeze(["ready", "empty", "error", "retry"]);
const SIMULATED = new Set(["empty", "error"]);

// The product's words (client/src/pages/goal/admin-ops/GoalResponseTimePanel.tsx and GoalFlowBaselinePanel.tsx).
// scripts/liveQaAdminOps.test.ts renders the real panel and fails if these drift from it.
const WINDOW_DAYS = 90;
const MATURED_HOURS = 72;
export const RESPONSE_TIME_TITLE = `First answers after delivery — last ${WINDOW_DAYS} days`;
export const UNAVAILABLE_TEXT = "First-answer figures are unavailable. Nothing is shown as zero. Use Re-check the flow to try again.";
export const MEDIAN_LABEL = "Median first answer";
export const SHARE_LABEL = `Answered within ${MATURED_HOURS} hours`;
export const RECHECK_LABEL = "Re-check the flow";
export const BASELINE_TITLE = "Baseline";
export const BASELINE_UNAVAILABLE = "The baseline is unavailable in this session.";

const TIMEOUT = 45_000;

export class AdminOpsQaError extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AdminOpsQaError";
    this.code = code;
  }
}
export class AdminOpsConfigError extends AdminOpsQaError {}

/** Only the admin demo password is read; a missing or malformed one stops the run before any request. */
export function adminOpsConfig(env = {}) {
  const value = typeof env.REVIEWER_ADMIN_PASSWORD === "string" ? env.REVIEWER_ADMIN_PASSWORD : "";
  if (!value.trim()) throw new AdminOpsConfigError("admin_credentials_missing");
  if (value.length > 256 || /[\r\n]/.test(value)) throw new AdminOpsConfigError("admin_credentials_invalid");
  return { adminPassword: value };
}

const meSchema = z.object({ id: z.number().int().positive(), email: z.string(), role: z.string().nullable().optional() });

/** The signed-in account must be the admin demo with the admin role: never the founder or any other admin. */
export function adminIdentityProblem(me) {
  const parsed = meSchema.safeParse(me);
  if (!parsed.success) return "auth.me did not return an account";
  if (parsed.data.email.trim().toLowerCase() !== ADMIN_EMAIL) return "signed in as an account other than the admin demo";
  if (parsed.data.role !== "admin") return "the admin demo is not signed in with the admin role";
  return null;
}

// A mirror of companyResponseTimeAdminResponseSchema (shared/companyResponseTime.ts); the unit test proves they agree.
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const answeredSchema = z.strictObject({
  sampleSize: count,
  medianHours: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
}).refine(value => (value.sampleSize === 0) === (value.medianHours === null), { path: ["medianHours"] });
const maturedSchema = z.strictObject({
  visibleRequests: count,
  answeredWithin72Hours: count,
  shareWithin72Hours: z.number().finite().min(0).max(1).nullable(),
}).superRefine((value, ctx) => {
  if (value.answeredWithin72Hours > value.visibleRequests) ctx.addIssue({ code: "custom", path: ["answeredWithin72Hours"], message: "over visible" });
  const share = value.visibleRequests === 0 ? null : value.answeredWithin72Hours / value.visibleRequests;
  if (value.shareWithin72Hours !== share) ctx.addIssue({ code: "custom", path: ["shareWithin72Hours"], message: "not the exact ratio" });
});
export const adminReportSchema = z.strictObject({
  version: z.literal(1),
  windowDays: z.literal(WINDOW_DAYS),
  generatedAt: z.iso.datetime(),
  answered: answeredSchema,
  matured: maturedSchema,
  excluded: z.strictObject({ missingVisibility: count, invalidClock: count, unresolvedActor: count }),
}).superRefine((value, ctx) => {
  const fast = value.matured.answeredWithin72Hours;
  if (fast > value.answered.sampleSize) ctx.addIssue({ code: "custom", path: ["matured", "answeredWithin72Hours"], message: "over answered" });
  if (fast > value.answered.sampleSize / 2 && value.answered.medianHours !== null && value.answered.medianHours > MATURED_HOURS) {
    ctx.addIssue({ code: "custom", path: ["answered", "medianHours"], message: "median above 72 h with a fast majority" });
  }
});

/** The live answer with both cohorts empty: what the panel must read as "nothing yet", never as zero. */
export function emptyReport(report) {
  return {
    version: report.version,
    windowDays: report.windowDays,
    generatedAt: report.generatedAt,
    answered: { sampleSize: 0, medianHours: null },
    matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
    excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
  };
}

const number = value => new Intl.NumberFormat("en-IN").format(value);
const hours = value => (value === null || !Number.isFinite(value) ? "—" : value > MATURED_HOURS ? `${Math.round((value / 24) * 10) / 10} d` : `${value} h`);
const requests = value => `${number(value)} request${value === 1 ? "" : "s"}`;

/** Each figure and caption the panel must show for this report. */
export function expectedPanel(report) {
  return {
    median: hours(report.answered.medianHours),
    answeredCaption: report.answered.sampleSize === 0
      ? `No first answer in the last ${WINDOW_DAYS} days yet.`
      : `Answered cohort: ${requests(report.answered.sampleSize)} whose first accept or decline came in the last ${WINDOW_DAYS} days.`,
    share: report.matured.shareWithin72Hours === null ? "—" : `${number(Math.round(report.matured.shareWithin72Hours * 100))}%`,
    maturedCaption: report.matured.visibleRequests === 0
      ? `No request has been with employees for ${MATURED_HOURS} hours in this window yet.`
      : `Matured cohort: ${number(report.matured.answeredWithin72Hours)} of ${requests(report.matured.visibleRequests)} that first reached employees ${MATURED_HOURS} hours to ${WINDOW_DAYS} days ago. Unanswered requests are counted.`,
  };
}

const squash = value => String(value ?? "").replace(/\s+/g, "");

/** Which cohorts an answer holds, without its counts: a live run with empty cohorts proves the empty reading only. */
export function cohortsOf(report) {
  return {
    answered: report.answered.sampleSize > 0 ? "present" : "empty",
    matured: report.matured.visibleRequests > 0 ? "present" : "empty",
  };
}

/**
 * What is wrong with the section's text for this report. Each metric is read as label, value and caption in order, so
 * a dash is matched where the value sits, not anywhere in the title.
 */
export function panelProblems(text, report) {
  const shown = squash(text);
  const want = expectedPanel(report);
  const problems = [];
  if (shown.includes(squash(UNAVAILABLE_TEXT))) problems.push("the section shows the unavailable note");
  if (!shown.includes(squash(`${MEDIAN_LABEL}${want.median}${want.answeredCaption}`))) problems.push(`median metric is not "${want.median}" with "${want.answeredCaption}"`);
  if (!shown.includes(squash(`${SHARE_LABEL}${want.share}${want.maturedCaption}`))) problems.push(`72-hour metric is not "${want.share}" with "${want.maturedCaption}"`);
  return problems;
}

const CANONICAL = new URL(ORIGIN);

/** The browser may only read the canonical origin: no write, no third party, no other host. */
export function allowedBrowserRequest({ method, url } = {}) {
  if (method !== "GET" && method !== "HEAD") return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.origin === CANONICAL.origin && !parsed.username && !parsed.password;
}

/** No password, email or other address ever reaches a persisted file or the step summary. */
export function sanitizeEvidence(text, secrets = []) {
  return redactText(text, [...secrets, ADMIN_EMAIL]);
}

/** Every width must carry every state, verified, labelled simulated where it was, with the baseline still shown. */
export function completenessProblems(summary) {
  const problems = [];
  if (!summary?.signIn?.identityVerified) problems.push("admin demo identity not verified");
  if (!isSha(summary?.release?.api) || !isSha(summary?.release?.web)) problems.push("release identity unknown");
  if (summary?.stableRelease !== true) problems.push("release changed during the run");
  if (summary?.failureCode) problems.push(`failure: ${summary.failureCode}`);
  const checks = Array.isArray(summary?.checks) ? summary.checks : [];
  for (const viewport of VIEWPORTS) {
    for (const state of STATES) {
      const check = checks.find(entry => entry?.viewport === viewport.width && entry?.state === state);
      const where = `${state} at ${viewport.width}`;
      if (!check) { problems.push(`${where}: missing`); continue; }
      if (check.status !== "verified") problems.push(`${where}: ${check.status}${check.problems?.length ? ` (${check.problems.join("; ")})` : ""}`);
      if (check.simulated !== SIMULATED.has(state)) problems.push(`${where}: simulated flag wrong`);
      if (check.baseline !== "shown") problems.push(`${where}: baseline ${check.baseline ?? "unknown"}`);
      if (typeof check.capture !== "string" || !check.capture || typeof check.snapshot !== "string" || !check.snapshot) problems.push(`${where}: evidence missing`);
      if (Array.isArray(check.problems) && check.problems.length && check.status === "verified") problems.push(`${where}: problems on a verified check`);
    }
  }
  return problems;
}

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { "cache-control": "no-cache" } });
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
  } catch { /* An unknown release never authorizes sign-in. */ }
  return { api: null, web: null };
}

const samePath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === CANONICAL.origin && parsed.pathname === pathname; } catch { return false; }
};

function markdownOf(summary) {
  const rows = VIEWPORTS.map(viewport => `| ${viewport.width} | ${STATES.map(state => {
    const check = summary.checks.find(entry => entry.viewport === viewport.width && entry.state === state);
    return check?.status === "verified" ? "pass" : check ? "FAIL" : "not run";
  }).join(" | ")} |`);
  return [
    "## Live QA (admin-ops)",
    "",
    `API ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}. Admin demo identity ${summary.signIn.identityVerified ? "verified" : "NOT verified"}.`,
    "",
    `| Width | ${STATES.join(" | ")} |`,
    `|---|${STATES.map(() => "---").join("|")}|`,
    ...rows,
    "",
    (() => {
      const live = summary.checks.find(entry => entry.state === "ready" && entry.cohorts)?.cohorts;
      return live ? `Live answer: answered cohort ${live.answered}, matured cohort ${live.matured}.${live.answered === "empty" && live.matured === "empty" ? " The live states show the empty reading; populated figures are not proven by this run." : ""}` : "Live answer: not read.";
    })(),
    "",
    summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "Every state passed at every width.",
    "",
    summary.certification,
    "",
  ].join("\n");
}

const fail = (code, detail) => { throw new AdminOpsQaError(code, detail); };

/**
 * The four states at one width, against whatever page the context serves. The runner gives it the signed-in admin demo
 * on the canonical origin; nothing here signs in, writes or leaves that origin. Each state is pushed onto `checks`.
 */
export function flowHealthProver({ outDir = CAPTURE_DIR, persist = writeFile, sanitize = text => sanitizeEvidence(text), checks }) {
  const loadPage = async (page, { expectRead }) => {
    const flowWait = page.waitForResponse(response => samePath(response.url(), FLOW_HEALTH_API) && response.request().method() === "GET", { timeout: TIMEOUT });
    const readWait = expectRead
      ? page.waitForResponse(response => samePath(response.url(), RESPONSE_TIME_API) && response.request().method() === "GET", { timeout: TIMEOUT })
      : null;
    const response = await page.goto(`${ORIGIN}${PAGE_PATH}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
    if (response?.status() !== 200 || !samePath(page.url(), PAGE_PATH)) fail("page_load_failed");
    const flow = await flowWait.catch(() => null);
    if (flow?.status() !== 200) fail("flow_health_read_failed", `status ${flow?.status() ?? "none"}`);
    return readWait ? readWait.catch(() => null) : null;
  };
  const reportOf = async response => {
    if (response?.status() !== 200) fail("response_time_read_failed", `status ${response?.status() ?? "none"}`);
    const parsed = adminReportSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) fail("response_time_malformed");
    return parsed.data;
  };
  const region = page => page.getByRole("region", { name: RESPONSE_TIME_TITLE, exact: true });
  const settle = async (page, wanted) => {
    const section = region(page);
    await section.waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => fail("section_missing"));
    const deadline = Date.now() + TIMEOUT;
    for (;;) {
      const text = await section.evaluate(element => element.getAttribute("aria-busy") === "true" ? "" : element.textContent ?? "").catch(() => "");
      if (text && squash(text).includes(squash(wanted))) return text;
      if (Date.now() > deadline) return text;
      await page.waitForTimeout(250);
    }
  };
  const baselineOf = async page => {
    const heading = page.getByRole("heading", { name: BASELINE_TITLE, level: 2, exact: true });
    const shown = await heading.first().isVisible().catch(() => false);
    if (!shown) return "missing";
    return (await page.getByText(BASELINE_UNAVAILABLE).count().catch(() => 0)) > 0 ? "unavailable" : "shown";
  };
  const fits = async (page, viewport) => {
    const box = await region(page).boundingBox().catch(() => null);
    return Boolean(box) && box.x >= -1 && box.x + box.width <= viewport.width + 1;
  };
  const record = async (page, viewport, state, problems, extra = {}) => {
    const check = { viewport: viewport.width, state, status: "failed", simulated: SIMULATED.has(state), baseline: await baselineOf(page), capture: null, snapshot: null, problems: [...problems], ...extra };
    checks.push(check);
    if (!(await fits(page, viewport))) check.problems.push("the section is wider than the viewport");
    const name = `${state}-${viewport.width}`;
    try {
      // At 320 the section is taller than the viewport, and a capture beyond the viewport draws the off-screen
      // "Skip to main content" link over the title although it is neither focused nor on screen; hide only it.
      await region(page).screenshot({ path: path.join(outDir, `${name}.png`), timeout: TIMEOUT, style: "#sw-skip-link { visibility: hidden !important; }" });
      check.capture = `${name}.png`;
      await persist(path.join(outDir, `${name}.yml`), sanitize(await region(page).ariaSnapshot({ timeout: TIMEOUT })));
      check.snapshot = `${name}.yml`;
    } catch {
      check.problems.push("capture failed");
    }
    if (!check.problems.length && check.baseline === "shown") check.status = "verified";
    return check;
  };

  const runViewport = async (context, viewport) => {
    const isReadUrl = url => url.origin === CANONICAL.origin && url.pathname === RESPONSE_TIME_API;
    const open = async () => { const page = await context.newPage(); await page.setViewportSize(viewport); return page; };

    // ready: the live answer, figure for figure.
    const ready = await open();
    const live = await reportOf(await loadPage(ready, { expectRead: true }));
    const readyText = await settle(ready, MEDIAN_LABEL);
    await record(ready, viewport, "ready", panelProblems(readyText, live), { cohorts: cohortsOf(live) });
    await ready.close();

    // empty (simulated): the same envelope with both cohorts empty reads as "nothing yet", never as a zero.
    const empty = await open();
    let served = 0;
    await empty.route(isReadUrl, route => { served += 1; return route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "private, no-store" }, body: JSON.stringify(emptyReport(live)) }); });
    await loadPage(empty, { expectRead: false });
    const emptyText = await settle(empty, expectedPanel(emptyReport(live)).answeredCaption);
    await record(empty, viewport, "empty", [...panelProblems(emptyText, emptyReport(live)), ...(served ? [] : ["the simulated empty answer was never requested"])]);
    await empty.close();

    // error (simulated): a failed read shows the unavailable note and the baseline stays.
    const broken = await open();
    let refused = 0;
    await broken.route(isReadUrl, route => { refused += 1; return route.abort("failed"); });
    await loadPage(broken, { expectRead: false });
    const errorText = await settle(broken, UNAVAILABLE_TEXT);
    const errorProblems = [];
    if (!refused) errorProblems.push("the failed read was never requested");
    if (!squash(errorText).includes(squash(UNAVAILABLE_TEXT))) errorProblems.push("the unavailable note is missing");
    if (squash(errorText).includes(squash(MEDIAN_LABEL))) errorProblems.push("figures are shown after a failed read");
    await record(broken, viewport, "error", errorProblems);

    // retry: Re-check reads the live answer again and the section recovers without losing the baseline.
    await broken.unroute(isReadUrl);
    const again = broken.waitForResponse(response => samePath(response.url(), RESPONSE_TIME_API) && response.request().method() === "GET", { timeout: TIMEOUT });
    await broken.getByRole("button", { name: RECHECK_LABEL, exact: true }).click({ timeout: TIMEOUT });
    const retried = await reportOf(await again.catch(() => null));
    const retryText = await settle(broken, MEDIAN_LABEL);
    await record(broken, viewport, "retry", panelProblems(retryText, retried), { cohorts: cohortsOf(retried) });
    await broken.close();
  };
  return { runViewport };
}

export async function runAdminOpsQa({
  env = process.env,
  launch = async () => (await import("playwright")).chromium.launch(),
  read = canonicalRead,
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
} = {}) {
  let password = "";
  const sanitize = text => sanitizeEvidence(text, password ? [password] : []);
  const summary = {
    origin: ORIGIN,
    mode: "admin-ops",
    release: { api: null, web: null },
    stableRelease: false,
    signIn: { ok: false, identityVerified: false, status: null },
    checks: [],
    failureCode: null,
    failures: [],
    certification: "Read-only proof of the signed-in /admin/flow-health \"First answers after delivery\" section with the QA admin demo at 1280, 390 and 320. The empty and error states are simulated in this browser only; the ready and retry states are the live answer. Captures show the section alone.",
  };
  let browser;
  const prover = flowHealthProver({ outDir, persist, sanitize: text => sanitize(text), checks: summary.checks });

  try {
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    password = adminOpsConfig(env).adminPassword;
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });
    browser = await launch();
    const context = await browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block" });
    await context.route("**/*", route => {
      const request = route.request();
      return allowedBrowserRequest({ method: request.method(), url: request.url() }) ? route.continue() : route.abort("blockedbyclient");
    });
    const reply = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false, data: { email: ADMIN_EMAIL, password } }).catch(() => null);
    summary.signIn.status = reply ? reply.status() : null;
    if (reply?.status() !== 200) fail("sign_in_rejected");
    summary.signIn.ok = true;
    const me = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { timeout: TIMEOUT, failOnStatusCode: false }).catch(() => null);
    const identity = me?.status() === 200 ? adminIdentityProblem(trpcJson(await me.json().catch(() => null))) : "auth.me failed";
    if (identity) fail("identity_unverified");
    summary.signIn.identityVerified = true;
    for (const viewport of VIEWPORTS) {
      try { await prover.runViewport(context, viewport); }
      catch (error) {
        const code = error instanceof AdminOpsQaError ? error.code : "journey_failed";
        summary.failureCode ??= code;
        for (const state of STATES) {
          if (!summary.checks.some(check => check.viewport === viewport.width && check.state === state)) {
            summary.checks.push({ viewport: viewport.width, state, status: "not_run", simulated: SIMULATED.has(state), baseline: null, capture: null, snapshot: null, problems: [sanitize(error?.message ?? code)] });
          }
        }
      }
    }
  } catch (error) {
    summary.failureCode ??= error instanceof AdminOpsQaError ? error.code : "journey_failed";
  } finally {
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runAdminOpsQa({
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`admin-ops QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (ready, empty, error and retry at 1280, 390 and 320)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Admin-ops QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
