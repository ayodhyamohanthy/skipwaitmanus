// Run from the repository root: node --import tsx design/goal-ui/captures/d048-k-kit-plans-legacy/capture.mjs before
// Local synthetic browser proof only. No real identity, API write or payment.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { planCatalogResponse } from "../../../../shared/billingCatalog.ts";
import { bandedOfferResponseSchema } from "../../../../shared/subscriptionManagement.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const phase = process.argv[2] ?? "before";
assert.ok(["before", "after"].includes(phase), "phase must be before or after");
const base = "http://127.0.0.1:33146";
const pendingKey = "skipwait.pending-chargebee-checkout";
const account = { id: 79, openId: "synthetic-plans", name: "Synthetic Seeker", email: "seeker@synthetic.example", role: "user", loginMethod: "fixture" };
const summary = { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, purchasedCreditsRemaining: 0, totalAvailable: 3, subscriptionStatus: null, subscriptionCurrentTermEnd: null };
const catalog = planCatalogResponse({ region: "INTL", available: () => false, usdRecurringConfirmed: false, sessionsStaffed: false, indiaGstRegistered: false });
const offer = bandedOfferResponseSchema.parse({ onSale: false });
// Optional recovery cases reuse the real storage contract without changing a
// shared harness: append a case name when running after the baseline exists.
const cases = [
  { name: "pending-no-receipt", route: "/plans?payment=pending", ready: "We’re confirming your payment." },
  { name: "rollback", route: "/plans", rollback: true, ready: "Choose how much help you need" },
  { name: "referrer", route: "/plans?role=referrer", ready: "Choose your referrers." },
  { name: "activated", route: "/plans?payment=pending", recovery: "activated", ready: "Your pass is active." },
  { name: "review", route: "/plans?payment=pending", recovery: "requires_review", ready: "We’re confirming your pass with the payment provider." },
  { name: "cancelled", route: "/plans?payment=pending", recovery: "cancelled", ready: "That checkout expired before payment." },
  { name: "network-exhausted", route: "/plans?payment=pending", recovery: "network-exhausted", ready: "We’re confirming your payment." },
];
const selection = process.argv[3];
assert.ok(!selection || cases.some(sample => sample.name === selection), "unknown capture case");
const selected = cases.filter(sample => selection ? sample.name === selection : !sample.recovery);
const results = [];
const receipt = {
  task: "D-048-K-kit-plans-legacy", phase, base, synthetic: true,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  generatedAt: new Date().toISOString(),
  fixtureSources: ["shared/billingCatalog.ts#planCatalogResponse", "shared/subscriptionManagement.ts#bandedOfferResponseSchema", "docs/evidence/D-048-K-inplace/captureFixtures.mjs", "design/goal-ui/captures/premium/capture.mjs", "client/src/components/plans/PlansKitSections.tsx#readPendingCheckout"],
  scope: "Local running Vite server; all API traffic intercepted; third-party requests blocked; rollback flag overridden only in the browser's module response.",
  expectedLocalDiagnostics: ["SDK-free auth fallback when VITE_WORKOS_CLIENT_ID is absent", "A synthetic 404 for any unmatched API is a capture-fixture gap, never a production failure or a successful empty response"],
  results,
};
const receiptFile = path.join(here, `${phase}${selection ? `-${selection}` : ""}-receipt.json`);
const save = () => writeFile(receiptFile, JSON.stringify(receipt, null, 2) + "\n");
await mkdir(here, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 60000 });
try {
  for (const sample of selected) for (const width of [1280, 390, 320]) {
    const viewport = { width, height: width === 1280 ? 900 : width === 390 ? 844 : 568 };
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block" });
    const result = { name: sample.name, route: sample.route, viewport, rollback: Boolean(sample.rollback), initialReceipt: sample.recovery ? { hostedPageId: "hp-synthetic-plans", role: "job_seeker", kind: "plan" } : null, apiCalls: [], unmatchedApi: [], blockedExternal: [], console: [], pageErrors: [], failedRequests: [], httpErrors: [], moduleOverrides: [] };
    results.push(result);
    let recoveryCalls = 0;
    try {
      await context.addInitScript(({ pendingKey, initialReceipt }) => {
        localStorage.setItem("skipwait:cookie-consent", "essential");
        sessionStorage.removeItem(pendingKey);
        if (initialReceipt) sessionStorage.setItem(pendingKey, JSON.stringify(initialReceipt));
      }, { pendingKey, initialReceipt: result.initialReceipt });
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), method = request.method();
        if (url.origin !== base) { result.blockedExternal.push(`${method} ${url.origin}${url.pathname}`); return route.abort("blockedbyclient"); }
        if (sample.rollback && url.pathname === "/src/lib/planFamilyFlag.ts") {
          result.moduleOverrides.push("PLAN_FAMILY_V2_CLIENT=false (browser only)");
          return route.fulfill({ status: 200, contentType: "text/javascript", body: "export const PLAN_FAMILY_V2_CLIENT = false;" });
        }
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const call = { method, path: url.pathname, query: url.search, fixture: true };
        result.apiCalls.push(call);
        let body, status = 200;
        if (method === "GET" && url.pathname.startsWith("/api/trpc/")) {
          const names = url.pathname.slice("/api/trpc/".length).split(",");
          if (names.every(name => ["auth.me", "profile.mine", "profile.level"].includes(name))) {
            const values = names.map(name => ({ result: { data: { json: name === "auth.me" ? account : null } } }));
            body = url.searchParams.has("batch") ? values : values[0];
          }
        } else if (method === "GET") {
          const bodies = {
            "/api/dev-auth/session": { signedIn: true, account },
            "/api/plans/catalog": catalog,
            "/api/chargebee/banded/offer": offer,
            "/api/credits/summary": { summary },
            "/api/company-referrals/access": { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null },
            "/api/company-referrals/mine": { requests: [] },
            "/api/notifications": { notifications: [] },
            "/api/account/preferences": { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } },
            "/api/work-items": { items: [] },
          };
          body = bodies[url.pathname];
        } else if (method === "POST" && ["/api/account/signup-language", "/api/csp-report"].includes(url.pathname)) { status = 204; body = null; }
        else if (method === "POST" && url.pathname === "/api/chargebee/subscription-recovery" && sample.recovery) {
          recoveryCalls += 1;
          call.body = request.postDataJSON();
          if (sample.recovery === "network-exhausted") { call.expectedNetworkFailure = true; return route.abort("failed"); }
          body = { status: sample.recovery, ...(sample.recovery === "activated" ? { summary: { subscriptionCurrentTermEnd: "2027-01-05T00:00:00.000Z" } } : {}) };
        }
        if (body === undefined) { result.unmatchedApi.push(`${method} ${url.pathname}`); status = 404; body = { error: "Missing local capture fixture" }; }
        call.status = status;
        await route.fulfill({ status, contentType: "application/json", body: status === 204 ? "" : JSON.stringify(body) });
      });
      const page = await context.newPage();
      page.on("console", message => result.console.push({ type: message.type(), text: message.text() }));
      page.on("pageerror", error => result.pageErrors.push(error.message));
      page.on("requestfailed", request => result.failedRequests.push({ method: request.method(), url: request.url(), error: request.failure()?.errorText }));
      page.on("response", response => { if (response.status() >= 400) result.httpErrors.push({ status: response.status(), url: response.url() }); });
      await page.goto(`${base}${sample.route}`, { waitUntil: "networkidle", timeout: 60000 });
      await page.getByRole("heading", { name: sample.ready, exact: !sample.rollback }).first().waitFor({ timeout: 60000 });
      if (sample.recovery === "network-exhausted") {
        await page.waitForFunction(() => true);
        await new Promise(resolve => {
          const timer = setInterval(() => { if (recoveryCalls >= 3) { clearInterval(timer); resolve(); } }, 100);
          setTimeout(() => { clearInterval(timer); resolve(); }, 20000);
        });
      }
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      result.proof = await page.evaluate(key => ({ title: document.title, text: document.body.innerText, horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), finalReceipt: sessionStorage.getItem(key), goalPages: [...document.querySelectorAll("[data-goal-page]")].map(el => el.getAttribute("data-goal-page")), primaries: document.querySelectorAll("[data-g-primary]").length }), pendingKey);
      result.recoveryCalls = recoveryCalls;
      result.screenshot = `${phase}-${sample.name}-${width}.png`;
      const image = await page.screenshot({ path: path.join(here, result.screenshot), fullPage: true, animations: "disabled" });
      result.sha256 = createHash("sha256").update(image).digest("hex");
      result.unexpectedConsole = result.console.filter(message => ["error", "warning"].includes(message.type) && !message.text.includes("[auth] VITE_WORKOS_CLIENT_ID is not set") && !message.text.includes("Failed to load resource") );
      result.expectedMissingLocalApi = result.httpErrors.filter(row => new URL(row.url).pathname.startsWith("/api/") && result.unmatchedApi.some(entry => entry.endsWith(new URL(row.url).pathname)));
      await save();
      console.log(`${sample.name} ${width}: captured; overflow=${result.proof.horizontalOverflowPx}; pageErrors=${result.pageErrors.length}; unmatchedApi=${result.unmatchedApi.length}; unexpectedConsole=${result.unexpectedConsole.length}`);
      assert.equal(result.pageErrors.length, 0, "page error; see receipt");
      assert.equal(result.unmatchedApi.length, 0, "missing local API fixture; see receipt");
      if (!sample.recovery) assert.equal(recoveryCalls, 0, "baseline must not recover a nonexistent checkout");
      if (sample.rollback) assert.equal(result.moduleOverrides.length, 1, "rollback module override did not apply");
    } catch (error) { result.captureError = error.message; await save(); throw error; }
    finally { await context.close(); }
  }
  receipt.complete = true;
  await save();
} finally { await browser.close(); }
