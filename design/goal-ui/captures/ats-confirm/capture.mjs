// Run from the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/ats-confirm/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { createServer } from "vite";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../..");
const relativeFolder = path.relative(root, folder).split(path.sep).join("/");
const requestId = 42;
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 700 }];
const states = [
  { name: "reported-seeker", viewer: "seeker", response: { state: "reported_by_referrer" } },
  {
    name: "confirmed-seeker", viewer: "seeker",
    response: { state: "confirmed_from_ats_receipt", provider: "greenhouse", headerTimestamp: "2026-12-06T10:30:00.000Z" },
  },
  { name: "reported-referrer", viewer: "referrer", response: { state: "reported_by_referrer" } },
  { name: "load-error", viewer: "seeker", error: true },
  { name: "offline", viewer: "seeker", response: { state: "reported_by_referrer" }, offline: true },
];
const manifest = {
  kind: "synthetic-source-ui-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/components/requests/AtsProofBadge.tsx",
  switchState: "ATS_RECEIPT_PROOF_ENABLED=true (source constant at this commit)",
  safety: { configFile: false, envDir: false, syntheticAuth: true, productFlagChanged: false, liveProviders: false, dkimVerificationClaimed: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Real DKIM .eml verification (covered by server/atsReferralProof.test.ts fixtures)", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

async function capture(page, result, state) {
  await page.evaluate(async () => { await document.fonts.ready; });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  result.states.push({ state, overflow });
  const file = `${state}-${result.viewport.width}.png`;
  await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
  manifest.screenshots.push(`${relativeFolder}/${file}`);
  assert.ok(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport, `${state}: horizontal overflow at ${result.viewport.width}`);
}

async function runState(context, origin, viewport, state) {
  const result = { viewport, state: state.name, states: [], api: { reads: 0, unexpected: [] }, pageErrors: [], failedRequests: [], status: "running" };
  const page = await context.newPage();
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) { result.api.unexpected.push({ method: request.method(), origin: url.origin, path: url.pathname }); await route.abort("blockedbyclient"); return; }
    if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
    if (request.method() === "GET" && url.pathname === `/api/company-referrals/${requestId}/ats-proof` && !url.search) {
      result.api.reads += 1;
      if (state.error) { await route.fulfill({ status: 500, json: { error: "Synthetic failure" } }); return; }
      await route.fulfill({ status: 200, json: state.response });
      return;
    }
    result.api.unexpected.push({ method: request.method(), path: url.pathname });
    await route.fulfill({ status: 500, json: { error: "Unexpected API request in synthetic fixture" } });
  });
  page.on("pageerror", error => result.pageErrors.push(String(error)));
  page.on("requestfailed", request => { if (!state.offline) result.failedRequests.push(`${request.method()} ${request.url()}`); });
  try {
    await page.goto(`${origin}/${relativeFolder}/fixture.html?viewer=${state.viewer}&requestId=${requestId}`, { waitUntil: "networkidle" });
    await page.getByText("Synthetic UI fixture — not signed-in live or provider proof", { exact: true }).waitFor();
    const badge = page.getByRole("region", { name: "ATS referral receipt", exact: true });
    await badge.waitFor();
    if (state.offline) {
      await context.setOffline(true);
      await badge.getByText("You’re offline. Reconnect to check the ATS receipt.", { exact: true }).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    } else if (state.error) {
      await badge.getByRole("alert").getByText("We couldn’t load the ATS receipt status. Try again.", { exact: true }).waitFor();
      const retry = badge.getByRole("button", { name: "Try again", exact: true });
      assert.equal(await retry.isVisible(), true);
      await retry.focus();
    } else if (state.response.state === "confirmed_from_ats_receipt") {
      await badge.getByText("Confirmed from ATS referral receipt", { exact: true }).waitFor();
      assert.equal(await badge.getByRole("button", { name: "Check receipt", exact: true }).count(), 0);
    } else {
      await badge.getByText("Reported submitted by referrer", { exact: true }).waitFor();
      const upload = badge.getByRole("button", { name: "Check receipt", exact: true });
      if (state.viewer === "seeker") {
        const input = badge.getByLabel("Add your ATS receipt email (optional)", { exact: true });
        await input.waitFor();
        assert.equal(await upload.isDisabled(), true, "Check receipt stays disabled until a file is chosen");
        await input.focus();
      } else {
        assert.equal(await upload.count(), 0, "Only the seeker may upload a receipt");
      }
    }
    await capture(page, result, state.name);
    assert.equal(result.api.reads, 1, "Badge reads its status once");
    for (const entries of [result.api.unexpected, result.pageErrors, result.failedRequests]) assert.equal(entries.length, 0, JSON.stringify(entries));
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    await page.close();
    manifest.scenarios.push(result);
  }
}

async function runViewport(viewport, origin) {
  for (const state of states) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 });
    try { await runState(context, origin, viewport, state); }
    finally { await context.close(); }
  }
}

try {
  assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
  await mkdir("/private/tmp/opencode", { recursive: true });
  cacheDir = await mkdtemp("/private/tmp/opencode/ats-confirm-ui-");
  server = await createServer({
    configFile: false, envDir: false, envPrefix: "FIXTURE_NEVER_LOAD_", root, publicDir: path.join(root, "client/public"), cacheDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") } },
    define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""), "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""), "import.meta.env.VITE_SENTRY_DSN": JSON.stringify("") },
    css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.join(folder, "fixture.html")] },
    server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, open: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1");
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-domain-reliability"] });
  manifest.browser = browser.version();
  for (const viewport of viewports) await runViewport(viewport, `http://127.0.0.1:${address.port}`);
  manifest.status = "passed";
} catch (error) {
  manifest.status = "failed";
  manifest.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  manifest.finishedAt = new Date().toISOString();
  await writeFile(path.join(folder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ status: manifest.status, viewports: new Set(manifest.scenarios.map(s => s.viewport.width)).size, screenshots: manifest.screenshots.length, manifest: `${relativeFolder}/manifest.json`, error: manifest.error ?? null }, null, 2));
}
