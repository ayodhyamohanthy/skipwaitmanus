// JOBS-newest-first proof (D-611): real built server + real local MySQL + fictional fixture rows.
// Run: PATH="/Users/ayodhya/.local/node22/bin:$PATH" pnpm exec tsx design/goal-ui/captures/jobs-newest-first/capture.mjs
// No real account, provider, payment or person is reached; fixtures use fictional .example data and are removed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../../../..");
const DB_URL = "mysql://root:e2e@127.0.0.1:3306/skipwait";
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const token = `Kestrel${suffix}`;

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function pollReady(origin, child, errors) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`built server exited ${child.exitCode}: ${errors().slice(-800)}`);
    try {
      const response = await fetch(`${origin}/api/plans/catalog`);
      if (response.ok) return;
    } catch { /* keep waiting */ }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`built server did not become ready: ${errors().slice(-800)}`);
}

const db = await mysql.createConnection({ host: "127.0.0.1", port: 3306, user: "root", password: "e2e", database: "skipwait", timezone: "Z" });
const companyIds = [];
let child;
let browser;
let ownJobs;
const evidence = {
  checkedAt: new Date().toISOString(),
  scope: "Real built server, real local MySQL, fictional .example fixtures only",
  fixtures: { token },
  api: {},
  viewports: [],
  accessibility: [],
};

try {
  // Fictional companies and jobs: the named company's own jobs are older than another company's title match.
  const insertCompany = async (slug, name) => {
    const [result] = await db.execute(
      "INSERT INTO companies (slug, name, initials, industry, location, functions, blurb, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [slug, name, "KF", "Technology", "Remote", '["Engineering"]', "Fictional jobs-newest-first proof fixture.", "listed"],
    );
    companyIds.push(result.insertId);
    return result.insertId;
  };
  const ownCompanyId = await insertCompany(`kestrel-${suffix}`, `${token} Fixture`);
  const otherCompanyId = await insertCompany(`other-${suffix}`, `Other Fixture ${suffix}`);
  const insertSource = async companyId => {
    const [result] = await db.execute(
      "INSERT INTO companyJobSources (companyId, provider, boardToken, evidenceUrl, status, verifiedAt) VALUES (?, ?, ?, ?, ?, ?)",
      [companyId, "greenhouse", `proof-${suffix}-${companyId}`, `https://careers.${token.toLowerCase()}.example`, "verified", new Date()],
    );
    return result.insertId;
  };
  const ownSourceId = await insertSource(ownCompanyId);
  const otherSourceId = await insertSource(otherCompanyId);
  const iso = msAgo => new Date(Date.now() - msAgo);
  const insertJob = async (job) => {
    const [result] = await db.execute(
      `INSERT INTO catalogJobs
        (companyId, sourceId, externalId, title, rawLocation, locations, workMode, department, jobFunction, level,
         applyUrl, snippet, publishedAt, employmentType)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.companyId, job.sourceId, job.externalId, job.title, job.rawLocation, JSON.stringify(job.locations),
        job.workMode, job.department, job.jobFunction, job.level, job.applyUrl, job.snippet,
        job.publishedAt, job.employmentType,
      ],
    );
    return result.insertId;
  };
  const ownBase = { companyId: ownCompanyId, sourceId: ownSourceId, rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Product", jobFunction: "Engineering", level: 5, snippet: "Fictional proof role.", employmentType: "full_time" };
  const otherJobId = await insertJob({
    ...ownBase, companyId: otherCompanyId, sourceId: otherSourceId, externalId: `other-${suffix}`,
    title: `${token} Integrations Engineer`, applyUrl: `https://careers.other-${suffix}.example/jobs/1`,
    publishedAt: new Date(Date.now() - 60 * 60 * 1000),
  });
  const todayJobId = await insertJob({ ...ownBase, externalId: `today-${suffix}`, title: `Frontend Engineer ${suffix}`, applyUrl: `https://careers.${token.toLowerCase()}.example/jobs/1`, publishedAt: iso(2 * 60 * 60 * 1000) });
  const twoDaysId = await insertJob({ ...ownBase, externalId: `two-${suffix}`, title: `Platform Engineer ${suffix}`, applyUrl: `https://careers.${token.toLowerCase()}.example/jobs/2`, publishedAt: iso(2 * 86_400_000 + 60_000) });
  const threeWeeksId = await insertJob({ ...ownBase, externalId: `weeks-${suffix}`, title: `Product Designer ${suffix}`, applyUrl: `https://careers.${token.toLowerCase()}.example/jobs/3`, publishedAt: iso(21 * 86_400_000 + 60_000) });
  const noDateId = await insertJob({ ...ownBase, externalId: `none-${suffix}`, title: `Support Lead ${suffix}`, applyUrl: `https://careers.${token.toLowerCase()}.example/jobs/4`, publishedAt: null });
  ownJobs = { todayJobId, twoDaysId, threeWeeksId, noDateId, otherJobId };

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("WORKOS_")) delete env[key];
  Object.assign(env, {
    NODE_ENV: "test", TZ: "UTC", PORT: String(port), DATABASE_URL: DB_URL,
    JWT_SECRET: "proof-only-session-secret-not-used-anywhere-else", VITE_APP_ID: "skipwait",
    BILLING_ENV: "test", CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder",
    CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder", BANDED_SALES_ENABLED: "true",
  });
  let logs = "";
  child = spawn(process.execPath, ["dist/index.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => { logs += chunk; });
  child.stderr.on("data", chunk => { logs += chunk; });
  await pollReady(origin, child, () => logs);

  // Real API checks: default newest order, company's own jobs first, relevant keeps own first.
  const api = async search => {
    const response = await fetch(`${origin}/api/jobs/results?${search}`);
    assert.equal(response.status, 200, `API ${search} answered ${response.status}`);
    return response.json();
  };
  const defaultAll = await api("offset=0");
  const defaultDates = defaultAll.jobs.map(job => job.publishedAt);
  const firstNull = defaultDates.indexOf(null);
  assert.ok(firstNull === -1 || defaultDates.slice(firstNull).every(value => value === null), "newest sort puts null dates last");
  const dated = defaultDates.filter(Boolean).map(value => Date.parse(value));
  assert.ok(dated.every((value, index) => index === 0 || value <= dated[index - 1]), "newest sort is board-date descending");
  const company = await api(`q=${encodeURIComponent(token)}&offset=0`);
  assert.equal(company.total, 5, "company query returns the company's four jobs plus the title match");
  const firstOther = company.jobs.findIndex(job => job.companySlug === `other-${suffix}`);
  assert.equal(firstOther, 4, "the named company's own jobs come before a title match");
  assert.ok(company.jobs.slice(0, firstOther).every(job => job.companySlug === `kestrel-${suffix}`));
  assert.deepEqual(company.jobs.slice(0, 4).map(job => job.id), [todayJobId, twoDaysId, threeWeeksId, noDateId], "named company jobs keep newest order");
  const relevant = await api(`q=${encodeURIComponent(token)}&sort=relevant&offset=0`);
  assert.equal(relevant.jobs[0].companySlug, `kestrel-${suffix}`, "relevant sort keeps the named company's own jobs first");
  assert.equal(relevant.jobs[0].id, todayJobId);
  const mixed = await api(`q=${encodeURIComponent(`${token} Frontend Engineer`)}&offset=0`);
  assert.equal(mixed.total, 1, "a mixed company+title query finds the named company's own role");
  assert.equal(mixed.jobs[0].id, todayJobId);
  evidence.api = {
    defaultNewestIds: defaultAll.jobs.slice(0, 6).map(job => job.id),
    companyOrder: company.jobs.map(job => ({ id: job.id, company: job.companySlug, publishedAt: job.publishedAt })),
    relevantOrder: relevant.jobs.map(job => ({ id: job.id, company: job.companySlug })),
    mixedCompanyTitleIds: mixed.jobs.map(job => job.id),
  };

  browser = await chromium.launch({ headless: true });
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1, locale: "en-US",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const scan = async state => {
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      const serious = result.violations.filter(row => ["serious", "critical"].includes(row.impact)).map(row => row.id);
      assert.deepEqual(serious, [], `${state}-${width} has serious or critical accessibility failures`);
      evidence.accessibility.push({ state, width, serious, all: result.violations.map(row => row.id) });
    };
    const capture = async (name, fullPage = false) => {
      await page.evaluate(() => document.fonts.ready);
      await scan(name);
      await page.screenshot({ path: path.join(directory, `${name}-${width}.png`), fullPage });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${name}-${width} overflows horizontally`);
    };
    await page.goto(`${origin}/jobs`);
    const list = page.getByRole("list", { name: "Job results" });
    await list.waitFor();
    if (width < 641) {
      await page.getByRole("button", { name: /^Filters/ }).click();
      const dialog = page.getByRole("dialog", { name: "Filter jobs" });
      assert.equal(await dialog.getByRole("combobox", { name: /^Sort/ }).inputValue(), "newest");
      await dialog.getByRole("button", { name: "Close filters" }).click();
      await dialog.waitFor({ state: "hidden" });
    } else {
      assert.equal(await page.getByRole("combobox", { name: /^Sort/ }).inputValue(), "newest");
    }
    const rows = list.locator("li");
    const rowText = async title => (await list.getByRole("button", { name: `Details for ${title}` }).locator("xpath=ancestor::li").textContent()) ?? "";
    const orderFor = async titles => {
      const positions = [];
      for (const title of titles) {
        const count = await rows.count();
        let found = -1;
        for (let index = 0; index < count; index += 1) {
          if (((await rows.nth(index).textContent()) ?? "").includes(title)) { found = index; break; }
        }
        assert.ok(found >= 0, `row ${title} is visible`);
        positions.push(found);
      }
      return positions;
    };
    const defaultOrder = await orderFor([`${token} Integrations Engineer`, `Frontend Engineer ${suffix}`, `Platform Engineer ${suffix}`]);
    assert.ok(defaultOrder[0] < defaultOrder[1] && defaultOrder[1] < defaultOrder[2], `default newest order is board-date descending: ${defaultOrder}`);
    assert.match(await rowText(`Platform Engineer ${suffix}`), /Posted 2 days ago/);
    assert.match(await rowText(`Frontend Engineer ${suffix}`), /Posted today/);
    await capture("newest");

    await page.goto(`${origin}/jobs?q=${encodeURIComponent(token)}`);
    await list.waitFor();
    const companyOrder = await orderFor([`Frontend Engineer ${suffix}`, `Platform Engineer ${suffix}`, `Product Designer ${suffix}`, `Support Lead ${suffix}`, `${token} Integrations Engineer`]);
    assert.ok(companyOrder.every((value, index) => index === 0 || companyOrder[index - 1] < value), `company search keeps its own jobs first: ${companyOrder}`);
    assert.match(await rowText(`Platform Engineer ${suffix}`), /Posted 2 days ago/);
    assert.match(await rowText(`Product Designer ${suffix}`), /Posted 3 weeks ago/);
    const noDateRow = list.getByRole("button", { name: `Details for Support Lead ${suffix}` }).locator("xpath=ancestor::li");
    assert.equal(await noDateRow.locator("time").count(), 0, "a job with no board date shows no posting age");
    await capture("company", true);

    if (width === 1280) {
      await page.getByRole("combobox", { name: /^Sort/ }).selectOption("relevant");
      await page.waitForFunction(() => new URLSearchParams(location.search).get("sort") === "relevant");
      assert.equal(await page.getByRole("combobox", { name: /^Sort/ }).inputValue(), "relevant");
    } else {
      await page.getByRole("button", { name: /^Filters/ }).click();
      const dialog = page.getByRole("dialog", { name: "Filter jobs" });
      await dialog.getByRole("combobox", { name: /^Sort/ }).selectOption("relevant");
      await page.waitForFunction(() => new URLSearchParams(location.search).get("sort") === "relevant");
      assert.equal(await dialog.getByRole("combobox", { name: /^Sort/ }).inputValue(), "relevant");
      await dialog.getByRole("button", { name: "Close filters" }).click();
    }
    assert.equal(await page.getByRole("list", { name: "Job results" }).getByRole("button", { name: `Details for Frontend Engineer ${suffix}` }).count(), 1, "relevant results stay loaded");
    assert.deepEqual(pageErrors, [], `${width} page errors`);
    evidence.viewports.push({ width, defaultOrder, companyOrder, sortDefault: "newest", relevantInUrl: true, pageErrors });
    await context.close();
  }
  await writeFile(path.join(directory, "results.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise(resolve => { child.once("exit", resolve); setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } resolve(); }, 3000); });
  }
  if (companyIds.length) {
    try {
      await db.query(`DELETE FROM catalogJobs WHERE companyId IN (${companyIds.map(() => "?").join(",")})`, companyIds);
      await db.query(`DELETE FROM companyJobSources WHERE companyId IN (${companyIds.map(() => "?").join(",")})`, companyIds);
      await db.query(`DELETE FROM companies WHERE id IN (${companyIds.map(() => "?").join(",")})`, companyIds);
    } finally { await db.end(); }
  } else { await db.end(); }
}
