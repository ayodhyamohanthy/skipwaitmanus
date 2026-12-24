// MATCH-best-bets-release local pixel proof (D-456, D-475, D-497): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// The real GET /api/best-bets route and getBestBets ranking run over an in-memory store.
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/match-best-bets/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { registerBestBetsRoutes } from "../../../../server/bestBetsRoutes.ts";
import { getBestBets } from "../../../../server/bestBets.ts";
import { bestBetsResponseSchema } from "../../../../shared/bestBets.ts";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const STORED_PROFILE = { currentTitle: "Senior Product Designer", headline: null, experienceLevel: "Senior", openTo: JSON.stringify(["Product Designer"]), searchCity: "Bengaluru", searchCountries: "India", searchRemote: true };
const STORED_JOBS = [
  { jobId: 9101, title: "Senior Product Designer", companyId: 101, companyName: "Northwind Labs", companySlug: "northwind-labs", locations: JSON.stringify(["Bengaluru, India"]), rawLocation: "Bengaluru, India", workMode: "hybrid", jobFunction: "Design", level: 5, applyUrl: "https://careers.northwind-fixture.example/jobs/9101", publishedAt: new Date("2026-12-10T00:00:00.000Z") },
  { jobId: 9102, title: "Product Designer", companyId: 102, companyName: "Blue Harbor", companySlug: "blue-harbor", locations: JSON.stringify(["Pune, India"]), rawLocation: "Pune, India", workMode: "onsite", jobFunction: "Design", level: 5, applyUrl: "https://careers.blueharbor-fixture.example/jobs/9102", publishedAt: new Date("2026-12-09T00:00:00.000Z") },
  { jobId: 9103, title: "Staff Product Designer", companyId: 103, companyName: "Quiet Pine", companySlug: "quiet-pine", locations: JSON.stringify(["Remote"]), rawLocation: "Remote", workMode: "remote", jobFunction: "Design", level: 6, applyUrl: "https://careers.quietpine-fixture.example/jobs/9103", publishedAt: new Date("2026-12-08T00:00:00.000Z") },
];
let zeroProfileStore = false;
const fakeStore = {
  loadSeekerProfile: async () => (zeroProfileStore ? null : STORED_PROFILE),
  loadOpenJobs: async () => STORED_JOBS,
  loadOpenCompanyIds: async ids => new Set(ids.filter(id => id === 101)),
};
const app = express();
registerBestBetsRoutes(app, { resolveIdentity: async () => ({ account: { id: 7, role: "user" } }), getBestBets: id => getBestBets(id, { store: fakeStore }) });
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const apiMe = await fetch(`${origin}/api/best-bets`);
assert.equal(apiMe.status, 200);
assert.equal(apiMe.headers.get("cache-control"), "private, no-store");
const apiResponse = bestBetsResponseSchema.parse(await apiMe.json());
assert.equal(apiResponse.profilePrompt, false);
assert.ok(apiResponse.bets.length >= 1 && apiResponse.bets.length <= 10);
zeroProfileStore = true;
const apiZero = await fetch(`${origin}/api/best-bets`);
assert.equal(apiZero.status, 200);
assert.deepEqual(bestBetsResponseSchema.parse(await apiZero.json()), { profilePrompt: true, bets: [] });
zeroProfileStore = false;

const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user", openId: "fixture-only", loginMethod: "fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z", lastSignedIn: "2026-12-04T00:00:00.000Z" };
const SETUP = { goal: "Actively looking", roles: ["Product Designer"], level: "Senior", links: [], city: "Bengaluru", countries: "India", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const JOB = (id, title, companySlug, companyName, locations, workMode) => ({
  id, companySlug, companyName, title, locations, workMode, department: "Design", jobFunction: "Design", level: 5,
  applyUrl: `https://careers.${companySlug}-fixture.example/jobs/${id}`, snippet: "Design clear products with a small team.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "present", employmentType: null, postedSalary: null,
});
const RESULTS = {
  jobs: [JOB(9201, "Product Designer", "northwind-labs", "Northwind Labs", ["Bengaluru, India"], "hybrid"), JOB(9202, "Senior Product Designer", "blue-harbor", "Blue Harbor", ["Pune, India"], "onsite")],
  total: 2, nextOffset: null,
  facets: {
    locations: { "Bengaluru, India": 1, "Pune, India": 1 },
    companies: [{ slug: "northwind-labs", name: "Northwind Labs", count: 1 }, { slug: "blue-harbor", name: "Blue Harbor", count: 1 }],
    workModes: { hybrid: 1, onsite: 1 }, levels: { "5": 2 }, functions: { Design: 2 }, posted: { month: 2 },
    employmentTypes: { full_time: 2 }, postedSalary: { posted: 2 }, referrer: { verified: 2 }, industries: { Design: 2 },
  },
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
    if (method !== "GET") state.writes.push(`${method} ${url.pathname}`);
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/best-bets") return route.continue();
    if (url.pathname === "/api/jobs/results") return json(200, RESULTS);
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return json(404, { error: "Job not found" });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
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
  note: "Fictional local fixtures over the built production bundle; BEST_BETS_ENABLED = true; no account, provider or production write.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "",
  cases: [], captures: [],
};
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();
let current = null;
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}
try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    for (const zeroProfile of [false, true]) {
      zeroProfileStore = zeroProfile;
      const state = { zeroProfile, unmocked: [], pageErrors: [], writes: [] };
      current = state;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        await mockRoutes(context, state);
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}/jobs?q=product%20designer`, { waitUntil: "domcontentloaded" });
        await page.getByRole("heading", { name: "Your best bets" }).waitFor();
        const region = page.getByRole("region", { name: "Your best bets" });
        if (zeroProfile) {
          await region.getByText("Add your title and city to see your best bets.").waitFor();
          assert.equal(await region.getByRole("link", { name: "Add your title and city" }).getAttribute("href"), "/onboarding");
          assert.equal(await region.getByRole("link", { name: "Ask for a referral" }).count(), 0);
        } else {
          await region.getByRole("link", { name: "Ask for a referral" }).first().waitFor();
          assert.equal(await region.getByRole("link", { name: "Ask for a referral" }).count(), apiResponse.bets.length);
          assert.equal(await region.getByText(/likely/i).count(), 0);
          assert.equal(await region.getByRole("link", { name: apiResponse.bets[0].title }).first().getAttribute("href"), `/ask?jobUrl=${encodeURIComponent(apiResponse.bets[0].applyUrl)}`);
          assert.equal(await region.getByRole("link", { name: "Ask for a referral" }).first().getAttribute("href"), `/ask?jobUrl=${encodeURIComponent(apiResponse.bets[0].applyUrl)}`);
          assert.ok(await region.getByText(apiResponse.bets[0].reason, { exact: true }).count() === 1);
        }
        await region.getByRole("link", { name: "Ask for a referral" }).first().scrollIntoViewIfNeeded().catch(() => undefined);
        await region.evaluate(element => element.scrollIntoView({ block: "center" }));
        const axe = await new AxeBuilder({ page }).include('[data-testid="best-bets"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
        const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
        assert.deepEqual(serious, [], `${label}: serious axe violations`);
        if (!zeroProfile) {
          await region.getByRole("link", { name: "Ask for a referral" }).first().focus();
          assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Ask for a referral");
        }
        await capture(page, `${zeroProfile ? "zero-profile" : "best-bets"}-${label}`);
        report.cases.push({ label, width, height, zeroProfile, overflow: await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth), seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact })), unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, writes: state.writes });
        assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
        assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
        assert.ok(state.writes.every(write => write === "POST /api/account/signup-language"), `${label}: no unexpected writes ${state.writes}`);
      } finally { await context.close(); }
    }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
await writeFile(path.join(out, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => ({ label: c.label, zeroProfile: c.zeroProfile, overflow: c.overflow, seriousAxe: c.seriousAxe.length })), captures: report.captures.length }));
