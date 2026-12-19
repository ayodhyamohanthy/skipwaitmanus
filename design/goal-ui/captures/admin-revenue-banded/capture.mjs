// ADMIN-revenue-banded (D-604): local synthetic evidence for the /admin/flow-health revenue panel at
// 1280 and 390. Serves the built app (run `pnpm build` first) with every /api call answered by
// fixtures in the browser — no backend, no real admin account, no database or production request.
// Reproduce: pnpm build && node design/goal-ui/captures/admin-revenue-banded/capture.mjs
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

const BANDED = {
  totalsByCurrency: [{ currency: "INR", totalAmount: 184900, count: 4 }, { currency: "USD", totalAmount: 5946, count: 5 }],
  byKind: [
    { kind: "plan", currency: "INR", totalAmount: 180000, count: 3 },
    { kind: "plan", currency: "USD", totalAmount: 5846, count: 4 },
    { kind: "referral", currency: "INR", totalAmount: 4900, count: 1 },
    { kind: "referral", currency: "USD", totalAmount: 100, count: 1 },
  ],
  byPlan: [
    { planId: "early_to_mid", currency: "INR", totalAmount: 22900, count: 1 },
    { planId: "early_to_mid", currency: "USD", totalAmount: 449, count: 1 },
    { planId: "mid_to_senior", currency: "INR", totalAmount: 89900, count: 1 },
    { planId: "mid_to_senior", currency: "USD", totalAmount: 5397, count: 3 },
    { planId: "senior_to_executive", currency: "INR", totalAmount: 67200, count: 1 },
  ],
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
    banded: BANDED,
    recordedAt: STAMP,
  },
};
const EMPTY_REVENUE = {
  revenue: { byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], banded: { totalsByCurrency: [], byKind: [], byPlan: [] }, recordedAt: STAMP },
};
const SCENARIOS = [
  { name: "both", revenue: REVENUE },
  { name: "empty", revenue: EMPTY_REVENUE },
];

async function mockApi(page, revenue) {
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
    if (url.pathname === "/api/admin/revenue" && method === "GET") return json(200, revenue);
    if (url.pathname === "/api/admin/companies/unmatched-domains" && method === "GET") return json(200, { domains: [], secondaryDomainReferrers: 0 });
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
      const unmatched = await mockApi(page, scenario.revenue);
      await page.goto(`${baseURL}/admin/flow-health`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.waitForSelector('[data-skipwait-screen="admin-flow-health"]', { timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      const facts = await page.evaluate(() => {
        const panel = [...document.querySelectorAll("section")].find(section => section.querySelector("h2")?.textContent?.trim() === "Plan and credit-pack payments") ?? null;
        return {
          heading: panel?.querySelector("h2")?.textContent?.trim() ?? null,
          subheadings: panel ? [...panel.querySelectorAll("h3")].map(node => node.textContent.trim()) : [],
          metrics: panel ? [...panel.querySelectorAll("p.text-g-label")].map(node => node.textContent.trim()) : [],
          regions: [...document.querySelectorAll('[role="region"][data-testid="ops-table-scroll"]')].map(region => region.getAttribute("aria-label")),
          text: panel?.textContent ?? "",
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
        heading: facts.heading,
        subheadings: facts.subheadings,
        metrics: facts.metrics,
        regions: facts.regions,
        hasLegacyRefundLine: facts.text.includes("Legacy credit-pack refunds only"),
        hasEmptyNote: facts.text.includes("No revenue recorded yet"),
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
  if (sample.heading !== "Plan and credit-pack payments") problems.push(`${label}: revenue panel heading is ${JSON.stringify(sample.heading)}`);
  if (sample.horizontalOverflowPx > 0) problems.push(`${label}: horizontal overflow ${sample.horizontalOverflowPx}px`);
  if (sample.axe.fails.length) problems.push(`${label}: axe serious/critical: ${sample.axe.fails.join("; ")}`);
  if (sample.pageErrors.length) problems.push(`${label}: page errors: ${sample.pageErrors.join("; ")}`);
  if (sample.unmatched.length) problems.push(`${label}: unmatched API: ${sample.unmatched.join("; ")}`);
  if (sample.scenario === "both") {
    for (const text of ["Banded plans and extra referrals", "Legacy credit-pack payments"]) if (!sample.subheadings.includes(text)) problems.push(`${label}: missing subsection ${text}`);
    for (const metric of ["INR plan purchases", "INR extra-referral purchases", "USD plan purchases", "USD extra-referral purchases", "INR settled", "USD settled"]) if (!sample.metrics.includes(metric)) problems.push(`${label}: missing metric ${metric}`);
    if (!sample.regions.includes("Banded plan purchases by plan")) problems.push(`${label}: missing banded plan table`);
    if (!sample.regions.includes("Credit-pack payments by provider")) problems.push(`${label}: missing legacy provider table`);
    if (!sample.hasLegacyRefundLine) problems.push(`${label}: refund line does not name legacy packs only`);
  } else {
    if (!sample.hasEmptyNote) problems.push(`${label}: honest empty note missing`);
    if (sample.metrics.length) problems.push(`${label}: empty state still shows revenue metrics`);
  }
}
if (problems.length) {
  console.error("ADMIN-revenue-banded capture failed:\n- " + problems.join("\n- "));
  process.exitCode = 1;
} else {
  console.log(`ADMIN-revenue-banded capture passed: ${evidence.scenarios.length} scenario/viewport samples, axe 0, no overflow, banded and legacy revenue present`);
}
