// FIRST-REQUEST-FREE (2 Jan 2027, owner): the first referral request on an account needs no card, and from the second
// onward a verified card is required. Three journeys, one per half of the rule: the free one goes through, the second
// is refused and says why in those words, and an account that already has a card is unaffected.
import mysql from "mysql2/promise";
import { devSignIn, expect, isAskPost, test, writeAsk } from "./fixtures";

const SEND = { name: "Send referral request" };
const REFUSAL = "That was your free first request. To send another, add a card in Plans.";

/** D-079: mark the account's seeker wallet card-validated the way the provider's webhook would. */
async function markCardValidated(email: string) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  const connection = await mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || "3306"),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
  });
  try {
    await connection.execute(
      "UPDATE tokenBalances b JOIN users u ON u.id = b.userId SET b.cardValidatedAt = NOW() WHERE u.email = ? AND b.role = 'job_seeker'",
      [email],
    );
  } finally {
    await connection.end();
  }
}

test("the first referral request goes through with no card on the account", async ({ context, page }) => {
  const statuses: number[] = [];
  page.on("response", response => { if (isAskPost(response.request())) statuses.push(response.status()); });
  await devSignIn(context);
  await page.goto("/ask");
  await writeAsk(page);
  await page.getByRole("button", SEND).click();
  // The request reaches the server and is accepted; the card refusal never appears.
  await expect.poll(() => statuses.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  expect(statuses[0], "the first request is accepted without a card").toBeLessThan(300);
  await expect(page.getByText(REFUSAL)).toHaveCount(0);
});

test("the second request is refused, and the refusal names the second request rather than a balance", async ({ context, page }) => {
  const statuses: number[] = [];
  page.on("response", response => { if (isAskPost(response.request())) statuses.push(response.status()); });
  const { email } = await devSignIn(context);
  await page.goto("/ask");
  await writeAsk(page);
  await page.getByRole("button", SEND).click();
  await expect.poll(() => statuses.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  expect(statuses[0]).toBeLessThan(300);
  // The account has now asked once and still has no card, so the next one is refused for the card.
  await page.goto("/ask");
  await writeAsk(page);
  await page.getByRole("button", SEND).click();
  await expect(page.getByText(REFUSAL)).toBeVisible({ timeout: 20_000 });
  // It never blames a balance: that would send someone to buy a pack that cannot help them.
  await expect(page.getByText(/no referral credits left/i)).toHaveCount(0);
  expect(statuses.length, "only the free request reached the server").toBe(1);
  expect(email).toMatch(/@example\.com$/);
});

test("an account that already has a card is unaffected", async ({ context, page }) => {
  const statuses: number[] = [];
  page.on("response", response => { if (isAskPost(response.request())) statuses.push(response.status()); });
  const { email } = await devSignIn(context);
  await markCardValidated(email);
  for (const attempt of [1, 2]) {
    await page.goto("/ask");
    await writeAsk(page);
    await page.getByRole("button", SEND).click();
    await expect.poll(() => statuses.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(attempt);
    expect(statuses[attempt - 1], `request ${attempt} with a card is accepted`).toBeLessThan(300);
    await expect(page.getByText(REFUSAL)).toHaveCount(0);
  }
});
