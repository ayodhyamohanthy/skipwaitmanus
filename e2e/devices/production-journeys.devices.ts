// QA-device-cloud (D-482, D-486, D-495): the two journeys that matter, on real devices, against production.
//
//   seeker:   signs in, searches a company, opens it, and sends a referral ask
//   referrer: opens the queue and accepts that ask
//
// Both run in one real-device session per platform (iOS Safari, Android Chrome) because the provider's iOS devices do
// not support more than one browser context per session. The run then puts the sandbox back the way it found it: the
// referrer steps back and the seeker withdraws, which refunds the free referral it spent.
//
// Every step asserts the page rendered and the journey reached its end state. The first break takes a screenshot,
// attaches it to the test and fails - the run never carries on to a later step that would only report noise.
import { expect, test } from "playwright/test";
import type { Page, TestInfo } from "playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { deviceFor, openDevice, setSessionStatus } from "./deviceCloud";
import { ACCOUNTS, ORIGIN } from "../../scripts/live-qa-signed-in.mjs";
import { SANDBOX_COMPANY } from "../../scripts/liveQaJourneyContracts.mjs";
import { RESUME } from "../../scripts/live-qa-journeys.mjs";

const CAPTURES = path.join("e2e", "devices", ".results");
/** NO-SHOW-ban (D-1141): the demo identity that is suspended on purpose. It is not one of the public
 *  demo accounts the signed-in QA packet lists, so it is named here rather than added to ACCOUNTS. */
const SUSPENDED_ACCOUNT = (process.env.REVIEWER_SUSPENDED_EMAIL ?? "").trim() || "suspended@reviewer.skipwait.me";
const STEP_TIMEOUT = 45_000;

function password(role: "seeker" | "referrer" | "suspended"): string {
  const env = role === "seeker" ? "REVIEWER_SEEKER_PASSWORD" : role === "referrer" ? "REVIEWER_REFERRER_PASSWORD" : "REVIEWER_SUSPENDED_PASSWORD";
  const value = process.env[env] ?? "";
  if (!value.trim()) throw new Error(`device run: missing repository secret ${env}`);
  return value;
}

/** A screenshot of the moment that broke, saved for the workflow artifact and attached to the test. */
async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  try {
    const png = await page.screenshot({ fullPage: true, timeout: 20_000 });
    await mkdir(CAPTURES, { recursive: true });
    const file = path.join(CAPTURES, `${info.project.name}-${name}.png`);
    await writeFile(file, png);
    await info.attach(`${info.project.name}-${name}`, { body: png, contentType: "image/png" });
  } catch {
    /* A screenshot that cannot be taken never hides the original failure. */
  }
}

async function step(page: Page, info: TestInfo, name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    await capture(page, info, name);
    throw new Error(`${info.project.name} ${name}: ${(error as Error)?.message ?? error}`);
  }
}

/** Signed-out state, whatever the app uses to remember a session. */
async function signOut(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }).catch(() => {});
  await page.evaluate(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage may be unavailable mid-navigation */ }
  }).catch(() => {});
  await page.context().clearCookies();
}

/** The same `/reviewer-sign-in` form a person uses (D-393 demo accounts), never an API shortcut. */
async function signIn(page: Page, role: "seeker" | "referrer"): Promise<void> {
  await signOut(page);
  await page.goto(`${ORIGIN}/reviewer-sign-in`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
  // The page is a client-rendered form: on a real device it can still be mounting when the navigation resolves.
  await expect(page.getByLabel("Review account email")).toBeVisible({ timeout: STEP_TIMEOUT });
  await page.getByLabel("Review account email").fill(ACCOUNTS[role].email);
  await page.getByLabel("Password", { exact: true }).fill(password(role));
  await page.getByRole("button", { name: "Sign in to review", exact: true }).click();
  const home = role === "seeker" ? "/plans" : "/referrer-home";
  await page.waitForURL(url => url.origin === ORIGIN && url.pathname === home, { timeout: STEP_TIMEOUT });
  await expect(page.locator("main").first()).toBeVisible({ timeout: STEP_TIMEOUT });
}

test.describe.configure({ mode: "serial" });

test("seeker asks for a referral and the referrer accepts it", async ({}, info) => {
  const device = deviceFor(info.project.name);
  const build = (process.env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-devices-${process.env.GITHUB_RUN_ID ?? "local"}`;
  const browser = await openDevice(device, `ask-and-accept ${device.device}`, process.env);
  const context = await browser.newContext();
  const page = await context.newPage();
  const reasons = [
    `QA device ${randomUUID()} I build and operate reliable services, and I test their recovery paths.`,
    "I explain technical decisions clearly and review changes carefully.",
    "This synthetic demo request is withdrawn by its own QA run.",
  ];
  const resume = Buffer.from(RESUME.dataUrl.split(",")[1], "base64");
  let requestId: number | null = null;
  let accepted = false;
  let failure: Error | null = null;

  try {
    await step(page, info, "seeker-sign-in", async () => {
      await signIn(page, "seeker");
    });

    await step(page, info, "company-search", async () => {
      // The app's own search route (D-508): a phone's /explore has no desktop search box to type into.
      await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      const company = page.locator(`a[href="/explore/${SANDBOX_COMPANY.slug}"]`).first();
      await expect(company).toBeVisible({ timeout: STEP_TIMEOUT });
      await company.click();
      await expect(page.getByRole("heading", { name: "How to get a referral at Wipro", exact: true }))
        .toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Ask for a referral", exact: true }))
        .toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "send-ask", async () => {
      await page.getByRole("button", { name: "Ask for a referral", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${SANDBOX_COMPANY.slug}|/ask`), { timeout: STEP_TIMEOUT });
      const jobLink = page.getByLabel("Job link", { exact: true });
      await expect(jobLink).toBeVisible({ timeout: STEP_TIMEOUT });
      await jobLink.fill(SANDBOX_COMPANY.jobUrl);
      await jobLink.blur();
      for (let index = 0; index < reasons.length; index += 1) {
        await page.getByRole("textbox", { name: `Reason ${index + 1}`, exact: true }).fill(reasons[index]);
      }
      await page.locator('input[type="file"]').setInputFiles({
        name: `qa-device-${randomUUID()}.png`, mimeType: RESUME.mimeType, buffer: resume,
      });
      // The one price the seeker is shown, before anything is spent.
      await expect(page.getByTestId("goal-ask-cost")).toContainText("Uses 1 from your balance", { timeout: STEP_TIMEOUT });
      // D-1141: the no-show consequence is on the screen where the seeker commits, on a real device.
      await expect(page.getByTestId("no-show-consequence-seeker")).toBeVisible({ timeout: STEP_TIMEOUT });
      const sent = page.waitForResponse(
        response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals",
        { timeout: STEP_TIMEOUT },
      );
      await page.getByRole("button", { name: "Send referral request", exact: true }).click();
      const response = await sent;
      const body = await response.json().catch(() => null);
      if (![200, 201].includes(response.status()) || !Number.isSafeInteger(body?.requestId)) {
        throw new Error(`the send answered ${response.status()} without a request id`);
      }
      requestId = body.requestId as number;
      await expect(page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true }))
        .toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "my-requests", async () => {
      await page.goto(`${ORIGIN}/requests`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await expect(page.locator(`a[href="/conversation/${requestId}"]`).first()).toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "referrer-queue", async () => {
      await signIn(page, "referrer");
      await page.goto(`${ORIGIN}/inbox`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      const queued = page.locator(`a[href="/conversation/${requestId}?from=inbox"]`).first();
      await expect(queued).toBeVisible({ timeout: STEP_TIMEOUT });
      await queued.click();
      await page.waitForURL(url => url.pathname === `/conversation/${requestId}`, { timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Accept & connect", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "accept", async () => {
      await page.getByRole("button", { name: "Accept & connect", exact: true }).click();
      const group = page.getByRole("group", { name: "Accept this request" });
      await expect(group).toBeVisible({ timeout: STEP_TIMEOUT });
      // D-1141: and the same consequence is on the referrer's accept step, because the ladder runs both ways.
      await expect(group.getByTestId("no-show-consequence-referrer")).toBeVisible({ timeout: STEP_TIMEOUT });
      await group.getByRole("checkbox").check({ timeout: STEP_TIMEOUT });
      await group.getByRole("group", { name: "How do you know this person?" })
        .getByRole("radio", { name: "I know their work" }).check({ timeout: STEP_TIMEOUT });
      await group.getByRole("button", { name: "Accept", exact: true }).click({ timeout: STEP_TIMEOUT });
      // The end state of an accepted request: the referrer can now mark it referred.
      await expect(page.getByRole("button", { name: "Mark as referred", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
      accepted = true;
    });
  } catch (error) {
    failure = error as Error;
    await setSessionStatus(page, "failed", failure.message);
  } finally {
    // Leave the sandbox as it was found: release the acceptance, then withdraw and refund the ask. Best effort, and it
    // never turns a passed journey into a failed one - a leftover is reported instead.
    const leftovers: string[] = [];
    try {
      if (requestId !== null) {
        if (accepted) {
          await signIn(page, "referrer");
          await page.goto(`${ORIGIN}/conversation/${requestId}`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
          await page.getByRole("button", { name: /I can.t refer this after all/ }).click({ timeout: STEP_TIMEOUT });
          const stepBack = page.getByRole("group", { name: "Step back from this referral" });
          await stepBack.getByRole("button", { name: "Step back", exact: true }).click({ timeout: STEP_TIMEOUT });
        }
        await signIn(page, "seeker");
        await page.goto(`${ORIGIN}/conversation/${requestId}`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        await page.getByRole("button", { name: "Withdraw request", exact: true }).click({ timeout: STEP_TIMEOUT });
        const confirm = page.getByRole("group", { name: "Withdraw this request" });
        await confirm.getByRole("button", { name: "Withdraw", exact: true }).click({ timeout: STEP_TIMEOUT });
        await expect(page.getByText("Withdrawn", { exact: true }).first()).toBeVisible({ timeout: STEP_TIMEOUT });
      }
    } catch (error) {
      leftovers.push(`request ${requestId ?? "unknown"} may need a manual withdraw: ${(error as Error)?.message ?? error}`);
    }
    if (!failure) {
      await setSessionStatus(page, "passed");
      if (leftovers.length) await info.attach("leftovers", { body: leftovers.join("\n"), contentType: "text/plain" });
    }
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    if (leftovers.length) console.warn(`device run: ${build} - ${leftovers.join("; ")}`);
  }

  if (failure) throw failure;
});

// NO-SHOW-ban (D-1141): the third journey. The suspended sign-in screen is the one place where a
// person who believes they were banned wrongly is told the rule, the call and the date they can
// appeal, so it is proved on a real device rather than remembered at the end of a long night.
//
// The account it uses (suspended@reviewer.skipwait.me) is provisioned once: a demo identity with an
// open no-show report whose call both sides confirmed, left suspended. It can never hold a session,
// so this journey is read-only and leaves nothing behind. The call-time assertion is deliberately
// strict: if the demo account has no call on file, the journey fails and says so, because a notice
// that names no call is not the notice the owner asked for.
test("a suspended account is told the rule, the call and the appeal date", async ({}, info) => {
  const device = deviceFor(info.project.name);
  const browser = await openDevice(device, `suspended-notice ${device.device}`, process.env);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await step(page, info, "suspended-sign-in", async () => {
      await signOut(page);
      await page.goto(`${ORIGIN}/reviewer-sign-in`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await expect(page.getByLabel("Review account email")).toBeVisible({ timeout: STEP_TIMEOUT });
      await page.getByLabel("Review account email").fill(SUSPENDED_ACCOUNT);
      await page.getByLabel("Password", { exact: true }).fill(password("suspended"));
      await page.getByRole("button", { name: "Sign in to review", exact: true }).click();

      // The refusal is shown on the form, and it names the rule, the call and the appeal date.
      const notice = page.getByText(/Your account is (suspended while we check a missed call|banned permanently)/);
      await expect(notice).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/Rule: did not turn up to an agreed call/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/You can appeal until \d{4}-\d{2}-\d{2}/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/skipwait\.me\/appeal/)).toBeVisible({ timeout: STEP_TIMEOUT });

      // And no session was created: the person stays on the sign-in form.
      await expect(page).toHaveURL(/\/reviewer-sign-in/, { timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Sign in to review", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });
    await setSessionStatus(page, "passed");
  } catch (error) {
    await setSessionStatus(page, "failed", (error as Error)?.message ?? String(error));
    throw error;
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
});
