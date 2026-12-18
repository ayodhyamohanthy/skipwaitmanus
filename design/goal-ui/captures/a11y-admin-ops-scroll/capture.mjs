// A11Y-admin-ops-scroll-region (D-528): local axe pass, keyboard facts and 1280/390 captures of
// the admin table scroll regions on the built app. Every API answer is a synthetic fixture served
// in the browser, so no admin session, database row or production request is involved.
// Reproduce: pnpm build && node design/goal-ui/captures/a11y-admin-ops-scroll/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
assert.ok(existsSync(join(publicRoot, "index.html")), "Run `pnpm build` first");
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  const candidate = resolve(publicRoot, `.${clean}`);
  if (candidate.startsWith(publicRoot + sep) && existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  const html = resolve(publicRoot, `.${clean}.html`);
  if (html.startsWith(publicRoot + sep) && existsSync(html) && statSync(html).isFile()) return html;
  return join(publicRoot, "index.html");
}

const server = createServer((req, res) => {
  const file = resolveFile(req.url ?? "/");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();
const baseURL = `http://127.0.0.1:${port}`;

const ADMIN = { id: 1, name: "Ops Admin", email: "ops@example.com", role: "admin", openId: "fixture", loginMethod: "fixture" };
const STAMP = "2026-12-18T08:00:00.000Z";
const HEALTH = {
  health: {
    funnel: { requestsCreated: 100, requestsClaimed: 33, decisionsRecorded: 26, waitingForCoverage: 32 },
    coverageGaps: [
      { companyDomain: "globex.example", waitingRequests: 9, verifiedCoverage: 2 },
      { companyDomain: "initech.example", waitingRequests: 4, verifiedCoverage: 1 },
    ],
    instrumentation: { uploadedDocuments: 41, recordedFailures: 12 },
  },
  baseline: {
    windowDays: 28,
    generatedAt: STAMP,
    weeks: [
      { weekStart: "2026-11-30", asks: 24, accepted: 8, passed: 5, expired: 2, declined: 0, withdrawn: 2, waiting: 7, uncovered: 6, referredWithin7Days: 4 },
      { weekStart: "2026-12-07", asks: 31, accepted: 11, passed: 7, expired: 4, declined: 0, withdrawn: 1, waiting: 8, uncovered: 7, referredWithin7Days: 6 },
    ],
    expiries: { total: 10, last7Days: 3 },
    decisionLatency: { sampleSize: 26, medianHours: 18.5, p90Hours: 61.2 },
    coverage: [
      { companyDomain: "acme.example", verifiedReferrers: 4, availableReferrers: 3, pausedOrFull: 1, waitingAsks: 6 },
      { companyDomain: "globex.example", verifiedReferrers: 2, availableReferrers: 1, pausedOrFull: 1, waitingAsks: 9 },
      { companyDomain: "initech.example", verifiedReferrers: 1, availableReferrers: 0, pausedOrFull: 1, waitingAsks: 4 },
    ],
    demand: [
      { companyDomain: "globex.example", waitingAsks: 9, oldestWaitingDays: 12, verifiedReferrers: 2 },
      { companyDomain: "acme.example", waitingAsks: 6, oldestWaitingDays: 5, verifiedReferrers: 4 },
      { companyDomain: "initech.example", waitingAsks: 4, oldestWaitingDays: 21, verifiedReferrers: 1 },
    ],
    externalReferrers: { activeLast7Days: 7, activeInWindow: 11, excludedOperatorDomains: ["skipwait.me"] },
    subscribers: { paid: 3, trialing: 0, byPlan: [{ plan: "mid_to_senior", count: 2 }] },
    referredWithin7DaysPct: 34,
    dataQuality: [{ id: "claim_without_pickup", label: "Claims with no pickup event", count: 2, hint: "Referred rows whose claim event is missing; check the D-038 reconcile." }],
  },
};
const REVENUE = {
  revenue: {
    byProvider: [
      { provider: "chargebee", currency: "INR", totalAmount: 229000, count: 10 },
      { provider: "stripe", currency: "USD", totalAmount: 4490, count: 1 },
    ],
    totalsByCurrency: [
      { currency: "INR", totalAmount: 229000, count: 10 },
      { currency: "USD", totalAmount: 4490, count: 1 },
    ],
    refundedTotalByCurrency: [{ currency: "INR", totalAmount: 22900, count: 1 }],
    recordedAt: STAMP,
  },
};
const EVENTS = [
  { id: 30, action: "auth.password_sign_in", outcome: "failure", resourceType: "auth", resourceId: null, companyDomain: null, metadata: '{"reason":"wrong_password","method":"password","maskedEmail":"n***@gmail.com","ip":"203.0.113.0/24","country":"IN","browser":"Chrome","os":"macOS","device":"desktop"}', createdAt: STAMP, actorUserId: null, actorName: null, actorEmail: null },
  { id: 29, action: "auth.social_sign_in", outcome: "success", resourceType: "auth", resourceId: null, companyDomain: null, metadata: '{"method":"google"}', createdAt: STAMP, actorUserId: 41, actorName: "Asha Rao", actorEmail: "asha@example.com" },
  { id: 28, action: "company_referral.created", outcome: "success", resourceType: "referral_request", resourceId: "88", companyDomain: "acme.example", metadata: null, createdAt: STAMP, actorUserId: null, actorName: null, actorEmail: null },
];
const TRANSITIONS = [
  { id: 3, referralRequestId: 88, action: "lapse", fromStatus: "claimed", resultingStatus: "pending", actorUserId: 41, role: "seeker", createdAt: STAMP },
];
const SUPPORT_VIEW = {
  account: {
    id: 7, email: "person7@example.test", name: "Person Seven", role: "user", accountType: "job_seeker", company: null,
    createdAt: "2026-11-01T00:00:00.000Z", suspended: false, canonicalPersonId: 17,
    workEmailVerifiedAt: null, workEmailDomain: null, signInMethods: ["workos"],
    aliases: [{ provider: "workos", email: "person7@example.test", verifiedAt: "2026-11-01T00:00:00.000Z" }],
  },
  wallet: {
    role: "job_seeker", plan: "free", totalAvailable: 2, monthlyCreditsRemaining: 2, purchasedCreditsRemaining: 0,
    promoCreditsRemaining: 0, subscriptionStatus: null, subscriptionCurrentTermEnd: null, cardValidated: false,
    freeCreditsLocked: false,
    ledger: [{ id: 91, kind: "spend", credits: -1, bucket: "monthly", createdAt: "2026-11-20T10:00:00.000Z" }],
  },
  checkoutIntents: [],
  referrer: null,
  blocks: [],
  requests: [{
    id: 41, title: "Backend engineer", companyDomain: "example.test", targetRoleUrl: "https://example.test/jobs/1",
    status: "pending", waitingForCoverage: false, referrerId: null,
    createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z",
    state: { label: "Privately routed", reason: "It remains private while a verified employee decides whether to claim it." },
    timeline: [{ id: 410, action: "created", fromStatus: "none", resultingStatus: "pending", role: "seeker", createdAt: "2026-11-20T10:00:00.000Z" }],
    sandbox: { available: false, companySlug: "example.test", targetRoleUrl: "https://example.test/jobs/1" },
  }],
  activity: [{ id: 501, action: "company_referral.company_cap_reached", outcome: "denied", metadata: null, createdAt: "2026-11-24T09:00:00.000Z" }],
  newestFailures: [{
    id: 501, action: "company_referral.company_cap_reached", outcome: "denied", metadata: null, createdAt: "2026-11-24T09:00:00.000Z",
    cause: { cause: "Send was blocked: this person already has two open referral requests at that company.", fix: "Wait for one of those requests to be decided, or withdraw one.", adminAction: { label: "Open the activity log", href: "/admin/activity" } },
  }],
};

const ROUTES = [
  {
    slug: "flow-health",
    path: "/admin/flow-health",
    screen: "admin-flow-health",
    regions: [
      { name: "Baseline by UTC week", table: "Baseline by UTC week" },
      { name: "Verified coverage by company", table: "Verified coverage by company" },
      { name: "Waiting demand by company", table: "Waiting demand by company" },
      { name: "Credit-pack payments by provider", table: "Credit-pack payments by provider" },
      { name: "Company coverage gaps", table: "Company coverage gaps" },
    ],
  },
  {
    slug: "activity",
    path: "/admin/activity?person=41",
    screen: "admin-activity",
    regions: [
      { name: "Operational activity table", table: "Operational activity" },
      { name: "Referral request history table", table: "Referral request history" },
    ],
  },
  {
    slug: "user-support",
    path: "/admin/users/7/support",
    screen: "admin-support",
    regions: [
      { name: "Wallet and referral ledger table", table: "Wallet and referral ledger" },
      { name: "Recent activity table", table: "Last 90 days activity" },
    ],
  },
];

async function mockApi(page) {
  const unmatched = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin !== baseURL) return route.fulfill({ status: 204, body: "" });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const body = url.pathname.slice("/api/trpc/".length).split(",").map(name => ({ result: { data: { json: name === "auth.me" ? ADMIN : null } } }));
      return json(200, url.searchParams.has("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/dev-auth/session") return json(200, { signedIn: true, account: ADMIN });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [] });
    if (url.pathname === "/api/account/signup-language" || url.pathname === "/api/csp-report") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/admin/flow-health" && method === "GET") return json(200, HEALTH);
    if (url.pathname === "/api/admin/revenue" && method === "GET") return json(200, REVENUE);
    if (url.pathname === "/api/admin/activity" && method === "GET") return json(200, { events: EVENTS, nextBefore: null });
    if (url.pathname === "/api/admin/activity/requests" && method === "GET") return json(200, { transitions: TRANSITIONS });
    if (url.pathname === "/api/admin/users/7/support" && method === "GET") return json(200, SUPPORT_VIEW);
    if (url.pathname === "/api/admin/support/signals" && method === "GET") return json(200, { signals: [] });
    if (url.pathname === "/api/admin/companies/unmatched-domains" && method === "GET") return json(200, { domains: [], secondaryDomainReferrers: 0 });
    unmatched.push(`${method} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  return unmatched;
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const evidence = { baseURL, head: process.env.HEAD_SHA ?? null, routes: [] };
try {
  for (const routeConfig of ROUTES) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(String(error).slice(0, 200)));
      const unmatched = await mockApi(page);
      await page.goto(`${baseURL}${routeConfig.path}`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.waitForSelector(`[data-skipwait-screen="${routeConfig.screen}"]`, { timeout: 30_000 });
      for (const region of routeConfig.regions) {
        await page.locator(`[role="region"][aria-label="${region.name}"]`).first().waitFor({ timeout: 30_000 });
      }
      await page.evaluate(() => document.fonts.ready);

      const regionFacts = [];
      for (const expected of routeConfig.regions) {
        const locator = page.locator(`[role="region"][aria-label="${expected.name}"]`).first();
        regionFacts.push(await locator.evaluate((element, wanted) => {
          const table = element.querySelector("table");
          const style = getComputedStyle(element);
          return {
            name: element.getAttribute("aria-label"),
            table: wanted.table,
            tableCaption: table?.querySelector("caption")?.textContent ?? null,
            tabIndex: element.getAttribute("tabindex"),
            role: element.getAttribute("role"),
            focusRingClass: /focus-visible:shadow-g-focus/.test(element.className),
            overflowX: style.overflowX,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            scrollsSideways: element.scrollWidth > element.clientWidth,
          };
        }, expected));
      }

      const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const scan = summarizeScan({ route: routeConfig.path, width: viewport.width, violations: report.violations });
      const overflow = await page.evaluate(() => {
        const width = window.innerWidth;
        const offenders = [...document.querySelectorAll("*")].flatMap(element => {
          const rect = element.getBoundingClientRect();
          if (rect.right <= width + 1 && rect.left >= -1) return [];
          // Content clipped or scrollable inside a scroll container does not widen the document.
          for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
            const overflowX = getComputedStyle(ancestor).overflowX;
            if (overflowX === "auto" || overflowX === "scroll" || overflowX === "hidden") return [];
          }
          return [{ tag: element.tagName, className: typeof element.className === "string" ? element.className.slice(0, 120) : "", text: (element.textContent ?? "").trim().slice(0, 60), left: Math.round(rect.left), right: Math.round(rect.right) }];
        }).slice(0, 12);
        return { innerWidth: width, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, offenders };
      });

      const shot = `${routeConfig.slug}-${viewport.width}.png`;
      await page.screenshot({ path: join(outDir, shot), fullPage: true, animations: "disabled" });

      // Real keyboard path: Tab from the top until each named scroll region receives focus,
      // then ArrowRight scrolls an overflowing region sideways.
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); window.scrollTo(0, 0); });
      const wanted = new Set(routeConfig.regions.map(region => region.name));
      const keyboard = Object.fromEntries(routeConfig.regions.map(region => [region.name, { stop: null, focused: false, focusVisibleMatches: false, boxShadow: null, scrollLeftBefore: 0, scrollLeftAfterArrows: 0 }]));
      let focusedShot = false;
      for (let stop = 1; stop <= 160; stop++) {
        await page.keyboard.press("Tab");
        const active = await page.evaluate(() => {
          const element = document.activeElement;
          if (!(element instanceof HTMLElement)) return null;
          return { role: element.getAttribute("role"), name: element.getAttribute("aria-label") };
        });
        if (!active || active.role !== "region" || !active.name || !wanted.has(active.name)) continue;
        const fact = keyboard[active.name];
        if (fact.focused) continue;
        fact.focused = true;
        fact.stop = stop;
        const locator = page.locator(`[role="region"][aria-label="${active.name}"]`).first();
        const focusedFacts = await locator.evaluate(element => {
          const style = getComputedStyle(element);
          return {
            focusVisibleMatches: element.matches(":focus-visible"),
            boxShadow: style.boxShadow,
            scrollLeftBefore: element.scrollLeft,
            scrollsSideways: element.scrollWidth > element.clientWidth,
          };
        });
        fact.focusVisibleMatches = focusedFacts.focusVisibleMatches;
        fact.boxShadow = focusedFacts.boxShadow;
        fact.scrollLeftBefore = focusedFacts.scrollLeftBefore;
        if (focusedFacts.scrollsSideways) {
          for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
          await page.waitForTimeout(150);
          fact.scrollLeftAfterArrows = await locator.evaluate(element => element.scrollLeft);
          if (!focusedShot && viewport.width === 390) {
            await locator.scrollIntoViewIfNeeded();
            await page.waitForTimeout(150);
            await page.screenshot({ path: join(outDir, `${routeConfig.slug}-390-focus.png`), fullPage: false, animations: "disabled" });
            focusedShot = true;
          }
        }
        if (Object.values(keyboard).every(entry => entry.focused)) break;
      }

      evidence.routes.push({
        slug: routeConfig.slug,
        route: routeConfig.path,
        viewport,
        regions: regionFacts,
        axe: { fails: scan.fails, findings: scan.findings, violations: scan.violations },
        overflow,
        keyboard,
        pageErrors,
        unmatched,
        screenshot: shot,
        focusedScreenshot: focusedShot ? `${routeConfig.slug}-390-focus.png` : null,
      });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
writeFileSync(join(outDir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);

const problems = [];
for (const sample of evidence.routes) {
  const label = `${sample.slug} ${sample.viewport.width}px`;
  if (sample.axe.fails.length) problems.push(`${label}: axe serious/critical: ${sample.axe.fails.join("; ")}`);
  if (sample.overflow.documentWidth > sample.overflow.innerWidth || sample.overflow.bodyWidth > sample.overflow.innerWidth) problems.push(`${label}: horizontal overflow ${sample.overflow.documentWidth}/${sample.overflow.bodyWidth} > ${sample.overflow.innerWidth}`);
  if (sample.pageErrors.length) problems.push(`${label}: page errors: ${sample.pageErrors.join("; ")}`);
  if (sample.unmatched.length) problems.push(`${label}: unmatched API: ${sample.unmatched.join("; ")}`);
  for (const region of sample.regions) {
    if (region.role !== "region" || !region.name) problems.push(`${label}: unnamed scroll region (${region.table})`);
    if (region.tabIndex !== "0") problems.push(`${label}: ${region.name} is not tabbable (tabindex=${region.tabIndex})`);
    if (!region.focusRingClass) problems.push(`${label}: ${region.name} has no focus-ring class`);
    if (region.tableCaption !== region.table) problems.push(`${label}: ${region.name} table caption is ${region.tableCaption}`);
    if (region.overflowX !== "auto") problems.push(`${label}: ${region.name} overflow-x is ${region.overflowX}`);
    const keys = sample.keyboard[region.name];
    if (!keys.focused) problems.push(`${label}: ${region.name} never reached by Tab`);
    if (!keys.focusVisibleMatches || !keys.boxShadow || keys.boxShadow === "none") problems.push(`${label}: ${region.name} has no visible focus ring`);
    if (sample.viewport.width === 390 && region.scrollsSideways && !(keys.scrollLeftAfterArrows > 0)) problems.push(`${label}: ArrowRight did not scroll ${region.name}`);
  }
}
if (problems.length) {
  console.error("A11Y-admin-ops-scroll-region capture failed:\n- " + problems.join("\n- "));
  process.exitCode = 1;
} else {
  console.log(`A11Y-admin-ops-scroll-region capture passed: ${evidence.routes.length} route/viewport samples, axe 0, all scroll regions reachable and named`);
}
