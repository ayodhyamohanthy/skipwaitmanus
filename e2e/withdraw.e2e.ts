// Journey 4: withdrawing before pickup returns the referral. The balance, read
// as the screen labels it (D-180), goes back up by the cost the compose screen
// quoted.
import { attachResume, dismissBothRolesPromptIfShown, expectCreated, devSignIn, expect, quotedCost, readBalance, REFERRER_COMPANY, sendAsk, test, writeAsk } from "./fixtures";
import { settleConsent } from "./consent";

test("withdraw returns the referral", async ({ context, page }) => {
  await devSignIn(context);
  await page.goto("/ask");
  await settleConsent(page);
  const before = await readBalance(page);
  await writeAsk(page);
  const cost = await quotedCost(page);
  await attachResume(page);
  const { status } = await sendAsk(page);
  expectCreated(status);
  await expect(page.getByText(`Referral request sent to ${REFERRER_COMPANY}.`)).toBeVisible();
  await dismissBothRolesPromptIfShown(page);
  await expect.poll(() => readBalance(page)).toBe(before - cost);

  await page.getByRole("link", { name: "See my referrals" }).click();
  await page.getByRole("link", { name: "View referral" }).click();
  await expect(page).toHaveURL(/\/conversation\/\d+/);
  await page.getByRole("button", { name: "Withdraw request" }).click();
  // The confirmation is an inline group, not a dialog (SeekerConversation.tsx).
  await page.getByRole("group", { name: "Withdraw this request" }).getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByText("Withdrawn", { exact: true }).first()).toBeVisible();

  await page.reload();
  await expect.poll(() => readBalance(page)).toBe(before);
});
