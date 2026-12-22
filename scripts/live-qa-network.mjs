#!/usr/bin/env node
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { ACCOUNTS, ORIGIN, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY, directoryCompany, freeWallet, identityProblem, ledgerEntries, moneyProblems, trpcJson } from "./liveQaJourneyContracts.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { PHONE, evaluateBudget, runOfflineJourney, throttleSlow4G } from "./liveQaNetwork.mjs";

const TIMEOUT = 30000;
const ROOT = "live-qa/network";
const PAGES = [
  ["/", '[data-g-primary="true"], input[role="combobox"], input[type="search"]'],
  ["/explore", '[data-g-primary="true"], input[aria-label="Search companies"]'],
  ["/explore/wipro", '[data-g-primary="true"]'],
  ["/jobs", 'form[role="search"] button[type="submit"], [data-g-primary="true"]'],
  ["/sign-in", '[data-testid="seeker-sign-in"] button[type="submit"][data-g-primary="true"]'],
  ["/requests", '[aria-labelledby="requests-next-step"] [data-g-primary="true"]'],
];
const options = { maxRedirects: 0, timeout: TIMEOUT, failOnStatusCode: false };
const entryOf = route => ({ route, width: 390, status: null, capture: null, fails: [] });
async function json(response) { try { return await response.json(); } catch { return null; } }
async function get(context, route) {
  const response = await context.request.get(`${ORIGIN}${route}`, options);
  if (response.status() !== 200) throw Error("QA read refused");
  return json(response);
}
async function mine(context) {
  const body = await get(context, "/api/company-referrals/mine");
  if (!Array.isArray(body?.requests) || body.requests.some(row => !Number.isSafeInteger(row.id) || row.id <= 0)) throw Error("Request list malformed");
  return body.requests;
}
async function ledger(context) {
  const rows = ledgerEntries(await get(context, "/api/credits/ledger"));
  if (!rows) throw Error("Ledger malformed");
  return rows;
}
async function releaseOf(fetchText) {
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    const web = readGitCommitMeta(await fetchText(`${ORIGIN}/`));
    if (health.ok && health.state === "ready" && isSha(health.commitSha) && isSha(web)) return { api: health.commitSha, web };
  } catch { /* Missing release identity fails the run. */ }
  return { api: null, web: null };
}
/** BUG-3629 (Refs #3629): a rolling deploy can leave the ready release unreadable or move it mid-run (issue #2882,
 * run 50062405100); retry the whole run on one stable release, mirroring a11y #3139 and seeker-journey #2888. */
export const NETWORK_RELEASE_ATTEMPTS = 3;
export const NETWORK_RETRY_WAIT_MS = 20_000;
export const RELEASE_UNSTABLE = "Exact ready releases were missing or changed during QA";
export function releaseStable(start, after) {
  return Boolean(start?.api && start?.web && after?.api === start.api && after?.web === start.web);
}
/** Retry when the ready release was missing or moved, the attempt cleaned up and attempts remain; never stack an unclean teardown. */
export function shouldRetryNetwork({ start, after, cleanedUp, attempt } = {}) {
  if (releaseStable(start, after)) return false;
  if (cleanedUp !== true) return false;
  return Number.isSafeInteger(attempt) && attempt < NETWORK_RELEASE_ATTEMPTS;
}
/** False only when the attempt made its own sandbox request and could not confirm it was withdrawn. */
export function networkAttemptClean(summary) {
  const offline = (summary?.roles ?? []).flatMap(role => role.routes ?? []).find(entry => entry.route === "/offline");
  return offline?.cleanedUp !== false;
}

async function capture(page, entry, name) {
  const file = `${name}-390.png`;
  try { await page.screenshot({ path: path.join(ROOT, file), fullPage: true }); entry.capture = file; }
  catch { entry.fails.push("Screenshot could not be captured"); }
}

/** Page writes are restricted to preview and this run's sandbox request and resume. */
export async function installNetworkGuard(context, state) {
  await context.route("**/*", async route => {
    const request = route.request();
    let allow = false;
    try {
      const url = new URL(request.url());
      const pathname = decodeURIComponent(url.pathname);
      const safe = !/(?:^|\/)(?:admin|payments?|checkout|chargebee)(?:\/|$)/i.test(pathname);
      allow = safe && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && ["GET", "HEAD", "OPTIONS"].includes(request.method()) && (!request.isNavigationRequest() || url.origin === ORIGIN);
      if (url.origin === ORIGIN && request.method() === "POST") {
        allow = pathname === "/api/job-link/preview";
        if (state.armed && /^\/api\/documents\/uploads(?:\/[a-zA-Z0-9_-]+\/(?:chunks|complete))?$/.test(pathname)) allow = true;
        if (state.armed && pathname === "/api/company-referrals") {
          const body = request.postDataJSON(), key = request.headers()["idempotency-key"];
          allow = body?.companySlug === SANDBOX_COMPANY.slug && body.targetRoleUrl === SANDBOX_COMPANY.jobUrl
            && body.candidateMessage === state.note && Array.isArray(body.attachmentIds) && body.attachmentIds.length === 1
            && !body.discoveredCompany && !body.fastTrackCode && !body.opportunityId && !body.catalogJobId
            && typeof key === "string" && /^[\x21-\x7e]{16,64}$/.test(key);
          if (allow) { state.body = body; state.key = key; state.postSeen += 1; }
        }
      }
    } catch { allow = false; }
    await (allow ? route.continue() : route.abort());
  });
}

async function measure(browser, [route, selector], authenticatedContext) {
  const context = await browser.newContext({ viewport: PHONE, serviceWorkers: "block", ...(authenticatedContext ? { storageState: await authenticatedContext.storageState() } : {}) });
  const entry = entryOf(route);
  try {
    await installNetworkGuard(context, { armed: false });
    const page = await context.newPage();
    await throttleSlow4G(await context.newCDPSession(page));
    await page.addInitScript(() => {
      window.__networkLcp = null;
      window.__networkCommit = null;
      new PerformanceObserver(list => { for (const item of list.getEntries()) window.__networkLcp = item.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    entry.status = (await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }))?.status() ?? null;
    if (page.url() !== `${ORIGIN}${route}` || entry.status !== 200) entry.fails.push("Canonical page did not load successfully");
    if (route === "/sign-in") {
      // Bare phone entry chooses a role before email; no auth submission.
      const email = page.locator('[data-testid="seeker-sign-in"] input[type="email"]').first();
      const seekerRole = page.getByRole("button", { name: /^I want a referral\b/ });
      await email.or(seekerRole).first().waitFor({ state: "visible", timeout: TIMEOUT });
      if (await seekerRole.isVisible()) await seekerRole.click({ timeout: TIMEOUT });
      await email.fill(ACCOUNTS.seeker.email, { timeout: TIMEOUT });
    }
    try {
      await page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect();
        const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
          && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
        if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
        return ready;
      }), selector, { timeout: TIMEOUT, polling: 50 });
    } catch { entry.fails.push("Primary action did not become usable"); }
    await page.waitForTimeout(1500);
    Object.assign(entry, await page.evaluate(() => ({ lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp), commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit) })));
    entry.fails.push(...evaluateBudget(entry));
    await capture(page, entry, `slow-${route.replaceAll("/", "-") || "home"}`);
  } catch { entry.fails.push("Slow-network measurement could not complete"); }
  finally { await context.close(); }
  return entry;
}

async function offline(context) {
  const entry = entryOf("/ask");
  const reasons = [`QA-network-${randomUUID()} This synthetic demo checks my draft survives a lost connection.`, "I built tested services and explain technical decisions clearly.", "This demo request is withdrawn automatically by its own QA run."];
  const state = { armed: false, note: reasons.join("\n"), postSeen: 0, key: null, body: null };
  const page = await context.newPage();
  let before = null, requestId = null;
  await installNetworkGuard(context, state);
  const result = await runOfflineJourney({
    prepare: async () => {
      const wallet = freeWallet(await get(context, "/api/credits/summary"));
      if (!wallet || wallet.free < 1 || !directoryCompany(await get(context, "/api/companies/wipro"))) throw Error("Sandbox preflight refused");
      before = await mine(context);
      await page.goto(`${ORIGIN}/ask`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      // The composer now also carries the optional LinkedIn contact field (type=url); target the job link by its label (BUG-3158).
      const jobLink = page.getByLabel(/^Job link/);
      await jobLink.fill(SANDBOX_COMPANY.jobUrl);
      await jobLink.blur();
      for (let index = 0; index < reasons.length; index += 1) await page.getByRole("textbox", { name: `Reason ${index + 1}`, exact: true }).fill(reasons[index]);
      await page.locator('input[type="file"]').setInputFiles({ name: RESUME.fileName, mimeType: RESUME.mimeType, buffer: Buffer.from(RESUME.dataUrl.split(",")[1], "base64") });
      await page.waitForFunction(() => [...document.querySelectorAll('button[data-g-primary="true"]')].some(button => button.textContent.includes("Send referral request") && button.getAttribute("aria-disabled") !== "true"), null, { timeout: TIMEOUT });
      return { beforeIds: before.map(row => row.id), noteBefore: reasons.join("\n") };
    },
    disconnect: () => context.setOffline(true),
    attemptOffline: async () => {
      await page.waitForFunction(() => navigator.onLine === false);
      await page.getByRole("button", { name: "Send referral request", exact: true }).click({ force: true });
      await page.getByText(/offline.*connection/i).first().waitFor({ state: "visible", timeout: 10000 });
      const noteOffline = await page.getByRole("textbox", { name: /^Reason [123]$/ }).evaluateAll(elements => elements.map(element => element.value).join("\n"));
      await capture(page, entry, "offline-note-kept");
      return { noteOffline, offlineNotice: true, offlineCreates: state.postSeen };
    },
    reconnect: () => context.setOffline(false),
    retry: async (prepared, disconnected) => {
      const offlineIds = (await mine(context)).map(row => row.id);
      state.armed = true;
      const pending = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals", { timeout: TIMEOUT });
      await page.getByRole("button", { name: "Send referral request", exact: true }).click();
      const response = await pending;
      const body = await json(response);
      if (![200, 201].includes(response.status()) || !Number.isSafeInteger(body?.requestId) || body.requestId <= 0) throw Error("Create did not return a request");
      requestId = body.requestId;
      state.armed = false;
      const replay = await context.request.post(`${ORIGIN}/api/company-referrals`, { ...options, headers: { "Idempotency-Key": state.key }, data: state.body });
      const replayed = await json(replay);
      if (![200, 201].includes(replay.status())) throw Error("Replay refused");
      await capture(page, entry, "online-retry-sent");
      return { ...prepared, ...disconnected, offlineIds, afterIds: (await mine(context)).map(row => row.id), requestId, replayId: replayed?.requestId, entries: await ledger(context), restored: await page.evaluate(() => navigator.onLine) };
    },
    cleanup: async () => {
      state.armed = false;
      if (!before) return true;
      const rows = await mine(context);
      const owned = rows.filter(row => !before.some(old => old.id === row.id) && row.companyDomain === SANDBOX_COMPANY.domain && row.pitch === state.note && row.targetRoleUrl === SANDBOX_COMPANY.jobUrl);
      if (requestId && !owned.some(row => row.id === requestId) || state.postSeen && !owned.length) return false;
      for (const row of owned) {
        const response = await context.request.post(`${ORIGIN}/api/company-referrals/${row.id}/withdraw`, options);
        if (response.status() !== 200 || (await json(response))?.withdrawn !== true) return false;
      }
      const after = await mine(context), entries = await ledger(context);
      return owned.every(row => after.some(item => item.id === row.id && item.status === "withdrawn") && moneyProblems({ requestId: row.id, entries, expect: { spend: true, refund: true } }).length === 0);
    },
  });
  entry.fails.push(...result.fails);
  entry.requestId = result.requestId ?? requestId;
  entry.cleanedUp = result.cleanedUp;
  await page.close();
  return entry;
}

async function coldStart(browser) {
  const entry = entryOf("/offline");
  const home = `${ORIGIN}/`;
  const publicUrls = [home, `${ORIGIN}/offline`, `${ORIGIN}/offline?from=%2F`];
  const navigation = { waitUntil: "domcontentloaded", timeout: TIMEOUT };
  // The prerendered landing has the same search button; only the mounted action counts.
  const primary = 'button[data-g-primary="true"]:not([aria-busy="true"]):not([data-skipwait-snapshot] *)';
  let context, page, stage = "Public browser context could not open";
  try {
    context = await browser.newContext({ viewport: PHONE, serviceWorkers: "allow" });
    page = await context.newPage();
    stage = "Online home did not load";
    if ((await page.goto(home, navigation))?.status() !== 200 || page.url() !== home) throw Error(stage);
    stage = "Service worker was not ready";
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.ready).active), null, { timeout: 20000 });
    stage = "Online home reload failed";
    if ((await page.reload(navigation))?.status() !== 200 || page.url() !== home) throw Error(stage);
    stage = "Service worker did not control the online page";
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated", null, { timeout: 10000 });
    stage = "Online home action was not usable";
    const search = page.locator(`${primary}[data-testid="landing-bar-commit"]`);
    await search.click({ trial: true, timeout: TIMEOUT });

    stage = "Browser could not go offline";
    await context.setOffline(true);
    // Chromium can reset the new document's hint to true even while requests are disconnected.
    await page.waitForFunction(() => navigator.onLine === undefined || navigator.onLine === false, null, { timeout: 10000 });
    stage = "Offline reload did not answer";
    const response = await page.reload(navigation);
    if (!response) throw Error(stage);
    entry.status = response.status();
    const url = page.url();
    stage = "Offline reload did not show a cached shell or offline page";
    if (entry.status !== 200 || !publicUrls.includes(url)) throw Error(stage);
    stage = "Offline document was not served by the service worker";
    if (!response.fromServiceWorker()) throw Error(stage);

    // The error boundary also has a heading and a Try again button (BUG-4773).
    stage = url === home ? "Cached home action was not usable" : "Offline retry was not usable";
    const action = url === home ? search : page.locator(`[data-skipwait-screen="offline"] ${primary}`).filter({ hasText: /^Try again$/ });
    await action.click({ trial: true, timeout: 10000 });
    if (page.url() !== url) throw Error(stage);
  } catch { entry.fails.push("Service-worker offline cold start could not complete", stage); }
  finally {
    if (page && publicUrls.includes(page.url())) await capture(page, entry, "offline-cold-start");
    if (context) {
      await context.setOffline(false).catch(() => entry.fails.push("Connectivity could not be restored"));
      await context.close().catch(() => entry.fails.push("Public browser context could not close"));
    }
  }
  return entry;
}

async function measureNetwork({ password = "", launch, fetchText, persist = writeFile, makeDir = mkdir, appendSummary = async () => {}, setOutput = async () => {}, release }) {
  const redact = redactor([password]);
  const summary = { origin: ORIGIN, release, roles: [] };
  const releaseUnavailable = !summary.release.api || !summary.release.web;
  const publicRole = { role: "network-public", signIn: { ok: true }, routes: [] };
  const seeker = { role: "network-seeker", signIn: { ok: false, status: null, message: "Demo sign-in was not verified" }, routes: [] };
  summary.roles.push(publicRole, seeker);
  let browser, context;
  try {
    if (!summary.release.api || !summary.release.web) throw Error("release unavailable");
    browser = await launch();
    for (const target of PAGES.slice(0, -1)) publicRole.routes.push(await measure(browser, target));
    publicRole.routes.push(await coldStart(browser));
    if (!password) seeker.signIn.message = `${ACCOUNTS.seeker.secret} secret is missing`;
    else {
      context = await browser.newContext({ viewport: PHONE, serviceWorkers: "block" });
      const response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email: ACCOUNTS.seeker.email, password } });
      const status = response.status();
      seeker.signIn = { ok: false, status, message: signInMessage(status) };
      if (status === 200 && !identityProblem("seeker", trpcJson(await get(context, "/api/trpc/auth.me"))?.email)) {
        seeker.signIn = { ok: true, status };
        seeker.routes.push(await measure(browser, PAGES.at(-1), context));
        seeker.routes.push(await offline(context));
      }
    }
  } catch { publicRole.routes.push({ ...entryOf("/run"), fails: ["Network QA could not complete; no passing proof"] }); }
  finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
  // BUG-3632 (Refs #3632): an unreadable release aborts before any route is measured; do not fabricate a per-route
  // "Required network check did not run" cascade (one bug per route) and mark the role incomplete so the filer
  // never closes its open route issues as passed. A run that measured still flags any expected route it missed.
  if (releaseUnavailable) publicRole.complete = false;
  else {
    const expected = [[publicRole, [...PAGES.slice(0, -1).map(item => item[0]), "/offline"]], [seeker, ["/requests", "/ask"]]];
    for (const [role, routes] of expected) for (const route of routes) if (!role.routes.some(entry => entry.route === route)) role.routes.push({ ...entryOf(route), fails: ["Required network check did not run"] });
  }
  return summary;
}

export async function runNetwork({ password = "", launch, fetchText, persist = writeFile, makeDir = mkdir, appendSummary = async () => {}, setOutput = async () => {}, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), retryWaitMs = NETWORK_RETRY_WAIT_MS } = {}) {
  const redact = redactor([password]);
  let summary, start = null, after = null;
  for (let attempt = 1; attempt <= NETWORK_RELEASE_ATTEMPTS; attempt += 1) {
    start = await releaseOf(fetchText);
    summary = await measureNetwork({ password, launch, fetchText, persist, makeDir, appendSummary, setOutput, release: start });
    after = await releaseOf(fetchText);
    if (releaseStable(start, after)) break;
    if (!shouldRetryNetwork({ start, after, cleanedUp: networkAttemptClean(summary), attempt })) break;
    await wait(retryWaitMs);
  }
  if (!releaseStable(start, after)) summary.roles[0].routes.push({ ...entryOf("/release"), fails: [RELEASE_UNSTABLE] });
  await makeDir(ROOT, { recursive: true });
  await persist(path.join(ROOT, "summary.json"), redact(`${JSON.stringify(summary, null, 2)}\n`));
  const lines = ["## Live network QA · 390px", "", `API ${summary.release.api ?? "unknown"} · web ${summary.release.web ?? "unknown"}`, ""];
  for (const role of summary.roles) for (const entry of role.routes) lines.push(`- ${role.role} ${entry.route}: LCP ${entry.lcpMs ?? "unmeasured"} ms; commit ${entry.commitMs ?? "unmeasured"} ms; ${entry.fails.length ? entry.fails.join("; ") : "PASS"}`);
  await appendSummary(redact(`${lines.join("\n")}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.roles.some(role => !role.signIn.ok || role.routes.some(entry => entry.fails.length)) ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await mkdir(ROOT, { recursive: true });
    const result = await runNetwork({
      password: process.env.REVIEWER_SEEKER_PASSWORD ?? "",
      launch: async () => (await import("playwright")).chromium.launch(),
      fetchText: async url => {
        const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
        if (response.status !== 200) throw Error("Release read failed");
        return response.text();
      },
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`Network QA: ${result.code ? "FAIL; inspect redacted evidence" : "PASS"}`);
    process.exitCode = result.code;
  } catch { console.error("Network QA could not persist complete evidence"); process.exitCode = 1; }
}


