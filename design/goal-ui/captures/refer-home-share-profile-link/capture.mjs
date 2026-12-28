// REFER-home-share-profile-link (D-992): 1280/390 captures of the first-time referrer-home empty
// state. The "Share my profile" link must sit in the existing empty state, beside the unchanged
// title and body: /p/<handle> when the signed-in referrer has a public handle, otherwise the
// handle step (/profile?focus=handle). Every /api call is answered by this script; no backend,
// sign-in, profile change or production data is involved.
//
// Reproduce: pnpm build && node design/goal-ui/captures/refer-home-share-profile-link/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
if (!existsSync(join(publicRoot, "index.html"))) throw new Error("Run `pnpm build` before this capture.");

const NAME = "Meera Iyer";
const HANDLE = "meera-iyer";
const COMPANY = { domain: "wipro.com", name: "Wipro", initials: "W" };
const USER = { id: 11, name: NAME, email: "meera.iyer@wipro.com", role: "user" };
const SIGNED_IN = { openId: "fixture-meera", loginMethod: "fixture", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastSignedIn: "2026-12-21T04:30:00.000Z", ...USER };
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: COMPANY.domain, companyName: COMPANY.name, companyInitials: COMPANY.initials };
const PREFERENCES = { referralCapacity: 3, preferAreas: ["Design"], preferLevels: ["Senior"], referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false };
const HOME = { capacity: { total: 3, allocated: 0, usedThisMonth: 0, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 };
const IMPACT = { reviewed: 0, approved: 0, introductions: 0, interviews: 0, offers: 0, repliedWithin3DaysPct: 0 };
const THANK_YOUS = { thankYous: [], total: 0 };
const WALL_PICKS = { company: { slug: "wipro", name: COMPANY.name, domain: COMPANY.domain }, jobs: [], totalOpenJobs: 0, openPostCount: 0, maxOpenPosts: 25, facets: { locations: {} } };
const PROFILE = handle => ({ displayName: NAME, profile: { workEmailVerifiedAt: "2026-12-01T09:00:00.000Z", referralCapacity: 3, handle }, workItems: [] });
const bundle = handle => ({ access: ACCESS, preferences: PREFERENCES, inboxNew: { requests: [], hasEverReviewed: false }, inboxCompleted: { requests: [] }, profile: PROFILE(handle), impact: IMPACT, thankYous: THANK_YOUS, home: HOME, failed: [] });

function apiAnswer(url, handle) {
  const p = url.pathname;
  if (p === "/api/company-referrals/access") return ACCESS;
  if (p === "/api/referrer/home-bundle") return bundle(handle);
  if (p === "/api/referrer/home") return HOME;
  if (p === "/api/referrer-preferences") return { preferences: PREFERENCES };
  if (p === "/api/profile/me") return PROFILE(handle);
  if (p === "/api/referrer-impact/me") return { summary: IMPACT };
  if (p === "/api/company-referrals/inbox" || p === "/api/company-referrals") {
    return url.searchParams.get("scope") === "completed" ? { requests: [] } : { requests: [], hasEverReviewed: false };
  }
  if (p === "/api/company-referrals/mine") return { requests: [] };
  if (p === "/api/open-referrals/referrer/cards") return { companySlug: "wipro", companyName: COMPANY.name, cards: [], nextCursor: null };
  if (p === "/api/referrer/thank-yous") return THANK_YOUS;
  if (p === "/api/referrer/colleague-invite") return { companyDomain: COMPANY.domain, waitingCount: 0 };
  if (p === "/api/referrer-fast-track/me") return { link: { vanityAlias: "wipro-maple-owl", companyDomain: COMPANY.domain, isActive: true, vanityUrl: "https://skipwait.me/refer/wipro/maple-owl", screenName: null } };
  if (p === "/api/referrer/bonus-tracker") return { tracker: { referred: 0, interview: 0, hired: 0 }, bonus: null };
  if (p === "/api/wall/careers-jobs") return WALL_PICKS;
  if (p === "/api/trust/score-summary") return { enabled: false, referrer: null, seeker: null };
  if (p === "/api/auth/device-auto-prompt/availability") return { enabled: false, oneTap: false };
  if (p === "/api/opportunities") return { opportunities: [] };
  if (p === "/api/drives") return { drives: [] };
  if (p === "/api/partners") return { modules: [] };
  if (p === "/api/companies") return { companies: [] };
  if (p === "/api/notifications") return { notifications: [], unreadCount: 0 };
  if (p === "/api/skippie/access") return { available: false };
  if (p === "/api/employer/account") return { account: null };
  if (p === "/api/account/preferences") return {};
  if (p === "/api/account/signup-language") return {};
  if (p.startsWith("/api/credits/summary")) return { summary: { totalAvailable: 4, plan: "free" } };
  if (p.startsWith("/api/account/both-roles-prompt")) return { show: false };
  if (p.startsWith("/api/referrer-search/")) return { error: "not_found" };
  return undefined;
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(url.pathname)) { res.writeHead(404).end(); return; }
    file = join(publicRoot, "index.html");
  }
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const report = [];
const scenarios = [
  { id: "handle-known", handle: HANDLE, expectedHref: `/p/${HANDLE}` },
  { id: "handle-unset", handle: null, expectedHref: "/profile?focus=handle" },
];

async function capture(scenario, width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: width === 390 ? 2 : 1,
    isMobile: width === 390,
    hasTouch: width === 390,
    locale: "en-US",
    timezoneId: "Asia/Kolkata",
    reducedMotion: "reduce",
    colorScheme: "light",
    serviceWorkers: "block",
  });
  await context.addInitScript(id => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
      // Isolate the home empty state from the per-tab first-sign-in welcome line.
      sessionStorage.setItem("skipwait_signed_in_welcome_v1", id);
    } catch { /* initial opaque document */ }
  }, String(USER.id));
  await context.addInitScript(() => {
    const fixed = new Date("2026-12-21T10:30:00+05:30").getTime();
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixed])); }
      static now() { return fixed; }
    }
    globalThis.Date = FixedDate;
  });
  const page = await context.newPage();
  const unmocked = [];
  const pageErrors = [];
  const consoleErrors = [];
  const consoleNotices = [];
  const requests = { bundle: 0, profileMe: 0 };
  page.on("pageerror", error => pageErrors.push(String(error)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text().slice(0, 240);
    // No WorkOS client id exists in the local build; server-session auth is the documented fallback.
    if (text.includes("VITE_WORKOS_CLIENT_ID is not set")) consoleNotices.push(text);
    else consoleErrors.push(text);
  });
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SIGNED_IN : null } } }));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
    }
    if (url.pathname === "/api/referrer/home-bundle") requests.bundle += 1;
    if (url.pathname === "/api/profile/me") requests.profileMe += 1;
    const answer = apiAnswer(url, scenario.handle);
    if (answer === undefined) {
      unmocked.push(`${method} ${url.pathname}${url.search}`);
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  await page.goto(`${origin}/referrer-home`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const empty = page.getByTestId("goal-empty-state");
  await empty.waitFor({ state: "visible", timeout: 30_000 });
  const link = empty.getByRole("link", { name: "Share my profile" });
  await link.waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(600);
  const facts = await page.evaluate(() => {
    const state = document.querySelector('[data-testid="goal-empty-state"]');
    const anchor = state?.querySelector('a[href]');
    const text = document.body.innerText;
    return {
      title: text.includes("Your first referral request will appear here."),
      body: Boolean(state?.textContent?.includes("Referral requests for Wipro now reach you privately. Share your profile when you are ready.")),
      linkInEmptyState: Boolean(anchor),
      linkText: anchor?.textContent?.trim() ?? null,
      href: anchor?.getAttribute("href") ?? null,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
    };
  });
  if (facts.href !== scenario.expectedHref) throw new Error(`${scenario.id} @${width}: href ${facts.href} !== ${scenario.expectedHref}`);
  if (!facts.title || !facts.body || !facts.linkInEmptyState || facts.linkText !== "Share my profile") throw new Error(`${scenario.id} @${width}: empty state or link missing`);
  if (facts.overflowX) throw new Error(`${scenario.id} @${width}: horizontal overflow ${facts.document}/${facts.viewport}`);
  const file = `${scenario.id}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
  report.push({ scenario: scenario.id, width, path: "/referrer-home", facts, requests, unmocked, pageErrors, consoleErrors, consoleNotices, screenshot: file });
  console.log(`${scenario.id} @${width}: href=${facts.href} link=${facts.linkText} body=${facts.body} overflow=${facts.document}/${facts.viewport} bundle=${requests.bundle} profileMe=${requests.profileMe} unmocked=${unmocked.length} errors=${pageErrors.length}/${consoleErrors.length} notices=${consoleNotices.length}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    for (const scenario of scenarios) await capture(scenario, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-referrer-home-share-profile-link-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
