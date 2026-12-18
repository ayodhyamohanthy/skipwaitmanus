// Run: pnpm exec tsx design/goal-ui/captures/jobs-results-release/capture.mjs
// Read-only local catalog replay. No account, provider write, request send or payment.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { jobsResultsJobSchema, jobsResultsResponseSchema, JOBS_RESULTS_POSTED } from "../../../../shared/jobsResults.ts";
import { registerJobExplorerRoutes } from "../../../../server/jobExplorerRoutes.ts";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
const recorded = JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf8"));
const catalog = recorded.jobs.map(job => jobsResultsJobSchema.parse(job));
let failure = false;
const requests = [];
const cutoff = days => Date.now() - days * 86_400_000;
function matches(job, filters, except = "") {
  return (!filters.q || [job.title, job.snippet, job.companyName, ...job.locations].join(" ").toLowerCase().includes(filters.q.toLowerCase()))
    && (except === "locations" || !filters.location || job.locations.includes(filters.location))
    && (except === "workModes" || !filters.workMode || job.workMode === filters.workMode)
    && (except === "levels" || !filters.level || job.level === filters.level)
    && (except === "functions" || !filters.function || job.jobFunction === filters.function)
    && (except === "posted" || !filters.posted || job.publishedAt && Date.parse(job.publishedAt) >= cutoff(JOBS_RESULTS_POSTED[filters.posted]));
}
function results(filters) {
  const jobs = catalog.filter(job => matches(job, filters));
  const facets = { locations: {}, workModes: {}, levels: {}, functions: {}, posted: {} };
  for (const dimension of Object.keys(facets)) {
    for (const job of catalog.filter(row => matches(row, filters, dimension))) {
      const values = dimension === "locations" ? job.locations : dimension === "workModes" ? [job.workMode]
        : dimension === "levels" ? [String(job.level)] : dimension === "functions" ? job.jobFunction ? [job.jobFunction] : []
          : Object.entries(JOBS_RESULTS_POSTED).filter(([, days]) => job.publishedAt && Date.parse(job.publishedAt) >= cutoff(days)).map(([key]) => key);
      for (const value of new Set(values)) facets[dimension][value] = (facets[dimension][value] ?? 0) + 1;
    }
  }
  const page = jobs.slice(filters.offset, filters.offset + 50);
  return jobsResultsResponseSchema.parse({ jobs: page, total: jobs.length, facets,
    nextOffset: filters.offset + page.length < jobs.length ? filters.offset + page.length : null });
}
const app = express();
registerJobExplorerRoutes(app, { store: { results: async filters => {
  requests.push(filters);
  if (failure) throw new Error("Intentional local failure-state check");
  return results(filters);
} }, reportError: () => {} });
const indexHtml = await readFile(path.join(root, "dist/public/index.html"), "utf8");
app.use(express.static(path.join(root, "dist/public")));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });
const evidence = { origin, catalogSource: recorded.source, scope: "Real public catalog replay; production SQL, real sign-in and canonical acceptance are separate", viewports: [] };
try {
  const api = await fetch(`${origin}/api/jobs/results?q=software%20engineer`);
  assert.equal(api.status, 200);
  const response = jobsResultsResponseSchema.parse(await api.json());
  assert.ok(response.jobs.length > 0);
  evidence.api = { status: api.status, total: response.total, jobs: response.jobs.length };
  await mkdir(directory, { recursive: true });
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 700 : 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    const accessibility = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/jobs/results") return route.continue();
      return route.fulfill({ contentType: "application/json", body: pathname === "/api/trpc/auth.me" ? '[{"result":{"data":{"json":null}}}]' : "{}" });
    });
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready);
      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      const serious = scan.violations.filter(row => ["serious", "critical"].includes(row.impact)).map(row => row.id);
      accessibility.push({ state: name, serious, other: scan.violations.filter(row => !["serious", "critical"].includes(row.impact)).map(row => row.id) });
      assert.deepEqual(serious, [], `${name} has serious or critical accessibility failures`);
      await page.screenshot({ path: path.join(directory, `${name}-${width}.png`), fullPage: false });
    };
    const start = Date.now();
    await page.goto(`${origin}/jobs?q=software%20engineer`);
    await page.getByRole("list", { name: "Job results" }).waitFor();
    const firstWinMs = Date.now() - start;
    assert.equal(await page.getByRole("searchbox", { name: "Search jobs" }).inputValue(), "software engineer");
    assert.ok(await page.getByRole("list", { name: "Job results" }).getByRole("button").count() > 0);
    assert.equal(await page.getByRole("button", { name: "Sign in", exact: true }).isVisible(), true);
    await capture("results");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (width < 641) await page.getByRole("list", { name: "Job results" }).getByRole("button").first().click();
    await page.getByRole("heading", { name: "Summary", exact: true }).waitFor();
    await capture("detail");
    await page.getByRole("button", { name: "Request a referral", exact: true }).focus();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Request a referral");
    if (width < 641) {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: /^Filters/ }).click();
      await capture("filters");
      await page.getByRole("button", { name: "Close filters" }).click();
    }
    await page.getByRole("searchbox", { name: "Search jobs" }).fill("no-match-release-check");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("No jobs match this search.", { exact: true }).waitFor();
    await capture("empty");
    failure = true;
    await page.goto(`${origin}/jobs?q=release-error-check`);
    await page.getByRole("alert").waitFor();
    await capture("error");
    failure = false;
    assert.deepEqual(errors, []);
    evidence.viewports.push({ width, firstWinMs, pageErrors: errors, overflow: false, accessibility });
    await context.close();
  }
  evidence.requests = requests.length;
  evidence.checkedAt = new Date().toISOString();
  await writeFile(path.join(directory, "local-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
