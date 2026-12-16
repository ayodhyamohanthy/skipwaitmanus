// Local pixel evidence for SEEKER-wait-ui (D-438). FICTIONAL FIXTURES ONLY: every
// number, company answer and request below is made up to exercise a state; none
// is a production fact. No account, no network beyond 127.0.0.1, no send, no payment.
//
// The switch ships off, so the checked-in build shows none of this. To reproduce:
//   1. in a scratch copy, set COMPANY_RESPONSE_TIME_ENABLED = true in shared/companyResponseTime.ts
//      (never commit that) and run `pnpm build`;
//   2. pnpm exec tsx design/goal-ui/captures/seeker-wait/capture.mjs <path to that copy's dist/public> [out dir]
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

const LONG_NAME = "Internationale Rückversicherungs- und Finanzdienstleistungsgesellschaft";
// Fictional companies only (the design deck's own names): a made-up figure must never sit beside a real employer.
const fictional = (slug, name, initials, domain) => ({ slug, name, initials, industry: "Fictional fixture", location: "Fixture City", functions: ["Engineering"], blurb: "Fictional fixture.", domains: [domain], openToReferrals: true });
const companies = [
  fictional("kestrel-pay", "Kestrel Pay", "KP", "kestrelpay.example"),
  fictional("fernhill-bank", "Fernhill Bank", "FB", "fernhillbank.example"),
  fictional("larkspur-retail", "Larkspur Retail", "LR", "larkspurretail.example"),
  fictional("monsoon-analytics", "Monsoon Analytics", "MA", "monsoonanalytics.example"),
  fictional("long-name", LONG_NAME, "IR", "long-name.example"),
];
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const ADMIN = { id: 1, name: "Fixture Admin", email: "admin@fixture.example", role: "admin" };
const day = 86_400_000;
const iso = ms => new Date(ms).toISOString();
const request = (id, title, companyDomain, companyName, extra) => ({
  id, title, targetRoleUrl: `https://careers.${companyDomain}/jobs/${id}`, companyDomain, companyName, companyInitials: null, status: "pending", referrerId: null,
  queueStatus: "available_for_review", referrerMessage: null, unreadMessageCount: 0, attachmentCount: 1,
  createdAt: iso(Date.now() - 3 * day), updatedAt: iso(Date.now() - 3 * day), coverageVisibleAt: iso(Date.now() - 3 * day), ...extra,
});
const REQUESTS = [
  request(42, "Staff Engineer", "kestrelpay.example", "Kestrel Pay", {}),
  request(43, "Claims Platform Engineer", "long-name.example", LONG_NAME, {}),
  request(44, "Data Analyst", "fernhillbank.example", "Fernhill Bank", { queueStatus: "waiting_for_coverage", waitingForCoverage: true, coverageVisibleAt: null }),
  request(45, "Product Designer", "larkspurretail.example", "Larkspur Retail", {}),
  request(46, "Designer", "monsoonanalytics.example", "Monsoon Analytics", { status: "declined", referrerId: 503, referrerMessage: "Not my team" }),
];
const shown = hours => ({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: hours });
const INSUFFICIENT = { version: 1, windowDays: 90, state: "insufficient" };
const ADMIN_REPORT = {
  version: 1, windowDays: 90, generatedAt: new Date().toISOString(),
  answered: { sampleSize: 12, medianHours: 30 },
  matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 3, invalidClock: 1, unresolvedActor: 2 },
};
const HEALTH = {
  health: { funnel: { requestsCreated: 100, requestsClaimed: 33, decisionsRecorded: 26, waitingForCoverage: 32 }, coverageGaps: [], instrumentation: { uploadedDocuments: 41, recordedFailures: 0 } },
  baseline: {
    windowDays: 28, generatedAt: new Date().toISOString(),
    weeks: [{ weekStart: "2026-11-30", asks: 40, accepted: 12, passed: 9, expired: 0, declined: 0, withdrawn: 2, waiting: 17, uncovered: 4, referredWithin7Days: 6 }],
    expiries: { total: 0, last7Days: 0 }, decisionLatency: { sampleSize: 18, medianHours: 6, p90Hours: 100 },
    coverage: [], demand: [], externalReferrers: { activeLast7Days: 7, activeInWindow: 14, excludedOperatorDomains: ["skipwait.me"] },
    subscribers: { paid: 0, trialing: 0, byPlan: [] }, referredWithin7DaysPct: 15, dataQuality: [],
  },
};

/** answerFor(url) decides the optional read's reply for this state; everything else is the page's ordinary fixture. */
async function mock(page, { user, answerFor }) {
  const unmocked = new Set();
  await page.route(url => !url.href.startsWith(origin), route => route.abort());
  await page.route(url => url.pathname.startsWith("/api/"), async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const body = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? user : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/company-response-time" || url.pathname === "/api/admin/company-response-time") {
      const reply = answerFor(url);
      return json(reply.status, reply.body);
    }
    if (url.pathname === "/api/companies") return json(200, { companies });
    if (url.pathname.startsWith("/api/companies/") && url.pathname.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } });
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: REQUESTS, slots: { plan: "free", planLabel: "Free", open: 4, cap: 15, full: false, nextPlan: null } });
    if (url.pathname === "/api/admin/flow-health") return json(200, HEALTH);
    if (url.pathname === "/api/admin/revenue") return json(200, { revenue: { byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], recordedAt: new Date().toISOString() } });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: null, dateFormat: null } });
    unmocked.add(`${method} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  return unmocked;
}

const STATES = [
  { name: "ask-shown", path: "/ask", user: SEEKER, link: "https://careers.kestrelpay.example/jobs/1234567-product-designer", answerFor: () => ({ status: 200, body: shown(5) }), expect: /median first answer at Kestrel Pay was 5 hours/ },
  { name: "ask-sparse", path: "/ask", user: SEEKER, link: "https://careers.kestrelpay.example/jobs/1234567-product-designer", answerFor: () => ({ status: 200, body: INSUFFICIENT }), expect: /not enough answer-time data/ },
  { name: "ask-unavailable", path: "/ask", user: SEEKER, link: "https://careers.kestrelpay.example/jobs/1234567-product-designer", answerFor: () => ({ status: 503, body: { error: "unavailable" } }), expect: /Answer-time information is unavailable/ },
  { name: "ask-long-name", path: "/ask", user: SEEKER, link: "https://long-name.example/jobs/88", answerFor: () => ({ status: 200, body: shown(24 * 9) }), expect: /was 9 days after/ },
  { name: "ask-signed-out", path: "/ask", user: null, link: "https://careers.kestrelpay.example/jobs/1234567-product-designer", answerFor: () => ({ status: 401, body: {} }), expect: /not enough answer-time data/ },
  { name: "requests", path: "/requests", user: SEEKER, answerFor: url => (url.searchParams.get("requestId") === "45" ? { status: 503, body: {} } : url.searchParams.get("requestId") === "43" ? { status: 200, body: shown(24 * 9) } : { status: 200, body: shown(30) }), expect: /An answer-time estimate starts only after/ },
  { name: "admin-flow-health", path: "/admin/flow-health", user: ADMIN, answerFor: () => ({ status: 200, body: ADMIN_REPORT }), expect: /First answers after delivery/ },
];

// CAPTURE_CHROMIUM: an already-installed Chromium, when the pinned Playwright browser is not downloaded on this machine.
const browser = await chromium.launch({ headless: true, executablePath: process.env.CAPTURE_CHROMIUM || undefined });
const evidence = { note: "Fictional local fixtures with the switch forced on in a scratch build; not production data, not live acceptance.", generatedAt: new Date().toISOString(), states: [] };
try {
  await mkdir(out, { recursive: true });
  for (const state of STATES) {
    for (const width of [1280, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 900 : width === 390 ? 844 : 640 }, serviceWorkers: "block" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const reads = [];
      page.on("request", req => { const url = new URL(req.url()); if (url.pathname.endsWith("company-response-time")) reads.push(url.pathname + url.search); });
      const unmocked = await mock(page, state);
      await page.goto(`${origin}${state.path}`, { waitUntil: "networkidle" });
      if (state.link) {
        const input = page.getByLabel("Job link");
        await input.fill(state.link);
        await input.blur();
      }
      await page.getByText(state.expect).first().waitFor({ timeout: 15_000 });
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => document.fonts.ready);
      const target = page.locator("[data-testid='answer-time'],[data-testid='answer-time-unavailable'],[role='region'][aria-label^='First answers']").first();
      await target.scrollIntoViewIfNeeded();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const clipped = await page.evaluate(() => Array.from(document.querySelectorAll("[data-testid='answer-time'],[data-testid='answer-time-unavailable']")).filter(node => node.scrollWidth > node.clientWidth + 1).length);
      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      const file = `${state.name}-${width}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: false });
      evidence.states.push({
        state: state.name, width, file, answerTimeReads: reads, sidewaysOverflowPx: overflow, clippedAnswerTimeBlocks: clipped,
        seriousAccessibility: scan.violations.filter(row => ["serious", "critical"].includes(row.impact)).map(row => `${row.id}: ${row.nodes.map(node => node.target.join(" ")).slice(0, 3).join(" | ")}`),
        pageErrors: errors, unmockedApi: [...unmocked].sort(),
      });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
await writeFile(path.join(out, "results.json"), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify(evidence.states.map(row => ({ s: row.state, w: row.width, reads: row.answerTimeReads.length, overflow: row.sidewaysOverflowPx, clipped: row.clippedAnswerTimeBlocks, a11y: row.seriousAccessibility, errors: row.pageErrors.length, unmocked: row.unmockedApi })), null, 1));
