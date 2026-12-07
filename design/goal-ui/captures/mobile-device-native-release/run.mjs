#!/usr/bin/env node
// Actual Vite app routes, fixture HTTP responses and stubbed phone APIs only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";
import { createServer } from "vite";
import { capture, deviceMode, deviceRecord, openFixture, sizes } from "./browser.mjs";
import { JOB_URL, OWN_LINK } from "./fixtures.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const output = resolve(process.argv[2] || fileURLToPath(new URL(".", import.meta.url)));
const scratch = mkdtempSync("/private/tmp/opencode/mobile-native-proof-");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const sourceCommit = git("rev-parse", "HEAD");
const nativePath = "client/src/lib/deviceNative.ts";
const manifestPath = "client/public/manifest.webmanifest";
const hash = path => createHash("sha256").update(readFileSync(resolve(root, path))).digest("hex");
const nativeHash = hash(nativePath);
const manifestHash = hash(manifestPath);
assert.match(readFileSync(resolve(root, nativePath), "utf8"), /export const MOBILE_DEVICE_NATIVE = false;/);
assert.equal("share_target" in JSON.parse(readFileSync(resolve(root, manifestPath), "utf8")), false);
mkdirSync(output, { recursive: true });
const report = {
  sourceCommit, baseCommit: git("rev-parse", "HEAD^"), browser: "", sourceNativeFlag: false,
  manifestHasShareTarget: false, fixtureOnly: true, activationProof: false,
  nativeApiEvidence: "recorded stubs; not physical sharing, clipboard permission or vibration proof",
  sourceHashes: { [nativePath]: nativeHash, [manifestPath]: manifestHash },
  captures: [], cases: [], apiFixtures: [], desktopComparisons: [], pageErrors: [], failure: null,
};
const vite = await createServer({
  configFile: resolve(root, "vite.config.ts"), mode: "production", envDir: scratch,
  envPrefix: "NATIVE_PROOF_UNUSED_", cacheDir: resolve(scratch, "cache"),
  define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": '""', "import.meta.env.VITE_SENTRY_DSN": '""', "import.meta.env.VITE_CLARITY_PROJECT_ID": '""' },
  plugins: [{ name: "native-proof-only", enforce: "pre", transform(source, id) {
    if (id.split("?")[0] !== resolve(root, "client/src/main.tsx")) return;
    return { code: `import {setDeviceNativeForTests as proofNativeOverride} from '/src/lib/deviceNative.ts';\nproofNativeOverride(new URLSearchParams(location.search).get('native-proof') === 'on');\n${source}`, map: null };
  } }],
  server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false },
});
let browser;
const desktop = new Map();
try {
  await vite.listen();
  const address = vite.httpServer.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
  report.browser = browser.version();
  for (const viewport of sizes) for (const audience of ["seeker", "referrer"]) for (const native of [false, true]) {
    const { context, page, api, errors } = await openFixture(browser, origin, audience, native, viewport);
    const phone = viewport.width < 641;
    const name = `${audience}-${native ? "on" : "off"}-${viewport.width}`;
    const paste = page.getByRole("button", { name: "Paste job link", exact: true });
    const panel = page.getByTestId("goal-referral-link-panel");
    const share = panel.getByRole("button", { name: "Share link", exact: true });
    const copy = panel.getByRole("button", { name: "Copy link", exact: true });
    assert.equal(await paste.count(), audience === "seeker" && phone && native ? 1 : 0, `${name}: Paste gating`);
    if (audience === "referrer") {
      await (phone && native ? share : copy).waitFor();
      assert.equal(await share.count(), phone && native ? 1 : 0, `${name}: Share gating`);
    }
    const before = await deviceRecord(page);
    assert.deepEqual({ reads: before.reads, copies: before.copies, shares: before.shares, haptics: before.haptics },
      { reads: 0, copies: [], shares: [], haptics: [] }, `${name}: no automatic device calls`);
    const image = await capture(page, output, name, phone && native ? [audience === "seeker" ? paste : share] : []);
    report.captures.push(image.receipt);
    if (!phone) {
      const key = `${audience}-${viewport.width}`;
      if (!native) desktop.set(key, image.bytes);
      else {
        const beforeBytes = desktop.get(key);
        const a = await sharp(beforeBytes).ensureAlpha().raw().toBuffer();
        const b = await sharp(image.bytes).ensureAlpha().raw().toBuffer();
        assert.equal(a.length, b.length, `${key}: same pixel dimensions`);
        let changedChannels = 0;
        for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) changedChannels += 1;
        report.desktopComparisons.push({ name: key, byteIdentical: beforeBytes.equals(image.bytes), changedChannels });
        assert.equal(changedChannels, 0, `${key}: native on/off must be pixel-identical`);
        assert.ok(beforeBytes.equals(image.bytes), `${key}: PNG bytes must be identical`);
      }
    }
    if (audience === "seeker" && phone && native) {
      const navigationEntries = await page.evaluate(() => performance.getEntriesByType("navigation").length);
      await page.setViewportSize({ width: 1280, height: 800 });
      await paste.waitFor({ state: "detached" });
      await page.setViewportSize(viewport);
      await paste.waitFor();
      assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation").length), navigationEntries);
      report.cases.push({ name: `${name}-resize`, phoneDesktopPhoneWithoutReload: true });
      if (viewport.width === 390) {
        await deviceMode(page, { readMode: "denied" });
        await paste.click();
        await page.getByText("Nothing to paste. Copy the job link, or press and hold the field to paste.", { exact: true }).waitFor();
        assert.equal(await page.getByRole("textbox", { name: "Job link", exact: true }).inputValue(), "");
        report.captures.push((await capture(page, output, `${name}-paste-denied`)).receipt);
        report.cases.push({ name: `${name}-paste-denied`, fieldUnchanged: true, manualPasteGuidance: true });
        await deviceMode(page, { readMode: "success" });
      }
      const readsBeforeTap = (await deviceRecord(page)).reads;
      await paste.click();
      assert.equal(await page.getByRole("textbox", { name: "Job link", exact: true }).inputValue(), JOB_URL);
      await page.getByText("From the posting: Proof Engineer at Native Fixture", { exact: true }).first().waitFor();
      const after = await deviceRecord(page);
      assert.equal(after.reads - readsBeforeTap, 1);
      report.cases.push({ name: `${name}-paste`, readsForValidTap: after.reads - readsBeforeTap, fieldMatchesFixture: true, previewShown: true });
      report.captures.push((await capture(page, output, `${name}-pasted`)).receipt);
    }
    if (audience === "referrer" && phone && native) {
      await share.click();
      assert.deepEqual((await deviceRecord(page)).shares, [{ title: "My referral link on SkipWait", url: OWN_LINK }]);
      assert.deepEqual((await deviceRecord(page)).copies, []);
      await deviceMode(page, { shareMode: "cancel" });
      await share.click();
      assert.deepEqual((await deviceRecord(page)).copies, [], "Cancellation must not copy");
      assert.equal(await panel.getByText("Link copied.", { exact: true }).count(), 0);
      await deviceMode(page, { shareMode: "error" });
      await share.click();
      await panel.getByText("Link copied.", { exact: true }).waitFor();
      assert.deepEqual((await deviceRecord(page)).copies, [OWN_LINK]);
      report.cases.push({ name: `${name}-share`, methodsAfterThreeTaps: (await deviceRecord(page)).shares.length,
        cancellationCopies: 0, errorFallbackCopies: 1, status: "Link copied." });
      // One recovery capture is enough; both widths assert the same behaviour.
      if (viewport.width === 390) report.captures.push((await capture(page, output, `${name}-copy-recovery`)).receipt);
      if (viewport.width === 390) {
        await deviceMode(page, { copyMode: "denied" });
        await share.click();
        await panel.getByText("Copy is unavailable in this browser. Select the link above and copy it.", { exact: true }).waitFor();
        assert.deepEqual((await deviceRecord(page)).copies, [OWN_LINK]);
        report.captures.push((await capture(page, output, `${name}-manual-copy`)).receipt);
        report.cases.push({ name: `${name}-manual-copy`, failedShareAndCopy: true, truthfulManualCopyGuidance: true });
        await context.setOffline(true);
        await page.getByTestId("goal-offline-state").waitFor();
        assert.equal(await page.evaluate(() => navigator.onLine), false);
        assert.equal(await panel.getByRole("button", { name: "Pause link", exact: true }).getAttribute("aria-disabled"), "true");
        await panel.getByTestId("referral-link-url").waitFor();
        report.captures.push((await capture(page, output, `${name}-offline`)).receipt);
        report.cases.push({ name: `${name}-offline`, navigatorOnline: false, cachedLinkRetained: true, pauseDisabled: true });
        await context.setOffline(false);
      }
      const navigationEntries = await page.evaluate(() => performance.getEntriesByType("navigation").length);
      await page.setViewportSize({ width: 1280, height: 800 });
      await copy.waitFor();
      assert.equal(await share.count(), 0);
      await page.setViewportSize(viewport);
      await share.waitFor();
      assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation").length), navigationEntries);
      report.cases.push({ name: `${name}-resize`, phoneDesktopPhoneWithoutReload: true });
    }
    if (audience === "referrer" && !(phone && native)) {
      await copy.click();
      await panel.getByText("Link copied.", { exact: true }).waitFor();
      const recorded = await deviceRecord(page);
      assert.deepEqual(recorded.shares, []);
      assert.deepEqual(recorded.copies, [OWN_LINK]);
      report.cases.push({ name: `${name}-copy`, nativeShares: 0, copies: 1 });
    }
    report.apiFixtures.push({ name, unprovidedPaths: api.unmocked, interceptedWrites: api.writes });
    report.pageErrors.push(...errors.map(error => ({ name, error })));
    await context.close();
  }
  assert.equal(report.captures.length, 18);
  assert.deepEqual(report.pageErrors, []);
  assert.equal(hash(nativePath), nativeHash, "Production native source must be untouched");
  assert.equal(hash(manifestPath), manifestHash, "Static manifest must be untouched");
} catch (error) {
  report.failure = error instanceof Error ? error.message : "Runner failed";
  throw error;
} finally {
  await browser?.close();
  await vite.close();
  rmSync(scratch, { recursive: true, force: true });
  writeFileSync(resolve(output, "receipt.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ sourceCommit, captures: report.captures.length, cases: report.cases.length,
    desktopComparisons: report.desktopComparisons, pageErrors: report.pageErrors, failure: report.failure, output }));
}
