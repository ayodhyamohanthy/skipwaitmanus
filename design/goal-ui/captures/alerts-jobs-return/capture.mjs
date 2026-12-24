// ALERTS-jobs-return local pixel proof (D-1164, D-922, D-437): fictional fixtures only.
// No account, provider or production write; every external request is blocked. The built production bundle
// runs against mocked API answers: delayed results, an empty saved-alert list, then a delayed save reply.
// Proves the marked sign-in return keeps its one-shot save intent across the /jobs URL rewrite, saves the
// search once after results arrive, strips the marker before the POST, and does not save again on reload.
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/alerts-jobs-return/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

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

const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user", openId: "fixture-only", loginMethod: "fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z", lastSignedIn: "2026-12-04T00:00:00.000Z" };
const SETUP = { goal: "Actively looking", roles: ["Product Designer"], level: "Senior", links: [], city: "Bengaluru", countries: "India", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const JOB = (id, title, companySlug, companyName, locations, workMode) => ({
  id, companySlug, companyName, title, locations, workMode, department: "Engineering", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.${companySlug}-fixture.example/jobs/${id}`, snippet: "Build reliable systems with a small team.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "present", employmentType: null, postedSalary: null,
});
const RESULTS = {
  jobs: [JOB(9201, "Platform Engineer", "northwind-labs", "Northwind Labs", ["Bengaluru, India"], "hybrid")],
  total: 1, nextOffset: null,
  facets: {
    locations: { "Bengaluru, India": 1 },
    companies: [{ slug: "northwind-labs", name: "Northwind Labs", count: 1 }],
    workModes: { hybrid: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 }, posted: { month: 1 },
    employmentTypes: { full_time: 1 }, postedSalary: { posted: 1 }, referrer: { verified: 1 }, industries: { Technology: 1 },
  },
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function mockRoutes(context, state, page) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "necessary");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("skipwait:preferred-location-source", "cleared");
    } catch { /* before the origin document exists */ }
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? "";
      const method = String(args[1]?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
      if (url.includes("/api/seeker-job-alerts") && method === "POST") window.__alertPostAddress = location.search;
      return originalFetch(...args);
    };
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method !== "GET") state.writes.push(`${method} ${url.pathname}`);
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/jobs/results") {
      state.resultsRequests += 1;
      await delay(700);
      return json(200, RESULTS);
    }
    if (url.pathname === "/api/seeker-job-alerts") {
      if (method === "POST") {
        const body = request.postDataJSON();
        const addressAtPost = await page.evaluate(() => window.__alertPostAddress ?? null);
        state.posts.push({ body, address: addressAtPost });
        await delay(250);
        const alert = { id: 9, query: body.query, location: body.location, workMode: body.workMode, companySlug: body.companySlug, paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-10T00:00:00.000Z" };
        state.alerts.push(alert);
        return json(201, { alert });
      }
      state.alertGets += 1;
      await delay(250);
      return json(200, { alerts: state.alerts });
    }
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: true, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return json(404, { error: "Job not found" });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; ALERTS_DIGEST_ENABLED = true; no account, provider or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "",
  cases: [], captures: [],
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
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
    const state = { alerts: [], alertGets: 0, posts: [], writes: [], unmocked: [], pageErrors: [], resultsRequests: 0 };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      const arrivalUrls = [];
      page.on("request", request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) arrivalUrls.push(request.url()); });
      await mockRoutes(context, state, page);
      await page.goto(`${origin}/jobs?q=engineer&location=India&saveAlert=1`, { waitUntil: "domcontentloaded" });
      await page.getByRole("status", { name: "Loading job results" }).waitFor({ state: "visible", timeout: 5000 });
      const arrivalAddress = new URL(arrivalUrls[0]).search;
      assert.equal(new URLSearchParams(arrivalAddress).get("saveAlert"), "1", `${label}: arrival address keeps the marker`);
      const loadingAddress = new URL(page.url()).search;
      assert.equal(new URLSearchParams(loadingAddress).get("saveAlert"), null, `${label}: URL rewrite removes the marker before results`);
      assert.equal(state.posts.length, 0, `${label}: no save before results arrive`);

      await page.getByText(/Alert saved\./).waitFor({ state: "visible", timeout: 10000 });
      assert.equal(state.posts.length, 1, `${label}: exactly one save after delayed results`);
      assert.equal(state.alertGets, 1, `${label}: one saved-list read before saving`);
      assert.equal(state.posts[0].body.query, "engineer");
      assert.equal(state.posts[0].body.location, "India");
      assert.equal(state.posts[0].body.workMode, null);
      assert.equal(state.posts[0].body.companySlug, null);
      assert.match(state.posts[0].body.idempotencyKey, /^[0-9a-f-]{36}$/);
      assert.ok(state.posts[0].address !== null, `${label}: address captured at POST`);
      const postParams = new URLSearchParams(state.posts[0].address);
      assert.equal(postParams.get("saveAlert"), null, `${label}: marker removed before POST`);
      assert.equal(postParams.get("q"), "engineer");
      assert.equal(postParams.get("location"), "India");
      assert.equal(new URLSearchParams(new URL(page.url()).search).get("saveAlert"), null);
      assert.equal(await page.getByRole("link", { name: "Manage alerts" }).getAttribute("href"), "/alerts");
      await capture(page, `saved-${label}`);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      assert.deepEqual(serious, [], `${label}: serious axe violations`);

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText("You already get alerts for this search.").waitFor({ state: "visible", timeout: 10000 });
      assert.equal(state.posts.length, 1, `${label}: reload never saves twice`);
      await capture(page, `already-saved-${label}`);
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      report.cases.push({
        label, width, height, arrivalAddress, loadingAddress, posts: state.posts.length, alertGets: state.alertGets,
        postAddress: state.posts[0].address, overflow,
        seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact })), unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors,
        writes: state.writes,
      });
      assert.deepEqual([...new Set(state.unmocked)], [], `${label}: unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
      assert.ok(state.writes.every(write => write === "POST /api/seeker-job-alerts" || write === "POST /api/account/signup-language"), `${label}: no unexpected writes ${state.writes}`);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => ({ label: c.label, posts: c.posts, alertGets: c.alertGets, overflow: c.overflow, seriousAxe: c.seriousAxe.length })), captures: report.captures.map(c => c.name) }));
