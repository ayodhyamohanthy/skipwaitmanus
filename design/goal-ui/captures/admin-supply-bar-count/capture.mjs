// ADMIN-supply-bar-count (D-729, D-528, D-437): 1280/390 captures and DOM facts for the D-018
// baseline panel on the built app. Every API answer is a synthetic fixture served in the browser,
// so no admin session, database row or production request is involved.
// Reproduce: pnpm build && node design/goal-ui/captures/admin-supply-bar-count/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
assert.ok(existsSync(join(publicRoot, "index.html")), "Run `pnpm build` first");
const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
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
const STAMP = "2026-12-19T08:00:00.000Z";
// 12 waiting companies are the top of the coverage table; none of them has 3 available referrers.
const COVERAGE_ROWS = Array.from({ length: 12 }, (_, index) => ({
  companyDomain: `waiting${String(index + 1).padStart(2, "0")}.example`,
  verifiedReferrers: 1, availableReferrers: 1, pausedOrFull: 0, waitingAsks: 1,
}));
const BASE_BASELINE = {
  windowDays: 28,
  generatedAt: STAMP,
  weeks: [
    { weekStart: "2026-11-30", asks: 24, accepted: 8, passed: 5, expired: 2, declined: 0, withdrawn: 2, waiting: 7, uncovered: 6, referredWithin7Days: 4 },
    { weekStart: "2026-12-07", asks: 31, accepted: 11, passed: 7, expired: 4, declined: 0, withdrawn: 1, waiting: 8, uncovered: 7, referredWithin7Days: 6 },
  ],
  expiries: { total: 10, last7Days: 3 },
  decisionLatency: { sampleSize: 26, medianHours: 18.5, p90Hours: 61.2 },
  coverage: COVERAGE_ROWS,
  demand: COVERAGE_ROWS.map((row, index) => ({ companyDomain: row.companyDomain, waitingAsks: row.waitingAsks, oldestWaitingDays: index + 1, verifiedReferrers: row.verifiedReferrers })),
  externalReferrers: { activeLast7Days: 7, activeInWindow: 11, excludedOperatorDomains: ["skipwait.me"] },
  subscribers: { paid: 3, trialing: 0, byPlan: [{ plan: "mid_to_senior", count: 2 }] },
  referredWithin7DaysPct: 34,
  dataQuality: [],
};
// The panel reads 3 from coverageSummary: 15 verified companies across the whole list, 12 shown,
// 3 at or above the D-037 bar of 3 available referrers (they sit outside the top-12 slice).
const SUMMARY_BASELINE = { ...BASE_BASELINE, coverageSummary: { totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 } };
// An older API answer without coverageSummary still parses: the count falls back to the shown rows
// (one of the 12 rows meets the 3-available bar) and no slice note is shown.
const LEGACY_BASELINE = {
  ...BASE_BASELINE,
  coverage: COVERAGE_ROWS.map((row, index) => index === 0 ? { ...row, verifiedReferrers: 3, availableReferrers: 3 } : row),
};
const HEALTH = {
  health: {
    funnel: { requestsCreated: 100, requestsClaimed: 33, decisionsRecorded: 26, waitingForCoverage: 32 },
    coverageGaps: [{ companyDomain: "globex.example", waitingRequests: 9, verifiedCoverage: 2 }],
    instrumentation: { uploadedDocuments: 41, recordedFailures: 12 },
  },
  baseline: SUMMARY_BASELINE,
};
const REVENUE = {
  revenue: {
    byProvider: [{ provider: "chargebee", currency: "INR", totalAmount: 229000, count: 10 }],
    totalsByCurrency: [{ currency: "INR", totalAmount: 229000, count: 10 }],
    refundedTotalByCurrency: [],
    recordedAt: STAMP,
  },
};
const RESPONSE_TIME = {
  version: 1, windowDays: 90, generatedAt: STAMP,
  answered: { sampleSize: 26, medianHours: 18.5 },
  matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
};

async function mockApi(page, baseline) {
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
    if (url.pathname === "/api/admin/flow-health" && method === "GET") return json(200, { ...HEALTH, baseline });
    if (url.pathname === "/api/admin/revenue" && method === "GET") return json(200, REVENUE);
    if (url.pathname === "/api/admin/company-response-time" && method === "GET") return json(200, RESPONSE_TIME);
    if (url.pathname === "/api/admin/companies/unmatched-domains" && method === "GET") return json(200, { domains: [], secondaryDomainReferrers: 0 });
    unmatched.push(`${method} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  return unmatched;
}

const VARIANTS = [
  { slug: "summary", baseline: SUMMARY_BASELINE, supplyCount: 3 },
  { slug: "legacy", baseline: LEGACY_BASELINE, supplyCount: 1 },
];

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const evidence = { baseURL, head: process.env.HEAD_SHA ?? null, samples: [] };
try {
  for (const variant of VARIANTS) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(String(error).slice(0, 200)));
      const unmatched = await mockApi(page, variant.baseline);
      await page.goto(`${baseURL}/admin/flow-health`, { waitUntil: "networkidle", timeout: 60_000 });
      await page.waitForSelector('[data-skipwait-screen="admin-flow-health"]', { timeout: 30_000 });
      await page.getByRole("heading", { level: 2, name: "Baseline" }).waitFor({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);

      const facts = await page.evaluate(() => {
        const paragraphs = [...document.querySelectorAll("p")].map(node => (node.textContent ?? "").trim());
        const supplyBar = paragraphs.find(text => text.startsWith("Companies at or above 3 available referrers:")) ?? null;
        const sliceNote = paragraphs.find(text => text.startsWith("Showing the top ")) ?? null;
        const coverageRegion = document.querySelector('[role="region"][aria-label="Verified coverage by company"]');
        const coverageRows = coverageRegion ? coverageRegion.querySelectorAll("tbody tr").length : null;
        const width = window.innerWidth;
        const offenders = [...document.querySelectorAll("*")].flatMap(element => {
          const rect = element.getBoundingClientRect();
          if (rect.right <= width + 1 && rect.left >= -1) return [];
          for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
            const overflowX = getComputedStyle(ancestor).overflowX;
            if (overflowX === "auto" || overflowX === "scroll" || overflowX === "hidden") return [];
          }
          return [{ tag: element.tagName, className: typeof element.className === "string" ? element.className.slice(0, 120) : "", text: (element.textContent ?? "").trim().slice(0, 60), left: Math.round(rect.left), right: Math.round(rect.right) }];
        }).slice(0, 12);
        return {
          supplyBar, sliceNote, coverageRows,
          documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, innerWidth: width, offenders,
        };
      });

      const shot = `admin-flow-health-${variant.slug}-${viewport.width}.png`;
      await page.screenshot({ path: join(outDir, shot), fullPage: true, animations: "disabled" });

      const expectedSupply = `Companies at or above 3 available referrers: ${variant.supplyCount}.`;
      assert.ok(facts.supplyBar?.includes(expectedSupply), `${variant.slug} ${viewport.width}px: supply-bar sentence missing "${expectedSupply}": ${facts.supplyBar}`);
      if (variant.slug === "summary") {
        assert.ok(facts.sliceNote?.includes("top 12 of 15 verified companies"), `summary ${viewport.width}px: slice note missing: ${facts.sliceNote}`);
      } else {
        assert.equal(facts.sliceNote, null, `legacy ${viewport.width}px: unexpected slice note: ${facts.sliceNote}`);
      }
      assert.equal(facts.coverageRows, 12, `${variant.slug} ${viewport.width}px: coverage table rows ${facts.coverageRows}`);
      assert.ok(facts.documentWidth <= facts.innerWidth && facts.bodyWidth <= facts.innerWidth, `${variant.slug} ${viewport.width}px: horizontal overflow ${facts.documentWidth}/${facts.bodyWidth} > ${facts.innerWidth}`);
      assert.deepEqual(facts.offenders, [], `${variant.slug} ${viewport.width}px: clipped or overflowing elements: ${JSON.stringify(facts.offenders)}`);
      assert.deepEqual(pageErrors, [], `${variant.slug} ${viewport.width}px: page errors: ${pageErrors.join("; ")}`);
      assert.deepEqual(unmatched, [], `${variant.slug} ${viewport.width}px: unmatched API: ${unmatched.join("; ")}`);

      evidence.samples.push({ variant: variant.slug, route: "/admin/flow-health", viewport, facts, pageErrors, unmatched, screenshot: shot });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
const evidenceJson = { ...evidence, bytes: { summaryBaseline: Buffer.byteLength(JSON.stringify(SUMMARY_BASELINE)) } };
writeFileSync(join(outDir, "evidence.json"), `${JSON.stringify(evidenceJson, null, 2)}\n`);
const readback = evidence.samples.map(sample => `${sample.variant} ${sample.viewport.width}px: "${sample.facts.supplyBar?.slice(0, 60)}…" note="${sample.facts.sliceNote}" rows=${sample.facts.coverageRows} overflow=${sample.facts.documentWidth}/${sample.facts.innerWidth}`);
console.log(`ADMIN-supply-bar-count capture passed: ${evidence.samples.length} samples, 1280/390, 0 overflow`);
for (const line of readback) console.log(`- ${line}`);
const shotBytes = readFileSync(join(outDir, evidence.samples[0].screenshot)).length;
assert.ok(shotBytes > 1000, "first capture is empty");
