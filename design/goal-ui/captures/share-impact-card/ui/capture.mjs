#!/usr/bin/env node
// Real source-served /referrer-home, fictional intercepted HTTP; no build/release/auth claim.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { IMPACT_CARD_COPY, impactCardLinkedIn, impactCardText, impactReferredBig } from "../../../../../shared/shareImpactCard.ts";
import { CANARY, fresh, installFixture, ready } from "./fixtures.mjs";
import { MAIN, accessibility, assertHidden, assertHome, capture, cardOf, waitReady } from "./checks.mjs";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const output = fileURLToPath(new URL(".", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 10000 }).trim();
const paths = ["client/src/pages/goal/referrer-home/GoalImpactCard.tsx", "client/src/pages/goal/referrer-home/GoalReferrerHome.tsx",
  "client/src/components/referrer-home/referrerData.ts", "client/src/lib/shareFlags.ts", "shared/shareImpactCard.ts", "design/goal-ui/content.json",
  "client/src/index.css", "client/src/components/goal/GoalShell.tsx", "client/src/_core/auth.tsx", "client/src/main.tsx", "shared/mobileApp.ts", "vite.config.ts"];
const sources = paths.map(path => ({ path, bytes: readFileSync(resolve(root, path)), gitStatus: git("status", "--porcelain", "--", path) || "committed" }));
const flagPath = resolve(root, "client/src/lib/shareFlags.ts");
const declaration = 'export const SHARE_IMPACT_CARD = env.VITE_SHARE_IMPACT_CARD === "true";';
assert.ok(readFileSync(flagPath, "utf8").includes(declaration));
mkdirSync(output, { recursive: true });
const scratch = mkdtempSync("/private/tmp/opencode/share-impact-ui-");
process.env.NODE_ENV = "production";
process.env.TMPDIR = scratch;
let enabled = false, vite, browser;
const report = {
  startedAt: new Date().toISOString(), sourceCommit: git("rev-parse", "HEAD"), branch: git("branch", "--show-current"),
  provenance: "Source-served Vite production mode; actual /referrer-home, full CSS/shell/auth provider, intercepted fictional HTTP only. Not an optimized production build, real WorkOS/server-auth, loader, database or release proof.",
  uncommittedImplementation: sources.some(source => source.gitStatus !== "committed"),
  sources: sources.map(({ path, bytes, gitStatus }) => ({ path, gitStatus, sha256: createHash("sha256").update(bytes).digest("hex") })),
  flags: { trackedDefaultsChanged: false, baseline: "unaltered flag module; no exposed VITE_SHARE_IMPACT_CARD value",
    on: "harness-only in-memory transform of the exact SHARE_IMPACT_CARD declaration after all off captures" },
  fixtureOnly: true, physicalClipboardProof: false, productionEnabled: false, locale: "en-US", timezone: "UTC",
  browser: "", captures: [], cases: [], accessibility: [], warnings: [], network: [], cleanup: {}, status: "running",
};
async function stage(label, run) {
  console.log(`START ${label}`);
  let timer;
  try { return await Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: stalled for 90s; no retry permitted`)), 90000); })]); }
  finally { clearTimeout(timer); }
}
async function session(width) {
  const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 800 : width === 390 ? 664 : 568 },
    locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  const state = await installFixture(context, report.origin);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => state.errors.push({ name: error.name, message: error.message }));
  page.on("console", message => { if (["warning", "error"].includes(message.type())) {
    const category = message.text().includes("VITE_WORKOS_CLIENT_ID") ? "expected-fixture-auth-fallback" : message.text().startsWith("[API Query Error]") ? "query-error" : message.text();
    state.console[category] = (state.console[category] ?? 0) + 1;
  } });
  const visit = async () => {
    await page.goto(`${report.origin}/referrer-home`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator(MAIN).getByRole("heading", { name: "Help people get referred at your company.", exact: true }).waitFor();
    await page.locator(MAIN).getByRole("link", { name: /Platform Engineer/ }).waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  return { context, page, state, visit, close: async () => {
    state.release();
    report.network.push({ width, enabled, impactReads: state.reads, apiReads: state.apiReads, writes: state.writes,
      unexpected: state.unexpected, blockedExternal: state.blockedExternal, blockedSockets: state.blockedSockets, pageErrors: state.errors, console: state.console });
    await context.close();
    assert.deepEqual(state.unexpected, [], "No unexpected HTTP/API mutation or read");
    assert.deepEqual(state.errors, [], "No browser page errors");
    assert.ok(state.writes.every(write => write.method === "POST" && write.path === "/api/account/signup-language"));
  } };
}
const baselines = new Map();
try {
  await stage("loopback source server and browser startup", async () => {
    vite = await createServer({ configFile: resolve(root, "vite.config.ts"), configLoader: "runner", mode: "production", envDir: scratch,
      envPrefix: "IMPACT_PROOF_UNUSED_", cacheDir: resolve(scratch, "vite-cache"),
      define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": '""', "import.meta.env.VITE_SENTRY_DSN": '""', "import.meta.env.VITE_CLARITY_PROJECT_ID": '""' },
      plugins: [{ name: "impact-card-local-proof-only", enforce: "pre", transform(source, id) {
        if (enabled && id.split("?")[0] === flagPath) { assert.ok(source.includes(declaration)); return { code: source.replace(declaration, "export const SHARE_IMPACT_CARD = true;"), map: null }; }
      } }],
      server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false,
        fs: { allow: [root, realpathSync(resolve(root, "node_modules"))] } },
    });
    await vite.listen();
    const address = vite.httpServer.address();
    assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1");
    report.origin = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
    report.browser = browser.version();
  });
  // All BEFORE captures precede enabling the in-memory transform.
  for (const width of [1280, 390, 320]) await stage(`off baseline ${width}`, async () => {
    const run = await session(width);
    try {
      await run.visit();
      assert.equal(await cardOf(run.page).count(), 0);
      assert.equal(run.state.reads.length, 0, "Flag-off has zero impact API reads");
      baselines.set(width, await assertHome(run.page));
      await capture(run.page, output, report, `off-${width}`);
      await accessibility(run.page, report, width, false);
      report.cases.push({ width, state: "off", impactReads: 0, cardVisible: false });
    } finally { await run.close(); }
  });
  enabled = true;
  vite.moduleGraph.invalidateAll();
  for (const width of [1280, 390, 320]) await stage(`on states ${width}`, async () => {
    const run = await session(width), { context, page, state, visit } = run;
    const card = cardOf(page);
    const snap = async name => { await assertHome(page, baselines.get(width)); await capture(page, output, report, `${name}-${width}`); };
    try {
      await visit(); await waitReady(page, ready);
      await snap("ready-route"); await capture(page, output, report, `ready-card-${width}`, true);
      await accessibility(page, report, width, true);
      state.card = fresh;
      const copy = card.getByRole("button", { name: IMPACT_CARD_COPY.copyText, exact: true });
      await copy.focus(); assert.equal(await copy.evaluate(node => node === document.activeElement), true);
      const before = state.reads.length;
      await page.keyboard.press("Enter"); await card.getByText(IMPACT_CARD_COPY.copied, { exact: true }).waitFor();
      assert.equal(state.reads.length, before + 1, "Keyboard copy reauthorizes by HTTP");
      assert.equal(await copy.evaluate(node => node === document.activeElement), true, "Copy focus retained");
      await waitReady(page, fresh);
      await card.getByRole("button", { name: IMPACT_CARD_COPY.copyLinkedIn, exact: true }).click();
      await page.waitForFunction(() => window.__impactProof.copies.length === 2);
      const copies = await page.evaluate(() => window.__impactProof.copies);
      assert.deepEqual(copies, [impactCardText(fresh), impactCardLinkedIn(fresh)]);
      for (const text of copies) { assert.ok(text.includes(IMPACT_CARD_COPY.acceptRateLabel)); assert.doesNotMatch(text, new RegExp(CANARY)); }
      report.cases.push({ width, state: "ready", keyboardEnter: true, focusRetained: true, freshReads: state.reads.length - before,
        clipboardInterceptedOnly: true, copiedText: copies, exactSharedRequestLabel: IMPACT_CARD_COPY.acceptRateLabel });
      await page.evaluate(() => { window.__impactProof.denied = true; });
      await copy.click();
      const manual = card.getByRole("region", { name: "Card text to copy", exact: true });
      await manual.waitFor(); assert.equal(await manual.innerText(), impactCardText(fresh));
      assert.equal(await manual.evaluate(node => getComputedStyle(node).userSelect), "text");
      assert.equal(await manual.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); return selection.toString(); }), impactCardText(fresh));
      await page.evaluate(() => getSelection().removeAllRanges());
      await snap("clipboard-denied");
      await context.setOffline(true);
      await card.getByText(/You’re offline\. Reconnect/).waitFor(); await assertHidden(page);
      assert.equal(await card.getByText(impactReferredBig(9), { exact: true }).count(), 0);
      const attempts = await page.evaluate(() => window.__impactProof.attempts);
      await snap("offline");
      assert.equal(await page.evaluate(() => window.__impactProof.attempts), attempts);
      state.kind = "loading";
      const reconnectRead = state.nextRead();
      await context.setOffline(false); await reconnectRead;
      await card.getByTestId("goal-skeleton-rows").waitFor();
      assert.equal(await card.getByText(impactReferredBig(9), { exact: true }).count(), 0, "No reconnect cached flash");
      state.kind = "ready"; state.release(); await waitReady(page, fresh); await snap("reconnected");
      state.kind = "loading";
      const loadingRead = state.nextRead(); await visit(); await loadingRead;
      await card.getByTestId("goal-skeleton-rows").waitFor(); await assertHidden(page); await snap("loading");
      state.kind = "ready"; state.release(); await waitReady(page, fresh);
      state.kind = "insufficient"; await visit(); await card.waitFor({ state: "detached" }); await snap("insufficient");
      state.kind = "error"; await visit(); await card.getByRole("alert").waitFor(); await assertHidden(page); await snap("503");
      state.kind = "ready"; await card.getByRole("button", { name: "Try again", exact: true }).click();
      await waitReady(page, fresh); await snap("retry");
      // Simulate visibility through the real browser listener, not a QueryClient test seam.
      state.kind = "error";
      const focusRead = state.nextRead();
      await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); window.dispatchEvent(new Event("visibilitychange")); });
      await focusRead; await card.getByRole("alert").waitFor(); await assertHidden(page); await snap("background-error");
      report.cases.push({ width, state: "failure-recovery", clipboardDeniedSelectable: true, offlineSuppressesFiguresAndCopy: true,
        reconnectRevalidates: true, loadingNoCopy: true, insufficientNoCard: true, http503Retry: true,
        simulatedVisibilityEvent: true, backgroundRefetchSuppressesStaleSuccess: true });
    } finally { await run.close(); }
  });
  for (const source of sources) assert.deepEqual(readFileSync(resolve(root, source.path)), source.bytes, `Source unchanged: ${source.path}`);
  assert.equal(git("rev-parse", "HEAD"), report.sourceCommit, "Source HEAD stable");
  report.status = "passed-scoped-ui-checks";
} catch (error) {
  report.status = "failed"; report.failure = { name: error.name, message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  await browser?.close(); report.cleanup.browserClosed = true;
  await vite?.close(); report.cleanup.loopbackServerClosed = true;
  rmSync(scratch, { recursive: true, force: true }); report.cleanup.createdScratchRemoved = !existsSync(scratch);
  report.finishedAt = new Date().toISOString();
  writeFileSync(resolve(output, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ status: report.status, captures: report.captures.length, cases: report.cases.length,
    warnings: report.warnings.length, failure: report.failure?.message, receipt: resolve(output, "local-proof.json"), cleanup: report.cleanup }, null, 2));
}
