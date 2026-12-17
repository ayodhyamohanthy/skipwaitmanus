// FIRSTVISIT-polish local proof (packet §2.11): fictional local fixtures only; no real account or network.
// Build first (`pnpm build`), then run: `node design/goal-ui/captures/firstvisit-polish/capture.mjs`.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const here = resolve(import.meta.dirname);
const root = resolve(here, "../../../..");
const publicRoot = join(root, "dist/public");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = join(publicRoot, path);
  try { if (!(await stat(file)).isFile()) throw new Error("dir"); } catch { file = join(publicRoot, `${path.replace(/^\//, "")}.html`); }
  try { await stat(file); } catch { file = join(publicRoot, "index.html"); }
  try {
    const content = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(content);
  } catch { res.writeHead(404); res.end("Not found"); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const day = 24 * 60 * 60 * 1000;
const iso = ms => new Date(ms).toISOString();
const SEEKER = { id: 41, name: "QA Seeker", email: "qa.seeker@example.test", role: "user" };
const REFERRER = { id: 42, name: "QA Referrer", email: "qa.referrer@example.test", role: "user" };
const VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "synthetic.example", companyName: "Synthetic Co", companyInitials: "SC" };
const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const requestBase = { targetRoleUrl: "https://careers.synthetic.example/jobs/design", companyDomain: "synthetic.example", companyName: "Synthetic Co", companyInitials: "SC", queueStatus: null, referrerMessage: null, unreadMessageCount: 0, attachmentCount: 1 };
const REQUESTS = [
  { ...requestBase, id: 42, title: "Product Designer", status: "pending", referrerId: null, createdAt: iso(Date.now() - day), updatedAt: iso(Date.now() - day) },
  { ...requestBase, id: 45, title: "Data Analyst", status: "declined", referrerId: 503, referrerMessage: "Not my team", attachmentCount: 0, createdAt: iso(Date.now() - 9 * day), updatedAt: iso(Date.now() - 8 * day) },
];
const SLOTS = { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
const EMPTY_SUPPLY = { verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 };
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Local fixture company.", domains: ["wipro.com"], openToReferrals: true };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: SLOTS };

function fixture(url, method, person, state) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const names = url.pathname.slice("/api/trpc/".length).split(",");
    const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? person : null } } }));
    return url.searchParams.get("batch") ? body : body[0];
  }
  if (url.pathname === "/api/company-referrals/access") return state.verified ? VERIFIED : UNVERIFIED;
  if (url.pathname === "/api/company-referrals/mine") return { requests: REQUESTS, slots: SLOTS };
  if (url.pathname === "/api/company-referrals/quote") return { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 };
  if (url.pathname === "/api/company-referrals" && method === "POST") return CREATED;
  if (url.pathname === "/api/personal-invites/me") return { invite: null, locked: true };
  if (url.pathname === "/api/supply-rewards/me") return EMPTY_SUPPLY;
  if (url.pathname === "/api/companies") return { companies: [WIPRO], openCount: 1 };
  if (url.pathname === "/api/companies/wipro") return { company: WIPRO };
  if (url.pathname === "/api/companies/wipro/opportunities") return { opportunities: [] };
  if (url.pathname === "/api/company-demand") return { companies: [] };
  if (url.pathname === "/api/skippie/access") return { available: false };
  if (url.pathname === "/api/locations/default") return { error: "unavailable" };
  if (url.pathname === "/api/job-link/preview") return { error: "preview unavailable" };
  if (url.pathname === "/api/work-items") return { items: [] };
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 4 } };
  if (url.pathname === "/api/profile/setup") return SETUP;
  if (url.pathname === "/api/ask-drafts") return { draft: null };
  if (url.pathname === "/api/company-response-time") return { version: 1, windowDays: 90, state: "insufficient" };
  if (url.pathname === "/api/notifications") return { notifications: [], unreadCount: 0 };
  if (url.pathname === "/api/notifications/unread-count") return { count: 0 };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } };
  if (url.pathname === "/api/account/both-roles-prompt") return { show: false };
  if (url.pathname === "/api/push/state") return { version: 1, state: "unavailable", reason: "disabled" };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false, available: false };
  if (url.pathname === "/api/auth/passkey/list") return { passkeys: [] };
  if (url.pathname === "/api/trust/score-summary") return { enabled: false, referrer: null, seeker: null };
  if (url.pathname === "/api/referrer-preferences") return { preferences: { referralCapacity: 3, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false } };
  if (url.pathname === "/api/referrer/slack-webhook") return { connected: false, active: false };
  if (url.pathname === "/api/blocks/mine") return { blocks: [] };
  if (url.pathname === "/api/privacy/requests") return { requests: [] };
  if (url.pathname === "/api/privacy/export-requests/latest") return { export: null };
  if (url.pathname === "/api/account/sessions") return { sessions: [], currentKnown: true };
  if (url.pathname === "/api/account/signup-language") return { ok: true };
  state.unmocked.push(`${method} ${url.pathname}`);
  return null;
}

const browser = await chromium.launch({ headless: true });
const results = [];
const scenarios = [
  { name: "requests-seeker", person: SEEKER, verified: false, path: "/requests", widths: [1280, 390], ready: "Product Designer" },
  { name: "share-referrer", person: REFERRER, verified: true, path: "/share", widths: [1280, 390], ready: "Invite someone inside." },
  { name: "share-seeker-locked", person: SEEKER, verified: false, path: "/share", widths: [1280], ready: "Help a friend find their next role." },
  { name: "settings-notifications", person: REFERRER, verified: true, path: "/settings?section=notifications", widths: [1280, 390], ready: "How we reach you" },
  { name: "ask-sent", person: SEEKER, verified: false, path: "/ask", widths: [1280, 390], ready: "Send referral request" },
];

for (const scenario of scenarios) {
  for (const width of scenario.widths) {
    const height = width === 390 ? 844 : 900;
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
    await context.addInitScript(() => {
      try { localStorage.setItem("skipwait:cookie-consent", "essential"); localStorage.setItem("sw:language-consent", "1"); } catch { /* pre-origin */ }
    });
    const state = { unmocked: [], pageErrors: [], verified: scenario.verified };
    const page = await context.newPage();
    page.on("pageerror", error => state.pageErrors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const body = fixture(url, request.method(), scenario.person, state);
      if (body === null) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Fixture route not provided" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto(`${origin}${scenario.path}`, { waitUntil: "domcontentloaded" });
    await page.getByText(scenario.ready, { exact: false }).first().waitFor({ state: "visible", timeout: 15_000 });

    if (scenario.name === "ask-sent") {
      const link = page.getByLabel("Job link");
      await link.fill("https://careers.wipro.com/jobs/1234567-product-designer");
      await link.blur();
      await page.getByPlaceholder(/One result/).fill("Led a checkout redesign that cut drop-off 18%.");
      await page.getByPlaceholder(/Another result/).fill("Shipped a design system used by 40 teams.");
      await page.getByPlaceholder(/A third reason/).fill("Built the onboarding flow end to end.");
      await page.getByTestId("goal-verified-mark").waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Send referral request" }).click();
      await page.getByRole("heading", { name: "Referral request sent to Wipro." }).waitFor({ state: "visible" });
    }

    const metrics = await page.evaluate(() => {
      const main = document.querySelector('main[data-skipwait-screen]');
      const rect = main?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        mainWidth: rect ? Math.round(rect.width) : null,
        mainScreen: main?.getAttribute("data-skipwait-screen") ?? null,
      };
    });
    const text = await page.locator("body").innerText();
    const checks = {};
    if (scenario.name === "requests-seeker") {
      checks.fillsLaptopColumn = width !== 1280 || (metrics.mainWidth ?? 0) >= 900;
      checks.noOverflow = metrics.scrollWidth <= metrics.innerWidth;
    }
    if (scenario.name === "share-referrer") {
      checks.referrerInvite = text.includes("Invite someone inside.") && text.includes("/verify") && !/first paid invoice/i.test(text);
      await assert.doesNotReject(async () => {
        assert.equal(await page.getByRole("button", { name: "Copy link" }).isVisible(), true);
        assert.equal(await page.getByRole("link", { name: "Email invite" }).isVisible(), true);
      });
    }
    if (scenario.name === "share-seeker-locked") {
      checks.seekerCopy = text.includes("Referrals unlock after your first paid invoice.");
    }
    if (scenario.name === "settings-notifications") {
      checks.emailLine = text.includes("Accepts, declines and Referred") && !/Accepts and replies/i.test(text) && !/reply|replies/i.test(text);
    }
    if (scenario.name === "ask-sent") {
      checks.oneName = text.includes("Referral request sent to Wipro.") && (await page.getByRole("link", { name: "See my referrals" }).getAttribute("href")) === "/requests";
      checks.noOverflow = metrics.scrollWidth <= metrics.innerWidth;
    }
    const file = `${scenario.name}-${width}.png`;
    await page.screenshot({ path: join(here, file), fullPage: true, animations: "disabled" });
    const result = { scenario: scenario.name, width, file, metrics, checks, unmocked: state.unmocked, pageErrors: state.pageErrors };
    results.push(result);
    console.log(JSON.stringify(result));
    await context.close();
  }
}
await browser.close();
server.close();
await writeFile(join(here, "capture-results.json"), `${JSON.stringify(results, null, 2)}\n`);
if (results.some(r => Object.values(r.checks).some(v => v === false) || r.metrics.scrollWidth > r.metrics.innerWidth || r.pageErrors.length)) process.exitCode = 1;
