#!/usr/bin/env node
// QA-referrer-journey-live (D-462 proof gaps G1-G6, D-467): the demo referrer's journey driven through the UI on
// https://skipwait.me. The run makes two sandbox requests of its own, accepts one and steps back from it, passes the
// other with a reason, pauses and resumes referral requests and the own link, copies the link and opens it signed out,
// and measures /referrer-home and /inbox on slow 4G. Mark as referred stops at its confirmation step (see
// docs/plans/JOURNEY-referrer-fixes.md). Every request it made is withdrawn by the demo seeker before it ends.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNTS, ORIGIN, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import {
  SANDBOX_COMPANY, createdRequest, directoryCompany, freeWallet, identityProblem, seekerRequests, transitionProblems,
  trpcJson, uploadedAttachment,
} from "./liveQaJourneyContracts.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { installReadOnlyGuard } from "./live-qa-a11y.mjs";
import { PHONE, evaluateBudget, throttleSlow4G } from "./liveQaNetwork.mjs";
import { REFERRAL_PACKET_ENABLED } from "../shared/referralPacket.ts";
import { checkReferralPacket } from "./liveQaReferralPacket.mjs";
import {
  JOURNEY_NOTE, JOURNEY_WIDTHS, OFFLINE_SCREENS, OFFLINE_WIDTHS, PASS_REASON_LABEL, captureName, exitCodeOf,
  isAllowedReferrerWrite, journeyCleanup, markdownOf, ownLinkPrivacyProblems, ownQueueIds, referrerOfflineProblems,
  requestLinkSelector, stepOf,
} from "./liveQaReferrerJourney.mjs";

const TIMEOUT = 30_000;
const [NARROW, PHONE_WIDTH, DESKTOP] = JOURNEY_WIDTHS;
const CONVERSATION = "/conversation/:journey-request";
const SEEKER_READS = /^\/api\/(?:credits\/summary|companies\/wipro|company-referrals\/mine|trpc\/auth\.me)$/;
const SEEKER_WRITES = /^\/api\/(?:documents|company-referrals(?:\/[1-9]\d*\/withdraw)?)$/;
const REFERRER_READS = /^\/api\/(?:company-referrals\/inbox|referrer-fast-track\/me|referrer-preferences|trpc\/auth\.me)$/;
const SLOW = [["/referrer-home", "slow-referrer-home"], ["/inbox", "slow-inbox"]];

/** A request API for one demo account: a fixed allow-list, and the identity re-verified before every write. */
function accountApi(context, audience, reads, allowWrite) {
  const call = async (method, target, data, headers) => {
    const url = new URL(target, ORIGIN);
    if (url.origin !== ORIGIN || !(method === "GET" ? reads.test(url.pathname) : allowWrite(method, url.pathname))) throw new Error("outside the allow-list");
    const options = { method, failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT, ...(data === undefined ? {} : { data }), ...(headers ? { headers } : {}) };
    const response = await context.request.fetch(url.href, options);
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  const me = async () => trpcJson((await call("GET", "/api/trpc/auth.me")).body);
  const write = async (method, target, data, headers) => {
    if (identityProblem(audience, (await me())?.email)) throw new Error("demo identity changed; nothing was sent");
    return call(method, target, data, headers);
  };
  return { get: target => call("GET", target), me, post: (target, data, headers) => write("POST", target, data, headers), put: (target, data) => write("PUT", target, data) };
}

/** Page traffic: reads anywhere public, the journey's own writes on the canonical site, nothing else. */
async function installReferrerGuard(context, blocked, offlineState = { active: false, writes: 0 }) {
  await context.route("**/*", async route => {
    const request = route.request();
    let allowed = false;
    try {
      const url = new URL(request.url());
      const pathname = decodeURIComponent(url.pathname);
      const method = request.method();
      // QA-referrer-journey-offline (D-462 (c)): every same-origin non-read attempted while the offline step is active
      // is counted, so the offline proof can fail a write straight away instead of trusting the screen.
      if (offlineState.active && url.origin === ORIGIN && !["GET", "HEAD", "OPTIONS"].includes(method)) offlineState.writes += 1;
      const safe = ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        && !/(?:^|\/)admin(?:\/|$)/i.test(pathname) && (!request.isNavigationRequest() || url.origin === ORIGIN);
      allowed = safe && (["GET", "HEAD", "OPTIONS"].includes(method) || (url.origin === ORIGIN && isAllowedReferrerWrite(method, pathname)));
      if (!allowed && url.origin === ORIGIN) blocked.add(`${method} ${pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`);
    } catch { /* malformed requests are refused */ }
    await (allowed ? route.continue() : route.abort());
  });
}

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

const shown = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT }).then(() => true, () => false);
const gone = locator => locator.waitFor({ state: "hidden", timeout: TIMEOUT }).then(() => true, () => false);
const isDisabled = async locator => (await locator.getAttribute("aria-disabled").catch(() => null)) === "true" || await locator.isDisabled().catch(() => false);

/** The demo seeker's request for this run: free allowance, the validated sandbox company, a demo resume, a replay-safe key. */
export async function createJourneyRequest(api, key) {
  const wallet = await api.get("/api/credits/summary");
  const before = wallet.status === 200 ? freeWallet(wallet.body) : null;
  // BUG-5233/BUG-5230 (D-393/D-458): the free-only wallet shape is required, not a currently available credit. Pending
  // sandbox requests hold the allowance, so the free bucket may read 0; the server tops it up inside the sandbox
  // create's transaction. Only a wallet that is not free-only (purchased or promo credits) refuses before sending.
  if (!before) throw new Error("the demo seeker's free-only wallet is required; nothing was sent or bought");
  const directory = await api.get(`/api/companies/${SANDBOX_COMPANY.slug}`);
  if (directory.status !== 200 || !directoryCompany(directory.body)) throw new Error("the validated sandbox company is required; nothing was sent");
  const attachmentId = uploadedAttachment(await api.post("/api/documents", RESUME));
  if (attachmentId === null) throw new Error("the demo resume upload failed; no request was sent");
  const body = { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachmentId], candidateMessage: JOURNEY_NOTE };
  let reply = null;
  for (let attempt = 0; attempt < 2 && (reply === null || reply.status >= 500); attempt++) {
    try { reply = await api.post("/api/company-referrals", body, { "Idempotency-Key": key }); } catch { /* a lost reply is replayed with the same key */ }
  }
  const created = reply ? createdRequest(reply) : null;
  if (!created) throw new Error(`the request was not confirmed (${reply ? `HTTP ${reply.status}` : "no answer"}); cleanup sweeps any it made`);
  return created.requestId;
}

/** Inject I/O and the expected packet flag for fixture proof; CLI uses the real source switch. */
export async function runReferrerJourney({ passwords = {}, launch, fetchText, mkdir: makeDir = mkdir, writeFile: write = writeFile, appendSummary = async () => {}, setOutput = async () => {}, log = () => {}, outDir = "live-qa", now = Date.now(), packetEnabled = REFERRAL_PACKET_ENABLED } = {}) {
  const summary = {
    origin: ORIGIN, mode: "referrer-journey", release: await releaseOf(fetchText), packetExpectedEnabled: packetEnabled,
    roles: [{ role: "referrer-journey", signIn: { ok: false, status: null, message: "demo accounts were not signed in" }, routes: [] }],
    requests: { made: [], steppedBack: [], passed: [], withdrawn: [], swept: [], remaining: [], referred: [] },
  };
  const role = summary.roles[0];
  const requests = summary.requests;
  const redact = redactor(Object.values(passwords));
  const root = path.join(outDir, "referrer-journey");
  const blocked = new Set();
  const offlineState = { active: false, writes: 0 };
  let browser, seekerContext, referrerContext, seeker, referrer;

  const fail = (route, step, width, text) => { const entry = stepOf(route, step, width); entry.fails.push(text); role.routes.push(entry); return entry; };
  /** Captures the current screen at all three widths (the action's own width carries its result), then restores it. */
  const shoot = async (page, step, route, { snapshot = false, fails = [], at = null, check = null, notes = [] } = {}) => {
    const original = page.viewportSize();
    for (const viewport of JOURNEY_WIDTHS) {
      const entry = stepOf(route, step, viewport.width);
      entry.notes.push(...notes);
      role.routes.push(entry);
      if (at === null || at === viewport.width) entry.fails.push(...fails);
      try {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(400);
        await makeDir(root, { recursive: true });
        const name = captureName(step, viewport.width);
        await page.screenshot({ path: path.join(root, name), fullPage: true });
        entry.captures.push(name);
        if (snapshot) {
          const yml = captureName(step, viewport.width, "yml");
          await write(path.join(root, yml), redact(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
          entry.snapshots.push(yml);
        }
        const alerts = (await page.locator('[role="alert"]:visible').allInnerTexts()).map(text => text.trim()).filter(Boolean);
        if (alerts.length) entry.fails.push(`an error showed: ${alerts[0].slice(0, 160)}`);
        if (check) entry.fails.push(...await check(page, viewport));
      } catch { entry.fails.push("capture or ARIA snapshot failed"); }
    }
    if (original) await page.setViewportSize(original).catch(() => {});
  };
  const authenticate = async (context, audience) => {
    if (!passwords[audience]) throw new Error(`${ACCOUNTS[audience].secret} secret is missing`);
    const response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[audience].email, password: passwords[audience] }, maxRedirects: 0, timeout: TIMEOUT });
    if (response.status() !== 200) throw new Error(`${audience}: ${signInMessage(response.status())}`);
    const me = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { maxRedirects: 0, timeout: TIMEOUT });
    const problem = me.status() === 200 ? identityProblem(audience, trpcJson(await me.json().catch(() => null))?.email) : "identity check failed";
    if (problem) throw new Error(`${audience}: signed-in identity did not match the demo account`);
  };
  const mine = async () => { const reply = await seeker.get("/api/company-referrals/mine"); return reply.status === 200 ? seekerRequests(reply.body) : null; };
  const statusOf = async id => (await mine())?.find(row => row.id === id)?.status ?? null;
  const inInbox = async id => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const reply = await referrer.get("/api/company-referrals/inbox?scope=new");
      if (reply.status === 200 && Array.isArray(reply.body?.requests) && reply.body.requests.some(row => row.id === id && row.status === "pending")) return true;
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    return false;
  };
  /** Steps back accepted leftovers and withdraws pending ones; never touches another request of the demo seeker's. */
  const sweep = async () => {
    const rows = await mine();
    if (!rows) throw new Error("the demo seeker's requests could not be listed; cleanup is unverified");
    const plan = journeyCleanup(rows);
    for (const id of plan.stepBack) {
      const reply = await referrer.post(`/api/company-referrals/${id}/step-back`);
      if (transitionProblems(reply, "steppedBack").length === 0) plan.withdraw.push(id);
    }
    const withdrawn = [];
    for (const id of plan.withdraw) {
      let reply = null;
      try { reply = await seeker.post(`/api/company-referrals/${id}/withdraw`); } catch { /* confirmed from the list below */ }
      if ((reply && transitionProblems(reply, "withdrawn").length === 0) || await statusOf(id) === "withdrawn") withdrawn.push(id);
    }
    const left = journeyCleanup(await mine() ?? rows);
    return { withdrawn, remaining: [...left.stepBack, ...left.withdraw], referred: left.referred };
  };
  /** Opens a run request from the inbox at desktop width by its exact link, never another person's. */
  const openRequest = async (page, id) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`${ORIGIN}/inbox`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const link = page.locator(requestLinkSelector(id));
    if (!await shown(link)) return false;
    await link.click();
    await page.waitForURL(url => url.origin === ORIGIN && url.pathname === `/conversation/${id}`, { timeout: TIMEOUT });
    const ready = await shown(page.locator('[data-testid="goal-referrer-conversation"] h1'));
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    return ready;
  };
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });

  const packetProof = stage => ({
    check: current => checkReferralPacket(current, { enabled: packetEnabled, stage }),
    notes: [packetEnabled ? "Referral packet source flag: on; accepted-access boundary checked."
      : "Referral packet source flag: off; DOM-absence baseline only, not enabled-state proof."],
  });
  const acceptJourney = async (page, id) => {
    if (!await openRequest(page, id)) { fail(CONVERSATION, "open", DESKTOP.width, "this run's request could not be opened from the inbox"); return; }
    const accept = button(page, "Accept & connect");
    await shoot(page, "open", CONVERSATION, { snapshot: true, at: DESKTOP.width, fails: await shown(accept) ? [] : ["the pending request did not offer Accept & connect"], ...packetProof("pending") });
    let fails = [];
    await accept.click();
    const group = page.getByRole("group", { name: "Accept this request" });
    const confirm = button(group, "Accept");
    // REFER-honest-vouch (D-511): the employer form's question opens unanswered, beside the official-process line.
    const vouch = group.getByRole("group", { name: "How do you know this person?" });
    if (!await shown(group)) fails.push("Accept & connect did not open its confirmation");
    else if (!await isDisabled(confirm)) fails.push("Accept was available before the official-process confirmation");
    else if (!await shown(vouch)) fails.push("the confirmation did not ask how the referrer knows this person");
    else if (await vouch.getByRole("radio", { checked: true }).count()) fails.push("an answer to how the referrer knows this person was preselected");
    await shoot(page, "accept-confirm", CONVERSATION, { snapshot: true, at: DESKTOP.width, fails });
    if (fails.length) return;
    await page.setViewportSize(PHONE_WIDTH);
    fails = [];
    await group.getByRole("checkbox").check();
    if (!await isDisabled(confirm)) { fail(CONVERSATION, "accept-confirm", PHONE_WIDTH.width, "Accept was available before the referrer answered how they know this person"); return; }
    await vouch.getByRole("radio", { name: "I know their work" }).check();
    await confirm.click();
    const markReferred = button(page, "Mark as referred");
    if (!await shown(markReferred)) fails.push("Accept did not move the request to Accepted");
    else if (await statusOf(id) !== "approved") fails.push("the demo seeker does not see the request as accepted");
    if (packetEnabled) await referrerContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
    await shoot(page, "accepted", CONVERSATION, { snapshot: true, at: PHONE_WIDTH.width, fails, ...packetProof("accepted") });
    if (fails.length) return;
    fails = [];
    await markReferred.click();
    const referred = page.getByRole("group", { name: "Mark as referred" });
    if (!await shown(referred) || !await shown(button(referred, "Confirm"))) fails.push("Mark as referred did not open its confirmation");
    // Proven up to the confirmation, never confirmed: a referred request cannot be withdrawn (packet, Mark referred).
    await shoot(page, "mark-referred-confirm", CONVERSATION, { snapshot: true, at: PHONE_WIDTH.width, fails });
    await button(referred, "Cancel").click().catch(() => {});
    await page.setViewportSize(NARROW);
    fails = [];
    await button(page, "I can’t refer this after all").click();
    const stepBack = page.getByRole("group", { name: "Step back from this referral" });
    if (!await shown(stepBack)) fails.push("I can’t refer this after all did not open its confirmation");
    await shoot(page, "step-back-confirm", CONVERSATION, { snapshot: true, at: NARROW.width, fails });
    if (fails.length) return;
    fails = [];
    await button(stepBack, "Step back").click();
    if (!await gone(markReferred)) fails.push("Step back did not release the accepted request");
    else if (await statusOf(id) === "approved") fails.push("the request is still accepted after Step back");
    else requests.steppedBack.push(id);
    await shoot(page, "stepped-back", CONVERSATION, { at: NARROW.width, fails, ...packetProof("ended") });
  };

  const passJourney = async (page, id) => {
    if (!await openRequest(page, id)) { fail(CONVERSATION, "pass-reasons", DESKTOP.width, "this run's second request could not be opened from the inbox"); return; }
    let fails = [];
    await button(page, "Pass privately").click();
    const reasons = page.locator('[data-testid="goal-pass-reasons"], [role="dialog"]').filter({ has: page.getByRole("radio", { name: PASS_REASON_LABEL }) }).first();
    if (!await shown(reasons)) fails.push("Pass privately did not offer its reasons");
    await shoot(page, "pass-reasons", CONVERSATION, { snapshot: true, at: DESKTOP.width, fails });
    if (fails.length) return;
    await page.setViewportSize(NARROW);
    fails = [];
    if (!await shown(reasons)) await button(page, "Pass privately").click();
    await reasons.getByRole("radio", { name: PASS_REASON_LABEL }).click();
    await button(reasons, "Pass").click();
    if (!await shown(page.getByRole("link", { name: "All requests" }))) fails.push("Pass did not close the request for the referrer");
    else if (!["declined", "pending"].includes(await statusOf(id))) fails.push("the demo seeker's request is in an unexpected state after the pass");
    else requests.passed.push(id);
    await shoot(page, "passed", CONVERSATION, { snapshot: true, at: NARROW.width, fails });
  };

  const pauseJourney = async page => {
    await page.setViewportSize(PHONE_WIDTH);
    await page.goto(`${ORIGIN}/referrer-home`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const pause = button(page, "Pause referral requests");
    let fails = [];
    if (!await shown(pause)) { fail("/referrer-home", "requests-paused", PHONE_WIDTH.width, "Pause referral requests was not offered"); return; }
    await pause.click();
    const paused = page.getByRole("status").filter({ hasText: "New referral requests are paused" });
    if (!await shown(paused)) fails.push("pausing did not show that new referral requests are paused");
    await shoot(page, "requests-paused", "/referrer-home", { snapshot: true, at: PHONE_WIDTH.width, fails });
    fails = [];
    await button(page, "Resume referral requests").click();
    if (!await gone(paused) || !await shown(pause)) fails.push("Resume referral requests did not turn requests back on");
    await shoot(page, "requests-resumed", "/referrer-home", { at: PHONE_WIDTH.width, fails });
  };

  const linkJourney = async (page, link) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`${ORIGIN}/referrer-home`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const pauseLink = button(page, "Pause link");
    if (!await shown(pauseLink)) {
      const stepUp = await page.getByText("Confirm your work email with a code to manage your referral link").isVisible().catch(() => false);
      fail("/referrer-home", "link-paused", DESKTOP.width, stepUp ? "the referral link panel asked for a work-email code" : "Pause link was not offered");
      return;
    }
    let fails = [];
    await pauseLink.click();
    await button(page, "Yes, pause it").click();
    const turnOn = button(page, "Turn your link back on");
    if (!await shown(page.getByText("Link paused", { exact: true })) || !await shown(turnOn)) fails.push("Pause link did not pause the link");
    await shoot(page, "link-paused", "/referrer-home", { snapshot: true, at: DESKTOP.width, fails });
    if (fails.length) return;
    fails = [];
    await turnOn.click();
    const copy = button(page, "Copy link");
    if (!await shown(copy) || !await shown(page.getByText("Link on", { exact: true }))) fails.push("Turn your link back on did not turn the link on");
    await shoot(page, "link-on", "/referrer-home", { at: DESKTOP.width, fails });
    if (fails.length) return;
    await page.setViewportSize(PHONE_WIDTH);
    fails = [];
    await copy.click();
    if (!await shown(page.getByRole("status").filter({ hasText: "Link copied." }))) fails.push("Copy link did not confirm the copy");
    else if (await page.evaluate(() => navigator.clipboard.readText()).catch(() => null) !== link.vanityUrl) fails.push("the copied link is not the referrer's own link");
    await shoot(page, "link-copied", "/referrer-home", { at: PHONE_WIDTH.width, fails });
  };

  /** The copied link opened signed out names the referrer by screen name only (G6). */
  const signedOutJourney = async (link, name) => {
    let target = null;
    try { target = new URL(link.vanityUrl); } catch { /* checked below */ }
    if (target?.origin !== ORIGIN || !target.pathname.startsWith("/refer/")) { fail("/refer/:company/:screen-name", "own-link-signed-out", DESKTOP.width, "the own link is not a canonical /refer/ link"); return; }
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      await installReadOnlyGuard(context);
      const page = await context.newPage();
      const status = (await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: TIMEOUT }))?.status() ?? null;
      await shown(page.locator("main").first());
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      const check = async current => {
        const fails = status === 200 ? [] : [`the signed-out link page answered ${status ?? "no answer"}`];
        if (new URL(current.url()).origin !== ORIGIN) fails.push("the signed-out link page left the canonical site");
        const text = await current.locator("body").innerText().catch(() => "");
        return [...fails, ...ownLinkPrivacyProblems({ text, screenName: link.screenName, email: ACCOUNTS.referrer.email, name })];
      };
      await shoot(page, "own-link-signed-out", "/refer/:company/:screen-name", { snapshot: true, check });
    } finally { await context.close().catch(() => {}); }
  };

  /** Slow-4G budget for the referrer's two daily screens, measured as the network mode does (NETWORK_BUDGET). */
  const slowJourney = async () => {
    // BUG-2178: a person signs in inside the app, and the app marks the device signed in (sw-signed-in, BUG-1989). The
    // API sign-in above skips the app, which left a device state no person reaches. Open the app once on a page that
    // loads no referrer data, so each screen below is measured as a first visit on a signed-in phone.
    const device = await referrerContext.newPage();
    let marks = null;
    try {
      await device.goto(`${ORIGIN}/explore`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      await device.waitForFunction(() => localStorage.getItem("sw-signed-in") === "1", null, { timeout: TIMEOUT, polling: 100 });
      marks = await device.evaluate(() => ({ homeHint: localStorage.getItem("sw-home-prefetch-ok") === "1" }));
    } catch { /* reported on each slow screen below */ }
    finally { await device.close().catch(() => {}); }
    for (const [route, step] of SLOW) {
      const entry = stepOf(route, "slow-4g", PHONE.width);
      role.routes.push(entry);
      if (!marks) entry.fails.push("the app did not mark the signed-in device (sw-signed-in) after sign-in");
      else entry.notes.push(`Device: signed in through the app; ${marks.homeHint ? "a referrer bundle loaded before" : "no referrer data loaded yet (first visit)"}`);
      const context = await browser.newContext({ viewport: PHONE, serviceWorkers: "block", storageState: await referrerContext.storageState() });
      try {
        await installReadOnlyGuard(context);
        const page = await context.newPage();
        await throttleSlow4G(await context.newCDPSession(page));
        await page.addInitScript(() => {
          window.__networkLcp = null;
          window.__networkCommit = null;
          new PerformanceObserver(list => { for (const item of list.getEntries()) window.__networkLcp = item.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
        });
        entry.status = (await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }))?.status() ?? null;
        if (entry.status !== 200) entry.fails.push(`document answered ${entry.status ?? "no answer"}`);
        try {
          await page.waitForFunction(() => [...document.querySelectorAll('[data-g-primary="true"]')].some(element => {
            const style = getComputedStyle(element), rect = element.getBoundingClientRect();
            const ready = rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
              && !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
            if (ready && window.__networkCommit === null) window.__networkCommit = performance.now();
            return ready;
          }), null, { timeout: TIMEOUT, polling: 50 });
        } catch { entry.fails.push("the primary action did not become usable"); }
        await page.waitForTimeout(1500);
        const measured = await page.evaluate(() => ({ lcpMs: window.__networkLcp === null ? null : Math.round(window.__networkLcp), commitMs: window.__networkCommit === null ? null : Math.round(window.__networkCommit) }));
        entry.notes.push(`Slow 4G: LCP ${measured.lcpMs ?? "not measured"} ms; primary action usable at ${measured.commitMs ?? "not measured"} ms`);
        entry.fails.push(...evaluateBudget(measured));
        await makeDir(root, { recursive: true });
        const name = captureName(step, PHONE.width);
        await page.screenshot({ path: path.join(root, name), fullPage: true });
        entry.captures.push(name);
      } catch { entry.fails.push("the slow-network measurement could not complete"); }
      finally { await context.close().catch(() => {}); }
    }
  };

  /** The referrer's waiting queue ids read through the API, or null when the read failed. */
  const inboxQueue = async () => {
    const reply = await referrer.get("/api/company-referrals/inbox?scope=new");
    if (reply.status !== 200 || !Array.isArray(reply.body?.requests)) return null;
    return reply.body.requests.map(row => row.id).filter(Number.isSafeInteger);
  };

  const OFFLINE_SCREEN_READY = { "/inbox": '[data-skipwait-screen="inbox"]', "/referrer-home": '[data-skipwait-screen="referrer-home"]' };
  const OFFLINE_COPY = /you[’']re offline/i;
  const OFFLINE_EMPTY_CLAIM = /no (?:active )?conversations(?: yet)?|no referral requests right now|your first referral request will appear here/i;

  /**
   * QA-referrer-journey-offline (D-462 (c), D-1292): the live signed-in offline/error step on the canonical referrer
   * screens at 390 and 1280. It writes nothing: it goes offline, triggers the screen's read through the app's own
   * router, asserts the honest offline/error state, reconnects and asserts the screen recovers to the referrer's real
   * queue or its honest empty state.
   */
  const offlineJourney = async (page, runIds) => {
    for (const { route, step } of OFFLINE_SCREENS) {
      for (const viewport of OFFLINE_WIDTHS) {
        const entry = stepOf(route, step, viewport.width);
        role.routes.push(entry);
        const other = route === "/inbox" ? "/referrer-home" : "/inbox";
        const proof = {
          screen: route, width: viewport.width, beforeIds: [], afterIds: [],
          offlineNotice: false, errorState: false, retryVisible: false, blank: false, falseSuccess: false,
          writesWhileOffline: 0, recovered: false, restored: false,
        };
        try {
          await page.setViewportSize(viewport);
          await referrerContext.setOffline(false);
          await page.waitForFunction(() => navigator.onLine === true, null, { timeout: 10_000 }).catch(() => {});
          // Load the screen, then the other canonical screen through the app's own router (D-1292: history.pushState is
          // wouter's own Link path), so both screens' code is in memory before the network goes away.
          await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
          if (!await shown(page.locator(OFFLINE_SCREEN_READY[route]).first())) throw new Error("the screen did not load while online");
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          await page.evaluate(target => history.pushState(null, "", target), other);
          if (!await shown(page.locator(OFFLINE_SCREEN_READY[other]).first())) throw new Error("the other canonical screen did not load while online");
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          const before = await inboxQueue();
          if (!before) throw new Error("the referrer queue could not be read before going offline");
          // The comparison is scoped to this run's own requests: the device lanes share the demo accounts and can change
          // unrelated requests while this step runs (live run 52065730127 failed both /referrer-home steps that way).
          proof.beforeIds = ownQueueIds(before, runIds);
          if (!proof.beforeIds.length) throw new Error("this run's requests were not in the referrer queue before going offline");
          // Go offline, then trigger the read by returning to the screen through the app's router: its queries run
          // against the cached answer while the device is offline.
          const writesBefore = offlineState.writes;
          offlineState.active = true;
          await referrerContext.setOffline(true);
          await page.waitForFunction(() => navigator.onLine === false, null, { timeout: 10_000 });
          await page.evaluate(target => history.pushState(null, "", target), route);
          await shown(page.locator(OFFLINE_SCREEN_READY[route]).first());
          await page.waitForTimeout(1200);
          const bodyText = await page.locator("body").innerText().catch(() => "");
          const mainText = await page.locator("main#main-content, main").first().innerText().catch(() => "");
          proof.blank = mainText.trim().length === 0;
          proof.offlineNotice = OFFLINE_COPY.test(bodyText);
          proof.errorState = await shown(page.locator('[data-testid="goal-error-state"]').first());
          proof.retryVisible = await shown(page.getByRole("button", { name: /^(?:Try again|Trying again…)$/ }).first());
          proof.falseSuccess = (proof.beforeIds.length > 0 && OFFLINE_EMPTY_CLAIM.test(bodyText))
            || await page.locator('[role="status"], [role="alert"]').filter({ hasText: /saved|success|all set/i }).count() > 0;
          proof.writesWhileOffline = offlineState.writes - writesBefore;
          await makeDir(root, { recursive: true });
          const shot = captureName(step, viewport.width);
          await page.screenshot({ path: path.join(root, shot), fullPage: true });
          entry.captures.push(shot);
          const snapshot = captureName(step, viewport.width, "yml");
          await write(path.join(root, snapshot), redact(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
          entry.snapshots.push(snapshot);
          // Reconnect and prove the screen recovers to the referrer's real queue or its honest empty state.
          await referrerContext.setOffline(false);
          offlineState.active = false;
          proof.restored = true;
          await page.waitForFunction(() => navigator.onLine === true, null, { timeout: 10_000 }).catch(() => {});
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          await gone(page.getByText(OFFLINE_COPY).first());
          const afterText = await page.locator("body").innerText().catch(() => "");
          const afterMain = await page.locator("main#main-content, main").first().innerText().catch(() => "");
          const after = await inboxQueue();
          if (!after) throw new Error("the referrer queue could not be read after reconnecting");
          proof.afterIds = ownQueueIds(after, runIds);
          proof.recovered = !OFFLINE_COPY.test(afterText) && afterMain.trim().length > 0
            && await shown(page.locator(OFFLINE_SCREEN_READY[route]).first());
          entry.notes.push(`Offline at ${viewport.width}px: ${proof.offlineNotice ? "honest offline notice" : proof.errorState ? "error state" : "no offline state"}; retry ${proof.retryVisible ? "shown" : "not shown"}; writes while offline ${proof.writesWhileOffline}; recovered after reconnect: ${proof.recovered ? "yes" : "no"}`);
          entry.fails.push(...referrerOfflineProblems(proof));
        } catch (error) {
          entry.fails.push(`the offline step could not complete: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "unknown error"}`);
        } finally {
          offlineState.active = false;
          await referrerContext.setOffline(false).catch(() => {});
        }
      }
    }
  };

  let restore = null;
  try {
    browser = await launch();
    seekerContext = await browser.newContext({ serviceWorkers: "block" });
    referrerContext = await browser.newContext({ serviceWorkers: "block" });
    await installReadOnlyGuard(seekerContext);
    await installReferrerGuard(referrerContext, blocked, offlineState);
    try {
      await authenticate(seekerContext, "seeker");
      await authenticate(referrerContext, "referrer");
      role.signIn = { ok: true, status: 200 };
    } catch (error) { role.signIn = { ok: false, status: null, message: error instanceof Error ? error.message : "demo sign-in failed" }; }
    if (role.signIn.ok) {
      seeker = accountApi(seekerContext, "seeker", SEEKER_READS, (method, pathname) => method === "POST" && SEEKER_WRITES.test(pathname));
      referrer = accountApi(referrerContext, "referrer", REFERRER_READS, isAllowedReferrerWrite);
      const swept = await sweep();
      requests.swept = swept.withdrawn;
      requests.referred = swept.referred;
      if (swept.remaining.length) fail("/setup", "sweep", 0, `requests ${swept.remaining.join(", ")} from an earlier run are still open`);
      // Put the referrer back as it was at the start, whatever happens in between.
      const preferences = await referrer.get("/api/referrer-preferences");
      const own = await referrer.get("/api/referrer-fast-track/me");
      restore = { paused: preferences.body?.preferences?.paused === true, linkActive: own.body?.link?.isActive !== false };
      if (restore.paused) await referrer.put("/api/referrer-preferences", { paused: false });
      if (!restore.linkActive) await referrer.post("/api/referrer-fast-track/me/resume");
      const ids = [];
      for (const index of [1, 2]) ids.push(await createJourneyRequest(seeker, `qa-ref-journey-${now}-${index}-${Math.random().toString(36).slice(2, 10)}`));
      requests.made = ids;
      for (const id of ids) if (!await inInbox(id)) throw new Error(`request ${id} did not reach the demo referrer's inbox`);
      await slowJourney();
      const page = await referrerContext.newPage();
      await offlineJourney(page, ids);
      await acceptJourney(page, ids[0]);
      await passJourney(page, ids[1]);
      await pauseJourney(page);
      const link = (await referrer.get("/api/referrer-fast-track/me")).body?.link;
      if (!link || typeof link.vanityUrl !== "string") fail("/referrer-home", "link-paused", DESKTOP.width, "the referrer's own link could not be read");
      else {
        await referrerContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
        await linkJourney(page, link);
        const named = link.screenName === undefined ? (typeof link.vanityAlias === "string" && !link.vanityAlias.toLowerCase().startsWith("ref-") ? link.vanityAlias.toLowerCase() : null) : link.screenName;
        await signedOutJourney({ vanityUrl: link.vanityUrl, screenName: named }, trpcJson((await referrer.get("/api/trpc/auth.me")).body)?.name ?? null);
      }
      await page.close().catch(() => {});
    }
  } catch (error) {
    fail("/run", "run", 0, `the journey stopped: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "unknown error"}`);
  } finally {
    if (seeker && referrer) {
      try {
        const preferences = await referrer.get("/api/referrer-preferences");
        if (preferences.body?.preferences?.paused === true) await referrer.put("/api/referrer-preferences", { paused: false });
        const own = await referrer.get("/api/referrer-fast-track/me");
        if (own.body?.link?.isActive === false) await referrer.post("/api/referrer-fast-track/me/resume");
        const after = await referrer.get("/api/referrer-fast-track/me");
        const prefs = await referrer.get("/api/referrer-preferences");
        if (prefs.body?.preferences?.paused === true || after.body?.link?.isActive === false) fail("/teardown", "restore", 0, "the demo referrer was left paused");
      } catch { fail("/teardown", "restore", 0, "the demo referrer's settings could not be restored"); }
      try {
        const cleanup = await sweep();
        requests.withdrawn = cleanup.withdrawn;
        requests.remaining = cleanup.remaining;
        if (cleanup.remaining.length) fail("/teardown", "cleanup", 0, `requests ${cleanup.remaining.join(", ")} remain open; the next run sweeps them`);
        if (cleanup.referred.length) fail("/teardown", "cleanup", 0, `requests ${cleanup.referred.join(", ")} were marked referred, which this mode never does`);
      } catch { fail("/teardown", "cleanup", 0, "this run's requests could not be cleaned up; the next run sweeps them"); }
    }
    await seekerContext?.close().catch(() => {});
    await referrerContext?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }

  if (blocked.size) role.routes.find(entry => entry.step === "open")?.notes.push(`Writes the guard refused: ${[...blocked].sort().join(", ")}`);
  const after = await releaseOf(fetchText);
  if (!summary.release.api || !summary.release.web || after.api !== summary.release.api || after.web !== summary.release.web) {
    fail("/release", "release", 0, "exact web/API releases were not ready and unchanged throughout the run");
  }
  await makeDir(root, { recursive: true });
  await write(path.join(root, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  log(`referrer journey QA: ${exitCodeOf(summary) ? "FAIL (see step/width evidence)" : "PASS"}`);
  return { code: exitCodeOf(summary), summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { code } = await runReferrerJourney({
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
  } catch { console.error("referrer journey QA could not persist complete evidence"); process.exitCode = 1; }
}
