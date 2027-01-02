// Journey 5: referrers sign in with the work-email account only (D-030, D-494).
// REFER-signin-role-door (D-1800000; D-508 (5), D-511 (1), D-973): choosing the referrer side on the shared
// /sign-in page now meets the /refer employer-policy door first, carrying the same safe returnTo, and the
// work-email sign-in sits behind that door. The journey follows the product: it asserts the door, then the
// work-email form the door opens, and then that a work email really signs in from there.
import { expect, seededCookie, SEEDED_REFERRER_EMAIL, test } from "./fixtures";
import { settleConsent } from "./consent";

/** The role choice, the door's commit, and the destination the door carries into sign-in. */
const DOOR = "/refer?returnTo=%2Freferrer-setup";
const SIGN_IN_AFTER_DOOR = "/sign-in?intent=referrer&returnTo=%2Freferrer-setup";

test("referrers sign in with a work email only", async ({ page }) => {
  await page.goto("/sign-in");
  await settleConsent(page);
  await page.getByRole("button", { name: /Give a referral/ }).click();
  // The role choice opens the door rather than switching the page in place, so no same-page aria-pressed
  // state exists to assert any more: what replaced it is this navigation, and the policy question behind it.
  await expect(page).toHaveURL(DOOR);
  await expect(page.getByTestId("refer-door")).toBeVisible();
  await expect(page.getByTestId("refer-policy")).toBeVisible();
  // Yes carries the same safe destination into the work-email sign-in.
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByTestId("refer-commit")).toHaveAttribute("href", SIGN_IN_AFTER_DOOR);
  await page.getByTestId("refer-commit").click();
  await expect(page).toHaveURL(SIGN_IN_AFTER_DOOR);
  await expect(page.getByLabel("Company email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send sign-in code" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue with/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Continue with/ })).toHaveCount(0);
  await expect(page.getByLabel(/password/i)).toHaveCount(0);
  // D-494: the returning referrer's password path is the work email only.
  await page.getByRole("button", { name: "Sign in with password instead" }).click();
  await expect(page.getByLabel("Work email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue with/ })).toHaveCount(0);
});

// The same journey end to end, because a door that only navigates proves nothing about signing in: the work
// email is accepted, the code step answers, and the session lands on the referrer's own page. Only the OTP
// provider boundary is simulated - the send is fulfilled and the verify lands the seeded verified referrer's
// genuine local session (the pattern mobile-v2-release.e2e.ts already uses for this form).
test("a work-email sign-in started at the door completes", async ({ page, baseURL }) => {
  await page.route("**/api/auth/otp/send", route => route.fulfill({ json: { sent: true } }));
  await page.route("**/api/auth/otp/verify", async route => {
    await page.context().addCookies([{ name: "app_session_id", value: seededCookie(SEEDED_REFERRER_EMAIL), url: baseURL! }]);
    await route.fulfill({ json: { signedIn: true } });
  });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: /Give a referral/ }).click();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await page.getByTestId("refer-commit").click();
  await page.getByLabel(/^(Work email|Company email)$/).fill(SEEDED_REFERRER_EMAIL);
  await page.getByRole("button", { name: /^Send (sign-in code|my code)$/ }).click();
  await page.getByLabel("Six-digit code").fill("123456");
  await page.getByRole("button", { name: "Verify & sign in" }).click();
  // D-494 on AUTH-password-everyone-release: a first code sign-in offers the optional passkey step and then
  // the save-password sheet; decline each as a person would with Not now, then land.
  for (let step = 0; step < 4 && !new URL(page.url()).pathname.startsWith("/referrer-setup"); step += 1) {
    const notNow = page.getByRole("button", { name: "Not now", exact: true }).first();
    await Promise.race([
      notNow.waitFor({ state: "visible", timeout: 15_000 }).catch(() => undefined),
      page.waitForURL(/\/referrer-setup/, { timeout: 15_000 }).catch(() => undefined),
    ]);
    if (new URL(page.url()).pathname.startsWith("/referrer-setup")) break;
    if (await notNow.isVisible().catch(() => false)) {
      await notNow.click();
      await page.waitForTimeout(200);
    }
  }
  await expect(page).toHaveURL(/\/referrer-setup/);
});

// REFER-door-arrival-return (D-1269): a referral-request email link keeps its request through the door and sign-in.
test("a referral-request email link keeps its request through the door and sign-in", async ({ page }) => {
  const arrival = "/refer?company=OpenAI&request=901&role=Forward+Deployment+Strategy&location=San+Francisco&employment=Full-time&posted=2+days+ago";
  const expected = "/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D901";
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto(arrival);
    await expect(page.getByTestId("refer-request-card")).toBeVisible();
    const header = page.getByRole("navigation", { name: "Site" });
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", expected);
    const card = page.getByTestId("refer-request-card");
    await expect(card.getByRole("link", { name: "Accept", exact: true })).toHaveAttribute("href", expected);
    await expect(card.getByRole("link", { name: "Pass", exact: true })).toHaveAttribute("href", expected);
    await page.getByRole("button", { name: "Yes", exact: true }).click();
    await expect(page.getByTestId("refer-commit")).toHaveAttribute("href", expected);
    await page.getByTestId("refer-commit").click();
    await expect(page).toHaveURL(/\/sign-in\?intent=referrer&returnTo=%2Freferrer%3Frequest%3D901$/);
    await expect(page.getByLabel(/^(Work email|Company email)$/)).toBeVisible();
  }
});
