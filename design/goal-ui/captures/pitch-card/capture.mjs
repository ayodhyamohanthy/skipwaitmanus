// PITCH-card local pixel proof (D-556, D-547): fictional fixtures only, no account, no network
// beyond 127.0.0.1, no provider or production write. The card is saved on the device and fills
// the request form's three reasons; the prefill route answers with fictional profile facts.
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/pitch-card/capture.mjs [dist dir] [out dir]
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
const PREFILL = { prefill: { skills: ["TypeScript", "Go", "distributed systems"], currentCompany: "Northwind Labs", targetRoles: ["Senior Backend Engineer", "Staff Engineer"], location: "Bengaluru" } };
const REASONS = [
  "Built the billing reconciliation service that handles 4M daily events.",
  "Cut p99 latency 40% across two regions.",
  "Wipro's cloud platform reliability push is the problem I want next.",
];
const SLOTS = {
  shippedWork: "Built the billing reconciliation service that handles 4M daily events",
  measurableImpact: "Cut p99 latency 40% across two regions",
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
    if (url.pathname === "/api/pitch-card") return json(200, PREFILL);
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: true, referrer: null, seeker: null });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = { note: "Fictional local fixtures: PITCH-card prefill, device save and request-form prefill (D-556).", cases: [] };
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

      const card = page.getByTestId("pitch-card");
      await card.waitFor();
      assert.ok(await card.isVisible(), `${label}: pitch card is visible`);
      await card.getByRole("button", { name: "Open pitch card", exact: true }).click();
      // Real profile facts prefill the empty fields; the current request's role fills the target role.
      await card.getByLabel("Skills", { exact: true }).waitFor();
      await assert.doesNotReject(async () => {
        await card.locator("input").evaluateAll((inputs, expected) => {
          const values = inputs.map(input => input.value);
          if (!values.includes(expected)) throw new Error(`prefill not applied: ${values.join(" | ")}`);
        }, "TypeScript, Go, distributed systems");
      }, `${label}: prefill applied`);
      assert.equal(await card.getByLabel("Target role", { exact: true }).inputValue(), "");
      await card.getByLabel("Target role", { exact: true }).fill("Senior Backend Engineer");
      assert.equal(await card.getByLabel("Current company", { exact: true }).inputValue(), "Northwind Labs");
      assert.equal(await card.getByLabel("Target roles", { exact: true }).inputValue(), "Senior Backend Engineer, Staff Engineer");
      assert.equal(await card.getByLabel("Location", { exact: true }).inputValue(), "Bengaluru");
      await card.getByLabel("Notice period (days)", { exact: true }).fill("30");
      await card.getByLabel("Relevant shipped work", { exact: true }).fill(SLOTS.shippedWork);
      await card.getByLabel("Measurable scope or scale", { exact: true }).fill(SLOTS.measurableImpact);
      await card.getByLabel("Why this exact team or role", { exact: true }).fill(SLOTS.whyThisTeam);
      await card.getByRole("button", { name: "Save card", exact: true }).click();
      await card.getByText("Pitch card saved on this device.").waitFor();
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("skipwait:pitch-cards:v1") ?? "null"));
      assert.equal(stored?.cards?.[0]?.targetRole, "Senior Backend Engineer");
      assert.equal(stored?.cards?.[0]?.noticePeriodDays, 30);
      const preview = await card.getByLabel("Card text to forward", { exact: true }).inputValue();
      assert.ok(preview.includes("Referral card: Senior Backend Engineer"));
      assert.ok(preview.includes("Notice period: 30 days"));
      assert.ok(preview.includes("Brief: I have built and shipped Built the billing reconciliation service"));
      await card.getByRole("button", { name: "Use in this request", exact: true }).click();
      await card.getByText("Pitch card filled into your three reasons above. Edit them as you like.").waitFor();
      const firstReason = await page.getByPlaceholder(/One result/).inputValue();
      assert.equal(firstReason, SLOTS.shippedWork);
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}`);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
      const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact ?? ""));
      const file = `ask-pitch-card-${label}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled" });
      report.cases.push({
        label, width, height, overflow,
        prefilled: { skills: true, currentCompany: true, targetRoles: true, location: true },
        saved: { targetRole: "Senior Backend Engineer", noticePeriodDays: 30, key: "skipwait:pitch-cards:v1" },
        reasonsFilled: firstReason === SLOTS.shippedWork,
        seriousAxe: serious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
        unmocked: [...new Set(state.unmocked)], pageErrors: state.pageErrors, file,
      });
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
