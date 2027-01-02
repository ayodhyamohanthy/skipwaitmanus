// RSEARCH-release (D-460, D-475, D-526): the released referrer candidate search journey on the
// real server, real client bundle and real MySQL, at 1280 and 390. A fictional seeker opts in
// from Settings and sees the approved snapshot; two more fictional seekers meet the k=3 routine;
// a verified referrer sees the company count on home, searches anonymous job-fact cards, sends
// one interest for a job at their own company; the seeker sees the company-only interest, reviews
// the real quote, accepts with their own resume and note, and the normal request is created.
// Fictional accounts and a fictional company are created per run; only this run's suffix-scoped
// rows are read. No real person, employer, payment or email provider is reached.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import type { BrowserContext, Locator, Page } from "playwright/test";
import { remeasureBottomBarTargets } from "../scripts/liveQaA11y.mjs";
import { REFERRER_SEARCH_LIMITS } from "../shared/referrerSearch";
import { expect, test } from "./fixtures";
import { settleConsent } from "./consent";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.RSEARCH_CAPTURE_DIR ? join(ROOT, process.env.RSEARCH_CAPTURE_DIR) : null;
const WIDTHS = [{ label: "1280", width: 1280, height: 900 }, { label: "390", width: 390, height: 844 }] as const;
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
const SEEDED_SESSION_EPOCH = "2000-01-01 00:00:00";
/** The entry's own words for a count it could not read (client/src/pages/goal/referrer/FindCandidates.tsx). */
const COUNT_UNAVAILABLE_COPY = "We could not load the candidate count";
/** What e2e/releaseServerStatusLog.mjs writes for every response the journey's own server finishes at 5xx. */
const STATUS_LOG_PREFIX = "[e2e-status] ";
const PRIVACY_SENTENCE = "If you turn on “Let verified employees find me”, eligible verified employees can find the job-profile details you approve (role, level, experience, skills, location or remote preference, roles of interest and optional pitch, with job function and notice period used only for matching), excluding companies you select and employers linked to your verified work emails; you can turn discovery off at any time, search cards do not include your name, photo, email, current employer or resume, information you write may still identify you, and accepting an interest does not unlock your name or resume before that employee accepts your referral request.";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** The released production sales path (BANDED_SALES_ENABLED=true in wrangler.jsonc) on a private port. */
async function startReleaseServer(): Promise<{ origin: string; child: ChildProcess; output: () => string }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("WORKOS_")) delete env[key];
  Object.assign(env, {
    NODE_ENV: "test", PORT: String(port),
    DATABASE_URL: process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait",
    JWT_SECRET: E2E_JWT_SECRET, VITE_APP_ID: "skipwait", BILLING_ENV: "test", TZ: "UTC",
    BANDED_SALES_ENABLED: "true",
    // Production wrangler.jsonc opens agent access to every account; the seeker's resume picker reads that route.
    SKIPPIE_AGENT_ENABLED: "true", SKIPPIE_AGENT_USER_IDS: "all",
    CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder", CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
  });
  // The preload is what records the server's own 5xx; without it server.output() carries no status at all.
  const child = spawn(process.execPath, ["--import", pathToFileURL(join(ROOT, "e2e/releaseServerStatusLog.mjs")).href, "dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", chunk => { log += String(chunk); });
  child.stderr?.on("data", chunk => { log += String(chunk); });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${origin}/api/plans/catalog`);
      if (response.ok) { ready = true; break; }
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) {
    child.kill("SIGTERM");
    throw new Error(`The RSEARCH release server did not start on ${origin}: ${log.slice(-1200)}`);
  }
  return { origin, child, output: () => log };
}

/** Every response this journey's own server finished at 5xx, as "503 GET /path". */
function server5xx(server: { output: () => string }): string[] {
  return server.output().split("\n")
    .filter(line => line.startsWith(STATUS_LOG_PREFIX))
    .map(line => line.slice(STATUS_LOG_PREFIX.length).trim())
    .filter(line => Number(line.split(" ")[0]) >= 500);
}

/** A tiny server under the same preload, so the assertion below is proved to bite on a real 5xx. */
async function startStatusProbeServer(): Promise<{ origin: string; child: ChildProcess; output: () => string }> {
  const port = await freePort();
  const source = `const { createServer } = require("node:http");
createServer((req, res) => {
  if (req.url === "/five") { res.statusCode = 503; res.end("unavailable"); return; }
  res.statusCode = 200; res.end("ok");
}).listen(${port}, "127.0.0.1", () => console.log("probe ready"));`;
  const child = spawn(process.execPath, ["--import", pathToFileURL(join(ROOT, "e2e/releaseServerStatusLog.mjs")).href, "-e", source], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", chunk => { log += String(chunk); });
  child.stderr?.on("data", chunk => { log += String(chunk); });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) break;
    if (log.includes("probe ready")) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!log.includes("probe ready")) {
    child.kill("SIGTERM");
    throw new Error(`the status probe server did not start: ${log.slice(-600)}`);
  }
  return { origin: `http://127.0.0.1:${port}`, child, output: () => log };
}

function localPool(): Pool {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  const database = url.pathname.replace(/^\//, "");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/^skipwait[a-z0-9_]*$/i.test(database)) {
    throw new Error("The RSEARCH release journey writes only to a local skipwait e2e database");
  }
  return mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database, connectionLimit: 4,
  });
}

async function insert(pool: Pool, sql: string, values: readonly unknown[]): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(sql, values as unknown[]);
  return result.insertId;
}

async function sessionCookie(context: BrowserContext): Promise<string> {
  const cookie = (await context.cookies()).find(item => item.name === "app_session_id");
  if (!cookie) throw new Error("the dev sign-in set no session cookie");
  return cookie.value;
}

/** The real D-057 step-up, in a child process that holds the e2e server's own session secret. */
function stepUp(cookie: string, email: string): void {
  const result = spawnSync("pnpm", ["exec", "tsx", "e2e/openReferralsStepUp.ts"], {
    cwd: ROOT,
    input: JSON.stringify({ cookie, email }),
    encoding: "utf8",
    timeout: 90_000,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait",
      JWT_SECRET: E2E_JWT_SECRET,
      VITE_APP_ID: "skipwait",
    },
  });
  expect(result.status, `step-up helper: ${result.stderr.trim().slice(0, 400)}`).toBe(0);
  expect(JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}")).toMatchObject({ deliveredTo: email });
}

type CompanySeed = { companyId: number; slug: string; name: string; domain: string; roleId: number };
type PersonSeed = { userId: number; personId: number; email: string };

async function seedCompany(pool: Pool, suffix: string, key: string): Promise<CompanySeed> {
  const slug = `rs-rel-${suffix}${key}`;
  const name = `Cedar Search ${suffix}${key}`;
  const domain = `rs-rel-${suffix}${key}.example`;
  const now = new Date();
  const companyId = await insert(pool,
    "INSERT INTO companies (slug, name, initials, industry, location, functions, blurb, status) VALUES (?, ?, 'CS', 'Software', 'Remote', ?, 'Fictional company for the RSEARCH release journey.', 'listed')",
    [slug, name, JSON.stringify(["Design"])]);
  await pool.execute("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (?, ?, 1)", [companyId, domain]);
  const sourceId = await insert(pool,
    "INSERT INTO companyJobSources (companyId, provider, boardToken, evidenceUrl, status, verifiedAt, lastFetchedAt) VALUES (?, 'greenhouse', ?, ?, 'verified', ?, ?)",
    [companyId, `rs-rel-${suffix}${key}`, "https://example.test/rsearch-release", now, now]);
  const roleId = await insert(pool,
    "INSERT INTO catalogJobs (companyId, sourceId, externalId, title, locations, workMode, jobFunction, level, applyUrl, snippet) VALUES (?, ?, ?, 'Product Designer', '[]', 'remote', 'Design', 4, ?, '')",
    [companyId, sourceId, `designer-${suffix}${key}`, `https://${domain}/jobs/product-designer`]);
  return { companyId, slug, name, domain, roleId };
}

async function seedPerson(context: BrowserContext, origin: string, pool: Pool, name: string, email: string): Promise<PersonSeed> {
  const signIn = await context.request.post(`${origin}/api/dev-auth/login`, { data: { name, email } });
  expect(signIn.ok()).toBeTruthy();
  const body = (await signIn.json()) as { account?: { id?: number } };
  const userId = Number(body.account?.id);
  const personId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
  await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [personId, userId]);
  return { userId, personId, email };
}

async function optInViaApi(context: BrowserContext, origin: string, profile: Record<string, unknown>): Promise<void> {
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await settleConsent(page);
  const result = await page.evaluate(async profile => {
    const response = await fetch("/api/referrer-search/visibility", {
      method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent: true, policyVersion: "referrer-search-v1", idempotencyKey: crypto.randomUUID(), profile, excludedCompanySlugs: [] }),
    });
    return { status: response.status, body: await response.json() };
  }, profile);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body).toMatchObject({ consent: true });
  await page.close();
}

async function capture(page: Page, name: string): Promise<void> {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), fullPage: true, animations: "disabled" });
}

async function captureElement(locator: Locator, name: string): Promise<void> {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await locator.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), animations: "disabled" });
}

const overflowOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * One failure line per violation, then a block per node: target, html, axe's failure summary, the checks'
 * measured data and the related nodes. A selector alone cannot say whether a target was too small or
 * something was covering it, and that ambiguity cost a night. Keep this shape identical in all six copies.
 */
async function a11yViolations(page: Page): Promise<string[]> {
  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  // QA-a11y-precision (#2014): a phone target-size finding caused only by the fixed bottom bar is remeasured clear of it.
  const measured = await remeasureBottomBarTargets(page, report.violations, AxeBuilder);
  const checks = (node: { any?: unknown[]; all?: unknown[]; none?: unknown[] }) =>
    [...(node.any ?? []), ...(node.all ?? []), ...(node.none ?? [])] as Array<{ id?: string; data?: unknown; relatedNodes?: Array<{ target?: unknown[] }> }>;
  return measured.violations.map(violation => [
    `${violation.id} (${violation.impact}): ${violation.nodes.map(node => node.target.join(" ")).join(" | ")}`,
    ...violation.nodes.map(node => {
      const own = checks(node);
      const related = [...new Set(own.flatMap(check => (check.relatedNodes ?? []).map(item => (item.target ?? []).join(" ")).filter(Boolean)))];
      const data = own.filter(check => check.data !== undefined).map(check => `${check.id}: ${JSON.stringify(check.data)}`);
      return [
        `  target: ${node.target.join(" ")}`,
        `  html: ${node.html}`,
        `  why: ${(node.failureSummary ?? "").replace(/\s+/g, " ").trim()}`,
        ...(data.length ? [`  data: ${data.join(" ; ")}`] : []),
        ...(related.length ? [`  related: ${related.join(" | ")}`] : []),
      ].join("\n");
    }),
  ].join("\n"));
}

test("RSEARCH-release: real-server seeker opt-in, referrer search/interest and seeker accept at 1280 and 390", async ({ newContext }) => {
  test.setTimeout(300_000);
  const server = await startReleaseServer();
  const origin = server.origin;
  const pool = localPool();
  const results: Array<{ state: string; width: number; overflow: number; a11y: string[] }> = [];
  try {
    for (const viewport of WIDTHS) {
      const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
      const key = viewport.label;
      const company = await seedCompany(pool, suffix, key);
      const uniqueRole = `Product Designer ${suffix.slice(0, 6)}`;

      // 1. Ada opts in through the real Settings Privacy section, with the approved snapshot and no name/email.
      const adaContext = await newContext();
      const ada = await seedPerson(adaContext, origin, pool, "Ada Search", `ada.${suffix}.${key}@example.com`);
      await insert(pool, "INSERT INTO referralAttachments (ownerId, fileName, fileKey, mimeType, fileSize) VALUES (?, 'Ada_Resume.pdf', ?, 'application/pdf', 2048)",
        [ada.userId, `e2e/rsearch-release/${suffix}-${key}/ada.pdf`]);
      const adaPage = await adaContext.newPage();
      await adaPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await adaPage.goto(`${origin}/settings?section=privacy`);
      await settleConsent(adaPage);
      await expect(adaPage.getByRole("heading", { name: "Let verified employees find you" })).toBeVisible({ timeout: 20_000 });
      await adaPage.locator("#find-me-role").fill(uniqueRole);
      await adaPage.locator("#find-me-function").selectOption("Design");
      await adaPage.locator("#find-me-level").selectOption("mid");
      await adaPage.locator("#find-me-years").fill("5");
      await adaPage.locator("#find-me-notice").fill("30");
      await adaPage.locator("#find-me-skills").fill("Figma, Research");
      await adaPage.locator("#find-me-location").selectOption("remote");
      await adaPage.locator("#find-me-open-to").fill(uniqueRole);
      await adaPage.locator("#find-me-pitch").fill("I design reliable products and test them with people.");
      await expect(adaPage.getByRole("switch", { name: "Let verified employees find me" })).toHaveAttribute("aria-checked", "false");
      await adaPage.getByRole("switch", { name: "Let verified employees find me" }).click();
      await expect(adaPage.getByText("You’re visible to verified employees at companies you haven’t excluded. You can turn this off any time.")).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => Number((await pool.execute<RowDataPacket[]>(
        "SELECT COUNT(*) AS count FROM referrerSearchConsents WHERE canonicalPersonId = ? AND consent = 1", [ada.personId],
      ))[0][0]?.count ?? 0)).toBe(1);
      await expect(adaPage.getByText("Never shown: your name, photo, email, current employer or resume.")).toBeVisible();
      results.push({ state: "seeker-optin", width: viewport.width, overflow: await overflowOf(adaPage), a11y: await a11yViolations(adaPage) });
      await capture(adaPage, `seeker-optin-${viewport.label}`);

      // 2. The approved Privacy sentence is live at its §05 placement, word for word.
      const privacyPage = await adaContext.newPage();
      await privacyPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await privacyPage.goto(`${origin}/privacy`);
      await settleConsent(privacyPage);
      await expect(privacyPage.getByText(PRIVACY_SENTENCE, { exact: true })).toBeVisible({ timeout: 20_000 });
      const privacySection = privacyPage.locator('section[aria-labelledby="policy-05"]');
      await privacySection.scrollIntoViewIfNeeded();
      await expect(privacySection.getByText(PRIVACY_SENTENCE, { exact: true })).toBeVisible();
      results.push({ state: "privacy-05", width: viewport.width, overflow: await overflowOf(privacyPage), a11y: await a11yViolations(privacyPage) });
      await captureElement(privacySection, `privacy-05-${viewport.label}`);
      await privacyPage.close();

      // 3. Two more opted-in seekers meet the k=3 routine (different roles, so the later filter targets Ada only).
      for (const [name, role, jobFunction, skills] of [["Grace Search", "Data Engineer", "Data", ["Python"]], ["Linus Search", "Marketing Manager", "Marketing", ["Planning"]]] as const) {
        const context = await newContext();
        await seedPerson(context, origin, pool, name, `${name.split(" ")[0]!.toLowerCase()}.${suffix}.${key}@example.com`);
        await optInViaApi(context, origin, {
          role, jobFunction, levelBand: "mid", yearsExperience: 4, skills, location: { kind: "remote" }, openTo: [role], pitch: null, noticePeriodDays: null,
        });
        await context.close();
      }

      // 4. A verified referrer at the company searches anonymous cards and sends one interest for a job at their own company.
      const referrerContext = await newContext();
      const referrerEmail = `rita.${suffix}.${key}@${company.domain}`;
      const referrer = await seedPerson(referrerContext, origin, pool, "Rita Referrer", referrerEmail);
      await pool.execute(
        "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded, referralCapacity, paused) VALUES (?, 'referrer', ?, ?, ?, 1, 3, 0) ON DUPLICATE KEY UPDATE accountType='referrer', company=VALUES(company), workEmailDomain=VALUES(workEmailDomain), workEmailVerifiedAt=VALUES(workEmailVerifiedAt), isOnboarded=1, paused=0",
        [referrer.userId, company.name, company.domain, new Date()],
      );
      await pool.execute("INSERT INTO referrerFastTrackLinks (referrerId, companyDomain, linkCode, vanityAlias, isActive) VALUES (?, ?, ?, ?, 1)",
        [referrer.userId, company.domain, `rsc-${suffix}${key}`, `rsc-${suffix}${key}`]);
      // Both emulated devices share loopback; clear only this test's earlier step-up counters so a non-UTC local MySQL
      // does not trip the per-IP window between widths. CI uses UTC; the product rate limiter has its own unit suite.
      await pool.execute("DELETE FROM workEmailOtpRateLimits WHERE limiterKey LIKE 'stepup-%'");
      stepUp(await sessionCookie(referrerContext), referrerEmail);
      // D-057 §0b.5: the gate's own verdict, asserted before the page. A refusal must name itself here
      // instead of surfacing as copy drift three assertions later.
      const accessVerdict = await referrerContext.request.get(`${origin}/api/company-referrals/access?referrerSearch=1`);
      expect(accessVerdict.status(), "the stepped-up referrer's /access").toBe(200);
      const verdictBody = (await accessVerdict.json()) as { verifiedCompanyAccess?: boolean; codeRequired?: boolean; referrerSearchAvailable?: boolean };
      expect(verdictBody.verifiedCompanyAccess, "the referrer is verified at its seeded company").toBe(true);
      // RSEARCH-assert-the-value (owner, 1 Jan 2027): `.not.toBe(true)` passed when the field was absent altogether, and
      // /access omits it whenever the gate leaves no boolean - so this assertion was green while proving nothing, which is
      // why the 403 row stayed ambiguous. It now requires the value the passing case actually produces.
      expect(verdictBody.codeRequired, "the referrer's own step-up proof passes the session gate").toBe(false);
      expect(verdictBody.referrerSearchAvailable, "the entry mounts for this viewer").toBe(true);

      const referrerPage = await referrerContext.newPage();
      await referrerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      // The count's own answers, so a red names the status that refused it instead of only the copy it produced.
      const aggregateAnswers: string[] = [];
      referrerPage.on("response", response => {
        if (response.url().includes("/api/referrer-search/aggregate")) aggregateAnswers.push(String(response.status()));
      });
      referrerPage.on("requestfailed", request => {
        if (request.url().includes("/api/referrer-search/aggregate")) aggregateAnswers.push(`failed:${request.failure()?.errorText ?? "unknown"}`);
      });
      const latestConsent = new Map<number, number>();
      for (const row of (await pool.execute<RowDataPacket[]>("SELECT canonicalPersonId, consent FROM referrerSearchConsents ORDER BY id"))[0]) latestConsent.set(Number(row.canonicalPersonId), Number(row.consent));
      const activeConsentCount = Array.from(latestConsent.values()).filter(value => value === 1).length;
      expect(activeConsentCount).toBeGreaterThanOrEqual(3);
      await referrerPage.goto(`${origin}/referrer-home`);
      await settleConsent(referrerPage);
      const entry = referrerPage.getByTestId("find-candidates-entry");
      await expect(entry).toBeVisible({ timeout: 25_000 });
      // A slow count is not a failure and a failed one is not copy drift. Wait for the count, and if the entry
      // says the read failed, fail on that sentence rather than on the copy it did not print.
      const expectedCount = `${activeConsentCount} people want to work at your company`;
      const countDeadline = Date.now() + 25_000;
      let entryText = "";
      while (Date.now() < countDeadline) {
        entryText = await entry.innerText();
        if (entryText.includes(expectedCount)) break;
        if (entryText.includes(COUNT_UNAVAILABLE_COPY)) throw new Error(`the candidate count read failed (aggregate: ${aggregateAnswers.join(", ") || "no response seen"}): ${entryText.replace(/\s+/g, " ").trim()}\nserver log tail:\n${server.output().split("\n").slice(-60).join("\n")}`);
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      expect(entryText, "the entry prints the consented count").toContain(expectedCount);
      expect(await entry.getByRole("link", { name: "Find candidates" }).getAttribute("href")).toBe("/referrer/find-candidates");
      results.push({ state: "referrer-home", width: viewport.width, overflow: await overflowOf(referrerPage), a11y: await a11yViolations(referrerPage) });
      await capture(referrerPage, `referrer-home-${viewport.label}`);

      await entry.getByRole("link", { name: "Find candidates" }).click();
      await referrerPage.waitForURL(/\/referrer\/find-candidates$/, { timeout: 20_000 });
      await expect(referrerPage).toHaveTitle(/Find candidates/);
      await expect(referrerPage.getByRole("heading", { level: 1, name: "Find people who want a referral at your company." })).toBeVisible({ timeout: 20_000 });
      const firstPageCount = Math.min(activeConsentCount, REFERRER_SEARCH_LIMITS.pageSize);
      await expect(referrerPage.getByRole("list", { name: "Anonymous candidate cards" }).getByRole("listitem")).toHaveCount(firstPageCount, { timeout: 20_000 });
      const cardsText = await referrerPage.getByRole("list", { name: "Anonymous candidate cards" }).innerText();
      expect(cardsText).not.toContain(ada.email);
      expect(cardsText).not.toContain("Ada Search");
      results.push({ state: "referrer-candidates", width: viewport.width, overflow: await overflowOf(referrerPage), a11y: await a11yViolations(referrerPage) });
      await capture(referrerPage, `referrer-candidates-${viewport.label}`);

      await referrerPage.getByLabel("Role or title").fill(uniqueRole);
      await referrerPage.getByRole("button", { name: "Search candidates" }).click();
      await expect(referrerPage.getByRole("list", { name: "Anonymous candidate cards" }).getByRole("listitem")).toHaveCount(1, { timeout: 20_000 });
      await expect(referrerPage.getByRole("heading", { name: uniqueRole })).toBeVisible();
      const filteredCardText = await referrerPage.getByRole("list", { name: "Anonymous candidate cards" }).innerText();
      expect(filteredCardText).not.toContain(ada.email);
      expect(filteredCardText).not.toContain("Ada Search");
      await referrerPage.getByLabel("Job link at your company").fill(`https://${company.domain}/jobs/product-designer`);
      await referrerPage.getByLabel("One-line note").fill("Your product design work fits this role.");
      await referrerPage.getByRole("button", { name: "Send interest" }).click();
      await expect(referrerPage.getByText("Interest sent. The candidate sees only your company and the role.")).toBeVisible({ timeout: 15_000 });
      results.push({ state: "referrer-sent", width: viewport.width, overflow: await overflowOf(referrerPage), a11y: await a11yViolations(referrerPage) });
      await capture(referrerPage, `referrer-sent-${viewport.label}`);

      let interestRow: RowDataPacket | undefined;
      await expect.poll(async () => {
        const [rows] = await pool.execute<RowDataPacket[]>(
          "SELECT interestRef, seekerPersonId, referrerPersonId, state, role, jobJson FROM referrerSearchInterests WHERE referrerPersonId = ? AND companyId = ? ORDER BY createdAt DESC LIMIT 1",
          [referrer.personId, company.companyId],
        );
        interestRow = rows[0];
        return rows.length;
      }).toBe(1);
      expect(Number(interestRow!.seekerPersonId)).toBe(ada.personId);
      expect(interestRow!.state).toBe("sent");
      expect(Number(interestRow!.referrerPersonId)).toBe(referrer.personId);

      // 5. Ada sees only company and role, reviews the real quote and accepts with her own resume and note.
      await adaPage.goto(`${origin}/settings?section=privacy`);
      const interests = adaPage.getByTestId("find-me-interests");
      await expect(interests.getByText(`A verified employee at ${company.name} is interested in referring you for product designer`)).toBeVisible({ timeout: 20_000 });
      await expect(interests.getByText("Your product design work fits this role.")).toBeVisible();
      results.push({ state: "seeker-interest", width: viewport.width, overflow: await overflowOf(adaPage), a11y: await a11yViolations(adaPage) });
      await captureElement(interests, `seeker-interest-${viewport.label}`);
      await interests.getByRole("button", { name: "Accept & review cost" }).click();
      await expect(interests.getByLabel("Ada_Resume.pdf")).toBeVisible({ timeout: 15_000 });
      await expect(interests.getByText(/This request uses 1 referral\./)).toBeVisible({ timeout: 15_000 });
      await captureElement(interests, `seeker-quote-${viewport.label}`);
      await interests.getByLabel("Note for the employee (optional)").fill("I ship product design work and this role matches it.");
      await interests.getByRole("button", { name: "Accept & send request" }).click();
      await adaPage.waitForURL(/\/conversation\/\d+/, { timeout: 25_000 });

      const [accepted] = await pool.execute<RowDataPacket[]>(
        "SELECT state, referralRequestId FROM referrerSearchInterests WHERE interestRef = ?", [interestRow!.interestRef],
      );
      expect(accepted[0]).toMatchObject({ state: "accepted" });
      const requestId = Number(accepted[0]?.referralRequestId ?? 0);
      expect(requestId).toBeGreaterThan(0);
      const [requestRow] = await pool.execute<RowDataPacket[]>(
        "SELECT jobSeekerId, referrerId, status FROM referralRequests WHERE id = ?", [requestId],
      );
      expect(Number(requestRow[0]?.jobSeekerId)).toBe(ada.userId);
      expect(Number(requestRow[0]?.referrerId)).toBe(referrer.userId);
      expect(requestRow[0]?.status).toBe("pending");
      results.push({ state: "seeker-accepted", width: viewport.width, overflow: await overflowOf(adaPage), a11y: await a11yViolations(adaPage) });
      await capture(adaPage, `seeker-accepted-${viewport.label}`);

      // 6. The referrer sees the accepted interest and its real request link.
      await referrerPage.goto(`${origin}/referrer/find-candidates`);
      await expect(referrerPage.getByText("Accepted — referral request created")).toBeVisible({ timeout: 20_000 });
      expect(await referrerPage.getByRole("link", { name: "Open the referral request" }).getAttribute("href")).toBe(`/conversation/${requestId}`);
      await capture(referrerPage, `referrer-accepted-${viewport.label}`);

      // GATE-e2e-journeys, the row's closing condition: the server's own record of what it answered. The browser
      // cannot report a 5xx whose page closed before the response event landed, and this journey closes its
      // contexts at the end of every width, so this is the only record that survives that. Fails with the status,
      // method and path, not a count.
      const answered5xx = server5xx(server);
      expect(answered5xx, `the ${viewport.label} referrer journey's own server answered 5xx: ${answered5xx.join(", ") || "none"}`).toEqual([]);
      // The browser-side answer stays as well: it names a 5xx that reaches the page, this names one that did not.
      expect(
        aggregateAnswers.filter(answer => !answer.startsWith("failed:") && Number(answer) >= 500),
        `aggregate responses the ${viewport.label} referrer page received`,
      ).toEqual([]);

      await adaContext.close();
      await referrerContext.close();
    }
    for (const result of results) {
      expect(result.overflow, `${result.state} ${result.width}: no horizontal page overflow`).toBeLessThanOrEqual(0);
      expect(result.a11y, `${result.state} ${result.width}: axe WCAG 2.2 AA`).toEqual([]);
    }
  } finally {
    if (CAPTURE_DIR) {
      mkdirSync(CAPTURE_DIR, { recursive: true });
      writeFileSync(join(CAPTURE_DIR, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
    }
    await pool.end();
    server.child.kill("SIGTERM");
  }
});

test("RSEARCH-status-log: a 5xx the browser never reports still fails the journey's own assertion", async () => {
  test.setTimeout(60_000);
  const server = await startStatusProbeServer();
  try {
    const healthy = await fetch(`${server.origin}/ok`);
    expect(healthy.status, "the probe's healthy route").toBe(200);
    expect(server5xx(server), "a 2xx answer logs no 5xx").toEqual([]);

    const refused = await fetch(`${server.origin}/five`);
    expect(refused.status, "the probe's refusing route").toBe(503);
    await expect.poll(() => server5xx(server).length, { timeout: 10_000 }).toBe(1);
    expect(server5xx(server), "the server's own record names the status, method and path").toEqual(["503 GET /five"]);
    // The journey's assertion above, shown biting: this is the red the row has been missing.
    const answered5xx = server5xx(server);
    expect(() => expect(answered5xx, `the probe server answered 5xx: ${answered5xx.join(", ")}`).toEqual([])).toThrow(/503 GET \/five/);
  } finally {
    server.child.kill("SIGTERM");
  }
});

test("RSEARCH-release: a candidate count that cannot be read is named, and the retry recovers it", async ({ newContext }) => {
  test.setTimeout(180_000);
  const server = await startReleaseServer();
  const origin = server.origin;
  const pool = localPool();
  try {
    const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
    const company = await seedCompany(pool, suffix, "count");
    const referrerContext = await newContext();
    const referrerEmail = `rita.${suffix}.count@${company.domain}`;
    const referrer = await seedPerson(referrerContext, origin, pool, "Rita Count", referrerEmail);
    await pool.execute(
      "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded, referralCapacity, paused) VALUES (?, 'referrer', ?, ?, ?, 1, 3, 0) ON DUPLICATE KEY UPDATE accountType='referrer', company=VALUES(company), workEmailDomain=VALUES(workEmailDomain), workEmailVerifiedAt=VALUES(workEmailVerifiedAt), isOnboarded=1, paused=0",
      [referrer.userId, company.name, company.domain, new Date()],
    );
    await pool.execute("DELETE FROM workEmailOtpRateLimits WHERE limiterKey LIKE 'stepup-%'");
    stepUp(await sessionCookie(referrerContext), referrerEmail);

    const page = await referrerContext.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    // The count's own request fails once; every later attempt is the real read. The gate is untouched, so this
    // journey proves the failure is named and retryable rather than that the read was blocked.
    let attempts = 0;
    await page.route("**/api/referrer-search/aggregate", async route => {
      attempts += 1;
      if (attempts === 1) { await route.abort("failed"); return; }
      await route.fallback();
    });
    await page.goto(`${origin}/referrer-home`);
    const entry = page.getByTestId("find-candidates-entry");
    await expect(entry).toBeVisible({ timeout: 25_000 });
    // Named, and not the descriptive sentence that used to stand in for a failed read.
    await expect(entry).toContainText(COUNT_UNAVAILABLE_COPY, { timeout: 20_000 });
    await expect(entry).not.toContainText("Opted-in people chose to be found");
    // Retrying is possible, and it recovers the real answer for this run.
    await entry.getByRole("button", { name: "Try again" }).click();
    await expect(entry).not.toContainText(COUNT_UNAVAILABLE_COPY, { timeout: 20_000 });
    await expect(entry).toContainText(/people want to work at your company|No opted-in candidates at your company yet/, { timeout: 20_000 });
    expect(attempts, "the retry asked the server again").toBeGreaterThan(1);
    await referrerContext.close();
  } finally {
    await pool.end();
    server.child.kill("SIGTERM");
  }
});
