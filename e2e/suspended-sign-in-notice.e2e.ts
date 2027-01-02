// NO-SHOW-ban (D-1141): the suspended notice, on the sign-in screen, against a real server and the e2e MySQL database.
//
// Why this file exists: suspension is enforced server-side at resolveDevIdentity, so a suspended account can never hold
// a session - and the notice only renders when the account really is suspended, which needs a moderation decision of
// kind suspension or ban plus a safety report carrying a call id. Nothing ever wrote that state, so the assertion that
// checked the notice was deleted in #6025 rather than fixed, and the demo identity stayed "suspended on purpose" only
// in its own documentation.
//
// The e2e database is a throwaway container, so the fixture is seeded there (scripts/e2e-server.mjs start runs
// scripts/seed-suspended-reviewer.ts --apply before the server starts) and this journey proves the notice. The
// assertion is the device journey's, unchanged: the rule, the call, the appeal date and the appeal address, and no
// session. Production rows are not touched and no device run is spent.
import { expect, test } from "playwright/test";
import { SUSPENDED_REVIEWER_PASSWORD } from "../scripts/e2e-server.mjs";

const SUSPENDED_ACCOUNT = "suspended@reviewer.skipwait.me";

test("a suspended reviewer is refused at sign-in with the notice, and no session is created", async ({ page, context }) => {
  await page.goto("/reviewer-sign-in", { waitUntil: "domcontentloaded" });

  await page.getByLabel("Review account email").fill(SUSPENDED_ACCOUNT);
  const password = page.getByLabel("Password", { exact: true });
  await password.fill(SUSPENDED_REVIEWER_PASSWORD);
  // Enter submits through the form itself: a click can land on the paragraph behind the button on a phone-sized
  // viewport, and this journey is about the notice rather than the hit test.
  await password.press("Enter");

  const refusal = page.getByText(/Your account is (suspended while we check a missed call|banned permanently)/);
  await expect(refusal).toBeVisible();
  await expect(page.getByText(/Rule: did not turn up to an agreed call/)).toBeVisible();
  await expect(page.getByText(/on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)).toBeVisible();
  await expect(page.getByText(/You can appeal until \d{4}-\d{2}-\d{2}/)).toBeVisible();
  await expect(page.getByText(/skipwait\.me\/appeal/)).toBeVisible();

  // The refusal is a refusal: the person stays on the form and holds no session.
  await expect(page).toHaveURL(/\/reviewer-sign-in/);
  await expect(page.getByRole("button", { name: "Sign in to review", exact: true })).toBeVisible();
  const cookies = await context.cookies();
  expect(cookies.find(cookie => cookie.name === "app_session_id")).toBeUndefined();
});
