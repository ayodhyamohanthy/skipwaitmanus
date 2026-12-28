// CONSENT-shell-mount local pixel proof: the one shell-mounted cookie notice on routes that
// previously had none. Fictional local fixtures over the built bundle; every API response is
// mocked here and every external request is blocked. No account, provider or production write.
// Reproduce: pnpm build && node design/goal-ui/captures/consent-shell-mount/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist/public"));
const out = path.resolve(process.argv[3] ?? folder);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const catalog = JSON.parse(await readFile(path.join(folder, "../plans-claim-signin-return/catalog.json"), "utf8"));
const INVITE_TOKEN = "A".repeat(43);
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }];
const routes = [
  { name: "landing", path: "/" },
  { name: "explore", path: "/explore" },
  { name: "ask", path: "/ask" },
  { name: "plans", path: "/plans" },
  { name: "requests", path: "/requests" },
  { name: "billing", path: "/billing" },
  { name: "sign-in", path: "/sign-in" },
  { name: "ask-invite", path: `/r/${INVITE_TOKEN}` },
  { name: "job-page", path: "/jobs/9401-senior-backend-engineer" },
];

const COMPANIES = [
  { slug: "wipro", name: "Wipro", initials: "WI", industry: "Technology services", location: "Global", functions: ["Engineering", "Data"], blurb: "Fixture company.", domains: ["wipro.com"], openToReferrals: true },
  { slug: "stripe", name: "Stripe", initials: "ST", industry: "Payments", location: "Global", functions: ["Engineering", "Design"], blurb: "Fixture company.", domains: ["stripe.com"], openToReferrals: true },
  { slug: "infosys", name: "Infosys", initials: "IN", industry: "Technology services", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["infosys.com"], openToReferrals: true },
  { slug: "accenture", name: "Accenture", initials: "AC", industry: "Consulting", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["accenture.com"], openToReferrals: true },
];
const job = (id, title, companySlug, companyName, locations, workMode) => ({
  id, companySlug, companyName, title, locations, workMode, department: "Engineering", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.${companySlug}-fixture.example/jobs/${id}`, snippet: "Build reliable systems with a small team.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none", employmentType: null, postedSalary: null,
});
const JOB = job(9401, "Senior Backend Engineer", "northwind-labs", "Northwind Labs", ["Remote"], "remote");
const JOB_RESULTS = {
  jobs: [JOB], total: 1, nextOffset: null,
  facets: {
    locations: { Remote: 1 },
    companies: [{ slug: "northwind-labs", name: "Northwind Labs", count: 1 }],
    workModes: { remote: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 }, posted: { month: 1 },
    employmentTypes: { full_time: 1 }, postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: { Technology: 1 },
  },
};
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null };
const OFFER = {
  onSale: true,
  memberPlan: null,
  plans: [
    { planId: "early_to_mid", byApplication: false, foundingPlacesLeft: 500 },
    { planId: "mid_to_senior", byApplication: false, foundingPlacesLeft: 250 },
    { planId: "senior_to_executive", byApplication: true, foundingPlacesLeft: 100 },
  ],
};

const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

async function mockRoutes(context, state) {
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") {
      state.blockedExternal.push(url.hostname);
      return route.abort("blockedbyclient");
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/landing/wordmarks") return json(200, { wordmarks: ["stripe", "openai", "coinbase", "pinterest"].map(slug => ({ slug, present: false })) });
    if (url.pathname === "/api/companies") return json(200, { companies: COMPANIES, openCount: COMPANIES.length });
    if (url.pathname === "/api/jobs/results") return json(200, JOB_RESULTS);
    if (url.pathname === `/api/jobs/${JOB.id}`) return json(200, { job: JOB });
    if (url.pathname === `/api/jobs/${JOB.id}/description`) return json(200, { state: "unavailable", jobId: JOB.id, reason: "no_description" });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/opportunities") return json(200, { opportunities: [] });
    if (url.pathname === `/api/ask-invites/${INVITE_TOKEN}`) return json(200, { invite: { state: "unavailable", companyName: null, roleTitle: null, jobFunction: null, workMode: null, location: null, note: null, lockedFileCount: null } });
    if (url.pathname === "/api/plans/catalog") return json(200, catalog);
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, OFFER);
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [], slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null } });
    if (url.pathname === "/api/open-referrals/seeker/interests") return json(200, { interests: [], resumes: [] });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/locations/default") return json(200, { place: null });
    if (url.pathname === "/api/account/both-roles-prompt") return json(200, { show: false });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { enabled: false, oneTap: false });
    if (url.pathname === "/api/circles") return json(200, { circles: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname === "/api/search") return json(200, { kind: "job-title", query: "", companies: [], discovered: [], jobLink: null, catalogState: "ok", jobs: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/billing/receipts") return json(200, { receipts: [] });
    if (url.pathname === "/api/credits/ledger") return json(200, { entries: [] });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

await mkdir(out, { recursive: true });
const report = {
  kind: "synthetic-consent-shell-mount-capture",
  note: "Fictional local fixtures over the production bundle; no account, provider or production write; every external request is blocked.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", captures: [], choices: null,
};
const browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-domain-reliability"] });
report.browser = browser.version();

try {
  for (const viewport of viewports) for (const item of routes) {
    const state = { unmocked: [], pageErrors: [], consoleErrors: [], failedResponses: [], blockedExternal: [] };
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      // No cookie consent is seeded: the first-visit notice must appear on every one of these routes.
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      page.on("response", response => { if (response.status() >= 400) state.failedResponses.push(`${response.status()} ${response.url()}`); });
      page.on("console", message => {
        if (message.type() !== "error") return;
        const text = message.text();
        if (text.includes("VITE_WORKOS_CLIENT_ID is not set")) return;
        // External hosts are blocked on purpose; the browser logs one resource error per blocked request.
        if (text.includes("ERR_BLOCKED_BY_CLIENT")) return;
        state.consoleErrors.push(text);
      });
      await page.goto(`${origin}${item.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
      const notice = page.locator("[data-cookie-consent]");
      await notice.first().waitFor({ timeout: 20000 });
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
      await page.evaluate(async () => { await document.fonts.ready; });
      await page.waitForTimeout(350);
      const count = await notice.count();
      assert.equal(count, 1, `${item.name} ${viewport.width}: expected exactly one cookie notice, found ${count}`);
      assert.equal(await notice.first().isVisible(), true, `${item.name} ${viewport.width}: cookie notice is not visible`);
      const info = await notice.first().evaluate(element => {
        const rect = element.getBoundingClientRect();
        return {
          label: element.getAttribute("aria-label"),
          place: element.getAttribute("data-cookie-place"),
          testId: element.getAttribute("data-testid"),
          text: element.textContent?.replace(/\s+/g, " ").trim(),
          box: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        };
      });
      const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
      assert.ok(overflow <= 0, `${item.name} ${viewport.width}: horizontal overflow ${overflow}`);
      const file = `${item.name}-${viewport.width}.png`;
      const bytes = await page.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled" });
      report.captures.push({
        file, route: item.path, viewport: `${viewport.width}x${viewport.height}`, finalUrl: page.url(),
        width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
        noticeCount: count, notice: info, horizontalOverflow: overflow,
        unmocked: state.unmocked, pageErrors: state.pageErrors, consoleErrors: state.consoleErrors,
        failedResponses: state.failedResponses, blockedExternal: [...new Set(state.blockedExternal)],
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      assert.equal(state.unmocked.length, 0, `${item.name} ${viewport.width}: unmocked API calls ${JSON.stringify(state.unmocked)}`);
      assert.equal(state.pageErrors.length, 0, `${item.name} ${viewport.width}: page errors ${JSON.stringify(state.pageErrors)}`);
      assert.equal(state.consoleErrors.length, 0, `${item.name} ${viewport.width}: console errors ${JSON.stringify(state.consoleErrors)} failedResponses ${JSON.stringify(state.failedResponses)}`);
    } finally { await context.close(); }
  }
  // Local choice persistence at 390: the visible action stores the choice and dismisses the notice.
  {
    const state = { unmocked: [], pageErrors: [], consoleErrors: [], blockedExternal: [] };
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await mockRoutes(context, state);
      const page = await context.newPage();
      page.on("pageerror", error => state.pageErrors.push(error.message));
      await page.goto(`${origin}/ask`, { waitUntil: "domcontentloaded", timeout: 45000 });
      const notice = page.locator("[data-cookie-consent]");
      await notice.waitFor({ timeout: 20000 });
      const buttons = await notice.getByRole("button").allTextContents();
      const target = notice.getByRole("button").filter({ hasText: /Accept all|Essential only|Got it/i }).first();
      await target.click();
      await notice.waitFor({ state: "detached", timeout: 10000 });
      const stored = await page.evaluate(() => localStorage.getItem("skipwait:cookie-consent"));
      if (buttons.some(label => /Accept all/i.test(label))) assert.ok(stored === "all" || stored === "essential", `unexpected stored choice ${stored}`);
      else assert.equal(stored, "essential", `unexpected stored choice ${stored}`);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
      await page.waitForTimeout(300);
      assert.equal(await page.locator("[data-cookie-consent]").count(), 0, "notice returned after a stored choice");
      report.choices = { route: "/ask", viewport: "390x844", buttons, stored, dismissed: true, reloadShowsNotice: false };
    } finally { await context.close(); }
  }
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(out, "capture-manifest.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ status: report.error ? "failed" : "passed", captures: report.captures.length, choices: report.choices, error: report.error ?? null }, null, 2));
}
