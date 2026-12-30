// Journey 5: referrers sign in with the work-email account only (D-030, D-494).
// "Give a referral" offers the work-email code first and the work-email password
// path, with no social or personal-email option.
import { expect, test } from "./fixtures";

test("referrers sign in with a work email only", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: /Give a referral/ }).click();
  // REFER-signin-role-door (D-1800000; D-508 (5), D-511 (1)): the shared /sign-in role choice
  // meets the /refer employer-policy door first; its commit opens the work-email-only form.
  await expect(page).toHaveURL(/\/refer\?returnTo=%2Freferrer-setup$/);
  await expect(page.getByText(/Does your company let you refer someone/i)).toBeVisible();
  await page.getByTestId("refer-commit").click();
  await expect(page).toHaveURL(/\/sign-in\?intent=referrer&returnTo=%2Freferrer-setup$/);
  const giveReferral = page.getByRole("button", { name: /Give a referral/ });
  await expect(giveReferral).toHaveAttribute("aria-pressed", "true");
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
