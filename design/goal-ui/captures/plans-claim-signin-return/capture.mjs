// PLANS-claim-signin-return local pixel proof (D-776): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/plans-claim-signin-return/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const catalog = JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf8"));
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const HOSTED_URL = "https://skipwait-test.chargebee.com/pages/v4/synthetic/checkout";
const HOSTED = { checkoutUrl: HOSTED_URL, hostedPageId: "synthetic-hosted-page" };
const OFFER = {
  onSale: true,
  memberPlan: null,
  plans: [
    { planId: "early_to_mid", byApplication: false, foundingPlacesLeft: 500 },
    { planId: "mid_to_senior", byApplication: false, foundingPlacesLeft: 250 },
    { planId: "senior_to_executive", byApplication: true, foundingPlacesLeft: 100 },
  ],
};
const SEEKER = { id: 22, name: "Ada Byron", email: "ada@fixture.example", role: "user", openId: "fixture-only", loginMethod: "fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z" };

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "necessary");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("skipwait:preferred-location-source", "cleared");
    } catch { /* before the origin document exists */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "skipwait-test.chargebee.com") {
      state.hostedVisits.push(url.href);
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body><main><h1>Synthetic hosted checkout</h1><p>Fixture only. No payment page was opened and nothing was charged.</p></main></body></html>" });
    }
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? (state.signedIn ? SEEKER : null) : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/plans/catalog") return json(200, catalog);
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, OFFER);
    if (url.pathname === "/api/chargebee/banded/plan-checkout" && method === "POST") {
      state.checkoutPosts.push(JSON.parse(request.postData() ?? "{}"));
      if (state.delayCheckoutMs) await new Promise(resolve => setTimeout(resolve, state.delayCheckoutMs));
      return json(200, HOSTED);
    }
    if (url.pathname === "/api/chargebee/banded/offer" || url.pathname === "/api/chargebee/banded/offer") return json(200, OFFER);
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [], slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null } });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(200, { location: "India", source: "network" });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, OFFER);
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; no account, provider or production write; the hosted checkout URL is intercepted with a synthetic page.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", cases: [], captures: [],
};
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}

try {
  for (const [label, width, height] of [["1280", 1280, 900], ["390", 390, 844]]) {
    // 1. Signed-out /plans: Claim Mid to Senior carries the plan in returnTo.
    {
      const state = { signedIn: false, checkoutPosts: [], hostedVisits: [], unmocked: [], pageErrors: [], delayCheckoutMs: 0 };
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        await mockRoutes(context, state);
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}/plans`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByRole("button", { name: "Claim Mid to Senior" }).waitFor({ timeout: 15000 });
        await capture(page, `plans-signed-out-${label}`);
        await page.getByRole("button", { name: "Claim Mid to Senior" }).click();
        await page.waitForURL(/\/sign-in\?returnTo=/, { timeout: 15000 });
        const signInUrl = page.url();
        assert.ok(signInUrl.includes("returnTo=%2Fplans%3Fclaim%3Dmid_to_senior"), `unexpected sign-in URL ${signInUrl}`);
        await page.waitForTimeout(1500);
        await capture(page, `signin-claim-${label}`);
        report.cases.push({ name: "signed-out-claim", width, height, signInUrl, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], "signed-out-claim: page errors");
      } finally { await context.close(); }
    }
    // 2. Signed-out /plans?offer=early-bird: Claim Early to Mid keeps offer and claim.
    {
      const state = { signedIn: false, checkoutPosts: [], hostedVisits: [], unmocked: [], pageErrors: [], delayCheckoutMs: 0 };
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        await mockRoutes(context, state);
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}/plans?offer=early-bird`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByRole("button", { name: "Claim Early to Mid" }).waitFor({ timeout: 15000 });
        await page.getByRole("button", { name: "Claim Early to Mid" }).click();
        await page.waitForURL(/\/sign-in\?returnTo=/, { timeout: 15000 });
        const signInUrl = page.url();
        assert.ok(signInUrl.includes("returnTo=%2Fplans%3Foffer%3Dearly-bird%26claim%3Dearly_to_mid"), `unexpected sign-in URL ${signInUrl}`);
        report.cases.push({ name: "signed-out-offer-claim", width, height, signInUrl, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], "signed-out-offer-claim: page errors");
      } finally { await context.close(); }
    }
    // 3. Signed-in return with ?claim=mid_to_senior: posts once, strips the marker, opens the hosted page.
    {
      const state = { signedIn: true, checkoutPosts: [], hostedVisits: [], unmocked: [], pageErrors: [], delayCheckoutMs: 1200 };
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        await mockRoutes(context, state);
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}/plans?claim=mid_to_senior`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByText("Opening secure checkout…").waitFor({ timeout: 15000 });
        const urlDuring = page.url();
        assert.ok(!urlDuring.includes("claim="), `claim marker not stripped before the request: ${urlDuring}`);
        await capture(page, `plans-claim-opening-${label}`);
        await page.waitForURL(/skipwait-test\.chargebee\.com/, { timeout: 15000 });
        await page.waitForTimeout(500);
        await capture(page, `plans-claim-hosted-${label}`);
        assert.equal(state.checkoutPosts.length, 1, "expected exactly one plan checkout POST");
        assert.equal(state.checkoutPosts[0].planId, "mid_to_senior");
        report.cases.push({ name: "signed-in-claim-resume", width, height, urlDuring, hostedVisits: state.hostedVisits, checkoutPosts: state.checkoutPosts, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], "signed-in-claim-resume: page errors");
      } finally { await context.close(); }
    }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images`);
