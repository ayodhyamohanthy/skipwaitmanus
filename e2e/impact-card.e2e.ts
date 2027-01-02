// SHARE-impact-card-release (D-106, D-426; docs/plans/SHARE-impact-card-release.md §4.2): the referrer impact card
// on the real server, loader and MySQL, with deterministic fictional identities that exist only in the local e2e
// database. Ordinary CI runs with both switches off, which is also the rollback state: an eligible referrer with three
// answered requests still gets a private 404 and the referrer home never asks for the card. The local release proof
// builds and runs with both switches on:
//   VITE_SHARE_IMPACT_CARD=true pnpm build
//   SHARE_IMPACT_CARD_ENABLED=true VITE_SHARE_IMPACT_CARD=true pnpm e2e e2e/impact-card.e2e.ts
// (IMPACT_CARD_CAPTURE_DIR=<folder> also saves 1280/390/320 captures.) No provider or email transport is reached; only
// rows this run created are deleted, children first.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import type { APIRequestContext, BrowserContext, Locator, Page } from "playwright/test";
import { IMPACT_CARD_COPY, impactCardLinkedIn, impactCardText, type ImpactCardInput } from "../shared/shareImpactCard";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { expect, test } from "./fixtures";
import { settleConsent } from "./consent";

const SERVER_ON = process.env.SHARE_IMPACT_CARD_ENABLED === "true";
const WEB_ON = process.env.VITE_SHARE_IMPACT_CARD === "true";
if (SERVER_ON !== WEB_ON) throw new Error("Run the impact-card proof with both switches on (release proof) or both off (CI, rollback)");
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.IMPACT_CARD_CAPTURE_DIR ? join(ROOT, process.env.IMPACT_CARD_CAPTURE_DIR) : null;
const CARD = "/api/referrer/impact-card";
const WIDTHS = [1280, 390, 320] as const;

function localPool(): Pool {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/skipwait") throw new Error("The impact-card proof writes only to the local e2e database");
  return mysql.createPool({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: "skipwait", connectionLimit: 4 });
}

type Fixture = {
  readonly suffix: string;
  readonly domain: string;
  readonly companyName: string;
  readonly slug: string;
  readonly alias: string;
  readonly referrer: { readonly id: number; readonly email: string; readonly cookie: string };
  readonly canaries: readonly string[];
  companyId: number;
  linkId: number;
  sandboxSeekerId: number;
  createdSandboxSeeker: boolean;
  readonly seekerIds: number[];
  readonly jobIds: number[];
  readonly requestIds: number[];
  readonly accountIds: number[];
};

async function insert(pool: Pool, sql: string, values: readonly unknown[]): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(sql, values as unknown[]);
  return result.insertId;
}

async function devAccount(request: APIRequestContext, name: string, email: string): Promise<number> {
  const response = await request.post("/api/dev-auth/login", { data: { name, email } });
  expect(response.ok(), `dev sign-in answered ${response.status()}`).toBeTruthy();
  const body = (await response.json()) as { account?: { id?: unknown } };
  expect(typeof body.account?.id).toBe("number");
  return body.account?.id as number;
}

async function sessionCookie(context: BrowserContext): Promise<string> {
  const cookie = (await context.cookies()).find(item => item.name === "app_session_id");
  if (!cookie) throw new Error("the dev sign-in set no session cookie");
  return cookie.value;
}

/** The real D-057 step-up, in a child process that holds the e2e server's own session secret. */
function stepUp(cookie: string, email: string): void {
  const result = spawnSync("pnpm", ["exec", "tsx", "e2e/impactCardStepUp.ts"], {
    cwd: ROOT,
    input: JSON.stringify({ cookie, email }),
    encoding: "utf8",
    timeout: 90_000,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait",
      JWT_SECRET: process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else",
      VITE_APP_ID: "skipwait",
    },
  });
  expect(result.status, `step-up helper: ${result.stderr.trim().slice(0, 300)}`).toBe(0);
  expect(JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}")).toMatchObject({ deliveredTo: email });
}

/** A listed fictional company, its verified referrer with an active screen-name link, and no answered requests yet. */
async function seedReferrer(pool: Pool, context: BrowserContext): Promise<Fixture> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const domain = `cedar-${suffix}.example`;
  const email = `quiet.falcon.${suffix}@${domain}`;
  const id = await devAccount(context.request, "Quiet Falcon", email);
  const cookie = await sessionCookie(context);
  const fixture: Fixture = {
    suffix, domain, companyName: `Cedar Proof ${suffix}`, slug: `cedar-proof-${suffix}`, alias: `QuietFalcon${suffix.slice(0, 8)}`,
    referrer: { id, email, cookie },
    canaries: [`Canary Seeker ${suffix}`, `canary.seeker.${suffix}`, `Canary Role ${suffix}`, `Canary pitch ${suffix}`, "seeker-canary.example"],
    companyId: 0, linkId: 0, sandboxSeekerId: 0, createdSandboxSeeker: false, seekerIds: [], jobIds: [], requestIds: [], accountIds: [id],
  };
  await pool.execute(
    "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded) VALUES (?, 'referrer', ?, ?, ?, 1)",
    [id, domain, domain, new Date()],
  );
  fixture.companyId = await insert(pool,
    "INSERT INTO companies (name, slug, initials, industry, location, functions, blurb, status) VALUES (?, ?, 'CP', 'Technology', 'Remote', ?, 'Fictional impact-card proof employer.', 'listed')",
    [fixture.companyName, fixture.slug, JSON.stringify(["Engineering"])]);
  await pool.execute("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (?, ?, 1)", [fixture.companyId, domain]);
  fixture.linkId = await insert(pool, "INSERT INTO referrerFastTrackLinks (referrerId, companyDomain, linkCode, vanityAlias, isActive) VALUES (?, ?, ?, ?, 1)", [id, domain, `impact${suffix}`, fixture.alias]);
  const [sandbox] = await pool.execute<RowDataPacket[]>("SELECT id FROM users WHERE email = ? ORDER BY id LIMIT 1", [SANDBOX_SEEKER_EMAIL]);
  if (sandbox[0]) fixture.sandboxSeekerId = Number(sandbox[0].id);
  else {
    fixture.sandboxSeekerId = await insert(pool, "INSERT INTO users (openId, name, email, loginMethod) VALUES (?, 'Sandbox seeker', ?, 'dev')", [`impact_sandbox_${suffix}`, SANDBOX_SEEKER_EMAIL]);
    fixture.createdSandboxSeeker = true;
  }
  stepUp(cookie, email);
  return fixture;
}

type Answer = { readonly visibleHoursBefore: number; readonly decidedHoursAgo: number; readonly action: "approve" | "pass"; readonly sandbox?: boolean };

/** One fictional request at the fixture's company, answered by the referrer; returns its id. */
async function answeredRequest(pool: Pool, fixture: Fixture, answer: Answer): Promise<number> {
  const n = fixture.requestIds.length + 1;
  const now = Date.now();
  const decidedAt = new Date(now - answer.decidedHoursAgo * 3_600_000);
  const visibleAt = new Date(decidedAt.getTime() - answer.visibleHoursBefore * 3_600_000);
  let seekerId = fixture.sandboxSeekerId;
  if (!answer.sandbox) {
    seekerId = await insert(pool, "INSERT INTO users (openId, name, email, loginMethod) VALUES (?, ?, ?, 'dev')",
      [`impact_seeker_${fixture.suffix}_${n}`, `Canary Seeker ${fixture.suffix} ${n}`, `canary.seeker.${fixture.suffix}.${n}@seeker-canary.example`]);
    fixture.seekerIds.push(seekerId);
  }
  const jobId = await insert(pool,
    "INSERT INTO jobs (company, title, description, employmentType, location, seniority, workMode) VALUES (?, ?, ?, 'Full-time', 'Remote', 'Mid', 'Remote')",
    [fixture.domain, `Canary Role ${fixture.suffix} ${n}`, `Canary description ${fixture.suffix} ${n}`]);
  fixture.jobIds.push(jobId);
  const status = answer.action === "approve" ? "approved" : "declined";
  const requestId = await insert(pool,
    "INSERT INTO referralRequests (jobId, jobSeekerId, personalPitch, referrerId, status, revision, coverageVisibleAt, createdAt) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
    [jobId, seekerId, `Canary pitch ${fixture.suffix} ${n}`, fixture.referrer.id, status, visibleAt, visibleAt]);
  fixture.requestIds.push(requestId);
  await event(pool, fixture, requestId, { action: answer.action, fromStatus: "pending", resultingStatus: status, revision: 1, at: decidedAt });
  return requestId;
}

async function event(pool: Pool, fixture: Fixture, requestId: number, input: { action: string; fromStatus: string; resultingStatus: string; revision: number; at: Date }): Promise<void> {
  await pool.execute(
    "INSERT INTO referralTransitionEvents (referralRequestId, actorUserId, action, fromStatus, resultingStatus, resultingRevision, operationKey, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [requestId, fixture.referrer.id, input.action, input.fromStatus, input.resultingStatus, input.revision, `impact-proof-${fixture.suffix}-${requestId}-${input.revision}`, input.at],
  );
}

/** Two genuine answered requests plus a repeat event and a sandbox request (none may satisfy the floor), then the third. */
async function answerThree(pool: Pool, fixture: Fixture, read?: () => Promise<void>): Promise<void> {
  const first = await answeredRequest(pool, fixture, { visibleHoursBefore: 10, decidedHoursAgo: 2, action: "approve" });
  await answeredRequest(pool, fixture, { visibleHoursBefore: 20, decidedHoursAgo: 3, action: "pass" });
  // A fourth event on the first request: still two distinct answered requests.
  await event(pool, fixture, first, { action: "review", fromStatus: "approved", resultingStatus: "approved", revision: 2, at: new Date(Date.now() - 3_600_000) });
  await answeredRequest(pool, fixture, { visibleHoursBefore: 5, decidedHoursAgo: 1, action: "approve", sandbox: true });
  await read?.();
  await answeredRequest(pool, fixture, { visibleHoursBefore: 30, decidedHoursAgo: 4, action: "approve" });
  // The seeker's "I got the referral" milestone on the first request, this month.
  await pool.execute("UPDATE referralRequests SET status = 'intro_made', revision = 3 WHERE id = ?", [first]);
  await event(pool, fixture, first, { action: "progress", fromStatus: "approved", resultingStatus: "intro_made", revision: 3, at: new Date() });
}

async function cleanup(pool: Pool, fixture: Fixture | null): Promise<void> {
  if (!fixture) return;
  const ids = (values: readonly number[]) => (values.length ? values : [0]);
  const marks = (values: readonly number[]) => ids(values).map(() => "?").join(", ");
  await pool.execute(`DELETE FROM referralTransitionEvents WHERE referralRequestId IN (${marks(fixture.requestIds)})`, ids(fixture.requestIds));
  await pool.execute(`DELETE FROM referralRequests WHERE id IN (${marks(fixture.requestIds)})`, ids(fixture.requestIds));
  await pool.execute(`DELETE FROM jobs WHERE id IN (${marks(fixture.jobIds)})`, ids(fixture.jobIds));
  await pool.execute("DELETE FROM referrerFastTrackLinks WHERE id = ?", [fixture.linkId]);
  await pool.execute("DELETE FROM companyDomains WHERE companyId = ?", [fixture.companyId]);
  await pool.execute("DELETE FROM companies WHERE id = ?", [fixture.companyId]);
  await pool.execute(`DELETE FROM operationalActivityLogs WHERE actorUserId IN (${marks(fixture.accountIds)})`, ids(fixture.accountIds));
  const users = [...fixture.seekerIds, ...fixture.accountIds, ...(fixture.createdSandboxSeeker ? [fixture.sandboxSeekerId] : [])];
  await pool.execute(`DELETE FROM profiles WHERE userId IN (${marks(users)})`, ids(users));
  await pool.execute(`DELETE FROM users WHERE id IN (${marks(users)})`, ids(users));
}

async function readCard(request: APIRequestContext): Promise<{ status: number; cache: string | undefined; body: unknown; text: string }> {
  const response = await request.get(CARD);
  const text = await response.text();
  return { status: response.status(), cache: response.headers()["cache-control"], body: text ? JSON.parse(text) : null, text };
}

function expectNoCanary(where: string, text: string, fixture: Fixture): void {
  for (const canary of fixture.canaries) expect(text.includes(canary), `${where} must not contain ${canary}`).toBe(false);
}

async function referrerContext(newContext: () => Promise<BrowserContext>, fixture: Fixture, baseURL: string): Promise<BrowserContext> {
  const context = await newContext();
  await context.addCookies([{ name: "app_session_id", value: fixture.referrer.cookie, url: baseURL }]);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  return context;
}

async function openHome(context: BrowserContext, width: number, cardReads: string[]): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width, height: 900 });
  page.on("request", request => { if (new URL(request.url()).pathname === CARD) cardReads.push(request.method()); });
  await page.goto("/referrer-home");
  await settleConsent(page);
  await expect(page.getByRole("region", { name: "Your private referral record" })).toBeVisible();
  return page;
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no horizontal page scroll").toBeLessThanOrEqual(0);
}

async function capture(target: Page | Locator, name: string, fullPage = false): Promise<void> {
  if (!CAPTURE_DIR) return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  const path = join(CAPTURE_DIR, `${name}.png`);
  await ("goto" in target ? target.screenshot({ path, fullPage, animations: "disabled" }) : target.screenshot({ path, animations: "disabled" }));
}

test.describe("switched off: the ordinary CI and rollback state", () => {
  test.skip(SERVER_ON, "this build and server have both switches on (local release proof)");

  test("an eligible referrer gets a private 404 and the referrer home never asks for the card", async ({ newContext, baseURL }) => {
    test.setTimeout(180_000);
    const pool = localPool();
    let fixture: Fixture | null = null;
    try {
      const signIn = await newContext();
      fixture = await seedReferrer(pool, signIn);
      await answerThree(pool, fixture);
      const read = await readCard(signIn.request);
      expect(read.status, "the switched-off route").toBe(404);
      expect(read.cache).toBe("private, no-store");
      expectNoCanary("the switched-off response", read.text, fixture);
      for (const width of WIDTHS) {
        const context = await referrerContext(newContext, fixture, baseURL!);
        const cardReads: string[] = [];
        const page = await openHome(context, width, cardReads);
        await expect(page.getByRole("heading", { name: "Your private record" })).toBeVisible();
        await expect(page.getByRole("heading", { name: IMPACT_CARD_COPY.heading })).toHaveCount(0);
        await page.waitForLoadState("networkidle");
        expect(cardReads, "the switched-off home makes no impact-card request").toEqual([]);
        await noHorizontalOverflow(page);
        await capture(page, `off-home-${width}`, true);
        await context.close();
      }
    } finally {
      await cleanup(pool, fixture);
      await pool.end();
    }
  });
});

test.describe("released: the local guarded proof with both switches on", () => {
  test.skip(!SERVER_ON, "needs VITE_SHARE_IMPACT_CARD=true at build time and SHARE_IMPACT_CARD_ENABLED=true at run time");

  test("three distinct answered requests make an exact, seeker-free card; the floor, sandbox, account, link, employer and listing gates hold", async ({ newContext }) => {
    test.setTimeout(180_000);
    const pool = localPool();
    let fixture: Fixture | null = null;
    try {
      const signIn = await newContext();
      fixture = await seedReferrer(pool, signIn);
      const own = fixture;
      const insufficient = async (why: string) => {
        const read = await readCard(signIn.request);
        expect(read.status, why).toBe(200);
        expect(read.cache, why).toBe("private, no-store");
        expect(read.body, why).toEqual({ state: "insufficient" });
      };
      await insufficient("a verified referrer with no answered request");
      await answerThree(pool, own, () => insufficient("two distinct answered requests, a repeat event and a sandbox request stay below the floor"));

      const expected: ImpactCardInput & { state: "ready" } = {
        state: "ready",
        screenName: own.alias,
        companyName: own.companyName,
        companySlug: own.slug,
        linkPath: `/refer/${own.slug}/${own.alias.toLowerCase()}`,
        // Accepted 2 of 3 answered; first replies 10, 20 and 30 hours after visibility; one referral this month.
        stats: { referredThisMonth: 1, medianFirstReplyHours: 20, acceptRatePct: 67 },
      };
      const ready = await readCard(signIn.request);
      expect(ready.status).toBe(200);
      expect(ready.cache).toBe("private, no-store");
      expect(ready.body).toEqual(expected);
      expect(Object.keys(ready.body as object).sort()).toEqual(["companyName", "companySlug", "linkPath", "screenName", "state", "stats"]);
      expectNoCanary("the ready response", ready.text, own);

      // Another account reads only its own card; signed out reads nothing.
      const other = await newContext();
      own.accountIds.push(await devAccount(other.request, "Another Account", `another.${own.suffix}@example.com`));
      const otherRead = await readCard(other.request);
      expect(otherRead.status).toBe(200);
      expect(otherRead.body).toEqual({ state: "insufficient" });
      const signedOut = await newContext();
      expect((await readCard(signedOut.request)).status).toBe(401);

      // The card follows the link, the employer and the company listing, and comes back when each is restored.
      const gates: Array<[string, string, readonly unknown[], string, readonly unknown[]]> = [
        ["a deactivated link", "UPDATE referrerFastTrackLinks SET isActive = 0 WHERE id = ?", [own.linkId], "UPDATE referrerFastTrackLinks SET isActive = 1 WHERE id = ?", [own.linkId]],
        ["a changed employer", "UPDATE profiles SET workEmailDomain = ? WHERE userId = ?", [`elsewhere-${own.suffix}.example`, own.referrer.id], "UPDATE profiles SET workEmailDomain = ? WHERE userId = ?", [own.domain, own.referrer.id]],
        ["a lapsed verification", "UPDATE profiles SET workEmailVerifiedAt = NULL WHERE userId = ?", [own.referrer.id], "UPDATE profiles SET workEmailVerifiedAt = ? WHERE userId = ?", [new Date(), own.referrer.id]],
        ["an unlisted company", "UPDATE companies SET status = 'hidden' WHERE id = ?", [own.companyId], "UPDATE companies SET status = 'listed' WHERE id = ?", [own.companyId]],
      ];
      for (const [why, change, changeValues, restore, restoreValues] of gates) {
        await pool.execute(change, changeValues as unknown[]);
        await insufficient(why);
        await pool.execute(restore, restoreValues as unknown[]);
        expect((await readCard(signIn.request)).body, `restored after ${why}`).toEqual(expected);
      }
    } finally {
      await cleanup(pool, fixture);
      await pool.end();
    }
  });

  test("the released referrer home shows, copies and recovers the card at 1280, 390 and 320 with no seeker data", async ({ newContext, baseURL }) => {
    test.setTimeout(240_000);
    const pool = localPool();
    let fixture: Fixture | null = null;
    try {
      fixture = await seedReferrer(pool, await newContext());
      const own = fixture;
      await answerThree(pool, own);
      const expected: ImpactCardInput = { screenName: own.alias, companyName: own.companyName, companySlug: own.slug, linkPath: `/refer/${own.slug}/${own.alias.toLowerCase()}`, stats: { referredThisMonth: 1, medianFirstReplyHours: 20, acceptRatePct: 67 } };
      const heading = (page: Page) => page.getByRole("heading", { name: IMPACT_CARD_COPY.heading });
      const card = (page: Page) => page.locator("section").filter({ has: heading(page) });

      for (const width of WIDTHS) {
        const context = await referrerContext(newContext, own, baseURL!);
        const cardReads: string[] = [];
        const page = await openHome(context, width, cardReads);
        await expect(heading(page)).toBeVisible();
        await expect(card(page).getByText(`${own.alias} · Verified at ${own.companyName}`)).toBeVisible();
        await expect(card(page).getByText("1 referral", { exact: true })).toBeVisible();
        await expect(card(page).getByText("20h")).toBeVisible();
        await expect(card(page).getByText("67%")).toBeVisible();
        await expect(card(page).getByText(`https://skipwait.me${expected.linkPath}`)).toBeVisible();
        expect(cardReads.length, "the released home reads the card").toBeGreaterThan(0);
        expectNoCanary(`the ${width} page`, await page.content(), own);
        expectNoCanary(`the ${width} accessibility tree`, await page.locator("body").ariaSnapshot(), own);
        for (const name of [IMPACT_CARD_COPY.copyText, IMPACT_CARD_COPY.copyLinkedIn]) {
          const box = await card(page).getByRole("button", { name }).boundingBox();
          expect(box?.height ?? 0, `${name} is a 44px control`).toBeGreaterThanOrEqual(44);
        }
        await noHorizontalOverflow(page);
        await capture(page, `ready-home-${width}`, true);
        await capture(card(page), `ready-card-${width}`);

        if (width === 1280) {
          // Both copy actions use the shared builders, freshly read.
          await card(page).getByRole("button", { name: IMPACT_CARD_COPY.copyText }).click();
          await expect(card(page).getByRole("status").filter({ hasText: IMPACT_CARD_COPY.copied })).toBeVisible();
          const text = await page.evaluate(() => navigator.clipboard.readText());
          expect(text).toBe(impactCardText(expected));
          expectNoCanary("the copied text", text, own);
          await card(page).getByRole("button", { name: IMPACT_CARD_COPY.copyLinkedIn }).click();
          await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(impactCardLinkedIn(expected));
          expectNoCanary("the copied LinkedIn text", await page.evaluate(() => navigator.clipboard.readText()), own);
        }
        await context.close();
      }

      // A failed read shows a retry, never old figures or a zero; retry recovers.
      for (const width of [390, 320] as const) {
        const context = await referrerContext(newContext, own, baseURL!);
        await context.route(`**${CARD}`, route => route.abort("failed"));
        const page = await openHome(context, width, []);
        await expect(card(page).getByText("We could not load your impact card. Try again.")).toBeVisible();
        await expect(card(page).getByText("67%")).toHaveCount(0);
        await noHorizontalOverflow(page);
        await capture(card(page), `error-card-${width}`);
        await context.unroute(`**${CARD}`);
        await card(page).getByRole("button", { name: "Try again" }).click();
        await expect(card(page).getByText("67%")).toBeVisible();

        // Offline hides the figures and says so; reconnecting reads again.
        await context.setOffline(true);
        await expect(page.getByText("You’re offline. Reconnect to load your impact card.")).toBeVisible();
        await expect(page.getByText(`${own.alias} · Verified at ${own.companyName}`)).toHaveCount(0);
        await capture(page.getByRole("region", { name: IMPACT_CARD_COPY.heading }), `offline-card-${width}`);
        await context.setOffline(false);
        await expect(card(page).getByText("67%")).toBeVisible();
        await context.close();
      }

      // A clipboard failure keeps the card and shows its text to copy by hand.
      {
        const context = await referrerContext(newContext, own, baseURL!);
        await context.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")), readText: () => Promise.resolve("") } });
        });
        const page = await openHome(context, 390, []);
        await card(page).getByRole("button", { name: IMPACT_CARD_COPY.copyText }).click();
        await expect(card(page).getByText("We could not copy the card. Select and copy the text below instead.")).toBeVisible();
        await expect(card(page).getByLabel("Impact card text")).toHaveText(impactCardText(expected));
        await noHorizontalOverflow(page);
        await capture(card(page), "copy-failed-card-390");
        await context.close();
      }

      // Below the floor the home shows no card at all, and the private record is unchanged.
      await pool.execute("UPDATE referrerFastTrackLinks SET isActive = 0 WHERE id = ?", [own.linkId]);
      for (const width of WIDTHS) {
        const context = await referrerContext(newContext, own, baseURL!);
        const cardReads: string[] = [];
        const page = await openHome(context, width, cardReads);
        await expect.poll(() => cardReads.length, { message: "the home asked for the card" }).toBeGreaterThan(0);
        await page.waitForLoadState("networkidle");
        await expect(heading(page)).toHaveCount(0);
        await noHorizontalOverflow(page);
        await capture(page, `insufficient-home-${width}`, true);
        await context.close();
      }
    } finally {
      await cleanup(pool, fixture);
      await pool.end();
    }
  });
});
