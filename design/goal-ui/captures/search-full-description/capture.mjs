// Local pixel evidence for SEARCH-full-description (D-465 (6)). FICTIONAL FIXTURES ONLY: the company,
// the jobs and the description text are made up to exercise each state. No provider is read, no
// account is used, nothing leaves 127.0.0.1.
//
// The switch ships off, so the checked-in build shows none of this. To reproduce:
//   1. in a scratch copy, set JOB_FULL_DESCRIPTION_ENABLED = true in shared/jobDescription.ts
//      (never commit that) and run `pnpm exec vite build`;
//   2. pnpm exec tsx design/goal-ui/captures/search-full-description/capture.mjs <that copy's dist/public> [out dir]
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

const job = (id, title, extra = {}) => ({
  id, companySlug: "kestrel-pay", companyName: "Kestrel Pay", title, locations: ["Bengaluru"], workMode: "hybrid", department: "Platform",
  jobFunction: "Engineering", level: 5, applyUrl: `https://careers.kestrelpay.example/jobs/${id}`, snippet: "Build and run the ledger services that move money between banks.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none", ...extra,
});
const RESULTS = {
  jobs: [job(1, "Staff Platform Engineer, Ledger and Reconciliation Infrastructure"), job(2, "Product Designer")], total: 2, nextOffset: null,
  facets: { locations: { Bengaluru: 2 }, workModes: { hybrid: 2 }, levels: { "5": 2 }, functions: { Engineering: 1 }, posted: { month: 2 } },
};
const readAt = new Date(Date.now() - 4 * 60_000);
const LONG = {
  state: "available", jobId: 1, companyName: "Kestrel Pay", sourceUrl: "https://careers.kestrelpay.example/jobs/1",
  readAt: readAt.toISOString(), expiresAt: new Date(readAt.getTime() + 15 * 60_000).toISOString(),
  blocks: [
    { type: "heading", level: 2, text: "About the role" },
    { type: "paragraph", text: "You will own the services that record every movement of money on the platform, and the reconciliation jobs that prove the record is right. The work is careful, well instrumented and reviewed by people who have run payment systems before." },
    { type: "heading", level: 3, text: "What you will do" },
    { type: "list", ordered: false, items: [
      "Design and run double-entry ledger services with clear invariants and tests that fail loudly.",
      "Lead incident reviews and turn each one into a guard that stops the same failure.",
      "Mentor two engineers and review designs across the payments group.",
      "Work with finance on month-end close, where a wrong number is a real problem for a real person.",
    ] },
    { type: "heading", level: 3, text: "What we look for" },
    { type: "list", ordered: true, items: ["Eight or more years building backend systems.", "Experience with PostgreSQL or MySQL at scale.", "Clear writing."] },
    { type: "heading", level: 4, text: "多言語のチーム · टीम" },
    { type: "paragraph", text: "東京とベンガルールのチームと協力します。हम बेंगलुरु और टोक्यो की टीमों के साथ काम करते हैं।" },
    { type: "paragraph", text: "A literal tag stays text: <script>alert('x')</script> and a long token wraps: " + "ledger-reconciliation-pipeline-".repeat(8) },
    { type: "heading", level: 3, text: "How we hire" },
    { type: "paragraph", text: "One conversation with the hiring manager, one paired design exercise and one conversation with the team. We answer every candidate." },
  ],
};

async function mock(page, state) {
  const unmocked = new Set();
  await page.route(url => !url.href.startsWith(origin), route => route.abort());
  await page.route(url => url.pathname.startsWith("/api/"), async route => {
    const url = new URL(route.request().url());
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const body = url.pathname.slice("/api/trpc/".length).split(",").map(() => ({ result: { data: { json: null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/jobs/results") return json(200, RESULTS);
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) {
      if (state.description === "offline") return route.abort("internetdisconnected");
      return json(state.description.status, state.description.body);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [] });
    unmocked.add(`${route.request().method()} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  return unmocked;
}

const STATES = [
  { name: "long", description: { status: 200, body: LONG }, expect: /About the role/ },
  { name: "failed", description: { status: 503, body: { error: "down" } }, expect: /The full description didn’t load/ },
  { name: "offline", description: "offline", expect: /The full description didn’t load/ },
  { name: "removed", description: { status: 200, body: { state: "unavailable", jobId: 1, reason: "posting_removed" } }, expect: /no longer on Kestrel Pay’s careers site/ },
  { name: "busy", description: { status: 200, body: { state: "unavailable", jobId: 1, reason: "busy" } }, expect: /is busy\. Try again in a few minutes/ },
];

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
      page.on("request", request => { const url = new URL(request.url()); if (url.pathname.endsWith("/description")) reads.push(url.pathname); });
      const unmocked = await mock(page, state);
      await page.goto(`${origin}/jobs?job=1`, { waitUntil: "networkidle" });
      const region = page.getByRole("region", { name: "Full description" });
      await region.getByText(state.expect).first().waitFor({ timeout: 15_000 });
      await page.evaluate(() => document.fonts.ready);
      await region.scrollIntoViewIfNeeded();
      const facts = await page.evaluate(() => {
        const node = document.querySelector('section[aria-labelledby^="job-description-"]');
        const visible = element => { const style = getComputedStyle(element); const box = element.getBoundingClientRect(); return style.display !== "none" && box.width > 0 && box.height > 0; };
        return {
          sidewaysOverflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          widerThanPanel: node ? Array.from(node.querySelectorAll("*")).filter(element => element.scrollWidth > element.clientWidth + 1).length : -1,
          markupFromText: node ? node.querySelectorAll("script,img,iframe,a").length : -1,
          summaryVisible: Array.from(document.querySelectorAll("h3")).some(element => element.textContent === "Summary" && visible(element)),
          applyLinks: Array.from(document.querySelectorAll("a")).filter(element => element.textContent === "Apply on the careers site" && visible(element)).length,
          primaryCommits: Array.from(document.querySelectorAll("[data-g-primary]")).filter(visible).map(element => element.textContent.trim()),
        };
      });
      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      const file = `${state.name}-${width}.png`;
      await page.screenshot({ path: path.join(out, file) });
      evidence.states.push({
        state: state.name, width, file, descriptionReads: reads, ...facts,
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
console.log(evidence.states.map(row => `${row.state} ${row.width}: reads=${row.descriptionReads.length} overflow=${row.sidewaysOverflowPx} wide=${row.widerThanPanel} markup=${row.markupFromText} summary=${row.summaryVisible} apply=${row.applyLinks} commits=${JSON.stringify(row.primaryCommits)} a11y=${JSON.stringify(row.seriousAccessibility)} errors=${row.pageErrors.length} unmocked=${JSON.stringify(row.unmockedApi)}`).join("\n"));
