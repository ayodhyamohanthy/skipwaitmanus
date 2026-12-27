// Composed HTTP/MySQL release proof. Identity, supply and capture are fixtures;
// the Express routes, crypto, evidence, report, store and migration are real.
// The last describe is the REACH-dashboard release proof in a real browser: the
// shipped bundle and server with collection on, the e2e MySQL database, dev and
// seeded sessions only. REACH_CAPTURE_DIR writes the admin report at 1280/390.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test, type BrowserContext, type Page, type Request } from "playwright/test";
import request from "supertest";
import { reachInviteArrivals, users } from "../drizzle/schema";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord, ReferrerCandidate } from "../server/companyDirectorySource";
import { registerReachRoutes, type ReachFailureCode } from "../server/reachRoutes";
import { createReachStore } from "../server/reachStore";
import { createDrizzleReachRetentionStore, createReachRetention } from "../server/reachRetention";
import { recordReachInviteArrivalSafely, type ReachInviteRecordFailureCode } from "../server/reachInviteStore";
import { createReachSigner } from "../server/reachTelemetry";
import { REACH_TELEMETRY_ENABLED, reachReportSchema, type ReachResolutionInput } from "../shared/reach";

const ROOT = "composed-reach-fixture-root";
const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const migration = readFileSync(new URL("../drizzle/deploy/0132_reach_telemetry.sql", import.meta.url), "utf8");
const person = { account: { id: 31, role: "user", canonicalPersonId: 41, email: "identity-canary@example.com" } };
const admin = { account: { id: 32, role: "admin", email: "admin@example.com" } };
const company: CompanyRecord = { id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Technology", location: "Global", functions: "[]", blurb: "", status: "listed", sortOrder: 1, updatedAt: new Date(NOW) };
const open: ReferrerCandidate = { userId: 50, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(NOW), paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false };

function harness(pool: Pool) {
  const db = drizzle(pool);
  const store = createReachStore(db);
  const state = { now: NOW, enabled: true, failSupply: false, identityReads: 0, storeReads: 0, directoryReads: 0 };
  const domains: CompanyDomainRecord[] = [{ companyId: 1, domain: "acme.com", isPrimary: true }, { companyId: 1, domain: "acme.io", isPrimary: false }];
  const candidates: ReferrerCandidate[] = [];
  const failures: Array<{ code: ReachFailureCode; route: string }> = [];
  const source: CompanyDirectorySource = {
    loadCompanies: async () => { state.directoryReads++; return [company]; },
    loadDomains: async () => domains,
    loadReferrerCandidates: async wanted => {
      if (state.failSupply) throw new Error("SELECT query-canary FROM private-canary");
      return candidates.filter(candidate => wanted.includes(candidate.workEmailDomain ?? ""));
    },
    loadAllocatedSlotCounts: async () => new Map(),
  };
  const app = express();
  app.use(express.json());
  registerReachRoutes(app, {
    enabled: () => state.enabled, signingRoot: () => ROOT, now: () => state.now,
    store: async () => { state.storeReads++; return store; }, directorySource: async () => source,
    operatorDomains: () => ["skipwait.me"], capture: (code, route) => { failures.push({ code, route }); },
    resolveIdentity: async req => {
      state.identityReads++;
      const actor = req.header("x-reach-fixture");
      if (actor === "admin") return admin;
      if (actor === "person") return person;
      if (actor === "alias") return { account: { ...person.account, id: 33 } };
      return undefined;
    },
  });
  const body = (target: ReachResolutionInput["company"] = { kind: "directory", slug: "acme" }): ReachResolutionInput => ({ version: 1, actionId: randomUUID(), actionAt: new Date(state.now).toISOString(), company: target, distinctAllowed: true });
  const post = (input = body(), actor = "") => request(app).post("/api/search/company-resolution").set("sec-fetch-site", "same-origin").set("x-reach-fixture", actor).send(input);
  const report = (weekStart?: string) => request(app).get("/api/admin/reach").set("x-reach-fixture", "admin").query(weekStart ? { weekStart } : {});
  const count = async (table: "reachResolutionReceipts" | "reachDailySearchers" | "reachCompanyDays") => {
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
    return Number(rows[0]?.n);
  };
  return { app, state, domains, candidates, failures, body, post, report, count, db };
}
type Harness = ReturnType<typeof harness>;

async function withDatabase(run: (h: Harness, pool: Pool) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Reach HTTP proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_reach_http_${randomUUID().replaceAll("-", "")}`;
  const connection = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await connection.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await pool.query(migration);
    await pool.query("CREATE TABLE unrelated_fixture (id INT PRIMARY KEY, marker VARCHAR(32)); INSERT INTO unrelated_fixture VALUES (1, 'preserved')");
    await run(harness(pool), pool);
    const [rows] = await pool.query<RowDataPacket[]>("SELECT id, marker FROM unrelated_fixture");
    expect(rows.map(row => ({ ...row }))).toEqual([{ id: 1, marker: "preserved" }]);
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      try { if (created) await connection.query(`DROP DATABASE \`${database}\``); }
      finally { await connection.end(); }
    }
  }
}

const accepted = (response: request.Response) => {
  expect(response.status).toBe(202);
  expect(response.body).toEqual({ ok: true });
  expect(response.headers["cache-control"]).toBe("private, no-store");
};

test.describe("reach composed HTTP and real MySQL", () => {
  test("one gesture replays once; real repeats and aliases count with one daily canonical searcher", async () => {
    await withDatabase(async (h, pool) => {
      h.candidates.push(open);
      const action = h.body();
      const responses = await Promise.all(Array.from({ length: 8 }, () => h.post(action, "person")));
      responses.forEach(accepted);
      expect(await h.count("reachResolutionReceipts")).toBe(1);
      accepted(await h.post(h.body(), "alias"));
      accepted(await h.post(h.body()));
      const response = await h.report();
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      const report = reachReportSchema.parse(response.body);
      expect(report).toMatchObject({ resolvedSearches: 3, reachableSearches: 3, reach: 1 });
      expect(report.dailySignedInSearchers.find(day => day.dayUtc === "2026-12-03")?.count).toBe(1);
      expect(await h.count("reachDailySearchers")).toBe(1);
      const [receipts] = await pool.query<RowDataPacket[]>("SELECT * FROM reachResolutionReceipts");
      const [searchers] = await pool.query<RowDataPacket[]>("SELECT * FROM reachDailySearchers");
      expect(JSON.stringify({ receipts, searchers, report })).not.toMatch(/identity-canary|canonicalPersonId|query-canary|app_session_id/);
      expect(h.failures).toEqual([]);
    });
  });

  test("discovered aliases coalesce to current directory ownership without changing historical reach", async () => {
    await withDatabase(async h => {
      h.domains.splice(0);
      const witness = createReachSigner(ROOT).witness("acme.io", new Date(h.state.now));
      expect(witness).toBeDefined();
      if (!witness) throw new Error("Fixture witness is missing");
      accepted(await h.post(h.body({ kind: "discovered", domain: "acme.io", witness })));
      h.domains.push({ companyId: 1, domain: "acme.io", isPrimary: true });
      accepted(await h.post(h.body()));
      const report = reachReportSchema.parse((await h.report()).body);
      expect(report).toMatchObject({ resolvedSearches: 2, noReferrerSearches: 2, reach: 0 });
      expect(report.topCompaniesWithoutReferrers).toEqual([{ companyKey: "directory:acme", companyName: "Acme", companySlug: "acme", domain: "acme.io", resolvedSearches: 2, noReferrerSearches: 2 }]);
      h.candidates.push({ ...open, workEmailDomain: "acme.io" });
      const joined = reachReportSchema.parse((await h.report()).body);
      expect(joined.topCompaniesWithoutReferrers).toEqual([]);
      expect(joined).toMatchObject({ resolvedSearches: 2, noReferrerSearches: 2, reach: 0 });
    });
  });

  test("UTC midnight and Monday separate daily counts and weekly history", async () => {
    await withDatabase(async h => {
      h.state.now = Date.parse("2026-12-06T23:59:59.000Z");
      accepted(await h.post(h.body(), "person"));
      h.state.now = Date.parse("2026-12-07T00:00:01.000Z");
      accepted(await h.post(h.body(), "person"));
      const current = reachReportSchema.parse((await h.report()).body);
      const previous = reachReportSchema.parse((await h.report("2026-11-30")).body);
      expect(current).toMatchObject({ weekStart: "2026-12-07", resolvedSearches: 1 });
      expect(current.dailySignedInSearchers).toEqual([{ dayUtc: "2026-12-07", count: 1 }]);
      expect(previous).toMatchObject({ weekStart: "2026-11-30", weekEndExclusive: "2026-12-07T00:00:00.000Z", resolvedSearches: 1 });
      expect(previous.dailySignedInSearchers.find(day => day.dayUtc === "2026-12-06")?.count).toBe(1);
      expect(await h.count("reachDailySearchers")).toBe(2);
    });
  });

  test("failed supply remains unknown with honest bounds and unavailable outreach", async () => {
    await withDatabase(async h => {
      h.candidates.push(open);
      accepted(await h.post());
      h.state.failSupply = true;
      accepted(await h.post());
      const report = reachReportSchema.parse((await h.report()).body);
      expect(report).toMatchObject({ resolvedSearches: 2, reachableSearches: 1, unknownSearches: 1, noReferrerSearches: 0, reach: null, reachLowerBound: 0.5, reachUpperBound: 1, outreachState: "unavailable", topCompaniesWithoutReferrers: [] });
      expect(h.failures).toEqual([{ code: "reach_evidence_unknown", route: "/api/search/company-resolution" }, { code: "reach_directory_unavailable", route: "/api/admin/reach" }]);
      expect(JSON.stringify({ report, failures: h.failures })).not.toMatch(/query-canary|private-canary|SELECT|identity-canary/);
    });
  });

  test("denial and switch-off never read storage; retention still purges and old retries stay expired", async () => {
    await withDatabase(async (h, pool) => {
      for (const actor of ["", "person"]) {
        const denied = await request(h.app).get("/api/admin/reach").set("x-reach-fixture", actor);
        expect(denied.status).toBe(actor ? 403 : 401);
        expect(denied.headers["cache-control"]).toBe("private, no-store");
      }
      expect(h.state.storeReads).toBe(0);
      const action = h.body();
      accepted(await h.post(action, "person"));
      const reads = { identity: h.state.identityReads, store: h.state.storeReads, directory: h.state.directoryReads };
      h.state.enabled = false;
      for (const response of [await h.post(), await h.report()]) {
        expect(response.status).toBe(404);
        expect(response.headers["cache-control"]).toBe("private, no-store");
      }
      expect({ identity: h.state.identityReads, store: h.state.storeReads, directory: h.state.directoryReads }).toEqual(reads);
      h.state.now += 9 * 86_400_000;
      const retained = createDrizzleReachRetentionStore(h.db);
      const result = await createReachRetention(async () => retained)({ nowMs: h.state.now, windowKey: "reach-fixture" });
      expect(result).toEqual({ processed: 2, failed: 0 });
      expect(await h.count("reachResolutionReceipts")).toBe(0);
      expect(await h.count("reachDailySearchers")).toBe(0);
      expect(await h.count("reachCompanyDays")).toBe(1);
      h.state.enabled = true;
      const expired = await h.post(action, "person");
      expect(expired.status).toBe(410);
      expect(expired.headers["cache-control"]).toBe("private, no-store");
      expect(await h.count("reachResolutionReceipts")).toBe(0);
      const [rows] = await pool.query<RowDataPacket[]>("SELECT resolvedSearches FROM reachCompanyDays");
      expect(Number(rows[0]?.resolvedSearches)).toBe(1);
    });
  });

  test("a failed transaction leaves no partial count and the same HTTP action recovers once", async () => {
    await withDatabase(async (h, pool) => {
      await pool.query("CREATE TRIGGER fail_reach BEFORE INSERT ON reachCompanyDays FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'query-canary'");
      const action = h.body();
      const failed = await h.post(action, "person");
      expect(failed.status).toBe(503);
      expect(failed.headers["cache-control"]).toBe("private, no-store");
      expect(failed.body).toEqual({ error: "We could not record this right now." });
      expect(h.failures).toEqual([{ code: "reach_store_write_failed", route: "/api/search/company-resolution" }]);
      for (const table of ["reachResolutionReceipts", "reachCompanyDays", "reachDailySearchers"] as const) expect(await h.count(table)).toBe(0);
      await pool.query("DROP TRIGGER fail_reach");
      accepted(await h.post(action, "person"));
      accepted(await h.post(action, "person"));
      expect(await h.count("reachResolutionReceipts")).toBe(1);
      expect(reachReportSchema.parse((await h.report()).body).resolvedSearches).toBe(1);
    });
  });
});

// --- REACH-dashboard release: real bundle, real server, real e2e MySQL ---------------------------------

const REPO = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.REACH_CAPTURE_DIR ? join(REPO, process.env.REACH_CAPTURE_DIR) : null;
const RESOLUTION = "/api/search/company-resolution";
const KEY = "directory:wipro";

function e2ePool(): Pool {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/skipwait") throw new Error("The reach browser proof reads only the local e2e database");
  return mysql.createPool({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: "skipwait", connectionLimit: 2, dateStrings: true });
}

type Tally = { resolved: number; none: number; searchers: number; receipts: number };
async function tally(pool: Pool): Promise<Tally> {
  const day = new Date().toISOString().slice(0, 10);
  const [[counts]] = await pool.query<RowDataPacket[]>("SELECT COALESCE(SUM(resolvedSearches),0) AS resolved, COALESCE(SUM(noReferrerSearches),0) AS none FROM reachCompanyDays WHERE dayUtc = ? AND companyKey = ?", [day, KEY]);
  const [[searchers]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM reachDailySearchers WHERE dayUtc = ? AND companyKey = ?", [day, KEY]);
  const [[receipts]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM reachResolutionReceipts WHERE companyKey = ?", [KEY]);
  return { resolved: Number(counts?.resolved), none: Number(counts?.none), searchers: Number(searchers?.n), receipts: Number(receipts?.n) };
}

/** A context whose device choice is already made, watched for page errors, 5xx and every reach POST. */
async function visitor(browser: import("playwright/test").Browser, baseURL: string, consent: "all" | "essential" | null, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ baseURL, viewport, serviceWorkers: "block" });
  // The app's own origin only: a new page's first about:blank and sandboxed frames have no storage.
  if (consent) await context.addInitScript(choice => { try { if (window.location.protocol.startsWith("http")) window.localStorage.setItem("skipwait:cookie-consent", choice); } catch { /* no storage here */ } }, consent);
  const posts: Request[] = [];
  const breakage: string[] = [];
  context.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === RESOLUTION) posts.push(request); });
  context.on("response", response => { if (response.status() >= 500) breakage.push(`${response.status()} ${response.url()}`); });
  context.on("page", page => page.on("pageerror", error => breakage.push(`page error: ${error.message}`)));
  return { context, posts, breakage };
}

async function typeCompany(page: Page, text: string) {
  await page.goto("/explore");
  const box = page.getByRole("combobox", { name: "Search companies" });
  await box.fill(text);
  await expect(page.getByRole("listbox", { name: "Company suggestions" }).getByRole("option", { name: "Wipro", exact: true })).toBeVisible();
  return box;
}

/** One explicit pick by mouse; resolves with the single admitted POST it caused. */
async function pickWipro(page: Page, via: "mouse" | "keyboard") {
  const box = await typeCompany(page, "wipro");
  const answered = page.waitForResponse(response => new URL(response.url()).pathname === RESOLUTION && response.request().method() === "POST");
  if (via === "mouse") await page.getByRole("option", { name: "Wipro", exact: true }).click();
  else { await box.press("ArrowDown"); await box.press("Enter"); }
  await page.waitForURL("**/explore/wipro");
  return answered;
}

async function devSeeker(context: BrowserContext, suffix: string) {
  const login = await context.request.post("/api/dev-auth/login", { data: { name: "Reach Seeker", email: `reach-seeker-${suffix}@example.com` } });
  expect(login.status()).toBe(200);
}

function seededSession(email: string): string {
  const seed = JSON.parse(readFileSync(join(REPO, "e2e/.auth/seed.json"), "utf8")) as { accounts: Record<string, string> };
  const cookie = seed.accounts[email];
  if (!cookie) throw new Error(`no seeded session for ${email}; run node scripts/e2e-server.mjs start`);
  return cookie;
}

test.describe("REACH-dashboard release in the browser (collection on)", () => {
  test("explicit picks count once per gesture, consent and roles are honoured, and the administrator sees the gap at 1280 and 390", async ({ browser, baseURL }) => {
    test.setTimeout(180_000); // six browser contexts and two quiet observation windows
    expect(REACH_TELEMETRY_ENABLED).toBe(true);
    const origin = baseURL ?? "http://127.0.0.1:3100";
    const pool = e2ePool();
    const opened: BrowserContext[] = [];
    const watched: Array<{ breakage: string[] }> = [];
    const open = async (consent: "all" | "essential" | null, viewport?: { width: number; height: number }) => {
      const v = await visitor(browser, origin, consent, viewport);
      opened.push(v.context); watched.push(v);
      return v;
    };
    try {
      const start = await tally(pool);

      // 1. Signed out, no choice yet: a mouse pick is counted anonymously, with no searcher code and no query text.
      const anon = await open(null);
      const anonPage = await anon.context.newPage();
      const anonAnswer = await pickWipro(anonPage, "mouse");
      expect(anonAnswer.status()).toBe(202);
      expect(anonAnswer.headers()["cache-control"]).toBe("private, no-store");
      expect(anon.posts).toHaveLength(1);
      const sent = anon.posts[0].postDataJSON() as Record<string, unknown>;
      expect(Object.keys(sent).sort()).toEqual(["actionAt", "actionId", "company", "distinctAllowed", "version"]);
      expect(sent).toMatchObject({ version: 1, company: { kind: "directory", slug: "wipro" }, distinctAllowed: false });
      expect(await tally(pool)).toEqual({ resolved: start.resolved + 1, none: start.none + 1, searchers: start.searchers, receipts: start.receipts + 1 });

      // 2. Typing alone and reading the company page send nothing.
      const typedOnly = await open("all");
      const typedPage = await typedOnly.context.newPage();
      await typeCompany(typedPage, "wipro");
      await typedPage.goto("/explore/wipro");
      await typedPage.waitForTimeout(1_500);
      expect(typedOnly.posts).toEqual([]);

      // 3. "Essential only": a real pick navigates but sends nothing.
      const essential = await open("essential");
      const essentialPage = await essential.context.newPage();
      await typeCompany(essentialPage, "wipro");
      await essentialPage.getByRole("option", { name: "Wipro", exact: true }).click();
      await essentialPage.waitForURL("**/explore/wipro");
      await essentialPage.waitForTimeout(1_500);
      expect(essential.posts).toEqual([]);
      expect(await tally(pool)).toEqual({ resolved: start.resolved + 1, none: start.none + 1, searchers: start.searchers, receipts: start.receipts + 1 });

      // 4. Signed in with "Accept all": a keyboard pick counts with one daily searcher; a second real pick counts
      //    again while the same person stays one searcher for the day.
      const seeker = await open("all");
      await devSeeker(seeker.context, `${Date.now().toString(36)}`);
      const seekerPage = await seeker.context.newPage();
      expect((await pickWipro(seekerPage, "keyboard")).status()).toBe(202);
      expect(seeker.posts[0].postDataJSON()).toMatchObject({ distinctAllowed: true });
      expect((await pickWipro(seekerPage, "mouse")).status()).toBe(202);
      expect(seeker.posts).toHaveLength(2);
      expect(new Set(seeker.posts.map(request => (request.postDataJSON() as { actionId: string }).actionId)).size).toBe(2);
      expect(await tally(pool)).toEqual({ resolved: start.resolved + 3, none: start.none + 3, searchers: start.searchers + 1, receipts: start.receipts + 3 });

      // 5. The report is the administrator's alone, private and never cached.
      expect((await anon.context.request.get("/api/admin/reach")).status()).toBe(401);
      const seekerReport = await seeker.context.request.get("/api/admin/reach");
      expect(seekerReport.status()).toBe(403);
      expect(seekerReport.headers()["cache-control"]).toBe("private, no-store");

      // 6. An administrator's own pick is answered neutrally and counts nothing.
      const admin = await open("all");
      await admin.context.addCookies([{ name: "app_session_id", value: seededSession("qa.admin@example.com"), url: origin }]);
      const adminPage = await admin.context.newPage();
      expect((await pickWipro(adminPage, "mouse")).status()).toBe(202);
      expect(await tally(pool)).toEqual({ resolved: start.resolved + 3, none: start.none + 3, searchers: start.searchers + 1, receipts: start.receipts + 3 });

      const report = reachReportSchema.parse(await (await admin.context.request.get("/api/admin/reach")).json());
      expect(report.resolvedSearches).toBeGreaterThanOrEqual(3);
      expect(report.outreachState).toBe("ok");
      expect(report.topCompaniesWithoutReferrers.map(row => row.companyKey)).toContain(KEY);
      expect(report.invitationArrivals).toBeDefined();
      expect(JSON.stringify(report)).not.toMatch(/reach-seeker-|@example\.com|searcherHash/);

      // 7. The founder's view on /admin/flow-health: the panel, its formula and the outreach gap, at 1280 and 390.
      for (const width of [1280, 390] as const) {
        const view = width === 1280 ? admin : await open("all", { width: 390, height: 844 });
        if (width === 390) await view.context.addCookies([{ name: "app_session_id", value: seededSession("qa.admin@example.com"), url: origin }]);
        const page = width === 1280 ? adminPage : await view.context.newPage();
        await page.goto("/admin/flow-health");
        const panel = page.locator("section[aria-labelledby='search-reach-heading']");
        await expect(panel.getByRole("heading", { name: "Search reach" })).toBeVisible();
        await expect(panel.getByText("Recorded company resolutions")).toBeVisible();
        await expect(panel.getByText("Weekly invitation arrivals")).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        // The app focuses its skip link after navigation for screen readers; captures show the page without it.
        const skip = page.locator("#sw-skip-link");
        await skip.blur();
        await expect(skip).not.toBeFocused();
        if (CAPTURE_DIR) { mkdirSync(CAPTURE_DIR, { recursive: true }); await page.screenshot({ path: join(CAPTURE_DIR, `release-${width}-page.png`), fullPage: true }); }
        if (width === 1280) {
          // Desktop lists the daily counts and the outreach gap inline.
          await expect(panel.getByText("Companies currently without a referrer")).toBeVisible();
          await expect(panel.getByRole("link", { name: "Wipro", exact: true })).toBeVisible();
          continue;
        }
        // The phone keeps the summary on screen and opens the same details in a sheet.
        await panel.getByRole("button", { name: "View daily counts and outreach" }).click();
        const sheet = page.getByRole("dialog", { name: "Search reach details" });
        await expect(sheet.getByText("Companies currently without a referrer")).toBeVisible();
        await expect(sheet.getByRole("link", { name: "Wipro", exact: true })).toBeVisible();
        if (CAPTURE_DIR) await page.screenshot({ path: join(CAPTURE_DIR, `release-${width}-details.png`) });
        await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
      }
      for (const { breakage } of watched) expect(breakage).toEqual([]);
    } finally {
      for (const context of opened) await context.close();
      await pool.end();
    }
  });
});

test.describe("REACH-dashboard release: invitation arrivals on real MySQL (collection on)", () => {
  test("an arrival records inside a real savepoint, a failed one leaves the outer transaction intact, and replay adds nothing", async () => {
    expect(REACH_TELEMETRY_ENABLED).toBe(true);
    const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/skipwait") throw new Error("The arrival proof writes only to the local e2e database");
    const pool = mysql.createPool({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: "skipwait", connectionLimit: 2 });
    const db = drizzle(pool);
    const openId = `reach-arrival-${randomUUID()}`;
    const captured: ReachInviteRecordFailureCode[] = [];
    const capture = (code: ReachInviteRecordFailureCode) => { captured.push(code); };
    const rollback = new Error("roll back the arrival proof");
    let personId = 0;
    try {
      await db.transaction(async tx => {
        const inserted = await tx.insert(users).values({ openId, name: "Arrival Proof", email: `${openId}@example.com`, loginMethod: "test", sessionsValidAfter: new Date() });
        const userId = Number(inserted[0].insertId);
        // A joiner the database cannot find fails inside its own savepoint: skipped, reported, nothing else undone.
        await expect(recordReachInviteArrivalSafely(tx, { joinerUserId: 2_147_000_000, channel: "company_coverage_invite", now: new Date() }, { capture })).resolves.toBe("skipped");
        expect(captured).toEqual(["reach_invite_person_unavailable"]);
        expect(await tx.select({ id: users.id }).from(users).where(eq(users.openId, openId))).toEqual([{ id: userId }]);
        // The shipped switch, the real canonical-person resolver and the real 0164 table.
        await expect(recordReachInviteArrivalSafely(tx, { joinerUserId: userId, channel: "company_coverage_invite", now: new Date() }, { capture })).resolves.toBe("recorded");
        const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId));
        personId = Number(account?.canonicalPersonId);
        expect(personId).toBeGreaterThan(0);
        const rows = await tx.select().from(reachInviteArrivals).where(eq(reachInviteArrivals.canonicalPersonId, personId));
        expect(rows.map(row => row.channel)).toEqual(["company_coverage_invite"]);
        await expect(recordReachInviteArrivalSafely(tx, { joinerUserId: userId, channel: "personal_referral_invite", now: new Date() }, { capture })).resolves.toBe("replayed");
        expect(await tx.select().from(reachInviteArrivals).where(eq(reachInviteArrivals.canonicalPersonId, personId))).toHaveLength(1);
        expect(captured).toHaveLength(1);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    try {
      // The proof leaves the shared e2e database as it found it.
      expect(await db.select({ id: users.id }).from(users).where(eq(users.openId, openId))).toEqual([]);
      expect(await db.select().from(reachInviteArrivals).where(eq(reachInviteArrivals.canonicalPersonId, personId))).toEqual([]);
    } finally {
      await pool.end();
    }
  });
});
