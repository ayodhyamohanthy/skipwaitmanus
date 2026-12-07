#!/usr/bin/env node
// OPS-live-qa-runner (D-373 (3), packet docs/plans/OPS-live-qa-runner.md section 3): signed-in live QA without anyone
// handing a password around. Run by .github/workflows/live-qa.yml after every production release and on demand.
//
// It signs in once per demo account on https://skipwait.me (and nowhere else), visits each signed-in route at 1280 and
// 390, recording document status, title, page/console errors, request results and sideways scroll. It opens Saved alerts
// for seekers, and the Account menu, verifying Sign out without selecting it, capturing the menu, then pressing Escape.
// Seeker/referrer root visits verify the exact demo identity and its settled own home before capturing anything.
// It never submits a form, visits /admin or touches money.
// Output: live-qa/<role>/<route>-<width>.png, alerts-saved-<width>.png, account-menu captures, live-qa/summary.json and a Markdown table.
// Exit 1 when a secret is missing (on every trigger, D-387), a sign-in fails, a document answers 5xx, a page throws or
// does not load, or Saved alerts/the account-menu check fails; 0 otherwise. Other 4xx requests remain findings.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { readGitCommitMeta } from "./releaseSmokeCore.mjs";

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
  seeker: Object.freeze(["/", "/plans", "/billing", "/requests", "/ask", "/explore", "/alerts", "/inbox", "/messages", "/profile", "/settings", "/invite", "/support", "/assistants", "/approve", "/connect-assistant", "/agents"]),
  referrer: Object.freeze(["/", "/referrer-home", "/queue", "/referrer/impact", "/inbox", "/invite", "/profile", "/settings"]),
  employer: Object.freeze(["/employer", "/employer/talent", "/employer/billing"]),
});

export const VIEWPORTS = Object.freeze([Object.freeze({ width: 1280, height: 900 }), Object.freeze({ width: 390, height: 844 })]);

const NAV_TIMEOUT_MS = 30_000, QUIET_TIMEOUT_MS = 10_000, ACCOUNT_MENU_TIMEOUT_MS = 5_000, MAX_LINE = 300;
// These markers exist only in loaded data/empty states, never in loading, error or work-email verification shells.
const OWN_HOMES = Object.freeze({
  seeker: Object.freeze({ path: "/explore", ready: '[data-skipwait-screen="find-a-referral"] [data-testid="goal-directory-summary"], [data-skipwait-screen="find-a-referral"] [data-testid="goal-empty-state"]' }),
  referrer: Object.freeze({ path: "/referrer-home", ready: '[data-skipwait-screen="referrer-home"] #referrer-requests-heading' }),
});
const demoIdentity = z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), email: z.string() });
const identityReply = z.object({ result: z.object({ data: z.union([z.object({ json: demoIdentity }), demoIdentity]) }) });

/** Read only consumed auth.me fields; no body, received identity or raw failure ever reaches an artifact or log. */
async function ownDemoId(context, role) {
  try {
    const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { failOnStatusCode: false, maxRedirects: 0, timeout: NAV_TIMEOUT_MS, headers: { "cache-control": "no-cache" } });
    if (response.status() !== 200) return null;
    const body = await response.json();
    const parsed = identityReply.safeParse(Array.isArray(body) ? body.length === 1 ? body[0] : null : body);
    if (!parsed.success) return null;
    const data = parsed.data.result.data;
    const user = "json" in data ? data.json : data;
    return user.email === ACCOUNTS[role].email ? user.id : null;
  } catch { return null; }
}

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
  try {
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).waitFor({ state: "visible", timeout: ACCOUNT_MENU_TIMEOUT_MS });
  } catch {
    failure = "Sign out menu item did not become visible within 5000 ms";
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
  if (r.homeError) fails.push(`own home: ${r.homeError}`);
  if (Number.isInteger(r.status) && r.status >= 500) fails.push(`document answered ${r.status}`);
  if (r.pageErrors.length) fails.push(`uncaught error: ${r.pageErrors[0]}`);
  if (Number.isInteger(r.status) && r.status >= 400 && r.status < 500) findings.push(`document answered ${r.status}`);
  if (r.consoleErrors.length) findings.push(`${r.consoleErrors.length} console error${r.consoleErrors.length === 1 ? "" : "s"}`);
  if (r.failedRequests.length) findings.push(`${r.failedRequests.length} request${r.failedRequests.length === 1 ? "" : "s"} answered 5xx`);
  const clientErrors = r.clientErrors ?? [];
  if (clientErrors.length) findings.push(`${clientErrors.length} request${clientErrors.length === 1 ? "" : "s"} answered 4xx: ${[...new Set(clientErrors)].join("; ")}`);
  if (r.sideways) findings.push("scrolls sideways at 390");
  if (r.finalPath && r.finalPath !== r.route && r.finalPath.startsWith("/sign-in")) findings.push(`redirected to ${r.finalPath}`);
  return { fails, findings };
}

export function exitCodeOf(summary) {
  return summary.roles.some(role => !role.signIn?.ok || role.complete === false || role.routes.some(r => r.fails.length)) ? 1 : 0;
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
  const rows = ["## Live QA (signed in)", "", `Origin ${summary.origin} · API \`${short(summary.release.api)}\` · web \`${short(summary.release.web)}\``, "",
    "| Role | Route | Width | Status | Title | Result |", "|---|---|---|---|---|---|"];
  for (const role of summary.roles) {
    if (!role.signIn?.ok) { rows.push(`| ${role.role} | sign-in | | ${role.signIn?.status ?? ""} | | FAILED: ${cell(role.signIn?.message)} |`); continue; }
    for (const r of role.routes) {
      const result = r.fails.length ? `FAIL: ${r.fails.join("; ")}` : r.findings.length ? r.findings.join("; ") : "ok";
      rows.push(`| ${role.role} | ${r.route} | ${r.width} | ${r.status ?? ""} | ${cell(r.title)} | ${cell(result)} |`);
    }
  }
  return `${rows.join("\n")}\n`;
}

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try { const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`)); release.api = typeof health.commitSha === "string" ? health.commitSha : null; } catch { /* recorded as unknown */ }
  try { release.web = readGitCommitMeta(await fetchText(`${ORIGIN}/`)); } catch { /* recorded as unknown */ }
  return release;
}

async function visit(page, context, role, route, viewport, current, io, redact) {
  const home = route === "/" ? OWN_HOMES[role] : null;
  const identity = home ? await ownDemoId(context, role) : null;
  if (home && identity === null) { current.homeError = "expected demo identity could not be verified before navigation"; return; }
  try {
    const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    current.status = response?.status() ?? null;
    if (home) {
      if (current.status !== 200) { current.homeError = "root document did not answer 200"; return; }
      try {
        await page.waitForURL(`${ORIGIN}${home.path}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
        await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
        await page.locator(home.ready).first().waitFor({ state: "visible", timeout: QUIET_TIMEOUT_MS });
        if (page.url() !== `${ORIGIN}${home.path}` || !(await page.locator(home.ready).first().isVisible())) throw new Error("home unavailable");
      } catch { current.homeError = `expected home did not settle at ${home.path}`; return; }
      if (await ownDemoId(context, role) !== identity) { current.homeError = "expected demo identity changed or could not be verified after settling"; return; }
      if (page.url() !== `${ORIGIN}${home.path}` || !(await page.locator(home.ready).first().isVisible())) { current.homeError = `expected home did not settle at ${home.path}`; return; }
    } else await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
    current.title = redact(await page.title());
    current.finalPath = pathOf(page.url());
    if (viewport.width === 390) current.sideways = Boolean(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
    const file = path.join(io.outDir, role, captureName(route, viewport.width));
    await page.screenshot({ path: file, fullPage: true, ...(home ? { animations: "disabled" } : {}) });
    current.capture = path.relative(io.outDir, file);
  } catch (error) {
    current.navigationError = home ? "root journey could not be completed" : redact(messageOf(error));
  }
}

/** Reads the seeker's real Saved view without creating, pausing or removing an alert. */
async function captureSavedAlerts(page, viewport, current, io) {
  try {
    const [response] = await Promise.all([
      page.waitForResponse(res => pathOf(res.url()) === "/api/seeker-alerts" && res.request().method() === "GET", { timeout: QUIET_TIMEOUT_MS }).catch(() => null),
      page.getByRole("button", { name: "Saved alerts", exact: true }).click({ timeout: ACCOUNT_MENU_TIMEOUT_MS }),
    ]);
    current.savedAlertsStatus = response?.status() ?? null;
    if (!response?.ok()) current.savedAlertsError = response ? `GET /api/seeker-alerts answered ${response.status()}` : "GET /api/seeker-alerts failed or timed out";
    const saved = page.locator('[data-skipwait-saved-alerts="live"]');
    await saved.getByRole("button", { name: "New alert", exact: true }).or(saved.getByRole("alert")).first().waitFor({ state: "visible", timeout: QUIET_TIMEOUT_MS });
    // Give the optional directory-name read time to finish; domains remain truthful if it cannot.
    await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
    if (viewport.width === 390) current.sideways ||= Boolean(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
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
export async function runLiveQa({ roles, passwords, trigger, launch, fetchText, mkdir: makeDir, writeFile: write, appendSummary, setOutput, log, outDir }) {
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
  const summary = { origin: ORIGIN, release: await releaseOf(fetchText), roles: [] };
  say(`release: API ${short(summary.release.api)}, web ${short(summary.release.web)}`);
  const browser = await launch();
  try {
    for (const role of roles) {
      const result = { role, signIn: null, complete: false, routes: [] };
      summary.roles.push(result);
      const context = await browser.newContext();
      try {
        const response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[role].email, password: passwords[role] }, failOnStatusCode: false, maxRedirects: 0 });
        const status = response.status();
        if (status !== 200) {
          result.signIn = { ok: false, status, message: signInMessage(status) };
          say(`${role}: sign-in failed (${status}): ${result.signIn.message}`);
          continue;
        }
        result.signIn = { ok: true, status };
        say(`${role}: signed in`);
        await makeDir(path.join(outDir, role), { recursive: true });
        result.complete = true;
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
            await visit(page, context, role, route, viewport, current, io, redact);
            if (!current.navigationError && !current.homeError) {
              if (role === "seeker" && route === "/alerts") await captureSavedAlerts(page, viewport, current, io);
              const menuFile = path.join(io.outDir, role, `${captureName(route, viewport.width).replace(/\.png$/, "")}-account-menu.png`);
              const menuError = await checkAccountMenu(page, async () => {
                await page.screenshot({ path: menuFile, fullPage: true, animations: "disabled" });
                current.accountMenuCapture = path.relative(io.outDir, menuFile);
              });
              if (menuError) current.accountMenuError = menuError;
            }
            Object.assign(current, judgeRoute(current));
            result.routes.push(current);
            say(`${role} ${route} @${viewport.width}: ${current.status ?? "-"} ${current.fails.length ? `FAIL ${current.fails.join("; ")}` : current.findings.join("; ") || "ok"}`);
            if (route === "/" && current.fails.length) { result.complete = false; break; }
          }
          await page.close();
          if (!result.complete) break;
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  await write(path.join(outDir, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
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
