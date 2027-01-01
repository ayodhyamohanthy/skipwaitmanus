// QA-admin-flow-health (D-1240): the Live QA `admin-flow-health` mode's pure contracts and runner.
// Signs in as the fixed D-393 QA admin demo (admin@reviewer.skipwait.me, D-542; never the founder, D-400) and
// opens /admin/flow-health at 1280x900, 390x844 and 320x640. At each width it proves the signed-in panel:
//  - the page loads signed in as the admin demo (no sign-in prompt, no error state);
//  - the flow-health sections render with real data: Referral funnel, Baseline, First answers after delivery
//    (company response time), Unmatched work domains, and Search reach when its switch is on;
//  - the company response-time section is ready (figures match the live API answer) or shows its honest
//    insufficient-data sentence, never a stuck loading line or the unavailable note;
//  - no horizontal scroll at 320/390 and no page error.
// The browser sends only GET and HEAD to the canonical origin, so nothing on the server changes. Captures are of
// the panel alone with revenue and company corridors masked, never the unmasked admin page, because the artifact
// is readable by anyone who can read this public repository.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { trpcJson } from "./liveQaJourneyContracts.mjs";
import { redactText } from "./liveQaPrivacy.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  ADMIN_EMAIL, BASELINE_TITLE, BASELINE_UNAVAILABLE, MEDIAN_LABEL, RESPONSE_TIME_TITLE, UNAVAILABLE_TEXT,
  adminIdentityProblem, adminReportSchema, allowedBrowserRequest, cohortsOf, panelProblems,
} from "./live-qa-admin-ops.mjs";

export { ADMIN_EMAIL, BASELINE_TITLE, BASELINE_UNAVAILABLE, MEDIAN_LABEL, RESPONSE_TIME_TITLE, UNAVAILABLE_TEXT };
export const MODE = "admin-flow-health";
export const CAPTURE_DIR = "live-qa/admin-flow-health";
export const SUMMARY_PATH = `${CAPTURE_DIR}/summary.json`;
export const PAGE_PATH = "/admin/flow-health";
export const FLOW_HEALTH_API = "/api/admin/flow-health";
export const REVENUE_API = "/api/admin/revenue";
export const RESPONSE_TIME_API = "/api/admin/company-response-time";
export const UNMATCHED_DOMAINS_API = "/api/admin/companies/unmatched-domains";
export const REACH_API = "/api/admin/reach";
/** Every read the page makes; the browser may only send GET/HEAD to these on the canonical origin. */
export const READ_ROUTES = Object.freeze([FLOW_HEALTH_API, REVENUE_API, RESPONSE_TIME_API, UNMATCHED_DOMAINS_API, REACH_API]);
export const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1280, height: 900 }),
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 320, height: 640 }),
]);

// The product's words (client/src/pages/goal/admin-ops/*.tsx); scripts/liveQaAdminFlowHealth.test.ts pins them to
// the real components, so the live check cannot drift from what the panel renders.
export const REFERRAL_FUNNEL_LABEL = "Referral funnel";
/** The funnel's visible metric labels (the section's own name is an aria-label, not page text). */
export const REFERRAL_FUNNEL_METRICS = Object.freeze(["Requests created", "Requests claimed", "Decisions recorded", "Waiting for coverage"]);
export const UNMATCHED_TITLE = "Unmatched work domains";
export const REACH_TITLE = "Search reach";
export const SIGN_IN_PROMPT = "Sign in with the designated administrator account";
export const FLOW_ERROR = "No figures are shown as zero while the flow health failed to load.";
export const RESPONSE_LOADING = "Loading first-answer figures…";
export const UNMATCHED_LOADING = "Loading work domains…";
export const UNMATCHED_ERROR = "We could not load unmatched work domains.";
export const REACH_LOADING = "Loading search reach…";
export const REACH_ERROR = "Search reach is unavailable. No figures are shown as zero.";
export const SECTIONS = Object.freeze([
  Object.freeze({ key: "referralFunnel", label: REFERRAL_FUNNEL_LABEL }),
  Object.freeze({ key: "baseline", label: BASELINE_TITLE }),
  Object.freeze({ key: "responseTime", label: RESPONSE_TIME_TITLE }),
  Object.freeze({ key: "unmatchedDomains", label: UNMATCHED_TITLE }),
  Object.freeze({ key: "reach", label: REACH_TITLE }),
]);
/** The admin panels whose figures are revenue or company corridors: masked in every capture. */
export const MASKED_PANELS = Object.freeze([
  "Plan and credit-pack payments", "Company coverage gaps", "Verified coverage by company", "Waiting demand by company", "Paying subscribers",
]);

const TIMEOUT = 45_000;
const squash = value => String(value ?? "").replace(/\s+/g, "");

export class AdminFlowHealthQaError extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AdminFlowHealthQaError";
    this.code = code;
  }
}
export class AdminFlowHealthConfigError extends AdminFlowHealthQaError {}

/** Only the admin demo password is read; a missing or malformed one stops the run before any request. */
export function adminFlowHealthConfig(env = {}) {
  const value = typeof env.REVIEWER_ADMIN_PASSWORD === "string" ? env.REVIEWER_ADMIN_PASSWORD : "";
  if (!value.trim()) throw new AdminFlowHealthConfigError("admin_credentials_missing");
  if (value.length > 256 || /[\r\n]/.test(value)) throw new AdminFlowHealthConfigError("admin_credentials_invalid");
  return { adminPassword: value };
}

/** No password, email or other address ever reaches a persisted file or the step summary. */
export function sanitizeEvidence(text, secrets = []) {
  return redactText(text, [...secrets, ADMIN_EMAIL]);
}

/** The company response-time section's state from its text: ready, honest empty, loading, error or unknown. */
export function responseTimeState(text, report) {
  const shown = squash(text);
  if (shown.includes(squash(RESPONSE_LOADING))) return "loading";
  if (shown.includes(squash(UNAVAILABLE_TEXT))) return "error";
  if (!shown.includes(squash(MEDIAN_LABEL))) return "unknown";
  return report.answered.sampleSize === 0 && report.matured.visibleRequests === 0 ? "empty" : "ready";
}

/** What is wrong with the panel's text: the sign-in prompt, an error state, a missing section or a stuck read. */
export function pageProblems(text, { reachShown = false } = {}) {
  const shown = squash(text);
  const problems = [];
  if (shown.includes(squash(SIGN_IN_PROMPT))) problems.push("the page shows the sign-in prompt");
  if (shown.includes(squash(FLOW_ERROR))) problems.push("the flow-health error state is shown");
  if (!REFERRAL_FUNNEL_METRICS.every(label => shown.includes(squash(label)))) problems.push("the referral funnel section is missing");
  if (!shown.includes(squash(BASELINE_TITLE))) problems.push("the baseline section is missing");
  if (shown.includes(squash(BASELINE_UNAVAILABLE))) problems.push("the baseline is unavailable");
  if (!shown.includes(squash(RESPONSE_TIME_TITLE))) problems.push("the company response-time section is missing");
  if (!shown.includes(squash(UNMATCHED_TITLE))) problems.push("the unmatched work domains section is missing");
  if (shown.includes(squash(UNMATCHED_LOADING))) problems.push("the unmatched work domains section is still loading");
  if (shown.includes(squash(UNMATCHED_ERROR))) problems.push("the unmatched work domains section shows an error");
  if (reachShown) {
    if (!shown.includes(squash(REACH_TITLE))) problems.push("the search reach section is missing");
    if (shown.includes(squash(REACH_LOADING))) problems.push("the search reach section is still loading");
    if (shown.includes(squash(REACH_ERROR))) problems.push("the search reach section shows an error");
  }
  return problems;
}

/** Every width must be verified: signed in, every section shown, response time ready or honestly empty, no scroll, no page error, evidence present. */
export function completenessProblems(summary) {
  const problems = [];
  if (!summary?.signIn?.identityVerified) problems.push("admin demo identity not verified");
  if (!isSha(summary?.release?.api) || !isSha(summary?.release?.web)) problems.push("release identity unknown");
  if (summary?.stableRelease !== true) problems.push("release changed during the run");
  if (summary?.failureCode) problems.push(`failure: ${summary.failureCode}`);
  const checks = Array.isArray(summary?.checks) ? summary.checks : [];
  for (const viewport of VIEWPORTS) {
    const check = checks.find(entry => entry?.viewport === viewport.width);
    const where = `${viewport.width}`;
    if (!check) { problems.push(`${where}: missing`); continue; }
    if (check.status !== "verified") problems.push(`${where}: ${check.status}${check.problems?.length ? ` (${check.problems.join("; ")})` : ""}`);
    if (check.signedIn !== true) problems.push(`${where}: not signed in`);
    if (check.sections?.referralFunnel !== "shown") problems.push(`${where}: referral funnel ${check.sections?.referralFunnel ?? "unknown"}`);
    if (check.sections?.baseline !== "shown") problems.push(`${where}: baseline ${check.sections?.baseline ?? "unknown"}`);
    if (check.sections?.responseTime !== "ready" && check.sections?.responseTime !== "empty") problems.push(`${where}: company response time ${check.sections?.responseTime ?? "unknown"}`);
    if (check.sections?.unmatchedDomains !== "shown") problems.push(`${where}: unmatched work domains ${check.sections?.unmatchedDomains ?? "unknown"}`);
    if (check.sections?.reach !== "shown" && check.sections?.reach !== "off") problems.push(`${where}: search reach ${check.sections?.reach ?? "unknown"}`);
    if (check.horizontalScroll !== false) problems.push(`${where}: horizontal scroll`);
    if (!Array.isArray(check.pageErrors) || check.pageErrors.length) problems.push(`${where}: page error`);
    if (typeof check.capture !== "string" || !check.capture || typeof check.snapshot !== "string" || !check.snapshot) problems.push(`${where}: evidence missing`);
    if (Array.isArray(check.problems) && check.problems.length && check.status === "verified") problems.push(`${where}: problems on a verified check`);
  }
  return problems;
}

function markdownOf(summary) {
  const rows = VIEWPORTS.map(viewport => {
    const check = summary.checks.find(entry => entry.viewport === viewport.width);
    const cell = key => check?.sections?.[key] ?? "not run";
    return `| ${viewport.width} | ${check?.status === "verified" ? "pass" : check ? "FAIL" : "not run"} | ${cell("referralFunnel")} | ${cell("baseline")} | ${cell("responseTime")} | ${cell("unmatchedDomains")} | ${cell("reach")} | ${check?.horizontalScroll === false ? "none" : check ? "yes" : "not run"} |`;
  });
  return [
    "## Live QA (admin-flow-health)",
    "",
    `API ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}. Admin demo identity ${summary.signIn.identityVerified ? "verified" : "NOT verified"}.`,
    "",
    "| Width | Result | Referral funnel | Baseline | Company response time | Unmatched work domains | Search reach | Horizontal scroll |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "Every section passed at every width.",
    "",
    summary.certification,
    "",
  ].join("\n");
}

const CANONICAL = new URL(ORIGIN);
const samePath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === CANONICAL.origin && parsed.pathname === pathname; } catch { return false; }
};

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

const fail = (code, detail) => { throw new AdminFlowHealthQaError(code, detail); };

const visible = locator => locator.first().isVisible().catch(() => false);

/** Waits until the locator's text settles (predicate true) or the timeout passes; returns the last text read. */
async function settleText(page, locator, settled) {
  const deadline = Date.now() + TIMEOUT;
  let text = "";
  for (;;) {
    text = await locator.first().evaluate(element => element.getAttribute("aria-busy") === "true" ? "" : element.textContent ?? "").catch(() => "");
    if (text && settled(text)) return text;
    if (Date.now() > deadline) return text;
    await page.waitForTimeout(250);
  }
}

async function proveViewport(context, viewport, summary, { outDir, persist, sanitize }) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(sanitize(error?.message ?? String(error))));
  const check = {
    viewport: viewport.width, status: "failed", signedIn: false, sections: {}, responseTime: null,
    horizontalScroll: null, pageErrors, capture: null, snapshot: null, problems: [],
  };
  summary.checks.push(check);
  try {
    const flowWait = page.waitForResponse(response => samePath(response.url(), FLOW_HEALTH_API) && response.request().method() === "GET", { timeout: TIMEOUT }).catch(() => null);
    const responseTimeWait = page.waitForResponse(response => samePath(response.url(), RESPONSE_TIME_API) && response.request().method() === "GET", { timeout: TIMEOUT }).catch(() => null);
    const response = await page.goto(`${ORIGIN}${PAGE_PATH}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
    if (response?.status() !== 200 || !samePath(page.url(), PAGE_PATH)) fail("page_load_failed");
    // The signed-out page shows the sign-in prompt instead of the panel and never reads the flow-health API.
    const signInSeen = page.getByText(SIGN_IN_PROMPT).first().waitFor({ state: "visible", timeout: TIMEOUT }).then(() => "signed_out").catch(() => null);
    const flow = await Promise.race([flowWait, signInSeen]);
    if (flow === "signed_out") fail("signed_out");
    if (flow?.status() !== 200) fail("flow_health_read_failed", `status ${flow?.status() ?? "none"}`);
    const responseTimeResponse = await responseTimeWait;
    if (responseTimeResponse?.status() !== 200) fail("response_time_read_failed", `status ${responseTimeResponse?.status() ?? "none"}`);
    const report = adminReportSchema.safeParse(await responseTimeResponse.json().catch(() => null));
    if (!report.success) fail("response_time_malformed");
    const main = page.locator("main").first();
    await main.waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => fail("page_load_failed"));
    check.signedIn = (await page.getByText(SIGN_IN_PROMPT).count().catch(() => 0)) === 0;
    if (!check.signedIn) fail("signed_out");

    const funnel = page.getByRole("region", { name: REFERRAL_FUNNEL_LABEL, exact: true });
    const baselineHeading = page.getByRole("heading", { name: BASELINE_TITLE, level: 2, exact: true });
    const baselineSection = page.locator("section", { has: baselineHeading });
    const responseRegion = page.getByRole("region", { name: RESPONSE_TIME_TITLE, exact: true });
    const unmatched = page.getByRole("region", { name: UNMATCHED_TITLE, exact: true });
    const reachHeading = page.getByRole("heading", { name: REACH_TITLE, exact: true });
    const reachRegion = page.getByRole("region", { name: REACH_TITLE, exact: true });
    await funnel.waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
    await baselineHeading.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
    await responseRegion.waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
    await unmatched.waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});

    const funnelShown = await visible(funnel);
    const baselineShown = await visible(baselineHeading);
    const responseShown = await visible(responseRegion);
    const unmatchedShown = await visible(unmatched);
    const reachShown = await visible(reachHeading);

    const responseText = responseShown
      ? await settleText(page, responseRegion, text => squash(text).includes(squash(MEDIAN_LABEL)) || squash(text).includes(squash(UNAVAILABLE_TEXT)))
      : "";
    const unmatchedText = unmatchedShown ? await settleText(page, unmatched, text => !squash(text).includes(squash(UNMATCHED_LOADING))) : "";
    const reachText = reachShown ? await settleText(page, reachRegion, text => !squash(text).includes(squash(REACH_LOADING))) : "";
    const baselineText = baselineShown ? await baselineSection.first().innerText().catch(() => "") : "";
    const body = await main.innerText().catch(() => "");

    const responseState = responseShown ? responseTimeState(responseText, report.data) : "missing";
    check.sections = {
      referralFunnel: funnelShown ? "shown" : "missing",
      baseline: !baselineShown ? "missing" : squash(baselineText).includes(squash(BASELINE_UNAVAILABLE)) ? "unavailable" : "shown",
      responseTime: responseState,
      unmatchedDomains: !unmatchedShown ? "missing" : squash(unmatchedText).includes(squash(UNMATCHED_ERROR)) ? "error" : squash(unmatchedText).includes(squash(UNMATCHED_LOADING)) ? "loading" : "shown",
      reach: !reachShown ? "off" : squash(reachText).includes(squash(REACH_ERROR)) ? "error" : squash(reachText).includes(squash(REACH_LOADING)) ? "loading" : "shown",
    };
    check.responseTime = { state: responseState, cohorts: cohortsOf(report.data) };

    const problems = [
      ...pageProblems(body, { reachShown }),
      ...(responseShown ? panelProblems(responseText, report.data) : []),
    ];
    if (responseState !== "ready" && responseState !== "empty") problems.push(`company response time is ${responseState}`);

    const bounds = await page.evaluate(() => ({ innerWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth })).catch(() => null);
    check.horizontalScroll = bounds ? bounds.documentWidth > bounds.innerWidth || bounds.bodyWidth > bounds.innerWidth : null;
    if (check.horizontalScroll !== false) problems.push("the page scrolls horizontally");
    if (pageErrors.length) problems.push(`page error: ${pageErrors[0]}`);

    const name = `flow-health-${viewport.width}`;
    try {
      const masks = [
        ...MASKED_PANELS.map(title => page.locator("section", { has: page.getByRole("heading", { name: title, level: 2, exact: true }) })),
        page.locator('[aria-label="Unmatched work domains"] li'),
      ];
      await main.screenshot({ path: path.join(outDir, `${name}.png`), timeout: TIMEOUT, animations: "disabled", mask: masks });
      check.capture = `${name}.png`;
      const snapshot = [
        await funnel.ariaSnapshot({ timeout: TIMEOUT }),
        await baselineSection.first().ariaSnapshot({ timeout: TIMEOUT }),
        await responseRegion.ariaSnapshot({ timeout: TIMEOUT }),
      ];
      if (reachShown) snapshot.push(await reachRegion.ariaSnapshot({ timeout: TIMEOUT }));
      await persist(path.join(outDir, `${name}.yml`), sanitize(snapshot.join("\n")));
      check.snapshot = `${name}.yml`;
    } catch {
      problems.push("capture failed");
    }

    check.problems = problems;
    const complete = check.signedIn
      && check.sections.referralFunnel === "shown" && check.sections.baseline === "shown"
      && (check.sections.responseTime === "ready" || check.sections.responseTime === "empty")
      && check.sections.unmatchedDomains === "shown" && (check.sections.reach === "shown" || check.sections.reach === "off")
      && check.horizontalScroll === false && pageErrors.length === 0 && Boolean(check.capture) && Boolean(check.snapshot);
    if (!problems.length && complete) check.status = "verified";
  } finally {
    await page.close().catch(() => {});
  }
}

export async function runAdminFlowHealthQa({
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
    mode: MODE,
    release: { api: null, web: null },
    stableRelease: false,
    signIn: { ok: false, identityVerified: false, status: null },
    checks: [],
    failureCode: null,
    failures: [],
    certification: "Read-only proof of the signed-in /admin/flow-health panel with the QA admin demo at 1280, 390 and 320: the referral funnel, baseline, company response-time, unmatched work domains and reach (when its switch is on) sections, no error state, no horizontal scroll and no page error. Captures show the panel with revenue and company corridors masked.",
  };
  let browser;
  try {
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    password = adminFlowHealthConfig(env).adminPassword;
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
      try { await proveViewport(context, viewport, summary, { outDir, persist, sanitize }); }
      catch (error) {
        const code = error instanceof AdminFlowHealthQaError ? error.code : "journey_failed";
        summary.failureCode ??= code;
        const check = summary.checks.find(entry => entry.viewport === viewport.width);
        if (check) {
          check.status = "failed";
          check.problems.push(sanitize(error?.message ?? code));
        } else {
          summary.checks.push({ viewport: viewport.width, status: "not_run", signedIn: false, sections: {}, responseTime: null, horizontalScroll: null, pageErrors: [], capture: null, snapshot: null, problems: [sanitize(error?.message ?? code)] });
        }
      }
    }
  } catch (error) {
    summary.failureCode ??= error instanceof AdminFlowHealthQaError ? error.code : "journey_failed";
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
    const result = await runAdminFlowHealthQa({
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`admin-flow-health QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (signed-in panel sections at 1280, 390 and 320)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Admin flow-health QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
