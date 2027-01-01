// REFER-inbox-home-stepup (D-057/D-245, D-153; carrier ruling D-900000000000000000000000000): a verified
// referrer signed in on a personal login (no work-email proof in this session) sees the in-place work-email
// step-up on /inbox and /referrer-home at 1280x900 and 390x844 — never the seeker "Find a referrer" plan and
// never the unreachable "We could not load your referral home." retry — then confirms the real step-up code
// and both surfaces open in place on the same account, with the referring side visible.
//
// The session comes from the local e2e database's seeded verified referrer `test_referrer_qa`
// (scripts/seed-test-accounts.ts). A child helper (e2e/referInboxHomeStepUp.ts) mints a fresh unstepped
// session cookie for it and later completes the real step-up handlers with the code captured in-process;
// no provider, no demo credential and no production account is touched.
//
// The real step-up renews the account's work-email window (server/referrerStepUpRoutes.ts, renewVerifiedWorkEmail),
// and a proof older than that renewal stops admitting referrer actions (work_email_reverified_after_proof,
// server/referrerStepUp.ts). So after this journey the seeded session every later `referrerPage` journey in the shard
// shares would have no usable proof (PR #7740's red shard 3). The afterEach below steps that seeded session up again,
// so the journey leaves the seeded referrer exactly as the e2e server's start left it.
// Captures: REFER_INBOX_HOME_STEPUP_CAPTURE_DIR=design/goal-ui/captures/refer-inbox-home-stepup
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright/test";
import { expect, SEEDED_REFERRER_EMAIL, seededCookie, test } from "./fixtures";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CAPTURE_DIR = process.env.REFER_INBOX_HOME_STEPUP_CAPTURE_DIR ? join(ROOT, process.env.REFER_INBOX_HOME_STEPUP_CAPTURE_DIR) : null;
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait";
const STEP_UP = '[data-skipwait-screen="referrer-step-up"]';
const STEP_UP_HEADING = /Confirm you still work at .* with a code to your work email\./;
const WIDTHS = [{ name: "1280", width: 1280, height: 900 }, { name: "390", width: 390, height: 844 }] as const;

/** Runs the child helper with the e2e server's own session secret in the environment. */
function helper(input: object): Record<string, unknown> {
  const result = spawnSync("pnpm", ["exec", "tsx", "e2e/referInboxHomeStepUp.ts"], {
    cwd: ROOT,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 150_000,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: E2E_DATABASE_URL, JWT_SECRET: E2E_JWT_SECRET, VITE_APP_ID: "skipwait" },
  });
  expect(result.status, `step-up helper: ${result.stderr.trim().slice(0, 400)}`).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}") as Record<string, unknown>;
}

// Runs whether the journey passed or failed, and reports its own failure instead of hiding the journey's.
test.afterEach(() => {
  const restored = helper({ cookie: seededCookie(SEEDED_REFERRER_EMAIL), email: SEEDED_REFERRER_EMAIL });
  expect(restored.deliveredTo, "the seeded referrer session is stepped up again for the journeys after this one").toBe(SEEDED_REFERRER_EMAIL);
});

const overflowOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("REFER-inbox-home-stepup: the step-up shows on /inbox and /referrer-home at 1280 and 390, then both open after the real code", async ({ context, page, baseURL }) => {
  // Two child step-up processes (pnpm exec tsx) plus four page loads at each width.
  test.setTimeout(120_000);
  const results: Record<string, unknown>[] = [];
  const capture = async (name: string, width: number) => {
    if (!CAPTURE_DIR) return;
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: join(CAPTURE_DIR, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
  };

  // A fresh session cookie for the seeded verified referrer, minted the way seed-test-accounts.ts mints it.
  const minted = helper({ action: "mint" });
  expect(typeof minted.cookie, "the helper mints a session cookie").toBe("string");
  expect(typeof minted.email, "the helper names the seeded referrer").toBe("string");
  const cookie = minted.cookie as string;
  const email = minted.email as string;
  await context.addCookies([{ name: "app_session_id", value: cookie, url: baseURL! }]);

  // The gate is real: verified at the company, but this session has no work-email proof yet.
  const access = await context.request.get("/api/company-referrals/access");
  expect(access.status(), "GET /api/company-referrals/access").toBe(200);
  const verdict = (await access.json()) as { verifiedCompanyAccess?: boolean; codeRequired?: boolean };
  expect(verdict.verifiedCompanyAccess, "the seeded referrer is verified at acme.example").toBe(true);
  expect(verdict.codeRequired, "a freshly minted seeded cookie is unstepped").toBe(true);

  // Before the code, at both widths: the step-up in place on both surfaces, never the seeker plan or the dead retry.
  for (const size of WIDTHS) {
    const result: Record<string, unknown> = { width: size.width, height: size.height };
    await page.setViewportSize({ width: size.width, height: size.height });

    await page.goto("/inbox");
    await expect(page.locator(STEP_UP)).toBeVisible();
    await expect(page.getByRole("heading", { name: STEP_UP_HEADING })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Find a referrer" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Referring/ })).toHaveCount(0);
    expect(await overflowOf(page), "/inbox step-up at this width has no horizontal scroll").toBe(0);
    result.inboxStepUp = true;
    await capture("inbox-stepup-e2e", size.width);

    await page.goto("/referrer-home");
    await expect(page.locator(STEP_UP)).toBeVisible();
    await expect(page.getByRole("heading", { name: STEP_UP_HEADING })).toBeVisible();
    await expect(page.getByText("We could not load your referral home.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    expect(await overflowOf(page), "/referrer-home step-up at this width has no horizontal scroll").toBe(0);
    result.referrerHomeStepUp = true;
    await capture("referrer-home-stepup-e2e", size.width);
    results.push(result);
  }

  // Complete the real D-057 step-up in a child process that captures the code in-process.
  const stepped = helper({ cookie, email });
  expect(stepped.deliveredTo, "the step-up code went to the seeded referrer's own work email").toBe(email);
  expect(typeof stepped.expiresAt, "the step-up returned a proof window").toBe("string");

  // After the code, at both widths: the session is verified and both surfaces open in place on the same account.
  for (let index = 0; index < WIDTHS.length; index += 1) {
    const size = WIDTHS[index]!;
    const result = results[index]!;
    await page.setViewportSize({ width: size.width, height: size.height });

    await page.goto("/inbox");
    await expect(page.locator(STEP_UP)).toHaveCount(0);
    // The referring side is open: its filter chip (this account has requests) or the referrer's honest empty
    // state with its /queue link (a fresh database); never the seeker "Find a referrer" plan.
    const referringChip = page.getByRole("button", { name: /Referring/ });
    const reviewQueue = page.getByRole("link", { name: "Review new referral requests" });
    await expect(referringChip.or(reviewQueue).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Find a referrer" })).toHaveCount(0);
    expect(await overflowOf(page), "/inbox after the code at this width has no horizontal scroll").toBe(0);
    result.inboxOpen = true;
    await capture("inbox-open-e2e", size.width);

    await page.goto("/referrer-home");
    await expect(page.locator(STEP_UP)).toHaveCount(0);
    await expect(page.getByText("We could not load your referral home.")).toHaveCount(0);
    await expect(page.getByText("Referral capacity remaining")).toBeVisible();
    expect(await overflowOf(page), "/referrer-home after the code at this width has no horizontal scroll").toBe(0);
    result.referrerHomeOpen = true;
    await capture("referrer-home-open-e2e", size.width);
  }

  if (CAPTURE_DIR) writeFileSync(join(CAPTURE_DIR, "e2e-results.json"), JSON.stringify(results, null, 2));
});
