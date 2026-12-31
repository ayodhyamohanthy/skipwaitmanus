// OUTCOME-capture-wire (D-558, D-985, D-60000000000000000000000): the timed one-tap
// "Any news?" prompt mounted beside the outcome panel in both conversations once a
// referral is accepted and referred. This browser journey proves it on the built
// client, the real server and the local e2e database at 1280x900 and 390x844: a
// referred request whose `progress` (intro_made) event is 14 days old — the first
// outcome-capture milestone — is opened as the seeker and as the referrer; both see
// the "Outcome check-in" prompt with the four one-tap answers, a pending request
// shows none, and both accepted states are captured when OUTCOME_CAPTURE_WIRE_CAPTURE_DIR
// names a folder (design/goal-ui/captures/outcome-capture-wire for the row's captures).
//
// Local e2e database only (docs/LOCAL_E2E_DATABASE.md); fictional accounts and a
// fictional acme.example job per run, acted on only by this journey's own ids.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, inArray } from "drizzle-orm";
import type { BrowserContext, Page } from "playwright/test";
import { canonicalPeople, jobs, notifications, operationalActivityLogs, profiles, referralRequests, referralTransitionEvents, users, webPushEvents } from "../drizzle/schema";
import * as db from "../server/db";
import { expect, REFERRER_COMPANY, test } from "./fixtures";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.OUTCOME_CAPTURE_WIRE_CAPTURE_DIR ? join(ROOT, process.env.OUTCOME_CAPTURE_WIRE_CAPTURE_DIR) : null;
const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("The outcome-capture journey writes only to the local e2e database");
}
process.env.DATABASE_URL = target.href;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
// A canonical person linked after dev-auth sign-in must not carry a revocation epoch later than the
// freshly issued JWT's iat: the TIMESTAMP default is CURRENT_TIMESTAMP, so a login near a second
// boundary can be linked by a row stamped in the next second (open-referrals-release.e2e.ts).
const SEEDED_SESSION_EPOCH = new Date("2000-01-01T00:00:00.000Z");
const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
] as const;
const ANSWERS = ["Interview", "Offer", "Hired", "No news yet"] as const;

/** The real D-057 work-email step-up for a fresh referrer session, in a child process holding the e2e secret. */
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

async function sessionCookie(context: BrowserContext): Promise<string> {
  const cookie = (await context.cookies()).find(entry => entry.name === "app_session_id");
  if (!cookie?.value) throw new Error("The signed-in context has no app_session_id cookie");
  return cookie.value;
}

type Fx = NonNullable<Awaited<ReturnType<typeof db.getDb>>>;

/** Signs one fresh fictional account in on the dev plane and links it to its own canonical person. */
async function freshPerson(context: BrowserContext, fx: Fx, input: { name: string; email: string }): Promise<{ userId: number; createdPersonId: number | null }> {
  const login = await context.request.post("/api/dev-auth/login", { data: input });
  expect(login.ok(), `dev sign-in for ${input.email} answered ${login.status()}`).toBeTruthy();
  const [account] = await fx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.email, input.email));
  if (!account) throw new Error(`Missing journey identity for ${input.email}`);
  let createdPersonId: number | null = null;
  if (account.canonicalPersonId === null) {
    const [person] = await fx.insert(canonicalPeople).values({ suspended: false, sessionsValidAfter: SEEDED_SESSION_EPOCH }).$returningId();
    await fx.update(users).set({ canonicalPersonId: person.id }).where(eq(users.id, account.id));
    createdPersonId = person.id;
  }
  return { userId: account.id, createdPersonId };
}

/**
 * Deletes only the rows this journey created, in foreign-key order, so the leftover verified
 * referrer at the shared company cannot receive webPushEvents for a later journey's request and
 * block that journey's own cleanup (BUG-7756; web_push_events_request_fk is ON DELETE RESTRICT).
 */
async function cleanupJourneyRows(fx: Fx, owned: { userIds: number[]; personIds: number[]; requestIds: number[]; jobId: number | null }): Promise<void> {
  const { userIds, personIds, requestIds, jobId } = owned;
  if (requestIds.length) await fx.delete(webPushEvents).where(inArray(webPushEvents.requestId, requestIds));
  if (userIds.length) await fx.delete(webPushEvents).where(inArray(webPushEvents.recipientUserId, userIds));
  if (personIds.length) await fx.delete(webPushEvents).where(inArray(webPushEvents.canonicalPersonId, personIds));
  if (requestIds.length) await fx.delete(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, requestIds));
  if (requestIds.length) await fx.delete(referralRequests).where(inArray(referralRequests.id, requestIds));
  if (userIds.length) {
    await fx.delete(notifications).where(inArray(notifications.userId, userIds));
    await fx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, userIds));
    await fx.delete(profiles).where(inArray(profiles.userId, userIds));
  }
  if (jobId !== null) await fx.delete(jobs).where(eq(jobs.id, jobId));
  if (userIds.length) await fx.delete(users).where(inArray(users.id, userIds));
  if (personIds.length) await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, personIds));
}

async function capturePrompt(page: Page, role: "seeker" | "referrer", viewport: (typeof WIDTHS)[number]): Promise<void> {
  const heading = role === "seeker" ? /^Any news on your referral/ : /^Any news on the person you referred/;
  const prompt = page.getByRole("region", { name: heading });
  await expect(prompt, `${role} outcome-capture prompt at ${viewport.label}`).toBeVisible();
  await expect(prompt.getByRole("heading", { name: heading })).toBeVisible();
  const group = prompt.getByRole("group", { name: "Any news?" });
  await expect(group).toBeVisible();
  for (const label of ANSWERS) await expect(group.getByRole("button", { name: label, exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${role} horizontal overflow at ${viewport.width}`).toBeLessThanOrEqual(0);
  if (CAPTURE_DIR) {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: join(CAPTURE_DIR, `${role}-${viewport.label}.png`), fullPage: true, animations: "disabled" });
  }
}

for (const viewport of WIDTHS) {
  test(`OUTCOME-capture-wire: an accepted, referred conversation shows the one-tap prompt to seeker and referrer at ${viewport.label}`, async ({ newContext }) => {
    test.setTimeout(150_000);
    const fx = await db.getDb();
    if (!fx) throw new Error("Local e2e MySQL is unavailable");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const now = new Date();

    const seekerContext = await newContext();
    await seekerContext.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* opaque document */ } });
    const owned = { userIds: [] as number[], personIds: [] as number[], requestIds: [] as number[], jobId: null as number | null };
    try {
      const seeker = await freshPerson(seekerContext, fx, { name: "Outcome Capture Seeker", email: `outcome.seeker.${suffix}@example.com` });
      owned.userIds.push(seeker.userId);
      if (seeker.createdPersonId !== null) owned.personIds.push(seeker.createdPersonId);
      const seekerId = seeker.userId;

      const referrerContext = await newContext();
      await referrerContext.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* opaque document */ } });
      const referrerEmail = `outcome.referrer.${suffix}@${REFERRER_COMPANY}`;
      const referrer = await freshPerson(referrerContext, fx, { name: "Outcome Capture Referrer", email: referrerEmail });
      owned.userIds.push(referrer.userId);
      if (referrer.createdPersonId !== null) owned.personIds.push(referrer.createdPersonId);
      const referrerId = referrer.userId;
      await fx.insert(profiles).values({
        userId: referrerId, accountType: "referrer", company: REFERRER_COMPANY, workEmailDomain: REFERRER_COMPANY,
        workEmailVerifiedAt: now, isOnboarded: true, referralCapacity: 3, paused: false,
      });
      stepUp(await sessionCookie(referrerContext), referrerEmail);

      const [job] = await fx.insert(jobs).values({
        company: REFERRER_COMPANY, title: `Outcome capture referral ${suffix}`, location: "Remote", seniority: "Mid",
        employmentType: "Full-time", workMode: "Remote", description: "Fictional QA job for the outcome-capture journey.",
        targetRoleUrl: `https://careers.${REFERRER_COMPANY}/job/${suffix}`,
      }).$returningId();
      owned.jobId = job.id;
      const referredAt = new Date(now.getTime() - 14 * DAY_MS - HOUR_MS);
      const acceptedAt = new Date(referredAt.getTime() - DAY_MS);
      const createdAt = new Date(acceptedAt.getTime() - HOUR_MS);
      const [request] = await fx.insert(referralRequests).values({
        jobId: job.id, jobSeekerId: seekerId, referrerId, personalPitch: "Fictional QA request for outcome capture.",
        status: "intro_made", revision: 3, waitingForCoverage: false, coverageVisibleAt: createdAt,
        createdAt, updatedAt: referredAt,
      }).$returningId();
      owned.requestIds.push(request.id);
      await fx.insert(referralTransitionEvents).values([
        { referralRequestId: request.id, operationKey: `claim:${referrerId}`, actorUserId: referrerId, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: acceptedAt },
        { referralRequestId: request.id, operationKey: `review:${referrerId}:approved`, actorUserId: referrerId, action: "review", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, vouchBasis: "profile_match", createdAt: acceptedAt },
        { referralRequestId: request.id, operationKey: `progress:${referrerId}:intro_made`, actorUserId: referrerId, action: "progress", fromStatus: "approved", resultingStatus: "intro_made", resultingRevision: 3, referenceId: `QA-${suffix}`, createdAt: referredAt },
      ]);
      // A second, pending request proves the prompt is absent before acceptance.
      const [pending] = await fx.insert(referralRequests).values({
        jobId: job.id, jobSeekerId: seekerId, personalPitch: "Fictional pending QA request.", status: "pending", revision: 0,
        waitingForCoverage: false, coverageVisibleAt: createdAt, createdAt, updatedAt: createdAt,
      }).$returningId();
      owned.requestIds.push(pending.id);

      const seekerPage = await seekerContext.newPage();
      await seekerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await seekerPage.goto(`/conversation/${request.id}`, { waitUntil: "domcontentloaded" });
      await capturePrompt(seekerPage, "seeker", viewport);

      const referrerPage = await referrerContext.newPage();
      await referrerPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await referrerPage.goto(`/conversation/${request.id}`, { waitUntil: "domcontentloaded" });
      await capturePrompt(referrerPage, "referrer", viewport);

      const pendingPage = await seekerContext.newPage();
      await pendingPage.setViewportSize({ width: viewport.width, height: viewport.height });
      await pendingPage.goto(`/conversation/${pending.id}`, { waitUntil: "domcontentloaded" });
      await expect(pendingPage.getByRole("heading").first()).toBeVisible();
      await expect(pendingPage.getByRole("region", { name: /^Any news on (your referral|the person you referred)/ })).toHaveCount(0);

      await seekerPage.close();
      await referrerPage.close();
      await pendingPage.close();
    } finally {
      await cleanupJourneyRows(fx, owned);
    }
  });
}
