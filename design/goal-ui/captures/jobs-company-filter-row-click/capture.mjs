// Run: pnpm exec tsx design/goal-ui/captures/jobs-company-filter-row-click/capture.mjs
// Local replay of the production jobs bundle with synthetic company rows. No account, provider read, request send or payment.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { jobsResultsJobSchema, jobsResultsQuerySchema, jobsResultsResponseSchema } from "../../../../shared/jobsResults.ts";
import { registerJobExplorerRoutes } from "../../../../server/jobExplorerRoutes.ts";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
// Synthetic fixture rows only (fictional companies); nothing here ships at runtime or comes from a real employer.
const companies = [
  ["fictional-foundry", "Fictional Foundry"],
  ["northwind-example", "Northwind Example"],
  ["acme-labs", "Acme Labs"],
  ["globex-demo", "Globex Demo"],
  ["initech-demo", "Initech Demo"],
  ["umbrella-demo", "Umbrella Demo"],
];
const titles = ["Platform Engineer", "Product Designer", "Data Analyst"];
const catalog = companies.flatMap(([companySlug, companyName], companyIndex) => titles.map((title, roleIndex) => {
  const id = companyIndex * titles.length + roleIndex + 1;
  return jobsResultsJobSchema.parse({
    id, companySlug, companyName, title, locations: ["London"], workMode: "hybrid", department: "Platform",
    jobFunction: roleIndex === 1 ? "Design" : "Engineering", level: 5,
    applyUrl: `https://careers.${companySlug}.example/jobs/${id}`,
    snippet: "Fictional role for the local company-filter capture.", publishedAt: "2026-12-15T10:00:00.000Z",
    referrerPresence: roleIndex === 0 ? "present" : "none", employmentType: "full_time", postedSalary: null,
  });
}));

function matches(job, query, except = "") {
  const titleMatch = !query.q || [job.title, job.snippet, job.companyName, ...job.locations].join(" ").toLowerCase().includes(query.q.toLowerCase());
  return titleMatch && (except === "companies" || !query.company?.length || query.company.includes(job.companySlug));
}
function results(input) {
  const query = jobsResultsQuerySchema.parse(input);
  const jobs = catalog.filter(job => matches(job, query));
  const companies = new Map();
  for (const job of catalog.filter(row => matches(row, query, "companies"))) {
    const entry = companies.get(job.companySlug) ?? { slug: job.companySlug, name: job.companyName, count: 0 };
    entry.count += 1; companies.set(job.companySlug, entry);
  }
  const facets = {
    locations: { London: jobs.length },
    companies: Array.from(companies.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    workModes: { hybrid: jobs.length },
    levels: { "5": jobs.length },
    functions: { Engineering: jobs.length, Design: jobs.length },
    posted: {},
    employmentTypes: { full_time: jobs.length },
    postedSalary: {}, referrer: {}, industries: {},
  };
  const page = jobs.slice(query.offset, query.offset + 50);
  const nextOffset = query.offset + page.length < jobs.length && query.offset + page.length <= 1_000_000 ? query.offset + page.length : null;
  return jobsResultsResponseSchema.parse({ jobs: page, total: jobs.length, facets, nextOffset });
}

const requests = [];
const app = express();
registerJobExplorerRoutes(app, { store: { results: async filters => { requests.push(filters); return results(filters); }, job: async () => null, sitemapPage: async () => ({ total: 0, jobs: [] }) }, reportError: () => {} });
const indexHtml = await readFile(path.join(root, "dist/public/index.html"), "utf8");
app.use(express.static(path.join(root, "dist/public")));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });
const evidence = { origin, scope: "Synthetic fixture rows only; real MySQL SQL, live sign-in and canonical release proof are separate", viewports: [] };
const companyParam = page => new URLSearchParams(new URL(page.url()).search).getAll("company");

try {
  await mkdir(directory, { recursive: true });
  for (const width of [1280, 390]) {
    const phone = width < 641;
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block", ...(phone ? { hasTouch: true, isMobile: true } : {}) });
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
    const click = async locator => { if (phone) await locator.tap(); else await locator.click(); };
    const openCompanyOptions = async () => {
      if (phone) {
        const dialog = page.getByRole("dialog", { name: "Filter jobs" });
        if (!(await dialog.isVisible())) {
          await click(page.getByRole("button", { name: /^Filters/ }));
          await dialog.waitFor();
        }
        await click(dialog.getByRole("button", { name: /^Company/ }));
        return dialog.getByRole("group", { name: "Company options" });
      }
      await click(page.getByRole("button", { name: /^Company/ }));
      return page.getByRole("group", { name: "Company options" });
    };

    await page.goto(`${origin}/jobs`);
    await page.getByRole("list", { name: "Job results" }).waitFor();
    assert.equal(await page.getByRole("list", { name: "Job results" }).getByRole("button").count(), 18);

    // Row text click/tap selects the company and keeps the panel open for a second pick.
    let panel = await openCompanyOptions();
    await click(panel.getByText("Fictional Foundry", { exact: true }));
    await page.waitForFunction(() => new URLSearchParams(location.search).getAll("company").join(",") === "fictional-foundry");
    assert.equal(await page.getByRole("group", { name: "Company options" }).isVisible(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Fictional Foundry (3)" }).isChecked(), true);
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Job results"] button').length === 3);
    const afterRow = { company: companyParam(page), panelOpen: true, focused: await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null), listed: 3 };
    await capture("company-row-selected");

    panel = page.getByRole("group", { name: "Company options" });
    await click(panel.getByText("Northwind Example", { exact: true }));
    await page.waitForFunction(() => new URLSearchParams(location.search).getAll("company").join(",") === "fictional-foundry,northwind-example");
    assert.equal(await page.getByRole("group", { name: "Company options" }).isVisible(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Northwind Example (3)" }).isChecked(), true);
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Job results"] button').length === 6);
    await capture("company-row-two-selected");

    // Clear companies clears both picks and keeps the panel open.
    await click(page.getByRole("button", { name: "Clear companies" }));
    await page.waitForFunction(() => !new URLSearchParams(location.search).has("company"));
    assert.equal(await page.getByRole("group", { name: "Company options" }).isVisible(), true);
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Job results"] button').length === 18);
    const afterClear = { company: companyParam(page), panelOpen: true, listed: 18 };

    // Escape still closes the desktop panel from the focused Company button (focus returns on
    // Clear); clicking/tapping outside the Company dropdown closes it too. On a phone the filter
    // dialog covers the page and is modal, so the dialog heading is the outside target and Radix
    // keeps its own Escape-to-close-dialog behavior.
    let escapeFocus = null;
    let outsideClosed = false;
    if (!phone) {
      await page.keyboard.press("Escape");
      await page.getByRole("group", { name: "Company options" }).waitFor({ state: "hidden" });
      escapeFocus = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);
      await openCompanyOptions();
      await click(page.getByRole("heading", { name: "Browse roles worth a referral." }));
      await page.getByRole("group", { name: "Company options" }).waitFor({ state: "hidden" });
      outsideClosed = (await page.getByRole("group", { name: "Company options" }).count()) === 0;
    } else {
      await click(page.getByRole("dialog", { name: "Filter jobs" }).getByRole("heading", { name: "Filter jobs" }));
      await page.getByRole("group", { name: "Company options" }).waitFor({ state: "hidden" });
      outsideClosed = (await page.getByRole("group", { name: "Company options" }).count()) === 0;
    }

    // The checkbox path still selects, and the filter input narrows the rows.
    panel = await openCompanyOptions();
    await click(panel.getByRole("checkbox", { name: "Acme Labs (3)" }));
    await page.waitForFunction(() => new URLSearchParams(location.search).getAll("company").join(",") === "acme-labs");
    assert.equal(await page.getByRole("checkbox", { name: "Acme Labs (3)" }).isChecked(), true);
    assert.equal(await page.getByRole("group", { name: "Company options" }).isVisible(), true);
    await page.getByRole("textbox", { name: "Filter companies" }).fill("Globex");
    assert.equal(await page.getByText("Globex Demo", { exact: true }).count(), 1);
    await click(page.getByRole("group", { name: "Company options" }).getByText("Globex Demo", { exact: true }));
    await page.waitForFunction(() => new URLSearchParams(location.search).getAll("company").join(",") === "acme-labs,globex-demo");
    assert.equal(await page.getByRole("group", { name: "Company options" }).isVisible(), true);
    const afterFilterPick = { company: companyParam(page), panelOpen: true };
    if (phone) {
      await click(page.getByRole("dialog", { name: "Filter jobs" }).getByRole("button", { name: "Close filters" }));
      await page.getByRole("dialog", { name: "Filter jobs" }).waitFor({ state: "hidden" });
    } else {
      await page.keyboard.press("Escape");
      await page.getByRole("group", { name: "Company options" }).waitFor({ state: "hidden" });
    }

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    evidence.viewports.push({ width, touch: phone, afterRow, afterClear, escapeFocus, outsideClosed, afterFilterPick, pageErrors: errors, accessibility });
    await context.close();
  }
  evidence.requests = requests.filter(filters => filters.company?.length).map(filters => filters.company);
  evidence.checkedAt = new Date().toISOString();
  await writeFile(path.join(directory, "local-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
