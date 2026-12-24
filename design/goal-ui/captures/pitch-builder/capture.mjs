// PITCH-release local pixel proof (D-476, D-543): fictional fixtures only, no account, no network
// beyond 127.0.0.1, no provider or production write. The build under test has PITCH_BUILDER_ENABLED = true.
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/pitch-builder/capture.mjs [dist dir] [out dir]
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

const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Local fixture company.", domains: ["wipro.com"], openToReferrals: true };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const REASONS = [
  "Built the billing reconciliation service that handles 4M daily events.",
  "Cut p99 latency 40% across two regions.",
  "Wipro's cloud platform reliability push is the problem I want next.",
];
const SLOTS = {
  shippedWork: "Built the billing reconciliation service that handles 4M daily events",
  measurableImpact: "Cut p99 latency 40% across two regions and saved $120k a year",
  whyThisTeam: "Wipro's cloud platform reliability push is the problem I want next",
};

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
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [WIPRO], openCount: 1 });
    if (url.pathname === "/api/companies/wipro") return json(200, { company: WIPRO });
    if (url.pathname === "/api/companies/wipro/opportunities") return json(200, { opportunities: [] });
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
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
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = { note: "Fictional local fixtures; build has PITCH_BUILDER_ENABLED = true.", cases: [] };
try {
  for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
    const state = { unmocked: [], pageErrors: [] };
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${origin}/ask`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Get referred." }).waitFor();
      await page.getByLabel("Job link", { exact: true }).fill("https://careers.wipro.com/jobs/1234567-product-designer");
      await page.getByLabel("Job link", { exact: true }).blur();
      for (let index = 0; index < 3; index++) await page.getByPlaceholder(index === 0 ? /One result/ : index === 1 ? /Another result/ : /A third reason/).fill(REASONS[index]);
      const builder = page.getByTestId("pitch-builder");
      await builder.waitFor();
      await builder.getByRole("button", { name: "Open pitch builder", exact: true }).click();
      await builder.getByLabel("Relevant shipped work").fill(SLOTS.shippedWork);
      await builder.getByLabel("Measurable scope or scale").fill(SLOTS.measurableImpact);
      await builder.getByLabel("Why this exact team or role").fill(SLOTS.whyThisTeam);
      await builder.getByText("Peer-level readiness: 3/3 strong signals").waitFor();
      await builder.getByRole("button", { name: "Apply to my reasons", exact: true }).click();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}`);
      const statusRoles = await page.locator('[role="status"]').count();
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      const file = `ask-pitch-builder-${label}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled" });
      report.cases.push({ label, width, height, overflow, statusRoles, builderVisible: true, readiness: "3/3", seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, file });
      assert.deepEqual(state.unmocked, [], `${label}: unmocked fixture calls`);
      assert.deepEqual(state.pageErrors, [], `${label}: page errors`);
      assert.deepEqual(serious, [], `${label}: serious axe violations`);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases.map(c => c.label), serious: report.cases.map(c => c.seriousAxe.length), overflow: report.cases.map(c => c.overflow) }));
