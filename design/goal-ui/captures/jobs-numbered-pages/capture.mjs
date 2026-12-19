// JOBS-numbered-pages (D-612) local pixel proof: fictional fixtures only, over the built production bundle.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/jobs-numbered-pages/capture.mjs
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
const TOTAL = 5000;
const PAGE_SIZE = 50;
const PAGE_COUNT = Math.ceil(TOTAL / PAGE_SIZE);
const job = id => ({
  id, companySlug: "northwind-labs", companyName: "Northwind Labs", title: `Platform Engineer ${id}`,
  locations: ["Bengaluru, India"], workMode: "hybrid", department: "Platform", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.northwind-fixture.example/jobs/${id}`, snippet: "Build reliable systems.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "present", employmentType: "full_time", postedSalary: null,
});
const resultsFor = offset => {
  const start = offset + 1;
  const end = Math.min(TOTAL, offset + PAGE_SIZE);
  const jobs = Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => job(start + i));
  const nextOffset = offset + PAGE_SIZE < TOTAL && jobs.length === PAGE_SIZE ? offset + PAGE_SIZE : null;
  return {
    jobs, total: TOTAL, nextOffset,
    facets: { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {} },
  };
};
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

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
    if (method !== "GET") state.writes.push(`${method} ${url.pathname}`);
    if (url.pathname === "/api/jobs/results") return json(200, resultsFor(Number(url.searchParams.get("offset") ?? 0)));
    if (/^\/api\/jobs\/\d+$/.test(url.pathname)) return json(404, { error: "Unknown job" });
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return json(404, { error: "Job not found" });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { enabled: false, oneTap: false });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? null : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  note: "Fictional local fixtures over the built production bundle; JOBS numbered pages (D-612); no account, provider or production write.",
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
    const state = { label, unmocked: [], pageErrors: [], writes: [] };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${origin}/jobs`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Browse roles worth a referral." }).first().waitFor();
      await page.getByRole("list", { name: "Job results" }).waitFor();
      await page.getByText("5,000").waitFor();
      assert.equal(await page.getByRole("link", { name: "Previous page", exact: true }).count(), 0);
      assert.equal(await page.getByRole("link", { name: "Next page", exact: true }).count(), 1);
      const nav = page.getByRole("navigation", { name: "Job results pages" });
      assert.equal(await nav.getByRole("link", { name: "Page 1", exact: true }).getAttribute("aria-current"), "page");
      assert.equal(await nav.getByRole("link", { name: "Page 2", exact: true }).getAttribute("href"), "/jobs?page=2");
      await capture(page, `page-1-${label}`);

      await nav.getByRole("link", { name: "Page 2", exact: true }).click();
      await page.waitForURL(url => new URL(url).searchParams.get("page") === "2");
      await page.getByText("Platform Engineer 51").first().waitFor();
      assert.equal(await nav.getByRole("link", { name: "Page 2", exact: true }).getAttribute("aria-current"), "page");
      assert.equal(await page.getByRole("link", { name: "Previous page", exact: true }).count(), 1);
      assert.equal(await page.getByRole("link", { name: "Next page", exact: true }).count(), 1);
      assert.equal(await nav.getByRole("link", { name: `Page ${PAGE_COUNT}`, exact: true }).count(), 1);
      const boxes = await nav.getByRole("link").evaluateAll(links => links.map(link => {
        const box = link.getBoundingClientRect();
        return { label: link.getAttribute("aria-label"), width: Math.round(box.width), height: Math.round(box.height) };
      }));
      if (width <= 640) assert.ok(boxes.every(box => box.width >= 44 && box.height >= 44), `${label}: phone page links must be at least 44px: ${JSON.stringify(boxes)}`);
      await nav.getByRole("link", { name: "Next page", exact: true }).focus();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Next page");
      const axe = await new AxeBuilder({ page }).include('nav[aria-label="Job results pages"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      assert.deepEqual(serious, [], `${label}: serious axe violations in pagination`);
      await capture(page, `page-2-${label}`);

      // A page past the end shows the last page in the address and the list.
      await page.goto(`${origin}/jobs?page=250`, { waitUntil: "domcontentloaded" });
      await page.waitForURL(url => new URL(url).searchParams.get("page") === String(PAGE_COUNT));
      await page.getByText(`Platform Engineer ${(PAGE_COUNT - 1) * PAGE_SIZE + 1}`).first().waitFor();
      assert.equal(await nav.getByRole("link", { name: `Page ${PAGE_COUNT}`, exact: true }).getAttribute("aria-current"), "page");
      assert.equal(await page.getByRole("link", { name: "Next page", exact: true }).count(), 0);
      await capture(page, `last-page-${label}`);

      // A filter change returns to page 1 while keeping the filter in the address.
      await nav.getByRole("link", { name: "Previous page", exact: true }).click();
      await page.waitForURL(url => new URL(url).searchParams.get("page") === String(PAGE_COUNT - 1));
      await page.getByText(`Platform Engineer ${(PAGE_COUNT - 2) * PAGE_SIZE + 1}`).first().waitFor();
      if (width <= 640) await page.getByRole("button", { name: /^Filters/ }).click();
      await page.getByRole("combobox", { name: /^Work mode/ }).selectOption("hybrid");
      await page.waitForURL(url => new URL(url).searchParams.get("workMode") === "hybrid" && !new URL(url).searchParams.has("page"));
      await page.getByText("Platform Engineer 1").first().waitFor();
      if (width <= 640) await page.getByRole("button", { name: "Close filters" }).click();
      await capture(page, `filter-reset-${label}`);

      report.cases.push({
        label, width, height,
        overflow: await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth),
        seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact })),
        pageLinks: boxes,
        unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, writes: state.writes,
      });
      assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
      assert.deepEqual(state.writes, [], `${label}: no writes`);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
await writeFile(path.join(out, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => ({ label: c.label, overflow: c.overflow, seriousAxe: c.seriousAxe.length, minPageTarget: Math.min(...c.pageLinks.map(b => Math.min(b.width, b.height))) })), captures: report.captures.length }));
