// ASK-unresolved-link-company local pixel proof (D-781): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/ask-unresolved-link-company/capture.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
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

const LINK = "https://www.linkedin.com/jobs/view/1234567890/";
const SEEKER = { id: 41, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const WIPRO = { slug: "wipro", name: "Wipro", initials: "W", industry: "Technology services", location: "Global", functions: ["Engineering", "Data", "Operations"], blurb: "Local fixture company.", domains: ["wipro.com"], openToReferrals: true };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const SLOTS = { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
const QUOTE = { level: 5, cost: 1, totalAvailable: 4, shortfall: 0 };
const PREVIEW = { canonicalUrl: "https://linkedin.com/jobs/view/1234567890", status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it." };
const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const EMPTY_SUPPLY = { verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 };
const REASONS = [
  "Led a checkout redesign that cut drop-off 18%.",
  "Shipped a design system used by 40 teams.",
  "Built the onboarding flow end to end.",
];
function seoDocument() {
  const now = Date.now();
  const generatedAt = new Date(now - 1000).toISOString();
  return {
    version: 1,
    generatedAt,
    validUntil: new Date(now + 60 * 60 * 1000).toISOString(),
    digest: "a".repeat(64),
    indexable: false,
    state: "empty",
    identity: { kind: "directory", slug: "wipro", domain: "wipro.com" },
    canonicalPath: "/explore/wipro",
    name: "Wipro",
    officialWebsite: "https://wipro.com",
    jobs: [],
    sources: [],
    checkedAt: generatedAt,
    total: 0,
    truncated: false,
    presence: "unknown",
  };
}

function fixture(url, method, person, state) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const names = url.pathname.slice("/api/trpc/".length).split(",");
    const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? person : null } } }));
    return url.searchParams.get("batch") ? body : body[0];
  }
  if (url.pathname === "/api/company-referrals/access") return UNVERIFIED;
  if (url.pathname === "/api/company-referrals/mine") return { requests: [], slots: SLOTS };
  if (url.pathname === "/api/company-referrals/quote") return QUOTE;
  if (url.pathname === "/api/company-referrals" && method === "POST") return { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: SLOTS };
  if (url.pathname === "/api/personal-invites/me") return { invite: null, locked: true };
  if (url.pathname === "/api/supply-rewards/me") return EMPTY_SUPPLY;
  if (url.pathname === "/api/companies") return { companies: [WIPRO], openCount: 1 };
  if (url.pathname === "/api/companies/wipro") return { company: WIPRO };
  if (url.pathname === "/api/companies/wipro/opportunities") return { opportunities: [] };
  if (url.pathname === "/api/companies/wipro/outcomes") return { error: "not_available" };
  if (url.pathname === "/api/companies/wipro/reply-signal") return { signal: { state: "insufficient", asOf: "2026-12-20" } };
  if (url.pathname === "/api/company-seo/directory/wipro") return seoDocument();
  if (url.pathname === "/api/careers-site") return { company: { name: WIPRO.name, domain: "wipro.com" }, careersUrl: null, checkedAt: new Date().toISOString() };
  if (url.pathname === "/api/company-demand") return { companies: [] };
  if (url.pathname === "/api/skippie/access") return { available: false };
  if (url.pathname === "/api/locations/default") return { error: "unavailable" };
  if (url.pathname === "/api/job-link/preview") return PREVIEW;
  if (url.pathname === "/api/work-items") return { items: [] };
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 4 } };
  if (url.pathname === "/api/profile/setup") return SETUP;
  if (url.pathname === "/api/ask-drafts") return method === "PUT" ? { draft: { updatedAt: "2026-12-20T00:00:00.000Z" } } : { draft: null };
  if (url.pathname === "/api/company-response-time") return { version: 1, windowDays: 90, state: "insufficient" };
  if (url.pathname === "/api/notifications") return { notifications: [], unreadCount: 0 };
  if (url.pathname === "/api/notifications/unread-count") return { count: 0 };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } };
  if (url.pathname === "/api/account/both-roles-prompt") return { show: false };
  if (url.pathname === "/api/push/state") return { version: 1, state: "unavailable", reason: "disabled" };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false, available: false };
  if (url.pathname === "/api/auth/passkey/list") return { passkeys: [] };
  if (url.pathname === "/api/auth/device-auto-prompt/availability") return { enabled: false, oneTap: false };
  if (url.pathname === "/api/seeker/verified-employers") return { employers: [] };
  if (url.pathname === "/api/chargebee/banded/offer") return { onSale: false };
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

const report = {
  note: "Fictional local fixtures over the built production bundle; no account, provider or production write; every external request is blocked.",
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  browser: "", cases: [], captures: [],
};
await mkdir(here, { recursive: true });
const browser = await chromium.launch({ headless: true });
report.browser = browser.version();

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${name}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: join(here, `${name}.png`), fullPage: true, animations: "disabled" });
  report.captures.push({ name: `${name}.png`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow, sha256: createHash("sha256").update(bytes).digest("hex") });
}

async function openContext(width, person) {
  const height = width === 390 ? 844 : 900;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(() => {
    try { localStorage.setItem("skipwait:cookie-consent", "necessary"); localStorage.setItem("sw:language-consent", "1"); } catch { /* before the origin document exists */ }
  });
  const state = { unmocked: [], pageErrors: [] };
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const body = fixture(url, request.method(), person, state);
    if (body === null) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Fixture route not provided" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const page = await context.newPage();
  page.on("pageerror", error => state.pageErrors.push(error.message));
  return { context, page, state };
}

try {
  for (const width of [1280, 390]) {
    // 1. Signed-out /ask with the unreadable LinkedIn link: honest hint, blocked Send,
    // the choose-company action, then its reasons-only prefill and restored company drawer.
    {
      const { context, page, state } = await openContext(width, null);
      try {
        await page.goto(`${origin}/ask`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByRole("heading", { name: "Get referred." }).waitFor({ timeout: 15000 });
        const link = page.getByLabel("Job link");
        await link.fill(LINK);
        await link.blur();
        await page.getByPlaceholder(/One result/).fill(REASONS[0]);
        await page.getByPlaceholder(/Another result/).fill(REASONS[1]);
        await page.getByPlaceholder(/A third reason/).fill(REASONS[2]);
        await page.getByRole("button", { name: "Choose a company and role" }).waitFor({ timeout: 15000 });
        const body = await page.locator("body").innerText();
        assert.ok(body.includes("We can’t match this link to a company."), "honest hint missing");
        assert.ok(!body.includes("Select the company listed on the job"), "old selection hint still shows");
        assert.equal(await page.getByRole("button", { name: "Sign in and send" }).getAttribute("aria-disabled"), "true");
        assert.equal(await link.getAttribute("aria-invalid"), "true");
        await capture(page, `ask-unreadable-${width}`);
        await page.getByRole("button", { name: "Choose a company and role" }).click();
        await page.waitForURL(/\/explore$/, { timeout: 15000 });
        const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("skipwait-ask-prefill") ?? "null"));
        assert.ok(saved && saved.companySlug === null && saved.targetRoleUrl === "" && saved.note === REASONS.join("\n"), `unexpected prefill ${JSON.stringify(saved)}`);
        await page.goto(`${origin}/explore/wipro?open`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByTestId("goal-drawer").waitFor({ state: "visible", timeout: 15000 });
        await page.waitForFunction(() => Array.from(document.querySelectorAll("textarea")).some(element => element.value.startsWith("Led a checkout redesign")));
        assert.equal(await page.getByLabel("Job link").inputValue(), "");
        assert.equal(await page.getByPlaceholder(/One result/).inputValue(), REASONS[0]);
        assert.equal(await page.getByPlaceholder(/Another result/).inputValue(), REASONS[1]);
        assert.equal(await page.getByPlaceholder(/A third reason/).inputValue(), REASONS[2]);
        await page.getByPlaceholder(/One result/).scrollIntoViewIfNeeded();
        await page.waitForTimeout(100);
        await capture(page, `drawer-reasons-${width}`);
        report.cases.push({ name: "signed-out-unreadable-link", width, hrefDuring: `${origin}/ask`, hrefAfter: page.url(), prefill: saved, drawer: { jobLink: "", reasons: REASONS }, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], "signed-out-unreadable-link: page errors");
      } finally { await context.close(); }
    }

    // 2. Signed-in /ask with the company's own careers-page link still passes as today.
    {
      const { context, page, state } = await openContext(width, SEEKER);
      try {
        await page.goto(`${origin}/ask`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.getByRole("heading", { name: "Get referred." }).waitFor({ timeout: 15000 });
        const link = page.getByLabel("Job link");
        await link.fill("https://careers.wipro.com/jobs/1234567-product-designer");
        await link.blur();
        await page.getByText("Matches Wipro’s careers site").waitFor({ timeout: 15000 });
        assert.equal(await page.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled"), null);
        assert.equal(await link.getAttribute("aria-invalid"), null);
        await capture(page, `ask-company-domain-${width}`);
        report.cases.push({ name: "signed-in-company-domain-link", width, hrefDuring: `${origin}/ask`, answer: "Matches Wipro’s careers site", unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], "signed-in-company-domain-link: page errors");
      } finally { await context.close(); }
    }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(join(here, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images`);
