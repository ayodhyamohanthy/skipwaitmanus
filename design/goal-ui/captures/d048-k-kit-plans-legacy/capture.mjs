// Syntax only while runtime work is in progress. Once ready, from repo root:
// node --import tsx design/goal-ui/captures/d048-k-kit-plans-legacy/capture.mjs after all
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { addDiagnostic, apiFixture, baselineNames, cases, checkoutReceipt, clockTime, consoleDiagnostic, fixtureController, localFontFixture, pendingKey, safeMessage, safePath } from "./captureFixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../../../..");
const phase = process.argv[2] ?? "before", selection = process.argv[3] ?? (phase === "before" ? "baseline" : "all");
assert.ok(["before", "after"].includes(phase), "phase must be before or after");
assert.ok(["baseline", "all", ...cases.map(sample => sample.name)].includes(selection), "unknown capture selection");
const selected = cases.filter(sample => selection === "all" || (selection === "baseline" ? baselineNames.includes(sample.name) : sample.name === selection));
const base = "http://127.0.0.1:33146", after = phase === "after";
const receiptFile = path.join(here, `${phase}${selection === "baseline" ? "" : `-${selection}`}-receipt.json`);
if (!after) assert.equal(await access(receiptFile).then(() => true, () => false), false, "before evidence already exists; never overwrite it");
if (!after) for (const sample of selected) for (const width of [1280, 390, 320]) {
  assert.equal(await access(path.join(here, `before-${sample.name}-${width}.png`)).then(() => true, () => false), false, "before screenshot already exists; never overwrite it");
}
const sha256 = data => createHash("sha256").update(data).digest("hex");
const sourcePaths = ["client/src/pages/Plans.tsx", "client/src/components/plans/PendingCheckoutReturn.tsx", "client/src/components/plans/PlanCards.tsx", "client/src/components/plans/PlansCredits.tsx", "capture.mjs", "captureFixtures.mjs"];
const sourceHashes = async () => Object.fromEntries(await Promise.all(sourcePaths.map(async source => [source, sha256(await readFile(path.join(source.startsWith("client/") ? root : here, source)))])));
const receipt = {
  task: "D-048-K-kit-plans-legacy", phase, selection, base, synthetic: true,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  sourceHashes: await sourceHashes(), generatedAt: new Date().toISOString(),
  scope: "Local Vite; all APIs intercepted; no provider or production requests; false rollback flag and installed font responses overridden only in each browser context.",
  comparison: "The committed before receipt is immutable. After uses full ledger/slots fixtures and real installed fonts; image hashes are artifact integrity, not pixel parity. referrer is unchanged V2; legacy-referrer separately covers the migrated rollback page.",
  clock: after ? clockTime.toISOString() : "real", results: [],
};
const save = () => writeFile(receiptFile, JSON.stringify(receipt, null, 2) + "\n");
const recoveryCalls = controller => controller.calls.filter(call => call.path === "/api/chargebee/subscription-recovery");
const cancellationCalls = controller => controller.calls.filter(call => call.path === "/api/chargebee/subscription-cancel");
// Node-side polling only advances the page's deterministic clock, never sleeps
// through the product's 2.5s/7.5s retry windows or uses an unbounded wait.
async function until(page, predicate, message, step = 25) {
  await expect.poll(async () => { if (after) await page.clock.runFor(step); return predicate(); }, { timeout: 20000, message }).toBe(true);
}
async function keyboardActivate(page, locator) {
  await locator.focus(); await expect(locator).toBeFocused(); await page.keyboard.press("Enter");
}
async function verifyActive(page) {
  await until(page, () => page.getByRole("heading", { name: "Start", exact: true }).isVisible(), "active Start plan");
  for (const [label, value] of [["Open referral slots used", "25"], ["Credits used", "25"], ["Plan credits expiring", "0"]]) {
    const meter = page.getByRole("meter", { name: label, exact: true });
    await expect(meter).toHaveAttribute("aria-valuenow", value);
  }
  await expect(page.getByText("2 of 8", { exact: true })).toBeVisible();
  await expect(page.getByText("3 of 12", { exact: true })).toBeVisible();
  await expect(page.getByText("Your plan is active", { exact: true })).toBeVisible();
}
async function prepare(page, sample, controller, result) {
  if (sample.ready) await until(page, () => page.getByRole("heading", { name: sample.ready, exact: !sample.rollback }).first().isVisible(), `${sample.name} heading`);
  else await until(page, () => page.locator("main").first().isVisible(), `${sample.name} main`);
  if (!after) return;
  if (sample.hold) {
    await until(page, () => controller.holds.includes(sample.hold), `${sample.hold} read is deferred`);
    await page.clock.runFor(500);
    if (sample.hold === "auth") assert.equal(controller.calls.filter(call => ["/api/credits/summary", "/api/company-referrals/mine"].includes(call.path)).length, 0, "no account reads before auth settles");
    assert.equal(await page.getByRole("heading", { name: "Start", exact: true }).count(), 0, "no invented active plan while loading");
    assert.equal(await page.getByRole("meter").count(), 0, "no invented account usage while loading");
    result.deferredRead = sample.hold;
  }
  if (sample.active && !sample.verified) await verifyActive(page);
  if (sample.cancel) {
    assert.equal(cancellationCalls(controller).length, 0);
    await keyboardActivate(page, page.getByRole("button", { name: "Cancel renewal", exact: true }));
    const confirm = page.getByRole("button", { name: "Yes, cancel renewal", exact: true });
    await until(page, () => confirm.isVisible(), "cancellation confirmation");
    assert.equal(cancellationCalls(controller).length, 0, "opening confirmation must not write");
    if (sample.cancel !== "confirm") {
      await keyboardActivate(page, confirm);
      if (sample.cancel === "success") await until(page, () => page.getByText("Renewal is off", { exact: true }).isVisible(), "confirmed renewal cancellation");
      else {
        const alert = page.getByRole("alert").filter({ hasText: "We couldn’t reach skipwait.me. Check your connection and try again." });
        await until(page, () => alert.isVisible(), "honest cancellation network error");
        await expect(page.getByText("Your plan is active", { exact: true })).toBeVisible();
      }
      assert.equal(cancellationCalls(controller).length, 1);
    }
  }
  if (sample.catalogFailure) await until(page, () => page.getByRole("button", { name: "Try again", exact: true }).isVisible(), "catalog outage retry", 1000);
  if (sample.recovery) {
    await until(page, () => recoveryCalls(controller).length >= 1, "initial recovery request");
    if (sample.recovery === "network-exhausted") {
      for (const [delay, count] of [[2500, 2], [7500, 3]]) {
        await page.clock.runFor(delay);
        await until(page, () => recoveryCalls(controller).length === count, `recovery attempt ${count}`, 1000);
      }
    }
    // Terminal, exhausted and in-flight states must all ignore later focus.
    for (let index = 0; index < 3; index += 1) await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.clock.runFor(15000);
    result.focusAfterRecovery = true;
  }
}
async function assertCallsAndReceipt(page, sample, controller, result) {
  const expectedRecovery = sample.recovery === "network-exhausted" ? 3 : sample.recovery ? 1 : 0;
  assert.equal(recoveryCalls(controller).length, expectedRecovery, "recovery retry budget, including focus");
  const stored = checkoutReceipt(sample), clear = ["activated", "cancelled"].includes(sample.recovery);
  const saved = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "null"), pendingKey);
  assert.deepEqual(saved, clear ? null : stored, "only activation or cancellation clears the receipt");
  for (const call of recoveryCalls(controller)) assert.deepEqual(call.body, { hostedPageId: stored.hostedPageId, role: stored.role });
  const expectedCancellation = ["success", "failure"].includes(sample.cancel) ? 1 : 0;
  assert.equal(cancellationCalls(controller).length, expectedCancellation);
  const billingWrites = controller.calls.filter(call => call.method !== "GET" && call.path.startsWith("/api/chargebee/"));
  assert.equal(billingWrites.length, expectedRecovery + expectedCancellation, "no checkout, purchase or other billing write");
  if (sample.verified) {
    assert.equal(billingWrites.length, 0, "legacy referrer never purchases or cancels");
    assert.equal(await page.getByRole("button", { name: /cancel renewal|checkout|buy|upgrade|gift/i }).count(), 0);
  }
  result.recoveryCalls = expectedRecovery; result.cancellationCalls = expectedCancellation; result.receiptRetained = saved !== null;
}
async function accessibility(page, result) {
  let control = page.locator("main a[href]:visible, main button:enabled:visible").first();
  const inPage = await control.count() > 0;
  if (!inPage) control = page.locator("a[href]:visible, button:enabled:visible").first();
  await control.focus(); await expect(control).toBeFocused();
  await page.keyboard.press("Tab"); assert.equal(await control.evaluate(el => el === document.activeElement), false, "Tab must move focus");
  await page.keyboard.press("Shift+Tab"); await expect(control).toBeFocused();
  result.keyboard = { scope: inPage ? "page" : "shell while loading", tabMoves: true, reverseTabReturns: true, focus: await control.evaluate(el => ({ visible: el.matches(":focus-visible"), outline: getComputedStyle(el).outlineStyle, outlineWidth: getComputedStyle(el).outlineWidth, shadow: getComputedStyle(el).boxShadow })) };
  // axe uses browser timers internally. Recovery budgets have settled before
  // this scan; recheck their counts afterward rather than stall axe's timers.
  await page.clock.resume();
  try {
    const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    result.axe = { violations: scan.violations.map(rule => ({ id: rule.id, impact: rule.impact, nodes: rule.nodes.map(node => ({ target: node.target, summary: safeMessage(node.failureSummary) })) })), incomplete: scan.incomplete.map(rule => ({ id: rule.id, nodes: rule.nodes.length })) };
  } finally {
    const pauseAt = await page.evaluate(() => Date.now() + 60000);
    await page.clock.pauseAt(new Date(pauseAt));
  }
}
async function afterSnapshot(page, sample, controller, result) {
  if (sample.cancel === "confirm") {
    await keyboardActivate(page, page.getByRole("button", { name: "Keep plan", exact: true }));
    await until(page, () => page.getByRole("button", { name: "Cancel renewal", exact: true }).isVisible(), "Keep plan dismisses confirmation");
    assert.equal(cancellationCalls(controller).length, 0); result.keepPlanWithoutWrite = true;
  }
  if (sample.catalogFailure) {
    const reads = controller.calls.filter(call => call.path === "/api/plans/catalog").length;
    controller.catalogHealthy = true;
    await keyboardActivate(page, page.getByRole("button", { name: "Try again", exact: true }));
    await until(page, async () => controller.calls.filter(call => call.path === "/api/plans/catalog").at(-1)?.status === 200 && !(await page.getByRole("button", { name: "Try again", exact: true }).isVisible()), "catalog retry recovers");
    assert.equal(controller.calls.filter(call => call.path === "/api/plans/catalog").length, reads + 1);
    result.catalogRetryRecovered = true;
  }
}

await mkdir(here, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 60000 });
try {
  for (const sample of selected) for (const width of [1280, 390, 320]) {
    const viewport = { width, height: width === 1280 ? 900 : width === 390 ? 844 : 568 };
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block" });
    const controller = fixtureController(), result = { name: sample.name, route: sample.route, viewport, rollback: Boolean(sample.rollback), unchangedV2: Boolean(sample.unchangedV2), diagnostics: [], fontFixtures: [], moduleOverrides: [], initialReceipt: checkoutReceipt(sample) };
    receipt.results.push(result);
    let closing = false;
    try {
      await context.addInitScript(({ pendingKey, stored }) => { localStorage.setItem("skipwait:cookie-consent", "essential"); sessionStorage.removeItem(pendingKey); if (stored) sessionStorage.setItem(pendingKey, JSON.stringify(stored)); }, { pendingKey, stored: result.initialReceipt });
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        try {
          if (url.origin !== base) { addDiagnostic(result, { kind: "blocked-external", expected: false, path: safePath(url) }); return await route.abort("blockedbyclient"); }
          if (sample.rollback && url.pathname === "/src/lib/planFamilyFlag.ts") {
            result.moduleOverrides.push("PLAN_FAMILY_V2_CLIENT=false (browser only)");
            return await route.fulfill({ status: 200, contentType: "text/javascript", body: "export const PLAN_FAMILY_V2_CLIENT = false;" });
          }
          if (after) {
            const font = await localFontFixture(url);
            if (font) {
              const { body, ...evidence } = font;
              if (!result.fontFixtures.some(row => row.source === evidence.source)) result.fontFixtures.push(evidence);
              return await route.fulfill({ status: 200, contentType: font.contentType, body });
            }
          }
          if (!url.pathname.startsWith("/api/")) {
            if (!["GET", "HEAD"].includes(request.method())) {
              addDiagnostic(result, { kind: "blocked-non-api-write", expected: false, method: request.method(), path: safePath(url) });
              return await route.abort("blockedbyclient");
            }
            return await route.continue();
          }
          const fixture = await apiFixture(request, sample, phase, controller);
          if (fixture.abort) return await route.abort(fixture.abort);
          await route.fulfill({ status: fixture.status, contentType: "application/json", body: fixture.status === 204 ? "" : JSON.stringify(fixture.body) });
        } catch (error) {
          if (closing) return;
          addDiagnostic(result, { kind: "fixture-error", expected: false, path: safePath(url), message: safeMessage(error.message) });
          await route.fulfill({ status: 500, contentType: "application/json", body: "{\"error\":\"Capture fixture failed\"}" });
        }
      });
      const page = await context.newPage();
      page.on("console", message => {
        if (closing) return;
        const diagnostic = consoleDiagnostic(message);
        if (!diagnostic) return;
        // The app's QueryCache logs a failed read as "[API Query Error] ...". A read this
        // harness made fail on purpose (the catalog outage/offline states) is expected,
        // exactly like its expected http-error and request-failed diagnostics.
        const fromExpectedFailure = diagnostic.kind === "console-error" && message.text().startsWith("[API Query Error]") && controller.calls.some(call => call.expectedFailure);
        addDiagnostic(result, fromExpectedFailure ? { ...diagnostic, expected: true } : diagnostic);
      });
      page.on("pageerror", error => { if (!closing) addDiagnostic(result, { kind: "page-error", expected: false, message: safeMessage(error.message) }); });
      page.on("requestfailed", request => {
        if (closing) return;
        const url = new URL(request.url()), expected = controller.calls.some(call => call.method === request.method() && call.path === url.pathname && call.expectedFailure);
        addDiagnostic(result, { kind: "request-failed", path: safePath(url), expected, error: request.failure()?.errorText });
      });
      page.on("response", response => {
        if (closing || response.status() < 400) return;
        const url = new URL(response.url()), expected = controller.calls.some(call => call.path === url.pathname && call.status === response.status() && call.expectedFailure);
        addDiagnostic(result, { kind: "http-error", path: safePath(url), status: response.status(), expected });
      });
      if (after) { await page.clock.install({ time: clockTime }); await page.clock.pauseAt(new Date(clockTime.getTime() + 60000)); }
      await page.goto(`${base}${sample.route}`, { waitUntil: sample.hold || sample.recovery === "deferred" ? "domcontentloaded" : "networkidle", timeout: 60000 });
      await prepare(page, sample, controller, result);
      await assertCallsAndReceipt(page, sample, controller, result);
      await page.evaluate(() => document.fonts.ready);
      if (after) await accessibility(page, result);
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      await page.mouse.move(0, 0);
      result.proof = await page.evaluate(() => ({ horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), heading: document.querySelector("main h1, main h2")?.textContent, goalPages: [...document.querySelectorAll("[data-goal-page]")].map(el => el.getAttribute("data-goal-page")), primaries: document.querySelectorAll("main [data-g-primary]").length }));
      result.screenshot = `${phase}-${sample.name}-${width}.png`;
      result.sha256 = sha256(await page.screenshot({ path: path.join(here, result.screenshot), fullPage: true, animations: "disabled" }));
      if (after) await afterSnapshot(page, sample, controller, result);
      await assertCallsAndReceipt(page, sample, controller, result);
      assert.equal(result.proof.horizontalOverflowPx, 0, "horizontal overflow");
      assert.deepEqual(controller.unmatched, [], "missing API fixture, never an expected production failure");
      if (sample.rollback) assert.equal(result.moduleOverrides.length, 1, "rollback flag override did not apply");
      if (after) {
        assert.deepEqual(result.axe.violations.map(rule => rule.id), [], "WCAG accessibility violations");
        assert.deepEqual(result.diagnostics.filter(row => row.expected === false), [], "unexpected console/network error");
      }
      result.passed = true;
    } catch (error) { result.passed = false; result.failure = safeMessage(error.message); }
    finally {
      closing = true; controller.releaseAll(); result.apiCalls = controller.calls; result.unmatchedApi = controller.unmatched;
      result.diagnostics = result.diagnostics.map(({ key, ...diagnostic }) => diagnostic);
      await context.close(); await save();
      console.log(`${sample.name} ${width}: ${result.passed ? "PASS" : `FAIL ${result.failure}`}`);
    }
  }
  receipt.sourceHashesAfter = await sourceHashes();
  receipt.sourcesStable = JSON.stringify(receipt.sourceHashes) === JSON.stringify(receipt.sourceHashesAfter);
  receipt.complete = true; receipt.passed = receipt.sourcesStable && receipt.results.every(row => row.passed);
  await save();
  if (!receipt.passed) process.exitCode = 1;
} finally { await browser.close(); }
