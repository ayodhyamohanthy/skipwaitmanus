#!/usr/bin/env node
// D-438: canonical-site accessibility evidence, never a send, decision, payment or administrator action.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNTS, ORIGIN, VIEWPORTS, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { WCAG_TAGS, keyboardStep, primaryNameProblems, remeasureBottomBarTargets, settleAnimations, summarizeScan } from "./liveQaA11y.mjs";

const TIMEOUT = 30_000;
const PUBLIC = ["/", "/explore", "/explore/wipro", "/jobs", "/sign-in", "/pricing", "/help"];
const SIGNED_IN = { seeker: ["/requests", "/ask"], referrer: ["/referrer-home", "/inbox", "/queue"] };
const SEARCH = 'input[role="combobox"][aria-label="Search companies"]';
const COMPOSER = '[role="dialog"]:has(input[type="url"])';

/** Page traffic cannot mutate business state. The one demo sign-in uses context.request separately. */
export async function installReadOnlyGuard(context) {
  await context.route("**/*", async route => {
    const request = route.request();
    let allowed = false;
    try {
      const url = new URL(request.url());
      const pathname = decodeURIComponent(url.pathname);
      allowed = ["GET", "HEAD", "OPTIONS"].includes(request.method())
        && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && !/(?:^|\/)admin(?:\/|$)/i.test(pathname)
        && (!request.isNavigationRequest() || url.origin === ORIGIN);
    } catch { /* malformed requests are refused */ }
    if (allowed) await route.continue();
    else await route.abort();
  });
}

const entryOf = (route, width) => ({ route, width, status: null, capture: null, fails: [], findings: [], violations: [], steps: [], remeasured: [] });
const roleOf = role => ({ role: `a11y-${role}`, signIn: { ok: role === "public", status: null, ...(role === "public" ? {} : { message: "demo account identity was not verified" }) }, routes: [] });
const locationOf = page => { try { return new URL(page.url()); } catch { return null; } };

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* unknown or unready releases fail below */ }
  try {
    const sha = readGitCommitMeta(await fetchText(`${ORIGIN}/`));
    if (isSha(sha)) release.web = sha;
  } catch { /* unknown web releases fail below */ }
  return release;
}

export function exitCodeOf(summary) {
  return summary.roles.some(role => !role.signIn.ok || role.routes.some(entry => entry.fails.length)) ? 1 : 0;
}

function markdownOf(summary) {
  const lines = ["## Live accessibility QA", "", `Origin ${ORIGIN} · API \`${summary.release.api ?? "unknown"}\` · web \`${summary.release.web ?? "unknown"}\``, ""];
  for (const role of summary.roles) {
    lines.push(`### ${role.role}`, "");
    if (!role.signIn.ok) lines.push(`- **FAIL:** ${role.signIn.message}`, "");
    for (const entry of role.routes) {
      lines.push(`#### ${entry.route} · ${entry.width}px`, `- Document: ${entry.status ?? "no answer"}; capture: ${entry.capture ?? "not captured"}`);
      for (const step of entry.steps) lines.push(`- Keyboard: ${step}`);
      for (const note of entry.remeasured ?? []) lines.push(`- Bottom bar: ${note}`);
      for (const text of entry.fails) lines.push(`- **FAIL:** ${text}`);
      for (const text of entry.findings) lines.push(`- Finding: ${text}`);
      lines.push("");
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Inject only I/O for fixture proof; production origin, accounts and allowed operations are fixed. */
export async function runA11y({ passwords = {}, launch, fetchText, AxeBuilder, mkdir: makeDir = mkdir, writeFile: write = writeFile, appendSummary = async () => {}, setOutput = async () => {}, log = () => {}, outDir = "live-qa" } = {}) {
  const summary = { origin: ORIGIN, mode: "a11y", release: await releaseOf(fetchText), roles: [roleOf("public"), roleOf("seeker"), roleOf("referrer")] };
  const redact = redactor(Object.values(passwords));
  const root = path.join(outDir, "a11y");
  let browser;

  const capture = async (page, role, entry, state = "screen") => {
    const name = `${entry.route.replace(/[^a-z0-9-]/gi, "-") || "home"}-${state}-${entry.width}.png`;
    const directory = path.join(root, role.role);
    try {
      await makeDir(directory, { recursive: true });
      await page.screenshot({ path: path.join(directory, name), fullPage: true });
      entry.capture = `${role.role}/${name}`;
    } catch { entry.fails.push("screenshot capture failed"); }
  };
  const scan = async (page, role, entry, expectedPath, state) => {
    const location = locationOf(page);
    if (location?.origin !== ORIGIN || location.pathname !== expectedPath) entry.fails.push("requested screen did not remain on its canonical route");
    if (!entry.status || entry.status >= 400) entry.fails.push(`document answered ${entry.status ?? "no answer"}`);
    try {
      const Builder = AxeBuilder ?? (await import("@axe-core/playwright")).default;
      const report = await new Builder({ page }).withTags(WCAG_TAGS).analyze();
      // A target the phone bottom bar covers only at the fold is measured again once scrolled clear of it (#2014).
      const measured = await remeasureBottomBarTargets(page, report.violations, Builder);
      entry.remeasured = [...measured.cleared.map(selector => `${selector}: passes once scrolled clear of the phone bottom bar`), ...measured.kept];
      const projected = summarizeScan({ route: entry.route, width: entry.width, violations: measured.violations });
      entry.fails.push(...projected.fails);
      entry.findings.push(...projected.findings);
      entry.violations = projected.violations;
      entry.fails.push(...await primaryNameProblems(page));
    } catch { entry.fails.push("accessibility scan or primary action name check could not complete"); }
    await capture(page, role, entry, state);
  };
  const navigate = async (page, route, entry) => {
    try {
      const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      entry.status = response?.status() ?? null;
      await page.locator("main, [data-skipwait-screen], form").first().waitFor({ state: "visible", timeout: TIMEOUT });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    } catch { entry.fails.push("page navigation or loading failed"); }
  };
  const walk = async (page, entry, label, selector, activate) => {
    try {
      const result = await keyboardStep(page, { selector, activate });
      entry.steps.push(`${label}: ${result.ok ? "PASS" : `FAIL (${result.reason})`}`);
      if (!result.ok) entry.fails.push(`${label}: ${result.reason}`);
      return result.ok;
    } catch { entry.fails.push(`${label}: keyboard step could not run`); return false; }
  };
  const authenticate = async (context, audience, role) => {
    if (!passwords[audience]) { role.signIn = { ok: false, status: null, message: `${ACCOUNTS[audience].secret} secret is missing` }; return; }
    try {
      const response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[audience].email, password: passwords[audience] }, maxRedirects: 0, timeout: TIMEOUT });
      const status = response.status();
      role.signIn = { ok: false, status, message: signInMessage(status) };
      if (status !== 200) return;
      const me = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { maxRedirects: 0, timeout: TIMEOUT });
      if (me.status() !== 200 || identityProblem(audience, trpcJson(await me.json())?.email)) { role.signIn.message = "signed-in identity did not match the demo role"; return; }
      role.signIn = { ok: true, status };
    } catch { role.signIn = { ok: false, status: null, message: "demo sign-in or identity check failed" }; }
  };
  const seekerJourney = async (page, role, width) => {
    const entry = entryOf("/explore", width);
    role.routes.push(entry);
    await navigate(page, "/explore", entry);
    try {
      await page.locator(SEARCH).waitFor({ state: "visible", timeout: TIMEOUT });
      if (!await walk(page, entry, "Reach company search", SEARCH)) return;
      const companyResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/search", { timeout: TIMEOUT });
      await page.keyboard.type("Wipro");
      await companyResponse;
      const companyCommit = 'button[data-g-primary="true"]';
      await page.locator(`${companyCommit}:not([aria-disabled="true"])`).waitFor({ state: "visible", timeout: TIMEOUT });
      if (!await walk(page, entry, "Choose Wipro", companyCommit, "Enter")) return;
      await page.locator(COMPOSER).waitFor({ state: "visible", timeout: TIMEOUT });
      if (locationOf(page)?.searchParams.get("company") !== "wipro") { entry.fails.push("search did not open the reviewed company composer"); return; }
      const send = `${COMPOSER} button[data-g-primary="true"]`;
      if (!await page.getByRole("button", { name: "Send referral request", exact: true }).isVisible()) { entry.fails.push("signed-in composer did not offer Send referral request"); return; }
      // The composer slides in over 200 ms: tabbing during the slide measured focus on a sheet still off-screen.
      entry.steps.push(`Composer finished opening: ${await settleAnimations(page.locator(COMPOSER)) ? "yes" : "no (still animating after 3 s)"}`);
      await walk(page, entry, "Reach Send referral request without sending", send);
    } catch { entry.fails.push("company search to referral composer journey could not complete"); }
    finally { await scan(page, role, entry, "/explore", "composer"); }
  };
  const referrerJourney = async (page, context, role, width) => {
    const entry = entryOf("/inbox", width);
    role.routes.push(entry);
    await navigate(page, "/inbox", entry);
    let expectedPath = "/inbox";
    try {
      const response = await context.request.get(`${ORIGIN}/api/company-referrals/inbox?scope=new`, { maxRedirects: 0, timeout: TIMEOUT });
      const body = response.status() === 200 ? await response.json() : null;
      if (!Array.isArray(body?.requests)) { entry.fails.push("demo request list could not be verified"); return; }
      const request = body.requests.find(row => row.status === "pending" && Number.isSafeInteger(row.id) && row.id > 0);
      const links = '[data-skipwait-screen="inbox"] a[href^="/conversation/"]';
      const href = request ? `/conversation/${request.id}?from=inbox` : await page.locator(links).first().getAttribute("href", { timeout: 5_000 }).catch(() => null);
      if (!href || !/^\/conversation\/[1-9]\d*(?:\?from=inbox)?$/.test(href)) { entry.fails.push("no existing demo request is available for request-view and decision proof"); return; }
      if (!await walk(page, entry, "Open an existing inbox request", `a[href="${href}"]`, "Enter")) return;
      expectedPath = new URL(href, ORIGIN).pathname;
      await page.waitForURL(url => url.origin === ORIGIN && url.pathname === expectedPath, { timeout: TIMEOUT });
      await page.locator('[data-testid="goal-referrer-conversation"] h1').waitFor({ state: "visible", timeout: TIMEOUT });
      entry.route = expectedPath;
      const accept = '[data-testid="goal-referrer-conversation"] button[data-g-primary="true"]';
      if (!await page.getByRole("button", { name: "Accept & connect", exact: true }).isVisible()) { entry.fails.push("no existing pending demo request is available to verify decision controls"); return; }
      await walk(page, entry, "Reach Accept without deciding", accept);
      await walk(page, entry, "Reach Pass without deciding", 'button[aria-haspopup="dialog"]');
    } catch { entry.fails.push("existing request view or decision controls could not be checked"); }
    finally { await scan(page, role, entry, expectedPath, "request"); }
  };

  try {
    browser = await launch();
    for (const [index, audience] of ["public", "seeker", "referrer"].entries()) {
      const role = summary.roles[index];
      let context;
      try {
        context = await browser.newContext({ serviceWorkers: "block" });
        await installReadOnlyGuard(context);
        if (audience === "referrer") for (const viewport of VIEWPORTS) {
          const page = await context.newPage();
          const entry = entryOf("/sign-in", viewport.width);
          role.routes.push(entry);
          try {
            await page.setViewportSize(viewport);
            await navigate(page, "/sign-in", entry);
            if (await walk(page, entry, "Select work-email sign-in without sending a code", '[role="group"][aria-label="I am here to"] > button:nth-child(2)', "Space")) {
              await page.locator('[data-testid="referrer-work-email-otp"]').waitFor({ state: "visible", timeout: TIMEOUT });
            }
          } catch { entry.fails.push("work-email sign-in screen could not be reached"); }
          finally { await scan(page, role, entry, "/sign-in", "referrer-intent"); await page.close(); }
        }
        if (audience !== "public") { await authenticate(context, audience, role); if (!role.signIn.ok) continue; }
        for (const viewport of VIEWPORTS) {
          const page = await context.newPage();
          try {
            await page.setViewportSize(viewport);
            for (const route of audience === "public" ? PUBLIC : SIGNED_IN[audience]) {
              const entry = entryOf(route, viewport.width);
              role.routes.push(entry);
              await navigate(page, route, entry);
              await scan(page, role, entry, route);
            }
            if (audience === "seeker") await seekerJourney(page, role, viewport.width);
            if (audience === "referrer") await referrerJourney(page, context, role, viewport.width);
          } finally { await page.close(); }
        }
      } catch {
        const entry = entryOf("/run", 0);
        entry.fails.push(`${audience} scan setup or execution failed`);
        role.routes.push(entry);
      } finally { await context?.close().catch(() => {}); }
    }
  } catch {
    const entry = entryOf("/run", 0);
    entry.fails.push("browser launch or accessibility execution failed");
    summary.roles[0].routes.push(entry);
  } finally { await browser?.close().catch(() => {}); }

  const after = await releaseOf(fetchText);
  if (!summary.release.api || !summary.release.web || after.api !== summary.release.api || after.web !== summary.release.web) {
    const entry = entryOf("/release", 0);
    entry.fails.push("exact web/API releases were not ready and unchanged throughout the run");
    summary.roles[0].routes.push(entry);
  }
  for (const role of summary.roles) {
    if (!role.signIn.ok) continue;
    const audience = role.role.slice("a11y-".length);
    for (const viewport of VIEWPORTS) for (const route of audience === "public" ? PUBLIC : SIGNED_IN[audience]) {
      if (!role.routes.some(entry => entry.route === route && entry.width === viewport.width)) {
        const entry = entryOf(route, viewport.width);
        entry.fails.push("required screen was not scanned");
        role.routes.push(entry);
      }
    }
  }
  await makeDir(root, { recursive: true });
  await write(path.join(root, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  log(`accessibility QA: ${exitCodeOf(summary) ? "FAIL (see route/width evidence)" : "PASS"}`);
  return { code: exitCodeOf(summary), summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { code } = await runA11y({
      passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" },
      launch: async () => (await import("playwright")).chromium.launch(),
      fetchText: async url => {
        const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
        if (response.status !== 200) throw new Error("canonical release probe failed");
        return response.text();
      },
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
      log: console.log,
    });
    process.exitCode = code;
  } catch { console.error("accessibility QA could not persist complete evidence"); process.exitCode = 1; }
}
