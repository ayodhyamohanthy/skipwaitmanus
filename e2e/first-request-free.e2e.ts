// FIRST-REQUEST-FREE (2 Jan 2027, owner): the first referral request on an account needs no card, and from the second
// onward a verified card is required.
//
// The refusal itself is covered in server/firstRequestFree.test.ts, not here, and the reason is the environment: the e2e
// server runs with FREE_CREDITS_REQUIRE_CARD_VALIDATION unset (serverEnv spreads process.env and no workflow sets it), and
// with the card check off there is no card to add, so the refusal is correctly absent here. A journey that expected it
// would be asserting behaviour this environment deliberately does not have. What the journeys prove is what e2e can: the
// free request goes through with no card on the account, and an account that carries a card is unaffected.
//
// The send goes through the shared sendAsk helper rather than a bare click: a click that sends nothing leaves only an
// inline reason beside Send, and sendAsk reads that reason into the failure instead of timing out blind.
import mysql from "mysql2/promise";
import { settleConsent } from "./consent";
import { attachResume, devSignIn, expect, sendAsk, test, writeAsk } from "./fixtures";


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
    const [result] = await connection.execute(
      "UPDATE tokenBalances b JOIN users u ON u.id = b.userId SET b.cardValidatedAt = NOW() WHERE u.email = ? AND b.role = 'job_seeker'",
      [email],
    );
    // The wallet row is created by the first request, not by sign-in, so an update that matches no row would leave the
    // account cardless and fail the second request for the wrong reason. It did exactly that; this refuses to pass silently.
    const marked = Number((result as { affectedRows?: number }).affectedRows ?? 0);
    if (marked !== 1) throw new Error(`markCardValidated matched ${marked} wallet rows for ${email}, so no card was set`);
  } finally {
    await connection.end();
  }
}

/** The composer's full path: consent, the job link and reasons, a resume, then Send. */
async function compose(page: Parameters<typeof settleConsent>[0]) {
  await page.goto("/ask");
  await settleConsent(page);
  await writeAsk(page);
  await attachResume(page);
}

test("the first referral request goes through with no card on the account", async ({ context, page }) => {
  await devSignIn(context);
  await compose(page);
  const sent = await sendAsk(page);
  expect(sent.status, "the first request is accepted without a card").toBeGreaterThanOrEqual(200);
  expect(sent.status, "the first request is accepted without a card").toBeLessThan(300);
  await expect(page.getByTestId("ask-send-error")).toHaveCount(0);
});

test("an account that already has a card is unaffected", async ({ context, page }) => {
  const { email } = await devSignIn(context);
  await compose(page);
  const first = await sendAsk(page);
  expect(first.status, "the free request is accepted").toBeLessThan(300);
  // Marked after the first request, because that is what creates the wallet row this update has to match.
  await markCardValidated(email);
  await compose(page);
  const second = await sendAsk(page);
  expect(second.status, "request 2 with a card is accepted").toBeGreaterThanOrEqual(200);
  expect(second.status, "request 2 with a card is accepted").toBeLessThan(300);
  await expect(page.getByTestId("ask-send-error")).toHaveCount(0);
});
