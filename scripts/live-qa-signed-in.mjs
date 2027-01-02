#!/usr/bin/env node
// OPS-live-qa-runner (D-373 (3), packet docs/plans/OPS-live-qa-runner.md section 3): signed-in live QA without anyone
// handing a password around. Run by .github/workflows/live-qa.yml after every production release and on demand.
//
// It signs in once per demo account on https://skipwait.me (and nowhere else), visits each signed-in route at 1280, 390
// and 320, recording document status, title, page/console errors, request results and sideways scroll. It opens Saved alerts
// for seekers, and the Account menu, verifying Sign out without selecting it, capturing the menu, then pressing Escape.
// It never submits a form, visits /admin or touches money.
// Output: live-qa/<role>/<route>-<width>.png, alerts-saved-<width>.png, account-menu captures, live-qa/summary.json and a Markdown table.
// Exit 1 when a secret is missing (on every trigger, D-387), a sign-in fails, a document answers 5xx, a page throws or
// does not load, or Saved alerts/the account-menu check fails; 0 otherwise. Other 4xx requests remain findings.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

/** The only origin the passwords are ever sent to. Deliberately not configurable. */
export const ORIGIN = "https://skipwait.me";

/** The public demo accounts (server/_core/reviewerLogin.ts) and the repository secret holding each password. */
export const ACCOUNTS = Object.freeze({
  seeker: Object.freeze({ email: "seeker@reviewer.skipwait.me", secret: "REVIEWER_SEEKER_PASSWORD" }),
  referrer: Object.freeze({ email: "referrer@reviewer.skipwait.me", secret: "REVIEWER_REFERRER_PASSWORD" }),
  employer: Object.freeze({ email: "employer@reviewer.skipwait.me", secret: "REVIEWER_EMPLOYER_PASSWORD" }),
});

/** Signed-in routes per role, each checked against client/src/App.tsx by the tests. */
export const ROUTES = Object.freeze({
  seeker: Object.freeze(["/plans", "/billing", "/requests", "/ask", "/explore", "/alerts", "/inbox", "/messages", "/profile", "/settings", "/invite", "/support", "/assistants", "/approve", "/connect-assistant", "/agents", "/work", "/onboarding", "/share", "/warm-paths", "/thread", "/premium", "/developer-console", "/start", "/suggest-company", "/forgot-password", "/reset-password"]),
  referrer: Object.freeze(["/referrer-home", "/referrer-setup", "/queue", "/referrer/impact", "/inbox", "/invite", "/profile", "/settings"]),
  employer: Object.freeze(["/employer", "/employer/talent", "/employer/billing"]),
});

export const VIEWPORTS = Object.freeze([Object.freeze({ width: 1280, height: 900 }), Object.freeze({ width: 390, height: 844 }), Object.freeze({ width: 320, height: 640 })]);

/** Signed-in seeker routes outside the app shell whose page has no Account menu control to open. */
export const NO_ACCOUNT_MENU = Object.freeze(["/share", "/premium", "/developer-console", "/forgot-password", "/reset-password"]);

// D-1024 measured a cold /api/trpc/auth.me at up to 8.7 s (the container sleeps after 10 min idle), and the signed-in
// header renders the Account menu only after auth.me resolves. A 5 s wait filed false "Account menu is not visible"
// bugs on /plans, /billing and /suggest-company (issues #4402-#4404) whenever the API was cold or rolling out.
const NAV_TIMEOUT_MS = 30_000, QUIET_TIMEOUT_MS = 10_000, ACCOUNT_MENU_TIMEOUT_MS = 15_000, MAX_LINE = 300;

// Issue #7167 (previously filed as #2405, #2447 and #2505, each closed by the next passing run): the Saved alerts click
// and its response waiter shared one 10 s quiet budget. On a slow or cold page the click's actionability wait can
// outlast that budget, the waiter expires before the click fires GET /api/seeker-alerts, and the run files a false
// "failed or timed out" bug while the Saved alerts view loads normally (the 320 px capture in run 52740540416 shows
// the loaded list). The waiter is still created before the click so no fast response is missed, but its deadline
// covers the click's own wait plus the response window.
const SAVED_ALERTS_RESPONSE_TIMEOUT_MS = ACCOUNT_MENU_TIMEOUT_MS + QUIET_TIMEOUT_MS;

/** The workflow's roles input: both keeps the original two accounts; all adds the employer. */
export function parseRoles(value) {
  const v = value || "both";
  if (v === "both") return ["seeker", "referrer"];
  if (v === "all") return ["seeker", "referrer", "employer"];
  if (v === "seeker" || v === "referrer" || v === "employer") return [v];
  throw new Error(`roles must be both, seeker, referrer, employer or all, not "${v}"`);
}

/** A plain reason for a refused sign-in. The endpoint allows 8 tries per email in 15 minutes, so nothing retries. */
export function signInMessage(status) {
  if (status === 401) return "the repository secrets do not match the live release: run Actions > Reviewer QA passwords with reset (OPS-reviewer-plaintext-reset)";
  if (status === 404) return "REVIEWER_LOGIN_ENABLED is off in production";
  if (status === 429) return "rate limited (8 tries per email per 15 minutes); wait 15 minutes, never retry in a loop";
  return `sign-in answered ${status}`;
}

export const captureName = (route, width) => `${route.replace(/^\//, "").replace(/\//g, "-") || "home"}-${width}.png`;

/** Opens the account menu without activating an item; returns a stable, redacted-safe failure reason or null. */
export async function checkAccountMenu(page, captureMenu) {
  let button;
  try {
    button = page.getByRole("button", { name: "Account menu", exact: true });
    // QA-account-menu-wait: the signed-in header can render just after network idle, and an immediate check filed bugs
    // that closed themselves minutes later (#1771, #1794, #1830, #1866). Wait up to the same limit; a button that never
    // appears still fails below.
    await button.waitFor({ state: "visible", timeout: ACCOUNT_MENU_TIMEOUT_MS }).catch(() => {});
    if (!(await button.isVisible())) return "button Account menu is not visible";
    await button.click({ timeout: ACCOUNT_MENU_TIMEOUT_MS });
  } catch {
    return "button Account menu could not be opened";
  }

  let failure = null;
  const missingSignOut = `Sign out menu item did not become visible within ${ACCOUNT_MENU_TIMEOUT_MS} ms`;
  try {
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).waitFor({ state: "visible", timeout: ACCOUNT_MENU_TIMEOUT_MS });
  } catch {
    // QA-account-menu-retry: a successful click whose Sign out item misses once is often a transient menu render
    // (seven issues in about 25 hours, each closed by the next passing run). Close any opened menu, reopen it once
    // and wait again before recording the failure, so one miss no longer fails a page and files an issue.
    try {
      await page.keyboard.press("Escape");
    } catch {
      // Best effort; the click below can still reopen the menu when the close failed.
    }
    try {
      await button.waitFor({ state: "visible", timeout: ACCOUNT_MENU_TIMEOUT_MS }).catch(() => {});
      await button.click({ timeout: ACCOUNT_MENU_TIMEOUT_MS });
      await page.getByRole("menuitem", { name: "Sign out", exact: true }).waitFor({ state: "visible", timeout: ACCOUNT_MENU_TIMEOUT_MS });
    } catch {
      failure = missingSignOut;
    }
  }
  try {
    await captureMenu();
  } catch {
    failure ??= "open account menu screenshot could not be captured";
  }
  try {
    await page.keyboard.press("Escape");
  } catch {
    failure ??= "account menu could not be dismissed with Escape";
  }
  return failure;
}

/** A page's failures (which fail the run) and findings (listed only). */
export function judgeRoute(r) {
  const fails = [], findings = [];
  if (r.navigationError) fails.push(`navigation failed: ${r.navigationError}`);
  if (r.accountMenuError) fails.push(`account menu: ${r.accountMenuError}`);
  if (r.savedAlertsError) fails.push(`saved alerts: ${r.savedAlertsError}`);
  if (Number.isInteger(r.status) && r.status >= 500) fails.push(`document answered ${r.status}`);
  if (r.pageErrors.length) fails.push(`uncaught error: ${r.pageErrors[0]}`);
  if (Number.isInteger(r.status) && r.status >= 400 && r.status < 500) findings.push(`document answered ${r.status}`);
  if (r.consoleErrors.length) findings.push(`${r.consoleErrors.length} console error${r.consoleErrors.length === 1 ? "" : "s"}`);
  if (r.failedRequests.length) findings.push(`${r.failedRequests.length} request${r.failedRequests.length === 1 ? "" : "s"} answered 5xx`);
  const clientErrors = r.clientErrors ?? [];
  if (clientErrors.length) findings.push(`${clientErrors.length} request${clientErrors.length === 1 ? "" : "s"} answered 4xx: ${[...new Set(clientErrors)].join("; ")}`);
  if (r.sideways) findings.push(`scrolls sideways at ${r.width}`);
  if (r.finalPath && r.finalPath !== r.route && r.finalPath.startsWith("/sign-in")) findings.push(`redirected to ${r.finalPath}`);
  return { fails, findings };
}

export function exitCodeOf(summary) {
  return summary.roles.some(role => !role.signIn?.ok || role.routes.some(r => r.fails.length)) ? 1 : 0;
}

/** Replaces every occurrence of each non-empty secret with [redacted]: applied to everything the run prints or writes. */
export function redactor(secrets) {
  const values = secrets.filter(s => typeof s === "string" && s.length > 0);
  return text => values.reduce((out, value) => out.split(value).join("[redacted]"), String(text));
}

const short = sha => (typeof sha === "string" && sha ? sha.slice(0, 8) : "unknown");
const cell = text => String(text ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 80);
// A request's path only: query strings may carry tokens and are never recorded.
const pathOf = url => { try { const u = new URL(url); return u.origin === ORIGIN ? u.pathname : `${u.origin}/…`; } catch { return "?"; } };
// A 4xx request's method and path (D-387): third-party paths are kept so the failing call can be found, query strings never.
const requestOf = res => {
  let where = "?";
  try { const u = new URL(res.url()); where = u.origin === ORIGIN ? u.pathname : `${u.origin}${u.pathname}`; } catch { /* stays "?" */ }
  let method = "?";
  try { method = res.request().method(); } catch { /* stays "?" */ }
  return `${res.status()} ${method} ${where}`;
};
const messageOf = error => (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, MAX_LINE);

export function markdownOf(summary) {
  const rows = ["## Live QA (signed in)", "", `Origin ${summary.origin} · API \`${short(summary.release.api)}\` · web \`${short(summary.release.web)}\``, ""];
  if (summary.inconclusive) return `${[...rows, "Inconclusive: the live release changed during the run; no route results were recorded and no bugs filed."].join("\n")}\n`;
  rows.push("| Role | Route | Width | Status | Title | Result | Preferences (capture) |", "|---|---|---|---|---|---|---|");
  for (const role of summary.roles) {
    if (!role.signIn?.ok) { rows.push(`| ${role.role} | sign-in | | ${role.signIn?.status ?? ""} | | FAILED: ${cell(role.signIn?.message)} | |`); continue; }
    for (const r of role.routes) {
      const result = r.fails.length ? `FAIL: ${r.fails.join("; ")}` : r.findings.length ? r.findings.join("; ") : "ok";
      rows.push(`| ${role.role} | ${r.route} | ${r.width} | ${r.status ?? ""} | ${cell(r.title)} | ${cell(result)} | ${cell(r.preferenceState)} |`);
    }
  }
  return `${rows.join("\n")}\n`;
}

/** D-848 (QA-scheduled-capture-starvation): a deploy can land while the signed-in capture is in flight. The run
 * records the live release before and after and retries the whole capture when it changed, like the a11y, network
 * and seeker-journey live QA runs; after the last attempt an unstable release is inconclusive and files no bugs. */
export const SIGNED_IN_RELEASE_ATTEMPTS = 3;
/** #7693: the walk's share of the live-qa job's 30-minute timeout (.github/workflows/live-qa.yml): about 4 minutes of
 * checkout, install and settle run before it and about 2 to write and upload after it. A full pass took 15 minutes on
 * 31 Dec, so a retry after a mid-run deploy ran the job out (run 53009236047, cancelled with no verdict). A retry now
 * starts only when another pass as long as the last one fits; otherwise the run records its inconclusive verdict, and
 * the deploy that changed the release starts its own Live QA run against the new release. */
export const SIGNED_IN_RUN_BUDGET_MS = 24 * 60_000;
export function releaseStable(start, after) {
  return Boolean(start?.api && start?.web && after?.api === start.api && after?.web === start.web);
}
function passFits(elapsedMs, lastAttemptMs) {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(lastAttemptMs)) return true;
  return elapsedMs + lastAttemptMs <= SIGNED_IN_RUN_BUDGET_MS;
}
export function shouldRetrySignedIn({ start, after, attempt, elapsedMs, lastAttemptMs } = {}) {
  if (releaseStable(start, after)) return false;
  return Number.isSafeInteger(attempt) && attempt < SIGNED_IN_RELEASE_ATTEMPTS && passFits(elapsedMs, lastAttemptMs);
}

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* recorded as unknown */ }
  try {
    const sha = readGitCommitMeta(await fetchText(`${ORIGIN}/`));
    if (isSha(sha)) release.web = sha;
  } catch { /* recorded as unknown */ }
  return release;
}

// D-492: describe the screen, not the account. Probe only fixed, scoped markers, without waiting for
// a particular outcome or returning page text (including Playwright's diagnostics) to the report.
async function preferenceStateOf(page, { status, route, finalPath }) {
  try {
    if (status !== 200) return "unavailable";
    if (finalPath !== route || pathOf(page.url()) !== route) return "redirected";
    const screen = page.locator(`[data-skipwait-screen="${route.slice(1)}"]`);
    const step = screen.getByRole("region", { name: "Your next step", exact: true });
    const text = (scope, value) => scope.getByText(value, { exact: true }).isVisible();
    const control = (scope, role, name) => scope.getByRole(role, { name, exact: true }).isVisible();
    const home = route === "/referrer-home";
    const [loading, reconnecting] = await Promise.all([
      text(step, home ? "We are checking your verified access and referral queue." : "We are checking your verified work email and saved referral preferences."),
      text(step, home ? "You can still open your referral queue while we reconnect." : "Return to your referrer home while we reconnect."),
    ]);
    if (reconnecting) return "unavailable";
    if (loading) return "loading";

    if (home) {
      const [saved, edit, prompt, review, queue, waiting] = await Promise.all([
        text(step, "Your referral preferences are saved. You can update them whenever you need."),
        control(step, "link", "Edit referral settings"), control(step, "link", "Set referral preferences"),
        control(step, "link", "Review referral settings"), control(step, "link", "Open referral queue"),
        text(step, "Review the referral requests waiting for you."),
      ]);
      // Pending and failed reads also offer the queue link. Require its waiting reason, not just the link.
      if (saved !== edit || waiting !== queue || [edit, prompt, review, queue].filter(Boolean).length !== 1) return "unknown";
      return saved ? "saved-idle" : waiting ? "waiting" : review ? "review-settings" : "setup-prompt";
    }

    // All four step names appear on desktop. Only the current list item identifies the Ready step.
    const current = screen.getByRole("list", { name: "Setup progress", exact: true }).locator('li[aria-current="step"]');
    const summary = step.getByRole("status");
    const [roles, wizard, ...ready] = await Promise.all([
      text(current, "Current step: Roles"), control(step, "heading", "Which roles can you judge?"),
      text(current, "Current step: Ready"), text(summary, "Saved"),
      control(summary, "button", "Edit"), control(summary, "link", "Go to referrer home"),
    ]);
    if (roles || wizard) return roles && wizard && !ready.some(Boolean) ? "wizard" : "unknown";
    return ready.every(Boolean) ? "ready-summary" : "unknown";
  } catch {
    return "unknown";
  }
}

async function visit(page, role, route, viewport, current, io, redact) {
  const checkPreferences = role === "referrer" && (route === "/referrer-home" || route === "/referrer-setup");
  // The account-menu retry reuses this row. A failed revisit must not point to the first capture.
  if (checkPreferences) Object.assign(current, { status: null, title: null, finalPath: null, capture: null, preferenceState: "unavailable" });
  try {
    const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
    current.status = response?.status() ?? null;
    current.title = redact(await page.title());
    current.finalPath = pathOf(page.url());
    current.sideways = Boolean(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
    const file = path.join(io.outDir, role, captureName(route, viewport.width));
    const before = checkPreferences && await preferenceStateOf(page, current);
    await page.screenshot({ path: file, fullPage: true });
    current.capture = path.relative(io.outDir, file);
    if (checkPreferences) current.preferenceState = before === await preferenceStateOf(page, current) ? before : "unknown";
  } catch (error) {
    current.navigationError = redact(messageOf(error));
  }
}

/** Reads the seeker's real Saved view without creating, pausing or removing an alert. */
async function captureSavedAlerts(page, viewport, current, io) {
  try {
    const responsePromise = page.waitForResponse(res => pathOf(res.url()) === "/api/seeker-alerts" && res.request().method() === "GET", { timeout: SAVED_ALERTS_RESPONSE_TIMEOUT_MS }).catch(() => null);
    await page.getByRole("button", { name: "Saved alerts", exact: true }).click({ timeout: ACCOUNT_MENU_TIMEOUT_MS });
    const response = await responsePromise;
    current.savedAlertsStatus = response?.status() ?? null;
    if (!response?.ok()) current.savedAlertsError = response ? `GET /api/seeker-alerts answered ${response.status()}` : "GET /api/seeker-alerts failed or timed out";
    const saved = page.locator('[data-skipwait-saved-alerts="live"]');
    await saved.getByRole("button", { name: "New alert", exact: true }).or(saved.getByRole("alert")).first().waitFor({ state: "visible", timeout: QUIET_TIMEOUT_MS });
    // Give the optional directory-name read time to finish; domains remain truthful if it cannot.
    await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
    current.sideways ||= Boolean(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
    const file = path.join(io.outDir, "seeker", `alerts-saved-${viewport.width}.png`);
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
    current.savedAlertsCapture = path.relative(io.outDir, file);
    if (await saved.getByRole("alert").isVisible()) current.savedAlertsError ??= "view shows a load error";
  } catch {
    current.savedAlertsError ??= "view could not settle within 10000 ms";
  }
}

/**
 * The whole run with its I/O injected: launch() -> a Playwright-like browser, fetchText(url), mkdir, writeFile,
 * appendSummary, setOutput, log and outDir. Returns { code, summary } (summary is null when nothing ran).
 */
export async function runLiveQa({ roles, passwords, trigger, launch, fetchText, mkdir: makeDir, writeFile: write, appendSummary, setOutput, log, outDir, now = Date.now }) {
  const io = { outDir };
  const redact = redactor(Object.values(passwords));
  const say = line => log(redact(line));
  const missing = roles.filter(role => !passwords[role]).map(role => ACCOUNTS[role].secret);
  if (missing.length) {
    // D-387: a run without its secrets fails on every trigger. It used to pass as a notice after a release, so the
    // automatic runs reported green for days while checking nothing.
    say(`::error::${missing.join(" and ")} not set: the owner adds them on Settings > Secrets and variables > Actions (OPS-live-qa-runner section 4); this run (${trigger || "manual"}) checked nothing`);
    return { code: 1, summary: null };
  }
  // BUG-4438: a crash or timeout mid-run must still write live-qa/summary.json. A role that already signed in
  // records one /run failure and is marked incomplete so open route issues are never closed as passed.
  const runFailure = (roleResult, error) => {
    const message = redact(messageOf(error));
    roleResult.complete = false;
    roleResult.routes.push({
      route: "/run", width: 0, status: null, title: null, finalPath: null, sideways: false, capture: null,
      navigationError: null, pageErrors: [], consoleErrors: [], failedRequests: [], clientErrors: [],
      fails: [`Live QA could not complete: ${message}`], findings: [],
    });
    say(`${roleResult.role}: run could not complete: ${message}`);
  };
  let summary = null;
  let stable = false;
  const runStart = now();
  for (let attempt = 1; attempt <= SIGNED_IN_RELEASE_ATTEMPTS; attempt += 1) {
  const attemptStart = now();
  const start = await releaseOf(fetchText);
  summary = { origin: ORIGIN, release: start, roles: [] };
  say(`release: API ${short(start.api)}, web ${short(start.web)}${attempt > 1 ? ` (attempt ${attempt})` : ""}`);
  let browser;
  try {
    browser = await launch();
    for (const role of roles) {
      const result = { role, signIn: null, routes: [] };
      summary.roles.push(result);
      let context;
      try {
        context = await browser.newContext();
        // SENTRY-qa-traffic (D-1091): our own walks mark the page before any script runs, so they never file
        // production errors. WEBAPP-2G was this walk on a six-hourly cron, 1,747 events of it.
        await context.addInitScript(() => { window.__swQaTraffic = true; });
        let response;
        try {
          response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[role].email, password: passwords[role] }, failOnStatusCode: false, maxRedirects: 0 });
        } catch (error) {
          // BUG-4438: a sign-in timeout or network error is a failed sign-in for this role, not a crash with no summary.
          result.signIn = { ok: false, status: null, message: redact(messageOf(error)) };
          say(`${role}: sign-in failed (no answer): ${result.signIn.message}`);
          continue;
        }
        const status = response.status();
        if (status !== 200) {
          result.signIn = { ok: false, status, message: signInMessage(status) };
          say(`${role}: sign-in failed (${status}): ${result.signIn.message}`);
          continue;
        }
        result.signIn = { ok: true, status };
        say(`${role}: signed in`);
        await makeDir(path.join(outDir, role), { recursive: true });
        for (const viewport of VIEWPORTS) {
          const page = await context.newPage();
          await page.setViewportSize(viewport);
          let current = null;
          page.on("pageerror", error => current?.pageErrors.push(redact(messageOf(error))));
          page.on("console", msg => { if (msg.type() === "error") current?.consoleErrors.push(redact(msg.text()).slice(0, MAX_LINE)); });
          page.on("response", res => {
            const status = res.status();
            if (status >= 500) current?.failedRequests.push(`${status} ${pathOf(res.url())}`);
            else if (status >= 400) current?.clientErrors.push(redact(requestOf(res)).slice(0, MAX_LINE));
          });
          for (const route of ROUTES[role]) {
            current = { route, width: viewport.width, status: null, title: null, finalPath: null, sideways: false, capture: null, navigationError: null, pageErrors: [], consoleErrors: [], failedRequests: [], clientErrors: [] };
            await visit(page, role, route, viewport, current, io, redact);
            if (!current.navigationError) {
              if (role === "seeker" && route === "/alerts") await captureSavedAlerts(page, viewport, current, io);
              if (!(role === "seeker" && NO_ACCOUNT_MENU.includes(route))) {
                const menuFile = path.join(io.outDir, role, `${captureName(route, viewport.width).replace(/\.png$/, "")}-account-menu.png`);
                const captureMenu = async () => {
                  await page.screenshot({ path: menuFile, fullPage: true, animations: "disabled" });
                  current.accountMenuCapture = path.relative(io.outDir, menuFile);
                };
                let menuError = await checkAccountMenu(page, captureMenu);
                // BUG-4402: a deploy can restart the API container while the run is in flight, so auth.me can hang and
                // the page renders signed-out past the wait. Reload the route once and check again before failing it.
                if (menuError === "button Account menu is not visible") {
                  await visit(page, role, route, viewport, current, io, redact);
                  if (!current.navigationError) {
                    if (role === "seeker" && route === "/alerts") await captureSavedAlerts(page, viewport, current, io);
                    menuError = await checkAccountMenu(page, captureMenu);
                  }
                }
                if (menuError) current.accountMenuError = menuError;
              }
            }
            Object.assign(current, judgeRoute(current));
            if (current.preferenceState && current.fails.length) current.preferenceState = "unavailable";
            result.routes.push(current);
            say(`${role} ${route} @${viewport.width}: ${current.status ?? "-"} ${current.fails.length ? `FAIL ${current.fails.join("; ")}` : current.findings.join("; ") || "ok"}`);
          }
          await page.close();
        }
      } catch (error) {
        if (!result.signIn) {
          result.signIn = { ok: false, status: null, message: redact(messageOf(error)) };
          say(`${role}: sign-in failed (no answer): ${result.signIn.message}`);
        } else {
          runFailure(result, error);
        }
      } finally {
        if (context) await context.close().catch(() => {});
      }
    }
  } catch (error) {
    // BUG-4438: a browser launch or run-level failure still writes a summary with one /run failure.
    const roleResult = summary.roles[0] ?? { role: "run", signIn: { ok: true }, routes: [] };
    if (!summary.roles.length) summary.roles.push(roleResult);
    runFailure(roleResult, error);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  const after = await releaseOf(fetchText);
  if (releaseStable(start, after)) { stable = true; break; }
  const timing = { elapsedMs: now() - runStart, lastAttemptMs: now() - attemptStart };
  if (!shouldRetrySignedIn({ start, after, attempt, ...timing })) {
    if (attempt < SIGNED_IN_RELEASE_ATTEMPTS && !passFits(timing.elapsedMs, timing.lastAttemptMs)) {
      say(`live QA: live release changed during the run (API ${short(start.api)} -> ${short(after.api)}, web ${short(start.web)} -> ${short(after.web)}); another full pass (${Math.round(timing.lastAttemptMs / 60_000)} min) would not fit the run's time budget, so the new release is left to its own Live QA run`);
    }
    break;
  }
  say(`live QA: live release changed during the run (API ${short(start.api)} -> ${short(after.api)}, web ${short(start.web)} -> ${short(after.web)}); retrying (${attempt + 1}/${SIGNED_IN_RELEASE_ATTEMPTS})`);
  }
  if (!stable) {
    // D-848: a release that changed during every attempt is inconclusive; record it and file no route or sign-in bugs.
    summary = { ...summary, roles: [], inconclusive: true };
    say("live QA: live release was not stable through the run; recording an inconclusive run and filing no bugs");
  }
  await write(path.join(outDir, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(markdownOf(summary)));
  if (stable && summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: exitCodeOf(summary), summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passwords = { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "", employer: process.env.REVIEWER_EMPLOYER_PASSWORD ?? "" };
  try {
    const { chromium } = await import("playwright");
    const { code } = await runLiveQa({
      roles: parseRoles(process.env.LIVE_QA_ROLES),
      passwords,
      trigger: process.env.LIVE_QA_TRIGGER ?? "",
      launch: () => chromium.launch(),
      fetchText: async url => (await fetch(url, { signal: AbortSignal.timeout(NAV_TIMEOUT_MS), headers: { "cache-control": "no-cache" } })).text(),
      mkdir: (p, o) => mkdir(p, o),
      writeFile: (p, text) => writeFile(p, text),
      appendSummary: text => (process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve()),
      setOutput: text => (process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve()),
      log: line => console.log(line),
      outDir: "live-qa",
    });
    process.exitCode = code;
  } catch (error) {
    console.error(`live-qa: ${redactor(Object.values(passwords))(messageOf(error))}`);
    process.exitCode = 1;
  }
}
