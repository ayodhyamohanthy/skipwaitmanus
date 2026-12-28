// ADMIN-waiting-coverage-flag (D-733): local synthetic evidence for the /admin/flow-health
// "Waiting for coverage" metric at 390 and 1280. Serves the built app (`pnpm build` first) with
// every /api call answered by fixtures in the browser — no backend, no admin account, no database.
// Reproduce: pnpm build && node design/goal-ui/captures/admin-waiting-coverage-flag/capture.mjs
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
const STAMP = "2026-12-19T00:00:00.000Z";
const DETAIL = "Pending requests at companies with no available verified employee yet.";
const OLD_DETAIL = "Pending requests with no employee claim.";
const baseline = {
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
  ],
  demand: [
    { companyDomain: "globex.example", waitingAsks: 9, oldestWaitingDays: 12, verifiedReferrers: 2 },
    { companyDomain: "acme.example", waitingAsks: 6, oldestWaitingDays: 5, verifiedReferrers: 4 },
  ],
  externalReferrers: { activeLast7Days: 7, activeInWindow: 11, excludedOperatorDomains: ["skipwait.me"] },
  subscribers: { paid: 3, trialing: 0, byPlan: [{ plan: "mid_to_senior", count: 2 }] },
  referredWithin7DaysPct: 34,
  dataQuality: [],
};
const healthFor = waitingForCoverage => ({
  health: {
    funnel: { requestsCreated: 100, requestsClaimed: 33, decisionsRecorded: 26, waitingForCoverage },
    coverageGaps: [],
    instrumentation: { uploadedDocuments: 41, recordedFailures: 12 },
  },
  baseline,
});
const REVENUE = {
  revenue: {
    byProvider: [],
    totalsByCurrency: [],
    refundedTotalByCurrency: [],
    banded: { totalsByCurrency: [], byKind: [], byPlan: [] },
    recordedAt: STAMP,
  },
};
const SCENARIOS = [
  { name: "waiting", waitingForCoverage: 17, pill: "17 waiting for coverage" },
  { name: "clear", waitingForCoverage: 0, pill: "No request waiting for coverage" },
];

async function mockApi(page, health) {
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
    if (url.pathname === "/api/admin/flow-health" && method === "GET") return json(200, health);
    if (url.pathname === "/api/admin/revenue" && method === "GET") return json(200, REVENUE);
    if (url.pathname === "/api/admin/companies/unmatched-domains" && method === "GET") return json(200, { domains: [], secondaryDomainReferrers: 0 });
    if (url.pathname === "/api/admin/company-response-time" && method === "GET") return json(200, {
      version: 1, windowDays: 90, generatedAt: STAMP,
      answered: { sampleSize: 0, medianHours: null },
      matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
      excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
    });
    unmatched.push(`${method} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  return unmatched;
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const evidence = { baseURL, synthetic: true, scenarios: [] };
try {
  for (const scenario of SCENARIOS) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(String(error).slice(0, 200)));
      const unmatched = await mockApi(page, healthFor(scenario.waitingForCoverage));
      await page.goto(`${baseURL}/admin/flow-health`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.waitForSelector('[data-skipwait-screen="admin-flow-health"]', { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      const facts = await page.evaluate(() => {
        const section = document.querySelector('section[aria-label="Referral funnel"]');
        return {
          text: section?.textContent ?? "",
          bodyText: document.body.textContent ?? "",
          innerWidth: window.innerWidth,
          documentWidth: document.documentElement.scrollWidth,
        };
      });
      const report = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const scan = summarizeScan({ route: "/admin/flow-health", width: viewport.width, violations: report.violations });
      const shot = `flow-health-${scenario.name}-${viewport.width}.png`;
      await page.screenshot({ path: join(outDir, shot), fullPage: true, animations: "disabled" });
      evidence.scenarios.push({
        scenario: scenario.name,
        viewport,
        screenshot: shot,
        waitingForCoverage: scenario.waitingForCoverage,
        expectedPill: scenario.pill,
        hasUpdatedDetail: facts.text.includes(DETAIL),
        hasOldDetail: facts.bodyText.includes(OLD_DETAIL),
        hasPill: facts.bodyText.includes(scenario.pill),
        horizontalOverflowPx: Math.max(0, facts.documentWidth - facts.innerWidth),
        axe: { fails: scan.fails, findings: scan.findings },
        pageErrors,
        unmatched,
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
for (const sample of evidence.scenarios) {
  const label = `${sample.scenario} ${sample.viewport.width}px`;
  if (!sample.hasUpdatedDetail) problems.push(`${label}: updated detail line missing`);
  if (sample.hasOldDetail) problems.push(`${label}: old detail line still shown`);
  if (!sample.hasPill) problems.push(`${label}: expected pill ${JSON.stringify(sample.expectedPill)} missing`);
  if (sample.horizontalOverflowPx > 0) problems.push(`${label}: horizontal overflow ${sample.horizontalOverflowPx}px`);
  if (sample.axe.fails.length) problems.push(`${label}: axe serious/critical: ${sample.axe.fails.join("; ")}`);
  if (sample.pageErrors.length) problems.push(`${label}: page errors: ${sample.pageErrors.join("; ")}`);
  if (sample.unmatched.length) problems.push(`${label}: unmatched API: ${sample.unmatched.join("; ")}`);
}
if (problems.length) {
  console.error("ADMIN-waiting-coverage-flag capture failed:\n- " + problems.join("\n- "));
  process.exitCode = 1;
} else {
  console.log("ADMIN-waiting-coverage-flag capture passed: " + evidence.scenarios.map(s => `${s.scenario}@${s.viewport.width}=${s.screenshot}`).join(", "));
}
