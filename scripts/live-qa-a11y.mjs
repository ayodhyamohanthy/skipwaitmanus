#!/usr/bin/env node
// D-438: canonical-site accessibility evidence, never a send, decision, payment or administrator action.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNTS, ORIGIN, VIEWPORTS, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import {
  EXPLORE_SEARCH_INPUT, SANDBOX_COMPANY, createdRequest, directoryCompany, freeWallet, identityProblem, ledgerEntries, ledgerFor,
  moneyProblems, seekerRequests, transitionProblems, trpcJson, uploadedAttachment,
} from "./liveQaJourneyContracts.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { WCAG_TAGS, keyboardStep, primaryNameProblems, remeasureBottomBarTargets, settleAnimations, settleScroll, summarizeScan } from "./liveQaA11y.mjs";

const TIMEOUT = 30_000;
export const PUBLIC = ["/", "/explore", "/explore/wipro", "/jobs", "/sign-in", "/pricing", "/help"];
export const SIGNED_IN = { seeker: ["/requests", "/ask", "/work", "/onboarding", "/share", "/warm-paths", "/thread", "/premium", "/developer-console", "/start", "/suggest-company", "/forgot-password", "/reset-password"], referrer: ["/referrer-home", "/inbox", "/queue"] };
export const SEARCH = `${EXPLORE_SEARCH_INPUT}[role="combobox"]`;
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

/** The note that marks this check's own demo request, so a later run can sweep one a crashed run left behind. */
/**
 * The keyboard target that opens this run's demo request in the referrer inbox. The inbox links a fresh request from
 * both its next-step block and its list row, so the selector picks the first in reading order; an exact href keeps it
 * from ever reaching another person's request.
 */
export function demoRequestLinkSelector(requestId) {
  if (!Number.isSafeInteger(requestId) || requestId < 1) throw new Error("a11y demo request: invalid request id");
  return `a[href="/conversation/${requestId}?from=inbox"] >> nth=0`;
}

export const A11Y_DEMO_NOTE = "QA demo request: opens the referrer request view for the accessibility check, withdrawn by this run.";
/** The request view opens a fresh demo request each run; one label keeps its findings on one issue (D-409). */
const DEMO_CONVERSATION = "/conversation/:demo-request";
const DEMO_READS = /^\/api\/(?:credits\/(?:summary|ledger)|companies\/[-a-z0-9]+|company-referrals\/mine)$/;
const DEMO_WRITES = /^\/api\/(?:documents|company-referrals(?:\/[1-9]\d*\/withdraw)?)$/;
const isDemoRow = row => row.pitch === A11Y_DEMO_NOTE && row.companyDomain === SANDBOX_COMPANY.domain;

/**
 * QA-a11y-precision (#1950): one pending demo request for the referrer checks, made the way the journeys run makes
 * its sandbox requests (scripts/live-qa-journeys.mjs): the demo seeker's free-only wallet, the validated sandbox
 * company, a demo resume and an idempotency key, so a lost reply replays the same request instead of a second one.
 * Nothing is uploaded or sent unless the free-only wallet and the company check pass. The free bucket may be 0
 * while other pending sandbox requests hold the allowance: the server tops up the sandbox seeker's free bucket at
 * creation (D-393/D-458), so the wallet must be free-only, not currently holding a credit. api: { get, post } -> { status, body }.
 */
export async function createA11yDemoRequest(api, { key } = {}) {
  const result = { id: null, problems: [] };
  const fail = text => { result.problems.push(text); return result; };
  if (typeof key !== "string" || !/^[\x21-\x7E]{16,64}$/.test(key)) return fail("the demo request needs a valid idempotency key; nothing was sent");
  try {
    const wallet = await api.get("/api/credits/summary");
    const before = wallet.status === 200 ? freeWallet(wallet.body) : null;
    if (!before) return fail("the demo request needs the demo seeker's free-only wallet; nothing was sent or bought");
    const directory = await api.get(`/api/companies/${SANDBOX_COMPANY.slug}`);
    if (directory.status !== 200 || !directoryCompany(directory.body)) return fail("the validated sandbox company is required; nothing was sent");
    const upload = await api.post("/api/documents", RESUME);
    const attachmentId = uploadedAttachment(upload);
    if (attachmentId === null) return fail(`the demo resume upload answered ${upload.status}; no request was sent`);
    const body = { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachmentId], candidateMessage: A11Y_DEMO_NOTE };
    let reply = null;
    for (let attempt = 0; attempt < 2 && (reply === null || reply.status >= 500); attempt++) {
      try { reply = await api.post("/api/company-referrals", body, { "Idempotency-Key": key }); } catch { /* a lost reply is replayed with the same key */ }
    }
    const created = reply ? createdRequest(reply) : null;
    if (!created) return fail(`the demo request was not confirmed (${reply ? `HTTP ${reply.status}` : "no answer"}); cleanup sweeps any it made`);
    result.id = created.requestId;
  } catch { return fail("the demo request could not be made; cleanup sweeps any it made"); }
  return result;
}

/**
 * Withdraws every pending request carrying this check's note, never another request of the demo seeker's, then lists
 * them again to prove none is left. A lost withdraw reply is confirmed from the list before anything is repeated. With
 * proveLedgerFor, that request's spend and refund legs are proven like the journeys run (one cycle debit, one refund).
 */
export async function withdrawA11yDemoRequests(api, { proveLedgerFor = null } = {}) {
  const result = { withdrawn: [], remaining: [], ledger: [], problems: [] };
  const list = async () => {
    try { const reply = await api.get("/api/company-referrals/mine"); return reply.status === 200 ? seekerRequests(reply.body) : null; } catch { return null; }
  };
  const withdraw = async id => { try { return await api.post(`/api/company-referrals/${id}/withdraw`); } catch { return null; } };
  const open = (await list())?.filter(row => isDemoRow(row) && row.status === "pending").map(row => row.id);
  if (!open) {
    result.problems.push("the demo seeker's requests could not be listed; demo request cleanup is unverified");
    if (Number.isSafeInteger(proveLedgerFor)) result.remaining.push(proveLedgerFor);
    return result;
  }
  for (const id of open) {
    let reply = await withdraw(id);
    if (reply === null) {
      const status = (await list())?.find(row => row.id === id)?.status;
      if (status === "withdrawn") { result.withdrawn.push(id); continue; }
      if (status === "pending") reply = await withdraw(id);
    }
    if (reply && transitionProblems(reply, "withdrawn").length === 0) result.withdrawn.push(id);
    else result.problems.push(`demo request ${id} could not be withdrawn (${reply ? `HTTP ${reply.status}` : "no answer"})`);
  }
  const after = await list();
  if (!after) {
    result.remaining = open.filter(id => !result.withdrawn.includes(id));
    result.problems.push("the demo seeker's requests could not be listed again; demo request cleanup is unverified");
    return result;
  }
  result.remaining = after.filter(row => isDemoRow(row) && row.status === "pending").map(row => row.id);
  if (result.remaining.length) result.problems.push(`demo request ${result.remaining.join(", ")} remains open; no other request was touched`);
  if (Number.isSafeInteger(proveLedgerFor) && proveLedgerFor > 0) {
    const status = after.find(row => row.id === proveLedgerFor)?.status;
    if (status !== "withdrawn" && status !== "pending") result.problems.push(`demo request ${proveLedgerFor} is ${status ?? "missing from the demo seeker's list"}, not withdrawn`);
    try {
      const reply = await api.get("/api/credits/ledger?role=job_seeker&limit=50");
      const entries = reply.status === 200 ? ledgerEntries(reply.body) : null;
      const problems = entries ? moneyProblems({ requestId: proveLedgerFor, entries, expect: { spend: true, refund: true } }) : ["the credit ledger is missing or malformed"];
      result.problems.push(...problems);
      const legs = ledgerFor(entries ?? [], proveLedgerFor);
      result.ledger = [...legs.spend, ...legs.refund].map(row => ({ id: row.id, kind: row.kind, credits: row.credits, bucket: row.bucket, reference: row.reference }));
    } catch { result.problems.push(`the ledger for demo request ${proveLedgerFor} could not be read`); }
  }
  return result;
}

/** The demo seeker's API for that one request: a fixed allow-list, and the identity re-verified before every write. */
function demoSeekerApi(context) {
  const call = async (method, target, data, headers) => {
    const url = new URL(target, ORIGIN);
    if (url.origin !== ORIGIN || !(method === "GET" ? DEMO_READS : DEMO_WRITES).test(url.pathname)) throw new Error("outside the demo request allow-list");
    const options = { failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT, ...(data === undefined ? {} : { data }), ...(headers ? { headers } : {}) };
    const response = await context.request[method === "GET" ? "get" : "post"](url.href, options);
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  return {
    get: target => call("GET", target),
    post: async (target, data, headers) => {
      const me = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { maxRedirects: 0, timeout: TIMEOUT });
      if (me.status() !== 200 || identityProblem("seeker", trpcJson(await me.json().catch(() => null))?.email)) throw new Error("demo seeker identity changed; nothing was sent");
      return call("POST", target, data, headers);
    },
  };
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
  if (summary.inconclusive) return `${[...lines, "Inconclusive: the live release changed during the run; no route results were recorded and no bugs filed."].join("\n")}\n`;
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
  const demo = summary.demoRequest;
  if (demo) {
    const ids = list => list.join(", ") || "none";
    lines.push("### Demo request for the referrer checks", "", `- Request: ${demo.id ?? "not made"}; ledger keys: ${ids(demo.ledgerKeys)}; withdrawn: ${ids(demo.withdrawn)}; swept from an earlier run: ${ids(demo.swept)}; left open: ${ids(demo.remaining)}`, "");
  }
  return `${lines.join("\n")}\n`;
}

/** LIVE QA #3139: a deploy can land while the accessibility scan is in flight; retry on one stable release; D-848: a release that changes through every attempt is inconclusive and files no bugs. */
export const A11Y_RELEASE_ATTEMPTS = 3;
export const RELEASE_UNSTABLE = "exact web/API releases were not ready and unchanged throughout the run";
export function releaseStable(start, after) {
  return Boolean(start?.api && start?.web && after?.api === start.api && after?.web === start.web);
}
/** Retry only when the release changed, the attempt cleaned up and attempts remain; never stack an unclean teardown. */
export function shouldRetryA11y({ start, after, cleanup, attempt } = {}) {
  if (!start?.api || !start?.web || releaseStable(start, after)) return false;
  if (cleanup !== true) return false;
  return Number.isSafeInteger(attempt) && attempt < A11Y_RELEASE_ATTEMPTS;
}
export function a11yCleanupProved(summary) {
  return !(summary?.roles ?? []).some(role => (role.routes ?? []).some(entry => entry.route === "/demo-request" && (entry.fails?.length ?? 0) > 0));
}

/** Inject only I/O for fixture proof; production origin, accounts and allowed operations are fixed. */
async function measureA11y({ passwords = {}, launch, fetchText, AxeBuilder, mkdir: makeDir = mkdir, writeFile: write = writeFile, outDir = "live-qa", now = Date.now(), release } = {}) {
  const summary = { origin: ORIGIN, mode: "a11y", release, roles: [roleOf("public"), roleOf("seeker"), roleOf("referrer")], demoRequest: null };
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
      // Issue #5455: a keyboard walk can end mid smooth-scroll (`html { scroll-behavior: smooth }`); axe reads a
      // settled layout, never a control still sliding under the sticky header.
      await settleScroll(page);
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
  // QA-a11y-precision (#1950): the referrer checks open this run's own demo request, never anyone else's, and the
  // demo seeker withdraws it after them. A crashed run's leftover is swept first; every failure is filed. The seeker's
  // verified session is reused in memory, so the run still signs each demo account in once.
  const demo = { id: null, swept: [], withdrawn: [], remaining: [], ledger: [], problems: [] };
  let seekerSession = null, demoContext = null, demoApi = null;
  const makeDemoRequest = async () => {
    try {
      if (!seekerSession) { demo.problems.push(`the demo seeker was not signed in (${summary.roles[1].signIn.message ?? "no session"}), so no demo request was made`); return; }
      demoContext = await browser.newContext({ serviceWorkers: "block", storageState: seekerSession });
      await installReadOnlyGuard(demoContext);
      const me = await demoContext.request.get(`${ORIGIN}/api/trpc/auth.me`, { maxRedirects: 0, timeout: TIMEOUT });
      if (me.status() !== 200 || identityProblem("seeker", trpcJson(await me.json().catch(() => null))?.email)) { demo.problems.push("the demo seeker's session could not be verified, so no demo request was made"); return; }
      demoApi = demoSeekerApi(demoContext);
      const swept = await withdrawA11yDemoRequests(demoApi);
      demo.swept = swept.withdrawn;
      demo.problems.push(...swept.problems);
      const created = await createA11yDemoRequest(demoApi, { key: `qa-a11y-${now}-${Math.random().toString(36).slice(2, 10)}` });
      demo.id = created.id;
      demo.problems.push(...created.problems);
    } catch { demo.problems.push("the demo request setup could not complete"); }
  };
  const withdrawDemoRequest = async role => {
    try {
      if (demoApi) {
        const cleanup = await withdrawA11yDemoRequests(demoApi, { proveLedgerFor: demo.id });
        Object.assign(demo, { withdrawn: cleanup.withdrawn, remaining: cleanup.remaining, ledger: cleanup.ledger });
        demo.problems.push(...cleanup.problems);
      }
    } catch { demo.problems.push("the demo request cleanup could not complete; the next run sweeps it"); }
    finally { await demoContext?.close().catch(() => {}); }
    summary.demoRequest = { id: demo.id, ledgerKeys: demo.ledger.map(row => row.reference?.id ?? "unkeyed"), ledger: demo.ledger, swept: demo.swept, withdrawn: demo.withdrawn, remaining: demo.remaining };
    if (demo.problems.length) {
      const entry = entryOf("/demo-request", 0);
      entry.fails.push(...new Set(demo.problems));
      role.routes.push(entry);
    }
  };
  const referrerJourney = async (page, context, role, width) => {
    const entry = entryOf("/inbox", width);
    role.routes.push(entry);
    await navigate(page, "/inbox", entry);
    let expectedPath = "/inbox";
    try {
      if (!demo.id) { entry.fails.push("this run's demo request was not made, so the request view and decision controls were not checked (see /demo-request)"); return; }
      const response = await context.request.get(`${ORIGIN}/api/company-referrals/inbox?scope=new`, { maxRedirects: 0, timeout: TIMEOUT });
      const body = response.status() === 200 ? await response.json() : null;
      if (!Array.isArray(body?.requests)) { entry.fails.push("demo request list could not be verified"); return; }
      if (!body.requests.some(row => row.id === demo.id && row.status === "pending")) { entry.fails.push("this run's demo request did not reach the demo referrer's inbox"); return; }
      const href = `/conversation/${demo.id}?from=inbox`;
      // The inbox links a fresh request twice: "Review the request" in the next-step block and its row in the list.
      // Both open the same conversation; the first in reading order is the one a keyboard user reaches first.
      if (!await walk(page, entry, "Open this run's demo request", demoRequestLinkSelector(demo.id), "Enter")) return;
      expectedPath = `/conversation/${demo.id}`;
      await page.waitForURL(url => url.origin === ORIGIN && url.pathname === expectedPath, { timeout: TIMEOUT });
      await page.locator('[data-testid="goal-referrer-conversation"] h1').waitFor({ state: "visible", timeout: TIMEOUT });
      entry.route = DEMO_CONVERSATION;
      const accept = '[data-testid="goal-referrer-conversation"] button[data-g-primary="true"]';
      if (!await page.getByRole("button", { name: "Accept & connect", exact: true }).isVisible()) { entry.fails.push("the pending demo request did not offer its decision controls"); return; }
      await walk(page, entry, "Reach Accept without deciding", accept);
      await walk(page, entry, "Reach Pass without deciding", 'button[aria-haspopup="dialog"]');
    } catch { entry.fails.push("the demo request view or decision controls could not be checked"); }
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
            if (!await walk(page, entry, "Choose Give a referral", '[role="group"][aria-label="I am here to"] > button:nth-child(2)', "Space")) continue;
            const keepsDestination = url => url.origin === ORIGIN && url.searchParams.get("returnTo") === "/referrer-setup";
            await page.waitForURL(url => keepsDestination(url) && url.pathname === "/refer", { timeout: TIMEOUT });
            // #7480: /refer prerenders the policy before it handles keys. ReferDoor applies SEO on mount.
            const policy = '[data-testid="refer-policy"]';
            await page.locator(`html[data-skipwait-seo-build] ${policy}`).waitFor({ state: "visible", timeout: TIMEOUT });
            if (!await walk(page, entry, "Answer Yes to the employer policy question", `${policy} button:text-is("Yes")`, "Space")) continue;
            // The link is also present before any answer, so prove the choice took effect first.
            await page.locator(`${policy}[data-answer="yes"]`).waitFor({ state: "visible", timeout: TIMEOUT });
            if (!await walk(page, entry, "Open work-email sign-in without sending a code", 'a[data-testid="refer-commit"]', "Enter")) continue;
            await page.waitForURL(url => keepsDestination(url) && url.pathname === "/sign-in" && url.searchParams.get("intent") === "referrer", { timeout: TIMEOUT });
            await page.locator('[data-testid="referrer-work-email-otp"] input[type="email"]').waitFor({ state: "visible", timeout: TIMEOUT });
          } catch { entry.fails.push("work-email sign-in screen could not be reached"); }
          finally { await scan(page, role, entry, "/sign-in", "referrer-intent"); await page.close(); }
        }
        if (audience !== "public") { await authenticate(context, audience, role); if (!role.signIn.ok) continue; }
        if (audience === "referrer") await makeDemoRequest();
        try {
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
        } finally {
          // Read after the seeker's own checks, so a cookie the site refreshed meanwhile is the one reused.
          if (audience === "seeker") seekerSession = await context.storageState().catch(() => null);
          if (audience === "referrer") await withdrawDemoRequest(role);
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
  return summary;
}

/** Inject only I/O for fixture proof; production origin, accounts and allowed operations are fixed. */
export async function runA11y({ passwords = {}, launch, fetchText, AxeBuilder, mkdir: makeDir = mkdir, writeFile: write = writeFile, appendSummary = async () => {}, setOutput = async () => {}, log = () => {}, outDir = "live-qa", now = Date.now() } = {}) {
  const redact = redactor(Object.values(passwords));
  const root = path.join(outDir, "a11y");
  let summary;
  for (let attempt = 1; attempt <= A11Y_RELEASE_ATTEMPTS; attempt += 1) {
    const release = await releaseOf(fetchText);
    summary = await measureA11y({ passwords, launch, fetchText, AxeBuilder, mkdir: makeDir, writeFile: write, outDir, now, release });
    if (!release.api || !release.web) {
      const entry = entryOf("/release", 0);
      entry.fails.push(RELEASE_UNSTABLE);
      summary.roles[0].routes.push(entry);
      break;
    }
    const after = await releaseOf(fetchText);
    if (releaseStable(release, after)) break;
    const cleanupProved = a11yCleanupProved(summary);
    if (!shouldRetryA11y({ start: release, after, cleanup: cleanupProved, attempt })) {
      if (cleanupProved && attempt >= A11Y_RELEASE_ATTEMPTS) {
        // D-848: a release that changed during every attempt is inconclusive; record it and file no bugs.
        summary = { ...summary, roles: [], inconclusive: true };
        break;
      }
      const entry = entryOf("/release", 0);
      entry.fails.push(RELEASE_UNSTABLE);
      summary.roles[0].routes.push(entry);
      break;
    }
  }
  await makeDir(root, { recursive: true });
  await write(path.join(root, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(markdownOf(summary)));
  if (!summary.inconclusive && summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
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
