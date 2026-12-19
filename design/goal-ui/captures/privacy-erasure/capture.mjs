// Run from the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/privacy-erasure/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { createServer } from "vite";
import { encodeErasureResolution, erasureCompletionResponseSchema, ERASURE_FAILURE_COPY, ERASURE_STEPS } from "../../../../shared/privacyErasure.ts";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../..");
const relativeFolder = path.relative(root, folder).split(path.sep).join("/");
const expectedAuthError = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
const timestamp = "2026-12-02T09:00:00.000Z";
const viewports = [{ width: 1280, height: 900 }, { width: 375, height: 812 }, { width: 390, height: 844 }];
const manifest = {
  kind: "synthetic-source-ui-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/goal/admin-people/GoalAdminPrivacyRequests.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, completionProp: true, productFlagChanged: false, liveProviders: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/storage/provider/email erasure", "Screen-reader or axe audit", "Empty/error/offline/slow-network scenarios", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

function initialRequest() {
  return { id: 8, kind: "erasure", status: "in_review", resolution: "Identity review started", userId: 12, requesterName: null, requesterEmail: null, createdAt: "2026-12-01T09:00:00.000Z", updatedAt: timestamp, reviewedAt: timestamp };
}

function completion(attempt) {
  const incomplete = attempt === 1;
  const log = incomplete
    ? { v: 1, s: "dddfpppp", f: "documents_deleted", r: "storage_unconfirmed", n: 1, at: timestamp }
    : { v: 1, s: "dddddddd", n: 2, at: timestamp };
  return erasureCompletionResponseSchema.parse({
    request: { id: 8, status: incomplete ? "in_review" : "completed", resolution: encodeErasureResolution("Identity review started", log) },
    erasure: { outcome: incomplete ? "incomplete" : "completed", failedStep: incomplete ? "documents_deleted" : null, reason: incomplete ? "storage_unconfirmed" : null },
  });
}

async function assertAttribute(locator, name, expected) {
  assert.equal(await locator.getAttribute(name), expected);
}

async function capture(page, result, state) {
  await page.evaluate(async () => { await document.fonts.ready; });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  result.states.push({ state, overflow });
  const file = `${state}-${result.viewport.width}.png`;
  await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
  manifest.screenshots.push(`${relativeFolder}/${file}`);
  assert.ok(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport, `${state}: horizontal overflow at ${result.viewport.width}`);
}

async function runViewport(viewport, origin) {
  const result = { viewport, status: "running", states: [], api: { reads: 0, writes: 0, unexpected: [] }, expectedConsoleErrors: [], unexpectedConsoleErrors: [], console: [], pageErrors: [], blockedExternal: [], failedRequests: [] };
  manifest.scenarios.push(result);
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
  let requestRow = initialRequest();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("console", message => {
    const entry = { type: message.type(), text: message.text() };
    if (entry.type === "error" && entry.text === expectedAuthError) result.expectedConsoleErrors.push(entry);
    else if (entry.type === "error" || entry.type === "warning") result.unexpectedConsoleErrors.push(entry);
    else result.console.push(entry);
  });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  page.on("requestfailed", request => result.failedRequests.push({ method: request.method(), path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      result.blockedExternal.push({ method: request.method(), origin: url.origin, path: url.pathname });
      await route.abort("blockedbyclient");
      return;
    }
    if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
    if (request.method() === "GET" && url.pathname === "/api/admin/privacy-requests" && url.search === "?limit=100") {
      result.api.reads++;
      await route.fulfill({ json: { requests: [requestRow] } });
      return;
    }
    if (request.method() === "POST" && url.pathname === "/api/admin/privacy-requests/8/review" && !url.search) {
      assert.deepEqual(request.postDataJSON(), { status: "completed" });
      assert.equal(request.headers().authorization, undefined, "Fixture must send no bearer token");
      assert.equal(request.headers().cookie, undefined, "Fixture must send no session cookie");
      result.api.writes++;
      assert.ok(result.api.writes <= 2, "Completion duplicated");
      const response = completion(result.api.writes);
      requestRow = { ...requestRow, ...response.request };
      await route.fulfill({ status: 200, json: response });
      return;
    }
    result.api.unexpected.push({ method: request.method(), path: url.pathname });
    await route.fulfill({ status: 500, json: { error: "Unexpected API request in synthetic fixture" } });
  });
  try {
    await page.goto(`${origin}/${relativeFolder}/fixture.html`, { waitUntil: "networkidle" });
    await page.getByText("Synthetic UI fixture — not signed-in live or provider proof", { exact: true }).waitFor();
    const queue = page.getByRole("region", { name: "Privacy requests", exact: true });
    const pick = queue.getByRole("button", { name: /Account deletion review.*User 12/ });
    await pick.focus();
    await page.keyboard.press("Enter");
    const checkbox = page.getByRole("checkbox", { name: "I checked that this request came from the account holder, and the account should be erased.", exact: true });
    const complete = page.getByRole("button", { name: "Complete erasure", exact: true });
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), false);
    await assertAttribute(complete, "aria-disabled", "true");
    await complete.focus();
    await page.keyboard.press("Enter");
    assert.equal(result.api.writes, 0, "Unconfirmed action must not write");
    assert.equal(await page.getByRole("region", { name: "Erasure steps", exact: true }).getByRole("listitem").count(), ERASURE_STEPS.length);
    await capture(page, result, "confirmation-before");

    await checkbox.focus();
    await page.keyboard.press("Space");
    assert.equal(await checkbox.isChecked(), true);
    await assertAttribute(complete, "aria-disabled", null);
    await capture(page, result, "confirmation-ready");
    await complete.focus();
    await page.keyboard.press("Enter");
    const retry = page.getByRole("button", { name: "Retry erasure", exact: true });
    await retry.waitFor();
    await page.getByText(ERASURE_FAILURE_COPY.storage_unconfirmed, { exact: true }).waitFor();
    const steps = page.getByRole("region", { name: "Erasure steps", exact: true });
    const failedStep = steps.getByRole("listitem").filter({ hasText: "Resumes, documents and exports deleted" });
    assert.match(await failedStep.innerText(), /Failed/);
    assert.equal(await steps.getByText("Done", { exact: true }).count(), 3);
    assert.equal(await steps.getByText("Not started", { exact: true }).count(), 4);
    assert.equal(await queue.getByText("In review", { exact: true }).count(), 1);
    assert.equal(result.api.writes, 1);
    assert.equal(await retry.isVisible(), true);
    await assertAttribute(retry, "aria-disabled", null);
    await capture(page, result, "failed-step");

    await retry.focus();
    await page.keyboard.press("Enter");
    const done = page.getByRole("button", { name: "Erasure complete", exact: true });
    await done.waitFor();
    await assertAttribute(done, "aria-disabled", "true");
    assert.equal(await steps.getByText("Done", { exact: true }).count(), ERASURE_STEPS.length);
    assert.equal(await queue.getByText("Completed", { exact: true }).count(), 1);
    assert.equal(await checkbox.count(), 0);
    assert.equal(await retry.count(), 0);
    assert.equal(await page.getByText(ERASURE_FAILURE_COPY.storage_unconfirmed, { exact: true }).count(), 0);
    await done.focus();
    await page.keyboard.press("Enter");
    await capture(page, result, "completed");
    assert.equal(result.api.writes, 2);
    assert.equal(result.api.reads, 1);
    assert.ok(result.expectedConsoleErrors.length >= 1, "Expected SDK-free auth fallback must be recorded");
    for (const entries of [result.api.unexpected, result.unexpectedConsoleErrors, result.pageErrors, result.blockedExternal, result.failedRequests]) assert.equal(entries.length, 0, JSON.stringify(entries));
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally { await context.close(); }
}

try {
  assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
  await mkdir("/private/tmp/opencode", { recursive: true });
  cacheDir = await mkdtemp("/private/tmp/opencode/privacy-erasure-ui-");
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
  console.log(JSON.stringify({ status: manifest.status, viewports: manifest.scenarios.length, screenshots: manifest.screenshots.length, manifest: `${relativeFolder}/manifest.json`, error: manifest.error ?? null }, null, 2));
}
