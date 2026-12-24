#!/usr/bin/env node
// Prepare: node --check design/goal-ui/captures/saved-alerts-retire/journey.mjs
// After the primary's fresh build (run from the task worktree):
// node design/goal-ui/captures/saved-alerts-retire/journey.mjs --offline-copy '<exact SavedAlerts offline sentence>'
// Optional: --baseURL http://127.0.0.1:16493 (already-running local preview),
// --port 16493, --public /absolute/fresh/dist/public, --run <new-directory-name>,
// --expected-head <build-head>, --expected-source-sha <SavedAlerts SHA-256>.
// All output stays in runs/<new-name>/; before/, fixtures/, preview.mjs stay read-only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createProof, fileHashes } from "./journey-checks.mjs";
import { AUTH_WARNING, HTTP_500, installNetwork } from "./journey-network.mjs";
import { buildSnapshot, localOrigin, startPreview } from "./journey-preview.mjs";
import { capturePopulated, runJourney } from "./journey-steps.mjs";

const taskDir = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const relativeDir = path.relative(root, taskDir);
const sourceFiles = ["client/src/components/alerts/SavedAlerts.tsx", "client/src/components/alerts/seekerAlertsApi.ts",
  "client/src/pages/goal/alerts/GoalAlerts.tsx", "client/src/components/goal/GoalButton.tsx", "client/src/components/goal/GoalField.tsx",
  "client/src/components/alerts/savedAlerts.test.tsx", "client/src/pages/alertsGoal.test.tsx", "scripts/kit-screens/capture.mjs"];
const evidenceFiles = ["journey.mjs", "journey-preview.mjs", "journey-network.mjs", "journey-checks.mjs", "journey-steps.mjs",
  "fixtures/empty.json", "fixtures/new-form.json", "fixtures/populated.json", "fixtures/save-failure.json", "before/receipt.json"].map(file => path.join(relativeDir, file));
const viewports = [
  { width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { width: 320, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
];

function argumentsFor(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    assert.ok(["--offline-copy", "--baseURL", "--port", "--public", "--run", "--expected-head", "--expected-source-sha"].includes(key) && argv[index + 1], `Unknown/missing argument: ${key}`);
    assert.ok(!(key in options), `Duplicate argument: ${key}`);
    options[key] = argv[index + 1];
  }
  assert.ok(options["--offline-copy"]?.trim(), "Supply --offline-copy with the source worker's exact SavedAlerts offline sentence");
  return options;
}

async function openContext(browser, spec, origin, fixture, snapshot) {
  const { deviceScaleFactor, isMobile, hasTouch, ...viewport } = spec;
  const context = await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch, serviceWorkers: "block",
    reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata" });
  // Opaque-origin documents that appear during the run deny localStorage; the consent/language marks only matter on the app document.
  await context.addInitScript(entries => { try { for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value)); } catch { /* opaque-origin document */ } }, fixture.localStorage);
  const api = await installNetwork(context, origin, fixture, snapshot.hashes);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date("2026-10-08T04:30:00.000Z"));
  return { context, page, api };
}

async function main() {
  const options = argumentsFor(process.argv.slice(2));
  const runName = options["--run"] || `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  assert.ok(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(runName), "Run name must be a new simple directory name");
  const output = path.join(taskDir, "runs", runName);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" }).trim();
  const sourceSha256 = await fileHashes(root, [...sourceFiles, ...evidenceFiles]);
  if (options["--expected-head"]) assert.equal(head, options["--expected-head"], "Build/source HEAD changed");
  if (options["--expected-source-sha"]) assert.equal(sourceSha256[sourceFiles[0]], options["--expected-source-sha"], "SavedAlerts source changed since the primary's build");
  const publicDir = path.resolve(options["--public"] || path.join(root, "dist/public"));
  const sourceTime = (await stat(path.join(root, sourceFiles[0]))).mtimeMs;
  const snapshot = await buildSnapshot(publicDir, sourceTime);
  const fixture = JSON.parse(await readFile(path.join(taskDir, "fixtures/populated.json"), "utf8"));
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(output); // EEXIST deliberately refuses to overwrite an earlier run.
  const receipt = { version: 1, task: "D-048-K-kit-saved-alerts", primary: "GPT-6.1 Sol · 9543", route: "/alerts", stage: "local-fictional-browser-proof",
    startedAt: new Date().toISOString(), head, branch, node: process.version, sourceSha256, build: { sha256: snapshot.sha256, fileCount: snapshot.fileCount, inspected: snapshot.inspected },
    isolation: { freshContexts: true, serviceWorkers: "blocked", externalRequests: "refused and fail run", publicApi: "fixture-only", alertApi: "deferred fixture replies", realProviderCalls: false },
    consoleAllowlist: [{ exact: AUTH_WARNING, reason: "SDK-free local server-session fixture" }, { exact: HTTP_500, reason: "Only a recorded intentional 500 on the exact SavedAlerts path" }, { prefix: "[API Query Error] Error: We could not load your saved alerts", reason: "Global query-error logger for the same planned initial 500" }],
    offlineCopy: options["--offline-copy"], viewports: [], passed: false, canonicalSignedInAcceptance: "not performed by this local harness" };
  let server;
  let browser;
  try {
    server = options["--baseURL"] ? { origin: localOrigin(options["--baseURL"]), close: async () => {} } : await startPreview(publicDir, snapshot, Number(options["--port"] || 16493));
    receipt.origin = server.origin;
    browser = await chromium.launch();
    for (const spec of viewports) {
      for (const scenario of ["journey", "populated"]) {
        const { context, page, api } = await openContext(browser, spec, server.origin, fixture, snapshot);
        const proof = createProof(page, output, root, spec.width);
        const viewportReceipt = { scenario, ...spec, ...proof.report, network: api.report, passed: false };
        receipt.viewports.push(viewportReceipt);
        try {
          if (scenario === "journey") await runJourney(page, context, api, proof, server.origin, options["--offline-copy"]);
          else await capturePopulated(page, api, proof, server.origin, fixture);
          api.assertClean();
        } finally { api.cancel(); await context.close(); }
        api.assertClean();
        viewportReceipt.passed = true;
      }
      console.log(JSON.stringify({ viewport: spec.width, passed: true, output: path.relative(root, output) }));
    }
    assert.deepEqual(await fileHashes(root, [...sourceFiles, ...evidenceFiles]), sourceSha256, "Source, harness, fixture or baseline receipt changed during the run");
    assert.equal((await buildSnapshot(publicDir, sourceTime)).sha256, snapshot.sha256, "Build changed during the run");
    assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), head, "HEAD changed during the run");
    receipt.passed = true;
  } catch (error) {
    receipt.failure = { name: error instanceof Error ? error.name : "Error", message: (error instanceof Error ? error.message : "Journey failed").replaceAll(root, "<repo>").replace(/https?:\/\/\S+/g, "<url>").slice(0, 400) };
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (server) await server.close();
    receipt.finishedAt = new Date().toISOString();
    await writeFile(path.join(output, "receipt.json"), JSON.stringify(receipt) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ passed: receipt.passed, receipt: path.relative(root, path.join(output, "receipt.json")), captures: receipt.viewports.reduce((count, item) => count + item.captures.length, 0), failure: receipt.failure }));
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Browser proof setup failed"); process.exitCode = 1; });
