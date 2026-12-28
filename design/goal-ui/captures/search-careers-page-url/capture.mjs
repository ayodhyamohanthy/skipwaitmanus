// SEARCH-careers-page-url local pixel proof (D-819): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/search-careers-page-url/capture.mjs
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
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const CAREERS = "https://stripe.com/careers";
const STRIPE = {
  slug: "stripe", name: "Stripe", initials: "S", industry: "Financial infrastructure", location: "Global",
  functions: ["Engineering", "Product", "Operations"], blurb: "Find a warmer path into Stripe through verified employees.",
  domains: ["stripe.com"], referrerPresence: "none",
};
const JOBS = Array.from({ length: 20 }, (_, index) => ({
  id: 900 + index, companySlug: "stripe", companyName: "Stripe",
  title: ["Payments Engineer", "Product Designer", "Data Analyst", "Risk Operations Lead", "Account Executive"][index % 5] + ` ${index + 1}`,
  locations: [index % 2 === 0 ? "Bengaluru" : "London"], applyUrl: `https://stripe.com/jobs/${900 + index}`,
  publishedAt: "2026-12-19T10:00:00.000Z", level: 5, referrerPresence: "none",
}));
const SEARCH = {
  kind: "company-website", query: CAREERS, companies: [STRIPE], discovered: [], jobLink: null,
  jobs: JOBS, catalogState: "ok", total: 725, nextOffset: 20, updatedAt: "2026-12-20T02:00:00.000Z",
};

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
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? null : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [STRIPE] });
    if (url.pathname === "/api/search") return json(200, SEARCH);
    if (url.pathname === "/api/locations/default") return json(200, { location: "India", source: "network" });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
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
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; no account, provider or production write.",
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
    const state = { unmocked: [], pageErrors: [] };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${origin}/explore?q=${encodeURIComponent(CAREERS)}`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.getByRole("heading", { name: "Jobs at Stripe" }).waitFor({ timeout: 15000 });
      const seeAll = page.getByRole("link", { name: "See all jobs for “Stripe”" });
      assert.equal(await seeAll.getAttribute("href"), "/jobs?q=Stripe");
      await capture(page, `explore-careers-page-${label}`);
      report.cases.push({ name: "careers-page-url", width, height, seeAllHref: await seeAll.getAttribute("href"), unmocked: state.unmocked, pageErrors: state.pageErrors });
      assert.deepEqual(state.pageErrors, [], "careers-page-url: page errors");
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images`);
