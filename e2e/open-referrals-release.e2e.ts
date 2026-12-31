// OPEN-release (D-425, D-471, D-480, D-497, OPEN-release): the released Open to referrals journey on
// the real server, real client bundle and real MySQL, at 1280 and 390. A new seeker opts in from
// Settings, sees the ceiling preview and turns it on; three opted-in seekers meet the k=3 floor; a
// verified referrer sees only anonymous cards at their own company and sends one role-tied interest;
// the seeker finds it under Interested in you, sees the real quote, accepts with their own resume and
// note, and the normal request is created; the administrator reads the aggregate-only metrics panel.
// Fictional accounts and a fictional company are created per run; only this run's suffix-scoped rows
// are queried. No real person, employer, payment or email provider is reached.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import type { BrowserContext, Page } from "playwright/test";
import { expect, test } from "./fixtures";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.OPEN_REFERRAL_CAPTURE_DIR ? join(ROOT, process.env.OPEN_REFERRAL_CAPTURE_DIR) : null;
const WIDTHS = [{ label: "1280", width: 1280, height: 900 }, { label: "390", width: 390, height: 844 }] as const;
const DAY_MS = 86_400_000;
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
// A person row linked after dev-auth sign-in must not carry a revocation epoch later than the
// freshly issued JWT's iat: the TIMESTAMP default is CURRENT_TIMESTAMP, so a login that completes
// near a second boundary can be linked by a row stamped in the next second and verifySession
// (account.sessionsValidAfter > JWT iat) would treat the valid session as revoked. Seed the
// linkable person well before any session, as the other e2e suites do.
const SEEDED_SESSION_EPOCH = "2000-01-01 00:00:00";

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
    CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder", CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
  });
  const child = spawn(process.execPath, ["dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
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
    throw new Error(`The OPEN release server did not start on ${origin}: ${log.slice(-1200)}`);
  }
  return { origin, child, output: () => log };
}

function localPool(): Pool {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/skipwait") {
    throw new Error("The OPEN release journey writes only to the local e2e database");
  }
  return mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: "skipwait", connectionLimit: 4,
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

type CompanySeed = { companyId: number; slug: string; name: string; domain: string; roleId: number; secondRoleId: number };

async function seedCompany(pool: Pool, suffix: string, key: string): Promise<CompanySeed> {
  const slug = `open-rel-${suffix}${key}`;
  const name = `Cedar Open ${suffix}${key}`;
  const domain = `open-rel-${suffix}${key}.example`;
  const now = new Date();
  const companyId = await insert(pool,
    "INSERT INTO companies (slug, name, initials, industry, location, functions, blurb, status) VALUES (?, ?, 'CO', 'Software', 'Remote', ?, 'Fictional company for the OPEN release journey.', 'listed')",
    [slug, name, JSON.stringify(["Engineering"])]);
  await pool.execute("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (?, ?, 1)", [companyId, domain]);
  const sourceId = await insert(pool,
    "INSERT INTO companyJobSources (companyId, provider, boardToken, evidenceUrl, status, verifiedAt, lastFetchedAt) VALUES (?, 'greenhouse', ?, ?, 'verified', ?, ?)",
    [companyId, `open-rel-${suffix}${key}`, "https://example.test/open-release", now, now]);
  const roleId = await insert(pool,
    "INSERT INTO catalogJobs (companyId, sourceId, externalId, title, locations, workMode, jobFunction, level, applyUrl, snippet) VALUES (?, ?, ?, 'Platform Engineer', '[]', 'remote', 'Engineering', 4, 'https://example.test/open-release/platform', '')",
    [companyId, sourceId, `platform-${suffix}${key}`]);
  const secondRoleId = await insert(pool,
    "INSERT INTO catalogJobs (companyId, sourceId, externalId, title, locations, workMode, jobFunction, level, applyUrl, snippet) VALUES (?, ?, ?, 'Data Engineer', '[]', 'remote', 'Engineering', 4, 'https://example.test/open-release/data', '')",
    [companyId, sourceId, `data-${suffix}${key}`]);
  return { companyId, slug, name, domain, roleId, secondRoleId };
}

async function capture(page: Page, name: string): Promise<void> {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), fullPage: true, animations: "disabled" });
}

const overflowOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * One failure line per violation, then a block per node: target, html, axe's failure summary, the checks'
 * measured data and the related nodes. A selector alone cannot say whether a target was too small or
 * something was covering it, and that ambiguity cost a night. Keep this shape identical in all six copies.
 */
async function a11yViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const checks = (node: { any?: unknown[]; all?: unknown[]; none?: unknown[] }) =>
    [...(node.any ?? []), ...(node.all ?? []), ...(node.none ?? [])] as Array<{ id?: string; data?: unknown; relatedNodes?: Array<{ target?: unknown[] }> }>;
  return result.violations.map(violation => [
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

/** CONSENT-shell-mount: the cookie notice is mounted once above every route, so a first visit opens it. Answer it as a
 *  visitor does before reading the page: until a choice is made its pinned phone sheet sits over the page's foot, and
 *  axe rightly reports those controls as overlapping targets. The notice and its choices are CookieConsent's tests. */
async function answerCookieNotice(page: Page): Promise<void> {
  const notice = page.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });
  await expect(notice).toBeVisible();
  const essential = notice.getByRole("button", { name: "Essential only", exact: true });
  if (await essential.count()) await essential.click();
  else await notice.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(notice).toHaveCount(0);
}

async function grantViaApi(context: BrowserContext, origin: string, source: "settings" | "after_request", companySlug: string, roleId: number): Promise<void> {
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  const result = await page.evaluate(async ({ source, companySlug, roleId }) => {
    const body = {
      consent: true, policyVersion: "open-referrals-v1", source, idempotencyKey: crypto.randomUUID(),
      profile: { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" } },
      targets: [{ companySlug, roleIds: [roleId] }],
    };
    const preview = await fetch("/api/open-referrals/seeker/preview", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const previewBody = await preview.json();
    const consent = await fetch("/api/open-referrals/seeker/consent", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return { previewStatus: preview.status, previewBody, consentStatus: consent.status, consentBody: await consent.json() };
  }, { source, companySlug, roleId });
  expect(result.previewStatus, JSON.stringify(result.previewBody)).toBe(200);
  expect(result.consentStatus, JSON.stringify(result.consentBody)).toBe(200);
  expect(result.consentBody).toMatchObject({ consent: true });
  await page.close();
}

test("OPEN-release: real-server seeker opt-in, anonymous referrer card, interest, accept and admin metrics at 1280 and 390", async ({ newContext }) => {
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

      // 1. Seeker Ada opts in through the real Settings Privacy section, previewing the ceiling first.
      const adaContext = await newContext();
      const adaLogin = await adaContext.request.post(`${origin}/api/dev-auth/login`, { data: { name: "Ada Open", email: `ada.${suffix}.${key}@example.com` } });
      expect(adaLogin.ok()).toBeTruthy();
      const adaBody = (await adaLogin.json()) as { account?: { id?: number } };
      const adaUserId = Number(adaBody.account?.id);
      const adaPersonId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
      await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [adaPersonId, adaUserId]);
      const ada = { userId: adaUserId, personId: adaPersonId, email: `ada.${suffix}.${key}@example.com` };
      // One unattached résumé for the later accept (the inbox lists only the seeker's own unattached files).
      await insert(pool, "INSERT INTO referralAttachments (ownerId, fileName, fileKey, mimeType, fileSize) VALUES (?, 'Ada_Resume.pdf', ?, 'application/pdf', 2048)",
        [ada.userId, `e2e/open-release/${suffix}-${key}/ada.pdf`]);

      const page = await adaContext.newPage();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`${origin}/settings?section=privacy`);
      await expect(page.getByRole("heading", { name: "Open to referrals" })).toBeVisible({ timeout: 20_000 });
      await answerCookieNotice(page);
      await expect(page.locator("#open-referrals-company-picker")).toBeVisible({ timeout: 20_000 });
      await page.selectOption("#open-referrals-function", "Engineering");
      await page.selectOption("#open-referrals-level", "mid");
      await page.selectOption("#open-referrals-company-picker", { label: company.name });
      await page.getByRole("button", { name: "Add company" }).click();
      const roleCheckbox = page.getByRole("checkbox", { name: "Platform Engineer" });
      await expect(roleCheckbox).toBeVisible({ timeout: 15_000 });
      await roleCheckbox.check();
      results.push({ state: "seeker-optin", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-optin-${viewport.label}`);

      await page.getByRole("button", { name: "Preview what a referrer can see" }).click();
      await expect(page.getByRole("heading", { name: `The most a verified employee at ${company.name} can see` })).toBeVisible({ timeout: 15_000 });
      results.push({ state: "seeker-preview", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-preview-${viewport.label}`);

      const consentBox = page.getByRole("checkbox", { name: /Show my anonymous card to verified employees/ });
      await expect(consentBox).toBeEnabled();
      await consentBox.check();
      await page.getByRole("button", { name: "Turn on Open to referrals" }).click();
      await expect(page.getByText("You're on for Open to referrals.")).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => Number((await pool.execute<RowDataPacket[]>(
        "SELECT COUNT(*) AS count FROM openReferralConsents WHERE canonicalPersonId = ? AND consent = 1", [ada.personId],
      ))[0][0]?.count ?? 0)).toBe(1);
      results.push({ state: "seeker-on", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-on-${viewport.label}`);

      // 2. Two more opted-in seekers meet the k=3 floor (one through the after-request source).
      for (const [name, source] of [["Grace Open", "after_request"], ["Linus Open", "settings"]] as const) {
        const context = await newContext();
        const signIn = await context.request.post(`${origin}/api/dev-auth/login`, { data: { name, email: `${name.split(" ")[0]!.toLowerCase()}.${suffix}.${key}@example.com` } });
        expect(signIn.ok()).toBeTruthy();
        const body = (await signIn.json()) as { account?: { id?: number } };
        const userId = Number(body.account?.id);
        const personId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
        await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [personId, userId]);
        await grantViaApi(context, origin, source, company.slug, company.roleId);
        await context.close();
      }

      // 3. A verified referrer at the company sees three anonymous cards and sends one role-tied interest.
      const referrerContext = await newContext();
      const referrerEmail = `rita.${suffix}.${key}@${company.domain}`;
      const referrerLogin = await referrerContext.request.post(`${origin}/api/dev-auth/login`, { data: { name: "Rita Referrer", email: referrerEmail } });
      expect(referrerLogin.ok()).toBeTruthy();
      const referrerBody = (await referrerLogin.json()) as { account?: { id?: number } };
      const referrerUserId = Number(referrerBody.account?.id);
      const referrerPersonId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
      await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [referrerPersonId, referrerUserId]);
      await pool.execute(
        "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded, referralCapacity, paused) VALUES (?, 'referrer', ?, ?, ?, 1, 3, 0)",
        [referrerUserId, company.name, company.domain, new Date()],
      );
      stepUp(await sessionCookie(referrerContext), referrerEmail);

      const referrerPage = await referrerContext.newPage();
      await referrerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await referrerPage.goto(`${origin}/referrer-home`);
      await expect(referrerPage.getByRole("heading", { name: `People open to referrals at ${company.name}` })).toBeVisible({ timeout: 25_000 });
      await answerCookieNotice(referrerPage);
      await expect(referrerPage.getByRole("button", { name: "Interested" })).toHaveCount(3, { timeout: 20_000 });
      results.push({ state: "referrer-cards", width: viewport.width, overflow: await overflowOf(referrerPage), a11y: await a11yViolations(referrerPage) });
      await capture(referrerPage, `referrer-cards-${viewport.label}`);

      await referrerPage.getByRole("button", { name: "Interested" }).first().click();
      const interestForm = referrerPage.getByTestId("open-candidate-interest");
      await expect(interestForm.getByRole("heading", { name: `Show interest at ${company.name}` })).toBeVisible();
      await interestForm.getByRole("radio", { name: "Platform Engineer" }).check();
      results.push({ state: "referrer-interest", width: viewport.width, overflow: await overflowOf(referrerPage), a11y: await a11yViolations(referrerPage) });
      await capture(referrerPage, `referrer-interest-${viewport.label}`);
      await interestForm.getByRole("button", { name: "Send interest" }).click();
      await expect(referrerPage.getByText("Interest sent", { exact: true }).first()).toBeVisible({ timeout: 15_000 });

      let interestRow: RowDataPacket | undefined;
      await expect.poll(async () => {
        const [rows] = await pool.execute<RowDataPacket[]>(
          "SELECT i.id, i.publicRef, i.seekerPersonId, i.state, i.expiresAt, o.id AS outboxId, o.deliveredAt FROM openReferralInterests i JOIN openReferralOutbox o ON o.interestId = i.id AND o.eventName = 'interest_created' WHERE i.referrerPersonId = ? AND i.companyId = ? ORDER BY i.id DESC LIMIT 1",
          [referrerPersonId, company.companyId],
        );
        interestRow = rows[0];
        return rows.length;
      }).toBe(1);
      expect(interestRow, "the first card is the first opted-in seeker (Ada)").toBeTruthy();
      expect(Number(interestRow!.seekerPersonId), "the interest targets the first anonymous card").toBe(ada.personId);
      expect(interestRow!.state).toBe("open");
      expect(interestRow!.deliveredAt).toBeNull();

      // 4. Ada finds the interest under Interested in you, sees the quote, and accepts with her résumé and note.
      await page.goto(`${origin}/requests`);
      await expect(page.getByRole("tab", { name: /Interested in you/ })).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
      await expect(page.getByText(company.name)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Platform Engineer")).toBeVisible();
      await expect(page.getByRole("button", { name: "Accept & prepare request" })).toBeVisible();
      results.push({ state: "seeker-inbox", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-inbox-${viewport.label}`);

      await page.getByRole("button", { name: "Accept & prepare request" }).click();
      await expect(page.getByLabel("Why you’re a fit")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/This request uses|No referral charge is shown/)).toBeVisible({ timeout: 15_000 });
      results.push({ state: "seeker-accept", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-accept-${viewport.label}`);
      await page.getByLabel("Why you’re a fit").fill("I ship platform tooling and this role matches my recent work.");
      await page.getByRole("button", { name: "Accept & send request" }).click();
      await page.waitForURL(/\/conversation\/\d+/, { timeout: 25_000 });

      await expect.poll(async () => {
        const [rows] = await pool.execute<RowDataPacket[]>(
          "SELECT i.state, i.referralRequestId, i.closedReason FROM openReferralInterests i WHERE i.id = ?", [interestRow!.id],
        );
        return rows[0] ?? null;
      }).toMatchObject({ state: "accepted", closedReason: null });
      const [accepted] = await pool.execute<RowDataPacket[]>("SELECT referralRequestId FROM openReferralInterests WHERE id = ?", [interestRow!.id]);
      expect(Number(accepted[0]?.referralRequestId ?? 0)).toBeGreaterThan(0);

      await page.goto(`${origin}/requests`);
      await expect(page.getByRole("tablist")).toBeVisible({ timeout: 20_000 });
      await page.getByRole("tab", { name: /^Pending/ }).click();
      const panel = page.getByRole("tabpanel");
      await expect(panel.getByText("Platform Engineer")).toBeVisible({ timeout: 15_000 });
      await expect(panel.getByText(company.name)).toBeVisible();
      results.push({ state: "seeker-pending", width: viewport.width, overflow: await overflowOf(page), a11y: await a11yViolations(page) });
      await capture(page, `seeker-pending-${viewport.label}`);
      await page.close();

      // 5. The administrator reads the aggregate-only panel for a 14-day period that includes today.
      const adminContext = await newContext();
      const adminLogin = await adminContext.request.post(`${origin}/api/dev-auth/login`, { data: { name: "Ari Admin", email: `admin.${suffix}.${key}@example.com` } });
      expect(adminLogin.ok()).toBeTruthy();
      const adminBody = (await adminLogin.json()) as { account?: { id?: number } };
      const adminId = Number(adminBody.account?.id);
      await pool.execute("UPDATE users SET role = 'admin' WHERE id = ?", [adminId]);
      const start = new Date(Date.now() - 13 * DAY_MS).toISOString().slice(0, 10);
      const adminPage = await adminContext.newPage();
      await adminPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await adminPage.goto(`${origin}/admin/open-referrals?start=${start}&companies=${company.companyId}`);
      await expect(adminPage.getByRole("heading", { name: "Judge Open to referrals from honest numbers." })).toBeVisible({ timeout: 20_000 });
      await answerCookieNotice(adminPage);
      await expect(adminPage.getByRole("heading", { name: "Supplied snapshot" })).toBeVisible({ timeout: 25_000 });
      await expect(adminPage.getByText(company.name).first()).toBeVisible({ timeout: 15_000 });
      // No personal data anywhere on the aggregate panel or in its report payload.
      const adminText = await adminPage.locator("body").innerText();
      expect(adminText).not.toContain(ada.email);
      expect(adminText).not.toContain(referrerEmail);
      expect(adminText).not.toContain(`Ada Open`);
      results.push({ state: "admin-metrics", width: viewport.width, overflow: await overflowOf(adminPage), a11y: await a11yViolations(adminPage) });
      await capture(adminPage, `admin-metrics-${viewport.label}`);
      await adminPage.close();
      await adaContext.close();
      await referrerContext.close();
      await adminContext.close();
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
