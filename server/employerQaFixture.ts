// QA-FIXTURE-employer-claimed-item (2 Jan 2027): the reviewer employer needs one claimed talent item so the
// employer surface can be verified on served bytes, and a claimed item costs credits (5 per unlock).
//
// No money moves and nothing is invented. The fixture account receives one ordinary starter pack (10 credits,
// the smallest pack that exists) recorded as a real `employerPaymentFulfillments` row with `provider: "qa_fixture"`,
// so the daily credit arithmetic - credits - creditDebt = credited pack credits - refunded credits - unlock spend
// - sponsorship spend (server/dailyMoneyCheck.ts, employer_credit_balance_mismatch) - still balances without
// excluding the account from the money check. Excluding it instead would hide a real problem on an account that
// can hold real credits one day.
//
// The row is marked twice for whoever reads it later: the provider is `qa_fixture` (never `razorpay`), and the
// employer account itself carries a name and evidence version that say fixture in the admin employer list
// (server/db.ts listEmployerApplications selects companyName and evidenceVersion). A fixture that looks like a
// real employer with real credits is the failure this whole job is fixing, so it is not recreated one layer down.
import { and, eq, sql } from "drizzle-orm";
import { employerAccounts, employerPaymentFulfillments } from "../drizzle/schema";
import { UNLOCK_CREDIT_PACKS, type getDb } from "./db";

/** The one account this module may ever touch. Fixed, like the reviewer identities themselves. */
export const QA_EMPLOYER_EMAIL = "employer@reviewer.skipwait.me";
/** The provider label that marks a row as fixture money, never a real payment. */
export const QA_FIXTURE_PROVIDER = "qa_fixture";
/** Fixed idempotency keys: one grant per fixture account, for ever. */
export const QA_FIXTURE_CHECKOUT_KEY = "qa-fixture-employer-starter";
export const QA_FIXTURE_RECEIPT = "qa-fixture-employer-starter";
/** What the admin employer list shows. */
export const QA_FIXTURE_COMPANY_NAME = "Demo Employer - QA fixture (not a real company)";
export const QA_FIXTURE_EVIDENCE_VERSION = "qa-fixture-v1";
/** The pack the fixture grants: the smallest real one, so the credit arithmetic matches the catalog. */
export const QA_FIXTURE_PACK = "starter" as const;

const normalize = (email: string | null | undefined) => (email ?? "").trim().toLowerCase();

/** The drizzle handle the caller already holds, in the same shape scripts/seed-test-accounts.ts uses. */
type FixtureDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type QaEmployerFixtureResult = { granted: boolean; credits: number };

/**
 * Give the reviewer employer its one marked starter pack, exactly once, and mark the account as a fixture.
 * Refuses any account that is not the fixed reviewer employer: a fixture grant must never be reachable by a
 * real employer, so the guard is the account's own email, not a flag a caller could set.
 */
export async function ensureQaEmployerFixtureGrant(db: FixtureDb, input: { userId: number; email: string | null | undefined }): Promise<QaEmployerFixtureResult> {
  if (normalize(input.email) !== QA_EMPLOYER_EMAIL) throw new Error("refusing to grant QA fixture credits to an account that is not the reviewer employer");
  const credits = UNLOCK_CREDIT_PACKS[QA_FIXTURE_PACK].credits;
  return db.transaction(async tx => {
    const account = (await tx.select().from(employerAccounts).where(eq(employerAccounts.userId, input.userId)).limit(1).for("update"))[0];
    if (!account) throw new Error("refusing to grant QA fixture credits: the reviewer employer has no employer account");
    await tx.update(employerAccounts)
      .set({ companyName: QA_FIXTURE_COMPANY_NAME, evidenceVersion: QA_FIXTURE_EVIDENCE_VERSION })
      .where(eq(employerAccounts.id, account.id));
    const existing = (await tx.select({ id: employerPaymentFulfillments.id }).from(employerPaymentFulfillments)
      .where(and(eq(employerPaymentFulfillments.userId, input.userId), eq(employerPaymentFulfillments.checkoutKey, QA_FIXTURE_CHECKOUT_KEY)))
      .limit(1))[0];
    if (existing) return { granted: false, credits: account.credits };
    await tx.insert(employerPaymentFulfillments).values({
      provider: QA_FIXTURE_PROVIDER,
      providerOrderId: null,
      checkoutKey: QA_FIXTURE_CHECKOUT_KEY,
      fingerprint: QA_FIXTURE_CHECKOUT_KEY,
      providerReceipt: QA_FIXTURE_RECEIPT,
      providerPaymentId: null,
      userId: input.userId,
      pack: QA_FIXTURE_PACK,
      // Nothing was charged, and the row says so. No check compares this to the catalog price; the pack is what
      // the credit arithmetic reads.
      amount: 0,
      currency: "INR",
      status: "credited",
      attemptCount: 0,
      creditedAt: new Date(),
    });
    await tx.update(employerAccounts).set({ credits: sql`${employerAccounts.credits} + ${credits}` }).where(eq(employerAccounts.id, account.id));
    return { granted: true, credits: account.credits + credits };
  });
}

/** How the fixture is removed: the user row cascades to the employer account and the fulfillment row. */
export const QA_FIXTURE_REMOVAL = "delete the reviewer_employer user row; employerAccounts.userId and employerPaymentFulfillments.userId both cascade";
