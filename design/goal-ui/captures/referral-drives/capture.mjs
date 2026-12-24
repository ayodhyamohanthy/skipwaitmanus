// DRIVE-release local pixel proof (D-177, D-476, D-497): fictional fixtures only, no account,
// no network beyond 127.0.0.1, no provider or production write. The build under test has
// REFERRAL_DRIVES_ENABLED = true. Reproduce: pnpm build &&
// pnpm exec tsx design/goal-ui/captures/referral-drives/capture.mjs [dist dir] [out dir]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(directory, "../../../../dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const SLUG = "drive_slug_0123456789abcdef";
const USER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "referrer" };
const DRIVE = {
  slug: SLUG,
  companyDomain: "acme.com",
  companyName: "Acme Labs",
  companyInitials: "AL",
  employeeVerified: true,
  title: "Backend roles on our payments team",
  teamSummary: "We build the ledger and reconciliation services behind our payments. We pair closely across backend and design.",
  roles: [
    { id: 101, position: 1, title: "Senior Backend Engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.acme.com/jobs/123" },
    { id: 102, position: 2, title: "Platform Designer", provenance: "employee_shared", roleUrl: null },
  ],
  createdAt: "2099-01-01T00:00:00.000Z",
  publishedAt: "2099-01-01T00:00:00.000Z",
  expiresAt: "2099-01-31T00:00:00.000Z",
};
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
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
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? USER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [], openCount: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/job-link/preview" && method === "POST") return json(404, { error: "preview unavailable" });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === `/api/drives/${SLUG}` && method === "GET") return json(200, DRIVE);
    if (url.pathname === "/api/drives" && method === "POST") return json(201, DRIVE);
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = { note: "Fictional local fixtures; build has REFERRAL_DRIVES_ENABLED = true.", cases: [] };
try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    const state = { unmocked: [], pageErrors: [] };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));

      await page.goto(`${origin}/drive/${SLUG}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Get referred at a team that's hiring." }).waitFor();
      await page.getByText("Backend roles on our payments team").waitFor();
      await page.getByTestId("goal-verified-mark").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}`);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      const file = `drive-${label}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled" });
      report.cases.push({ label, page: "drive", width, height, overflow, seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, file });
      assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
      assert.deepEqual(serious, [], `${label}: serious axe violations`);

      state.unmocked = [];
      await page.goto(`${origin}/drives/new`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Share the roles your team is hiring for." }).waitFor();
      await page.getByLabel("Drive title").fill("Backend roles on our payments team");
      await page.getByLabel("Team summary").fill("We build the ledger and reconciliation services behind our payments.");
      await page.getByLabel("Role 1 title").fill("Senior Backend Engineer");
      await page.getByLabel("Role 1 link").fill("https://careers.acme.com/jobs/123");
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const createOverflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(createOverflow <= 0, `${label}: create horizontal overflow ${createOverflow}`);
      const createAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const createSerious = createAxe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      const createFile = `create-drive-${label}.png`;
      await page.screenshot({ path: path.join(out, createFile), fullPage: true, animations: "disabled" });
      report.cases.push({ label, page: "create", width, height, overflow: createOverflow, seriousAxe: createSerious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, file: createFile });
      assert.deepEqual(state.unmocked, [], `${label}: create unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${label}: create page errors`);
      assert.deepEqual(createSerious, [], `${label}: create serious axe violations`);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => c.file), serious: report.cases.map(c => c.seriousAxe.length), overflow: report.cases.map(c => c.overflow) }));
