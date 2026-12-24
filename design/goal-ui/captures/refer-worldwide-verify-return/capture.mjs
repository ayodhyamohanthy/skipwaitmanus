// REFER-worldwide-verify-return local pixel proof (D-844): fictional fixtures only.
// No account, provider or production write; every external request is blocked.
// Reproduce: pnpm build && node design/goal-ui/captures/refer-worldwide-verify-return/capture.mjs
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

const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const SLOTS = { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
const EMPTY_SUPPLY = { verifiedReferrersBroughtIn: 0, pendingFirstDecisionCount: 0, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 };
function seoDocument(kind, slugOrDomain, name, domain) {
  const now = Date.now();
  const generatedAt = new Date(now - 1000).toISOString();
  const identity = kind === "directory" ? { kind, slug: slugOrDomain, domain } : { kind, domain };
  return {
    version: 1,
    generatedAt,
    validUntil: new Date(now + 60 * 60 * 1000).toISOString(),
    digest: "a".repeat(64),
    indexable: false,
    state: "empty",
    identity,
    canonicalPath: kind === "directory" ? `/explore/${slugOrDomain}` : `/companies/${domain}`,
    name,
    officialWebsite: `https://${domain}`,
    jobs: [],
    sources: [],
    checkedAt: generatedAt,
    total: 0,
    truncated: false,
    presence: "none",
  };
}

function fixture(url, method, state) {
  if (url.pathname.startsWith("/api/trpc/")) {
    const names = url.pathname.slice("/api/trpc/".length).split(",");
    const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? null : null } } }));
    return url.searchParams.get("batch") ? body : body[0];
  }
  if (url.pathname === "/api/company-seo/worldwide/intel.com") return seoDocument("worldwide", "", "Intel", "intel.com");
  if (url.pathname === "/api/company-seo/directory/openai") return seoDocument("directory", "openai", "OpenAI", "openai.com");
  if (url.pathname === "/api/companies") return { companies: [], openCount: 0 };
  if (url.pathname === "/api/companies/openai") return { company: { slug: "openai", name: "OpenAI", initials: "OA", industry: "", location: "", functions: [], blurb: "", domains: ["openai.com"], openToReferrals: true } };
  if (url.pathname.endsWith("/opportunities")) return { opportunities: [] };
  if (url.pathname.endsWith("/jobs")) return { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" };
  if (url.pathname.endsWith("/outcomes")) return { error: "not_available" };
  if (url.pathname.endsWith("/reply-signal")) return { signal: { state: "insufficient", asOf: "2026-12-20" } };
  if (url.pathname.endsWith("/response-signal")) return { version: 1, windowDays: 90, state: "insufficient" };
  if (url.pathname === "/api/company-referrals/access") return UNVERIFIED;
  if (url.pathname === "/api/company-referrals/mine") return { requests: [], slots: SLOTS };
  if (url.pathname === "/api/company-referrals/quote") return { level: 5, cost: 1, totalAvailable: 4, shortfall: 0 };
  if (url.pathname === "/api/supply-rewards/me") return EMPTY_SUPPLY;
  if (url.pathname === "/api/company-demand") return { companies: [] };
  if (url.pathname === "/api/skippie/access") return { available: false };
  if (url.pathname === "/api/locations/default") return { error: "unavailable" };
  if (url.pathname === "/api/careers-site") return { company: { name: "OpenAI", domain: "openai.com" }, careersUrl: null, checkedAt: new Date().toISOString() };
  if (url.pathname === "/api/credits/summary") return { summary: { totalAvailable: 4 } };
  if (url.pathname === "/api/profile/setup") return { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null };
  if (url.pathname === "/api/ask-drafts") return { draft: null };
  if (url.pathname === "/api/notifications") return { notifications: [], unreadCount: 0 };
  if (url.pathname === "/api/notifications/unread-count") return { count: 0 };
  if (url.pathname === "/api/account/preferences") return { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } };
  if (url.pathname === "/api/account/both-roles-prompt") return { show: false };
  if (url.pathname === "/api/push/state") return { version: 1, state: "unavailable", reason: "disabled" };
  if (url.pathname === "/api/auth/passkey/availability") return { enabled: false, available: false };
  if (url.pathname === "/api/auth/passkey/list") return { passkeys: [] };
  if (url.pathname === "/api/auth/device-auto-prompt/availability") return { enabled: false, oneTap: false };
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

try {
  for (const [label, width, height] of [["1280", 1280, 900], ["390", 390, 844]]) {
    for (const [name, path] of [["worldwide-intel", "/companies/intel.com"], ["directory-openai", "/explore/openai"]]) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      await context.addInitScript(() => {
        try { localStorage.setItem("skipwait:cookie-consent", "necessary"); localStorage.setItem("sw:language-consent", "1"); } catch { /* before origin document */ }
      });
      const state = { unmocked: [], pageErrors: [] };
      await context.route("**/*", async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const body = fixture(url, request.method(), state);
        if (body === null) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Fixture route not provided" }) });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      });
      try {
        const page = await context.newPage();
        page.on("pageerror", error => state.pageErrors.push(error.message));
        await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
        const link = page.getByRole("link", { name: /Verify your work email/ });
        await link.waitFor({ state: "visible", timeout: 15000 });
        const href = await link.getAttribute("href");
        assert.equal(href, "/sign-in?intent=referrer&returnTo=%2Freferrer-setup", `${name}: unexpected href`);
        await capture(page, `${name}-${label}`);
        report.cases.push({ name, width, path, href, unmocked: state.unmocked, pageErrors: state.pageErrors });
        assert.deepEqual(state.pageErrors, [], `${name}: page errors`);
      } finally { await context.close(); }
    }
  }
} finally {
  await browser.close();
  server.close();
}
await writeFile(join(here, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`captured ${report.captures.length} images`);
