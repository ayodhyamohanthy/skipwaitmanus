#!/usr/bin/env node
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ACCOUNTS, ORIGIN, redactor } from "./live-qa-signed-in.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { SANDBOX_COMPANY, directoryCompany, freeWallet, identityProblem, ledgerEntries, seekerRequests, trpcJson, uploadedAttachment } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { evaluateBudget, throttleSlow4G, offlineProblems } from "./liveQaNetwork.mjs";
import { keyboardStep } from "./liveQaA11y.mjs";
import { UI_STEPS, VIEWPORTS, allowCreate, allowMutation, canonicalTarget, cleanupOwned, completenessProblems, displayedQuoteProblems, findUncoveredCompany, freeQuote, hasSandboxReferrerAccess, journeyFailureCodeSchema, ownedRequests, quotedDebitProblems, sandboxSharedEntry, signInAttemptSchema, stepResult } from "./liveQaSeekerJourney.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const json = response => response.json().catch(() => null);
const visible = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT });
const sendButton = page => page.getByRole("button", { name: "Send referral request", exact: true });
const searchBox = page => page.locator('input[role="combobox"], input[type="search"]').first();
const get = async (context, target) => {
  const response = await context.request.get(canonicalTarget(target).href, options);
  if (response.status() !== 200) throw Error("A guarded QA read failed");
  return json(response);
};
async function releaseOf(fetchText) {
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    const web = readGitCommitMeta(await fetchText(`${ORIGIN}/`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha) && isSha(web)) return { api: health.commitSha, web };
  } catch { /* Missing release identity fails closed before sign-in. */ }
  return { api: null, web: null };
}
/** Refs #2888: a deploy can land while the manual journey is in flight; rerun the whole journey on one stable release. */
export const JOURNEY_RELEASE_ATTEMPTS = 3;
export function releaseStable(start, after) {
  return Boolean(start?.api && start?.web && after?.api === start.api && after?.web === start.web);
}
/** Retry only when the release changed, the attempt cleaned up and attempts remain; never stack an unclean teardown. */
export function shouldRetryJourney({ start, after, cleanup, attempt } = {}) {
  if (!start?.api || !start?.web || releaseStable(start, after)) return false;
  if (cleanup && cleanup.ok !== true) return false;
  return Number.isSafeInteger(attempt) && attempt < JOURNEY_RELEASE_ATTEMPTS;
}
async function measureSeekerJourney({ passwords = {}, launch, fetchText, outDir = "live-qa/seeker-journey", persist = writeFile, makeDir = mkdir } = {}) {
  const redact = redactor(Object.values(passwords));
  const role = { role: "seeker-journey", signIn: { ok: false, status: null, attempts: [] }, routes: [] };
  const summary = { origin: ORIGIN, mode: "seeker-journey", release: { api: null, web: null }, stableRelease: false, roles: [role], network: [], cleanup: null, failureCode: null, certification: "Attempted UI proof only; no received-referral or hired outcome is asserted." };
  const state = { beforeIds: new Set(), notes: new Set(), note: "", armed: false, quote: null, attachmentId: null, key: null, postSeen: 0, requestIds: [] };
  let browser, seeker, referrer, setupReady = false, uploadId = null, uploadRead = Promise.resolve(), attachmentRead = Promise.resolve();
  const contexts = [];
  const fail = (failureCode, message) => {
    summary.failureCode = journeyFailureCodeSchema.parse(summary.failureCode ?? failureCode);
    if (!role.signIn.ok && ["sign_in_request_failed", "sign_in_rejected", "identity_unverified"].includes(failureCode)) role.signIn.message = message;
    throw Error(message);
  };
  const mine = async () => {
    const rows = seekerRequests(await get(seeker, "/api/company-referrals/mine"));
    if (!rows) throw Error("Owner list is malformed");
    return rows;
  };
  const ledger = async () => {
    const rows = ledgerEntries(await get(seeker, "/api/credits/ledger"));
    if (!rows) throw Error("Keyed ledger is malformed");
    return rows;
  };
  const identify = async audience => {
    const context = audience === "seeker" ? seeker : referrer;
    let me;
    try { me = trpcJson(await get(context, "/api/trpc/auth.me")); }
    catch { return fail("identity_unverified", "Exact demo identity was not verified"); }
    if (identityProblem(audience, me?.email)) return fail("identity_unverified", "Exact demo identity was not verified");
    let company;
    try { company = directoryCompany(await get(seeker, "/api/companies/wipro")); } catch { return fail("sandbox_company_unavailable", "Sandbox company could not be verified"); }
    if (!company) return fail("sandbox_company_unavailable", "Sandbox company changed");
    if (audience === "referrer") {
      let access;
      try { access = await get(referrer, "/api/company-referrals/access"); }
      catch { return fail("sandbox_referrer_unverified", "Sandbox referrer proof is missing"); }
      if (!hasSandboxReferrerAccess(me.email, access)) return fail("sandbox_referrer_unverified", "Sandbox referrer proof is missing");
    }
    return me.email;
  };
  const mutate = async (audience, requestId, action, body) => {
    const context = audience === "seeker" ? seeker : referrer;
    const pathname = `/api/company-referrals/${requestId}/${action}`;
    if (!allowMutation({ audience, email: await identify(audience), method: "POST", pathname, body, rows: await mine() }, state)) throw Error("Run-owned mutation refused");
    const response = await context.request.post(`${ORIGIN}${pathname}`, { ...options, ...(body ? { data: body } : {}) });
    if (response.status() !== 200) throw Error("Run-owned mutation failed");
    return json(response);
  };
  const navigate = async (page, target) => {
    const response = await page.goto(canonicalTarget(target).href, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    if (response?.status() !== 200 || new URL(page.url()).origin !== ORIGIN) throw Error("Canonical page did not load");
    await visible(page.locator("main").first());
  };
  const record = async (page, step, viewport, route, action, assertion, run) => {
    const entry = stepResult(step, viewport.width, route, action, assertion);
    role.routes.push(entry);
    try { await run(); entry.status = 200; } catch { entry.fails.push(`Could not prove: ${assertion}`); }
    try {
      await makeDir(outDir, { recursive: true });
      const name = `${step}-${viewport.width}`;
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
      entry.captures.push(`${name}.png`);
      await persist(path.join(outDir, `${name}.yml`), redact(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
      entry.snapshots.push(`${name}.yml`);
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) entry.fails.push("Horizontal overflow");
    } catch { entry.fails.push("Screenshot or accessible-tree evidence failed"); }
    if (entry.fails.length) throw Error("UI step failed; cleanup will reconcile only this run");
  };
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") return fail("invalid_dispatch_context", "Canonical mutations run only in manually dispatched Actions");
    if (!passwords.seeker || !passwords.referrer) return fail("demo_credentials_missing", "Both existing demo secrets are required");
    summary.release = await releaseOf(fetchText);
    if (!summary.release.api || !summary.release.web) return fail("release_unavailable", "Stable ready release identities are required");
    browser = await launch();
    for (const audience of ["seeker", "referrer"]) {
      // Issue #3729: reduced motion turns the app's global smooth scroll off (client/src/index.css), so the keyboard
      // walk's focus snapshot sees the focused element in the viewport immediately after Tab.
      const context = await browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block", reducedMotion: "reduce" });
      contexts.push(context);
      if (audience === "seeker") seeker = context; else referrer = context;
      const attempt = signInAttemptSchema.parse({ audience, status: null, identityVerified: false, failureCode: null });
      role.signIn.attempts.push(attempt);
      role.signIn.status = null;
      let reply;
      try { reply = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email: ACCOUNTS[audience].email, password: passwords[audience] } }); }
      catch {
        attempt.failureCode = "sign_in_request_failed";
        return fail("sign_in_request_failed", "Demo sign-in request failed");
      }
      attempt.status = reply.status();
      role.signIn.status = attempt.status;
      if (attempt.status !== 200) {
        attempt.failureCode = "sign_in_rejected";
        return fail("sign_in_rejected", "Demo sign-in was rejected");
      }
      let me;
      try { me = trpcJson(await get(context, "/api/trpc/auth.me")); }
      catch {
        attempt.failureCode = "identity_unverified";
        return fail("identity_unverified", "Exact demo identity was not verified");
      }
      if (identityProblem(audience, me?.email)) {
        attempt.failureCode = "identity_unverified";
        return fail("identity_unverified", "Exact demo identity was not verified");
      }
      attempt.identityVerified = true;
    }
    role.signIn.ok = true;
    role.signIn.status = 200;
    await identify("referrer");
    let wallet;
    try { wallet = freeWallet(await get(seeker, "/api/credits/summary")); } catch { return fail("free_only_wallet_unavailable", "The free-only sandbox wallet is required"); }
    if ((wallet?.free ?? 0) < 1) return fail("free_only_wallet_unavailable", "The free-only sandbox wallet is required");
    try { state.beforeIds = new Set((await mine()).map(row => row.id)); } catch { return fail("owner_list_unavailable", "The initial owner request list could not be verified"); }
    setupReady = true;
    seeker.on("response", response => {
      const pathname = new URL(response.url()).pathname;
      if (response.request().method() !== "POST" || response.status() !== 201) return;
      if (pathname === "/api/documents/uploads") uploadRead = json(response).then(body => { uploadId = typeof body?.sessionId === "string" && /^[a-zA-Z0-9_-]+$/.test(body.sessionId) ? body.sessionId : null; });
      if (uploadId && pathname === `/api/documents/uploads/${uploadId}/complete`) attachmentRead = json(response).then(body => { state.attachmentId = uploadedAttachment({ status: 201, body }, state.fileName); });
    });
    const resume = Buffer.from(RESUME.dataUrl.split(",")[1], "base64");
    await seeker.route("**/*", async route => {
      const request = route.request();
      let allowed = false;
      try {
        const url = new URL(request.url()), method = request.method();
        if (["GET", "HEAD", "OPTIONS"].includes(method)) {
          allowed = url.origin === ORIGIN ? Boolean(canonicalTarget(url.href)) : !request.isNavigationRequest() && ["https:", "http:"].includes(url.protocol);
        } else if (method === "POST" && url.origin === ORIGIN) {
          const email = await identify("seeker");
          const body = request.postData() ? request.postDataJSON() : undefined;
          if (url.pathname === "/api/job-link/preview") allowed = true;
          if (state.armed && url.pathname === "/api/documents/uploads") allowed = body?.fileName === state.fileName && body.mimeType === RESUME.mimeType && body.fileSize === resume.length;
          await uploadRead;
          if (state.armed && uploadId && ["chunks", "complete"].some(part => url.pathname === `/api/documents/uploads/${uploadId}/${part}`)) allowed = true;
          await attachmentRead;
          if (url.pathname === "/api/company-referrals") {
            const key = request.headers()["idempotency-key"];
            allowed = allowCreate(body, key, state);
            if (allowed) { state.key = key; state.body = body; state.postSeen += 1; }
          } else if (/\/withdraw$/.test(url.pathname)) allowed = allowMutation({ audience: "seeker", email, method, pathname: url.pathname, body, rows: await mine() }, state);
        }
      } catch { allowed = false; }
      await (allowed ? route.continue() : route.abort());
    });
    const directory = await get(seeker, "/api/companies");
    // BUG-2671: the list carries no availability badge (D-176); the detail read proves the company is uncovered.
    const uncovered = await findUncoveredCompany(directory?.companies, slug => get(seeker, `/api/companies/${slug}`));
    if (!uncovered) throw Error("An honestly uncovered company is required for navigation proof");
    let shared;
    try { shared = sandboxSharedEntry((await get(referrer, "/api/referrer-fast-track/me"))?.link); }
    catch { return fail("sandbox_share_link_unavailable", "The demo referrer's existing sandbox share link is required"); }
    if (!shared) return fail("sandbox_share_link_unavailable", "The demo referrer's existing sandbox share link is required");
    for (const viewport of VIEWPORTS) {
      const page = await seeker.newPage();
      await page.setViewportSize(viewport);
      const step = (name, route, action, assertion, run) => record(page, name, viewport, route, action, assertion, run);
      await step("home", "/", "Open signed-in home", "The real signed-in home offers a next action", async () => { await navigate(page, "/"); await visible(page.locator("main a[href], main button").first()); });
      await step("company-search", "/explore", "Type Wipro and press Enter", "Company search offers the sandbox company", async () => { await navigate(page, "/explore"); await searchBox(page).fill("Wipro"); await searchBox(page).press("Enter"); await visible(page.locator('a[href="/explore/wipro"]').first()); });
      await step("title-location-search", "/", "Search Engineer in Bengaluru", "Title-plus-city search reaches results without changing the query", async () => { await navigate(page, "/"); await searchBox(page).fill("Engineer in Bengaluru"); await visible(page.locator('[data-testid="universal-search-results"] li').first()); if (await searchBox(page).inputValue() !== "Engineer in Bengaluru") throw Error("The search changed the query"); });
      await step("covered-company", "/explore/wipro", "Open covered company", "The sandbox company has a real request action", async () => { await navigate(page, "/explore/wipro"); await visible(page.getByRole("heading", { name: "How to get a referral at Wipro", exact: true })); await visible(page.getByRole("button", { name: "Ask for a referral", exact: true })); await visible(page.locator('main [data-g-primary="true"]').first()); });
      await step("uncovered-company", "/explore/:uncovered", "Open a company with no verified employee", "The uncovered company still offers a request action", async () => { await navigate(page, `/explore/${uncovered.slug}`); await visible(page.getByRole("heading", { name: `How to get a referral at ${uncovered.name}`, exact: true })); await visible(page.getByRole("button", { name: "Ask for a referral", exact: true })); await visible(page.locator('main [data-g-primary="true"]').first()); });
      await step("shared-entry", "/refer/:company/:alias", "Open the demo referrer's existing shared link", "The shared entry displays the demo profile domain and a primary control", async () => { await navigate(page, shared.vanityUrl); await visible(page.getByText(shared.companyDomain).first()); await visible(page.locator('main [data-g-primary="true"]').first()); });
      const reasons = [`QA-seeker-${randomUUID()} I built reliable services and tested their recovery paths.`, "I explain technical decisions clearly and review changes carefully.", "This synthetic demo request is withdrawn by its own QA run."];
      state.note = reasons.join("\n"); state.notes.add(state.note); state.fileName = `qa-seeker-${randomUUID()}.png`;
      state.quote = null; state.key = null; state.attachmentId = null; uploadId = null;
      let displayed = "", requestId = null, quoteReply;
      const quoted = page.waitForResponse(response => new URL(response.url()).pathname === "/api/company-referrals/quote" && response.status() === 200, { timeout: TIMEOUT }).catch(() => null);
      await step("quote", "/ask", "Fill the actual composer and read its price", "The visible one-referral price matches the free-only allocation", async () => {
        await navigate(page, "/ask"); await page.getByLabel("Job link", { exact: true }).fill(SANDBOX_COMPANY.jobUrl); await page.getByLabel("Job link", { exact: true }).blur();
        for (let index = 0; index < 3; index++) await page.getByRole("textbox", { name: `Reason ${index + 1}`, exact: true }).fill(reasons[index]);
        await page.locator('input[type="file"]').setInputFiles({ name: state.fileName, mimeType: RESUME.mimeType, buffer: resume });
        quoteReply = await quoted; if (!quoteReply) throw Error("The composer quote did not arrive"); state.quote = freeQuote(await json(quoteReply));
        await visible(page.getByTestId("goal-ask-cost").filter({ hasText: /^Uses 1 from your balance/ })); displayed = await page.getByTestId("goal-ask-cost").innerText();
        if (displayedQuoteProblems(displayed, state.quote).length) throw Error("Price disagrees");
        const traversal = await keyboardStep(page, { selector: 'main button[data-g-primary="true"]' });
        if (!traversal.ok) throw Error("Send was not reachable with visible keyboard focus");
      });
      const beforeOffline = await mine(), postsBeforeOffline = state.postSeen;
      await step("offline-draft", "/ask", "Disconnect, press Send with the keyboard, reconnect", "Offline send preserves all reasons and creates no request", async () => {
        await seeker.setOffline(true);
        try {
          await page.waitForFunction(() => navigator.onLine === false); await sendButton(page).press("Enter");
          await visible(page.getByText(/offline|connection/i).first());
          if (await page.getByRole("textbox", { name: /^Reason [123]$/ }).evaluateAll(elements => elements.map(element => element.value).join("\n")) !== state.note || state.postSeen !== postsBeforeOffline) throw Error("Offline draft changed");
        } finally { await seeker.setOffline(false); }
      });
      await step("sent", "/ask", "Press Send in the real composer", "One UI request, one quoted debit, and its actual sent state", async () => {
        if ((freeWallet(await get(seeker, "/api/credits/summary"))?.free ?? 0) < 1) throw Error("Free-only wallet changed");
        const offlineIds = (await mine()).map(row => row.id); state.armed = true;
        const responsePromise = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals", { timeout: TIMEOUT }).catch(() => null);
        await sendButton(page).press("Enter"); const response = await responsePromise;
        if (!response) throw Error("The UI send response was lost"); const body = await json(response);
        if (![200, 201].includes(response.status()) || !Number.isSafeInteger(body?.requestId)) throw Error("UI send did not return a request");
        requestId = body.requestId; state.requestIds.push(requestId);
        if (!ownedRequests(await mine(), state).some(row => row.id === requestId)) throw Error("Created request does not match this run");
        await identify("seeker"); if (!allowCreate(state.body, state.key, state)) throw Error("Replay is not the observed UI request");
        const replay = await seeker.request.post(`${ORIGIN}/api/company-referrals`, { ...options, data: state.body, headers: { "Idempotency-Key": state.key } });
        const replayBody = await json(replay); state.armed = false;
        const failures = offlineProblems({ beforeIds: beforeOffline.map(row => row.id), offlineIds, afterIds: (await mine()).map(row => row.id), offlineCreates: state.postSeen - postsBeforeOffline - 1, noteBefore: state.note, noteOffline: state.note, offlineNotice: true, requestId, replayId: replay.status() < 300 ? replayBody?.requestId : null, restored: true, entries: await ledger() });
        failures.push(...quotedDebitProblems({ quote: state.quote, displayed, requestId, entries: await ledger() }));
        if (failures.length) throw Error("Send or keyed ledger proof failed");
        await visible(page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true }));
        const mineLink = page.getByRole("link", { name: "See my referrals", exact: true });
        if (await mineLink.getAttribute("href") !== "/requests") throw Error("Sent state does not lead to My Requests");
      });
      await step("my-requests", "/requests", "Tab to this exact request in My Requests and press Enter", "The newly sent request is readable from My Requests", async () => {
        await navigate(page, "/requests");
        const selector = `a[href="/conversation/${requestId}"], a[href="/conversation/${requestId}?from=requests"]`;
        await visible(page.locator(selector).first());
        if (!(await keyboardStep(page, { selector: `${selector} >> nth=0`, activate: "Enter" })).ok) throw Error("Request link keyboard traversal failed");
        await visible(page.getByTestId("conversation-ask"));
        if (!await page.getByTestId("conversation-ask").innerText().then(text => text.includes(reasons[0]))) throw Error("Wrong request opened");
      });
      await step("accepted", "/conversation/:run-request", "Prepare only this run's acceptance with the demo referrer, then reload seeker UI", "Accepted shows the official-process next step, not a received referral", async () => { await mutate("referrer", requestId, "one-click-review", { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }); await page.reload({ waitUntil: "domcontentloaded" }); await visible(page.getByText("Accepted", { exact: true }).first()); await visible(page.getByRole("button", { name: "I got the referral email", exact: true })); await visible(page.getByText(/submits it through Wipro/).first()); });
      await mutate("referrer", requestId, "step-back");
      await step("withdrawn", "/conversation/:run-request", "Tab through the inline withdrawal confirmation and press Enter", "This run's request is Withdrawn with one exact refund", async () => {
        await page.reload({ waitUntil: "domcontentloaded" }); await page.getByRole("button", { name: "Withdraw request", exact: true }).click();
        const selector = '[role="group"][aria-label="Withdraw this request"] button:text-is("Withdraw")';
        await visible(page.locator(selector));
        if (!(await keyboardStep(page, { selector, activate: "Enter" })).ok) throw Error("Withdrawal keyboard traversal failed");
        await visible(page.getByText("Withdrawn", { exact: true }).first());
        if (quotedDebitProblems({ quote: state.quote, displayed, requestId, entries: await ledger(), refunded: true }).length) throw Error("Refund proof failed");
      });
      await page.close();
    }
    for (const target of ["/explore/wipro", "/requests"]) {
      const page = await seeker.newPage(); await page.setViewportSize(VIEWPORTS[1]);
      const entry = { route: `${target}#slow-4g`, width: 390, captures: [], snapshots: [], fails: [] }; summary.network.push(entry); role.routes.push(entry);
      try {
        await throttleSlow4G(await seeker.newCDPSession(page));
        await page.addInitScript(() => { window.__seekerLcp = null; new PerformanceObserver(list => { for (const item of list.getEntries()) window.__seekerLcp = item.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); });
        await navigate(page, target); await visible(page.locator('main [data-g-primary="true"], main a[href]').first());
        Object.assign(entry, await page.evaluate(() => ({ lcpMs: window.__seekerLcp, commitMs: performance.now() })));
        entry.fails.push(...evaluateBudget(entry)); await page.screenshot({ path: path.join(outDir, `slow-${target.split("/").filter(Boolean).join("-")}-390.png`), fullPage: true });
      } catch { entry.fails.push("Slow-4G measurement failed"); }
      await page.close();
    }
  } catch {
    summary.failureCode = journeyFailureCodeSchema.parse(summary.failureCode ?? "journey_step_failed");
    role.routes.push({ route: "/setup#seeker-journey", width: 0, fails: [`The seeker journey could not complete (${summary.failureCode}); missing UI steps remain failures`], captures: [], snapshots: [] });
  }
  finally {
    state.armed = false;
    if (seeker && referrer && setupReady) {
      await seeker.setOffline(false).catch(() => {});
      summary.cleanup = await cleanupOwned({ mine, ledger, mutate }, state);
    }
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
  return summary;
}
export async function runSeekerJourney({ passwords = {}, launch, fetchText, outDir = "live-qa/seeker-journey", persist = writeFile, makeDir = mkdir, appendSummary = async () => {}, setOutput = async () => {} } = {}) {
  const redact = redactor(Object.values(passwords));
  let summary;
  for (let attempt = 1; attempt <= JOURNEY_RELEASE_ATTEMPTS; attempt += 1) {
    summary = await measureSeekerJourney({ passwords, launch, fetchText, outDir, persist, makeDir });
    const after = await releaseOf(fetchText);
    summary.stableRelease = releaseStable(summary.release, after);
    if (!shouldRetryJourney({ start: summary.release, after, cleanup: summary.cleanup, attempt })) break;
  }
  const role = summary.roles[0];
  role.complete = VIEWPORTS.every(({ width }) => UI_STEPS.every(step => role.routes.some(entry => entry.step === step && entry.width === width && entry.captures.length && entry.snapshots.length)));
  if (summary.cleanup?.ok !== true) role.routes.push({ route: "/teardown#cleanup", width: 0, captures: [], snapshots: [], fails: summary.cleanup?.fails?.length ? summary.cleanup.fails : ["Run-owned cleanup was not proved"] });
  if (!summary.stableRelease) role.routes.push({ route: "/release#identity", width: 0, captures: [], snapshots: [], fails: ["Ready API/web releases were not stable throughout the run"] });
  summary.failures = completenessProblems(summary);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  await appendSummary(redact(`## Seeker UI journey\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(failure => `- FAIL: ${failure}`).join("\n") : "All required UI steps, safety checks and cleanup passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runSeekerJourney({ passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" }, launch: () => chromium.launch(), fetchText: async url => { const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } }); if (response.status !== 200) throw Error("Release probe failed"); return response.text(); }, appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(), setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve() });
    console.log(`seeker journey QA: ${result.code ? "FAIL (inspect complete attempted-run evidence)" : "PASS (not a received-referral certification)"}`); process.exitCode = result.code;
  } catch { console.error("Seeker journey QA could not persist complete evidence"); process.exitCode = 1; }
}
