// Journey 5: referrers sign in with the work-email account only (D-030, D-494).
// "Give a referral" offers the work-email code first and the work-email password
// path, with no social or personal-email option.
import { expect, test } from "./fixtures";

test("referrers sign in with a work email only", async ({ page }) => {
  await page.goto("/sign-in");
  const giveReferral = page.getByRole("button", { name: /Give a referral/ });
  await giveReferral.click();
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
