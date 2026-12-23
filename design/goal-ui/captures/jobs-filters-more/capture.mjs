// Run: pnpm exec tsx design/goal-ui/captures/jobs-filters-more/capture.mjs
// Local replay of the production jobs bundle with synthetic fixture rows. No account, provider read, request send or payment.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { jobsResultsJobSchema, jobsResultsQuerySchema, jobsResultsResponseSchema, JOBS_RESULTS_POSTED } from "../../../../shared/jobsResults.ts";
import { registerJobExplorerRoutes } from "../../../../server/jobExplorerRoutes.ts";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
// Synthetic fixture rows only (fictional companies); nothing here ships at runtime or comes from a real employer.
const catalog = [
  { id: 1, companySlug: "fictional-foundry", companyName: "Fictional Foundry", title: "Platform Engineer", locations: ["London"], workMode: "hybrid", department: "Platform", jobFunction: "Engineering", level: 6, applyUrl: "https://careers.fictional-foundry.example/jobs/1", snippet: "Build reliable services for a fictional platform.", publishedAt: "2026-12-15T10:00:00.000Z", referrerPresence: "present", employmentType: "full_time", postedSalary: { min: 120000, max: 150000, currency: "USD", period: "year" }, industry: "Technology" },
  { id: 2, companySlug: "fictional-foundry", companyName: "Fictional Foundry", title: "Product Designer", locations: ["London", "Remote"], workMode: "remote", department: "Design", jobFunction: "Design", level: 5, applyUrl: "https://careers.fictional-foundry.example/jobs/2", snippet: "Design clear workflows for a fictional product.", publishedAt: "2026-12-14T10:00:00.000Z", referrerPresence: "none", employmentType: "contract", postedSalary: null, industry: "Design" },
  { id: 3, companySlug: "northwind-example", companyName: "Northwind Example", title: "Data Analyst", locations: ["Bengaluru"], workMode: "hybrid", department: "Data", jobFunction: "Data", level: 4, applyUrl: "https://careers.northwind-example.example/jobs/3", snippet: "Turn fictional numbers into clear answers.", publishedAt: "2026-12-13T10:00:00.000Z", referrerPresence: "present", employmentType: "full_time", postedSalary: { min: 1800000, max: 2400000, currency: "INR", period: "year" }, industry: "Technology" },
  { id: 4, companySlug: "northwind-example", companyName: "Northwind Example", title: "Support Specialist", locations: ["Remote"], workMode: "remote", department: "Support", jobFunction: "Operations", level: 3, applyUrl: "https://careers.northwind-example.example/jobs/4", snippet: "Help fictional customers by email and chat.", publishedAt: "2026-12-12T10:00:00.000Z", referrerPresence: "none", employmentType: "part_time", postedSalary: { min: 30, max: 45, currency: "USD", period: "hour" }, industry: "Operations" },
  { id: 5, companySlug: "fictional-foundry", companyName: "Fictional Foundry", title: "Backend Developer", locations: ["Berlin"], workMode: "onsite", department: "Platform", jobFunction: "Engineering", level: 6, applyUrl: "https://careers.fictional-foundry.example/jobs/5", snippet: "Own fictional backend services.", publishedAt: "2026-12-11T10:00:00.000Z", referrerPresence: "present", employmentType: "full_time", postedSalary: null, industry: "Technology" },
  { id: 6, companySlug: "northwind-example", companyName: "Northwind Example", title: "Design Intern", locations: ["London"], workMode: "hybrid", department: "Design", jobFunction: "Design", level: 1, applyUrl: "https://careers.northwind-example.example/jobs/6", snippet: "A fictional internship on a design team.", publishedAt: "2026-12-10T10:00:00.000Z", referrerPresence: "none", employmentType: "internship", postedSalary: { min: 2000, max: 2000, currency: "USD", period: "month" }, industry: "Design" },
].map(({ industry: _industry, ...job }) => jobsResultsJobSchema.parse(job));
// Each fixture row's directory industry for the fake store (fictional companies only).
const jobIndustry = { 1: "Technology", 2: "Design", 3: "Technology", 4: "Operations", 5: "Technology", 6: "Design" };

function matches(job, query, except = "") {
  const titleMatch = !query.q || [job.title, job.snippet, job.companyName, ...job.locations].join(" ").toLowerCase().includes(query.q.toLowerCase());
  const postedCutoff = query.posted ? Date.now() - JOBS_RESULTS_POSTED[query.posted] * 86_400_000 : null;
  return titleMatch
    && (except === "locations" || !query.location || job.locations.includes(query.location))
    && (except === "companies" || !query.company?.length || query.company.includes(job.companySlug))
    && (except === "workModes" || !query.workMode || job.workMode === query.workMode)
    && (except === "levels" || !query.level || job.level === query.level)
    && (except === "functions" || !query.function || job.jobFunction === query.function)
    && (except === "posted" || !query.posted || (job.publishedAt && Date.parse(job.publishedAt) >= postedCutoff))
    && (except === "employmentTypes" || !query.employmentType || job.employmentType === query.employmentType)
    && (except === "postedSalary" || !query.postedSalary || job.postedSalary !== null)
    && (except === "referrer" || !query.referrer || job.referrerPresence === "present")
    && (except === "industries" || !query.industry || jobIndustry[job.id] === query.industry);
}
function valuesFor(job, dimension, query) {
  if (dimension === "locations") return job.locations;
  if (dimension === "companies") return [job.companySlug];
  if (dimension === "workModes") return [job.workMode];
  if (dimension === "levels") return [String(job.level)];
  if (dimension === "functions") return job.jobFunction ? [job.jobFunction] : [];
  if (dimension === "posted") return Object.entries(JOBS_RESULTS_POSTED).filter(([, days]) => job.publishedAt && Date.parse(job.publishedAt) >= Date.now() - days * 86_400_000).map(([key]) => key);
  if (dimension === "employmentTypes") return job.employmentType ? [job.employmentType] : [];
  if (dimension === "postedSalary") return job.postedSalary ? ["posted"] : [];
  if (dimension === "referrer") return job.referrerPresence === "present" ? ["verified"] : [];
  if (dimension === "industries") return [jobIndustry[job.id]];
  return [];
}
function results(input) {
  const query = jobsResultsQuerySchema.parse(input);
  const jobs = catalog.filter(job => matches(job, query));
  const dimensions = ["locations", "companies", "workModes", "levels", "functions", "posted", "employmentTypes", "postedSalary", "referrer", "industries"];
  const facets = { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} };
  for (const dimension of dimensions) {
    if (dimension === "locations") {
      for (const job of catalog.filter(row => matches(row, query, dimension))) {
        for (const value of new Set(valuesFor(job, dimension, query))) facets.locations[value] = (facets.locations[value] ?? 0) + 1;
      }
    } else if (dimension === "companies") {
      const counts = new Map();
      for (const job of catalog.filter(row => matches(row, query, dimension))) {
        const entry = counts.get(job.companySlug) ?? { slug: job.companySlug, name: job.companyName, count: 0 };
        entry.count += 1; counts.set(job.companySlug, entry);
      }
      facets.companies = Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    } else {
      for (const job of catalog.filter(row => matches(row, query, dimension))) {
        for (const value of new Set(valuesFor(job, dimension, query))) facets[dimension][value] = (facets[dimension][value] ?? 0) + 1;
      }
    }
  }
  const page = jobs.slice(query.offset, query.offset + 50);
  const nextOffset = query.offset + page.length < jobs.length && query.offset + page.length <= 1_000_000 ? query.offset + page.length : null;
  return jobsResultsResponseSchema.parse({ jobs: page, total: jobs.length, facets, nextOffset });
}

let failure = false;
const requests = [];
const app = express();
registerJobExplorerRoutes(app, { store: { results: async filters => {
  requests.push(filters);
  if (failure) throw new Error("Intentional local failure-state check");
  return results(filters);
}, job: async () => null, sitemapPage: async () => ({ total: 0, jobs: [] }) }, reportError: () => {} });
const indexHtml = await readFile(path.join(root, "dist/public/index.html"), "utf8");
app.use(express.static(path.join(root, "dist/public")));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });
const evidence = { origin, scope: "Synthetic fixture rows only; real MySQL SQL, live sign-in and canonical release proof are separate", viewports: [] };
try {
  const api = await fetch(`${origin}/api/jobs/results?employmentType=full_time&postedSalary=posted&referrer=verified&industry=Technology`);
  assert.equal(api.status, 200);
  const response = jobsResultsResponseSchema.parse(await api.json());
  assert.equal(response.total, 2);
  assert.deepEqual(response.jobs.map(job => job.title), ["Platform Engineer", "Data Analyst"]);
  assert.deepEqual(response.facets.employmentTypes, { full_time: 2 });
  assert.deepEqual(response.facets.postedSalary, { posted: 2 });
  assert.deepEqual(response.facets.referrer, { verified: 2 });
  assert.deepEqual(response.facets.industries, { Technology: 2 });
  evidence.api = { status: api.status, total: response.total, jobs: response.jobs.map(job => job.title) };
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
    await page.goto(`${origin}/jobs`);
    await page.getByRole("list", { name: "Job results" }).waitFor();
    assert.equal(await page.getByRole("list", { name: "Job results" }).getByRole("button").count(), 6);
    assert.ok(await page.getByText("Posted salary: USD 120,000–150,000 per year").count() > 0);
    await capture("results");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (width < 641) {
      await page.getByRole("button", { name: /^Filters/ }).click();
      const dialog = page.getByRole("dialog", { name: "Filter jobs" });
      await dialog.waitFor();
      await dialog.getByRole("combobox", { name: "Employment type" }).selectOption("full_time");
      await page.waitForFunction(() => new URLSearchParams(location.search).get("employmentType") === "full_time");
      await dialog.getByRole("option", { name: "Technology (3)" }).waitFor({ state: "attached" });
      await dialog.getByRole("combobox", { name: "Industry" }).selectOption("Technology");
      await page.waitForFunction(() => new URLSearchParams(location.search).get("industry") === "Technology");
      await dialog.getByRole("checkbox", { name: "Posted salary" }).check();
      await page.waitForFunction(() => new URLSearchParams(location.search).get("postedSalary") === "posted");
      await dialog.getByRole("checkbox", { name: "Has a verified referrer" }).check();
      await page.waitForFunction(() => new URLSearchParams(location.search).get("referrer") === "verified");
      assert.equal(await dialog.getByRole("checkbox", { name: "Has a verified referrer" }).isChecked(), true);
      await capture("filters");
      await dialog.getByRole("button", { name: "Reset filters" }).click();
      await page.waitForFunction(() => location.search === "");
      await dialog.getByRole("button", { name: "Close filters" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("list", { name: "Job results" }).waitFor();
    } else {
      await page.goto(`${origin}/jobs?employmentType=full_time&postedSalary=posted&referrer=verified&industry=Technology`);
      await page.getByRole("list", { name: "Job results" }).waitFor();
      const params = new URLSearchParams(new URL(page.url()).search);
      assert.equal(params.get("employmentType"), "full_time");
      assert.equal(params.get("postedSalary"), "posted");
      assert.equal(params.get("referrer"), "verified");
      assert.equal(params.get("industry"), "Technology");
      assert.equal(await page.getByRole("list", { name: "Job results" }).getByRole("button").count(), 2);
      assert.equal(await page.getByRole("checkbox", { name: "Posted salary" }).isChecked(), true);
      assert.equal(await page.getByRole("checkbox", { name: "Has a verified referrer" }).isChecked(), true);
      await capture("filters");
      await page.goto(`${origin}/jobs`);
      await page.getByRole("list", { name: "Job results" }).waitFor();
    }
    failure = true;
    await page.goto(`${origin}/jobs?q=release-error-check`);
    await page.getByRole("alert").waitFor();
    await capture("error");
    failure = false;
    assert.deepEqual(errors, []);
    evidence.viewports.push({ width, pageErrors: errors, overflow: false, accessibility });
    await context.close();
  }
  evidence.requests = requests.length;
  evidence.checkedAt = new Date().toISOString();
  await writeFile(path.join(directory, "local-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
