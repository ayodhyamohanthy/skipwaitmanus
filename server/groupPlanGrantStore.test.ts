// GROUP-grants (§6.6, D-413): the real grant/spend/withdraw store over the in-memory drizzle store,
// so row locks, compare-and-set updates, receipts and the ledger are exercised as they run in MySQL.
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  bandedReferralBalances, canonicalPeople, groupPlanAllocations, groupPlanGrantReceipts, groupPlanGroups,
  groupPlanOrders, groupPlanPaymentComponents, operationalActivityLogs, tokenBalances, tokenTransactions,
  users, verifiedLoginAliases,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createGroupPlanGrantStore } from "./groupPlanGrantStore";
import { grantGroupAllocation, withdrawGroupAllocation, groupProviderTermKey, groupPurchaseLotKey, groupIncludedCycleKey } from "./groupPlanGrants";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const NOW = new Date("2026-12-16T10:00:00.000Z");
const TERM_START = "2026-12-10T00:00:00.000Z";
const TERM_END = "2027-01-10T00:00:00.000Z";
// D-413 (4): the seat term starts at the candidate claim, not at payment.
const CLAIMED_AT = "2026-12-11T09:00:00.000Z";
const SEAT_END = "2027-01-11T09:00:00.000Z";
const SITE = "group-proof", ENVIRONMENT = "test", SUB = "sub-group-1", INVOICE = "inv-1";
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ALLOCATION = "11111111-1111-4111-8111-111111111111";
const PLAN_COMPONENT = "22222222-2222-4222-8222-222222222222";
const REFERRAL_COMPONENT = "33333333-3333-4333-8333-333333333333";
const BUYER_USER = 3, BUYER_PERSON = 1, CANDIDATE_USER = 11, CANDIDATE_PERSON = 7, ALIAS_ID = 9, WALLET_ID = 30;
const CANDIDATE2_USER = 12, CANDIDATE2_PERSON = 8, ALIAS2_ID = 10, WALLET2_ID = 31;
const ALLOCATION2 = "11111111-1111-4111-8111-111111111112";

const iso = (value: string | null) => value === null ? null : new Date(value);

function seed(over: { allocationState?: string; refunded?: boolean; twoSeats?: boolean } = {}) {
  const claimed = over.allocationState !== "paid";
  const state = over.allocationState ?? "claimed";
  const second = over.twoSeats === true;
  store.reset([
    [canonicalPeople, [full(canonicalPeople, { id: BUYER_PERSON }), full(canonicalPeople, { id: CANDIDATE_PERSON }),
      ...(second ? [full(canonicalPeople, { id: CANDIDATE2_PERSON })] : [])]],
    [users, [full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false }), full(users, { id: CANDIDATE_USER, canonicalPersonId: CANDIDATE_PERSON, suspended: false }),
      ...(second ? [full(users, { id: CANDIDATE2_USER, canonicalPersonId: CANDIDATE2_PERSON, suspended: false })] : [])]],
    [verifiedLoginAliases, [full(verifiedLoginAliases, { id: ALIAS_ID, provider: "workos", subject: "s1", openId: "o1", canonicalPersonId: CANDIDATE_PERSON, canonicalUserId: CANDIDATE_USER, verifiedAt: new Date(TERM_START) }),
      ...(second ? [full(verifiedLoginAliases, { id: ALIAS2_ID, provider: "workos", subject: "s2", openId: "o2", canonicalPersonId: CANDIDATE2_PERSON, canonicalUserId: CANDIDATE2_USER, verifiedAt: new Date(TERM_START) })] : [])]],
    [tokenBalances, [full(tokenBalances, { id: WALLET_ID, userId: CANDIDATE_USER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" }),
      ...(second ? [full(tokenBalances, { id: WALLET2_ID, userId: CANDIDATE2_USER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" })] : [])]],
    [bandedReferralBalances, []],
    [tokenTransactions, []],
    [operationalActivityLogs, []],
    [groupPlanGrantReceipts, []],
    [groupPlanGroups, [full(groupPlanGroups, { id: GROUP, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER, site: SITE, environment: ENVIRONMENT, createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) })]],
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: BUYER_PERSON, kind: "initial", state: "paid", site: SITE,
      environment: ENVIRONMENT, currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "v1", catalogVersion: "v1",
      idempotencyKey: "k".repeat(64), recipientCount: second ? 2 : 1, subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900),
      normalizedRecipients: [], createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })]],
    [groupPlanPaymentComponents, [
      full(groupPlanPaymentComponents, { id: PLAN_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring", itemPriceId: bandedPlanItemPriceId("mid_to_senior", "INR"), quantity: BigInt(second ? 2 : 1), amount: BigInt(89900), currency: "INR", state: "paid", idempotencyKey: "p".repeat(64), providerSubscriptionId: SUB, providerInvoiceId: "inv-plan", termStart: new Date(TERM_START), termEnd: new Date(TERM_END), paidAt: new Date(TERM_START), createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) }),
      full(groupPlanPaymentComponents, { id: REFERRAL_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "referrals", kind: "one_time", itemPriceId: bandedReferralItemPriceId("mid", "INR"), quantity: BigInt(2), amount: BigInt(39800), currency: "INR", state: "paid", idempotencyKey: "r".repeat(64), providerInvoiceId: INVOICE, paidAt: new Date(TERM_START), createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) }),
    ]],
    [groupPlanAllocations, [full(groupPlanAllocations, {
      id: ALLOCATION, groupId: GROUP, orderId: ORDER, recipientIndex: 0, normalizedEmail: "asha@example.test",
      buyerCanonicalPersonId: BUYER_PERSON, candidateCanonicalPersonId: CANDIDATE_PERSON,
      verifiedAliasId: claimed || over.allocationState === "paid" ? ALIAS_ID : null,
      plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }], currency: "INR",
      subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900), state,
      paymentComponentId: PLAN_COMPONENT, paidAt: new Date(TERM_START),
      claimedAt: claimed ? new Date(CLAIMED_AT) : null,
      refundedAt: over.refunded ? new Date("2026-12-15T09:00:00.000Z") : null,
      createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    }), ...(second ? [full(groupPlanAllocations, {
      id: ALLOCATION2, groupId: GROUP, orderId: ORDER, recipientIndex: 1, normalizedEmail: "ben@example.test",
      buyerCanonicalPersonId: BUYER_PERSON, candidateCanonicalPersonId: CANDIDATE2_PERSON, verifiedAliasId: ALIAS2_ID,
      plan: "mid_to_senior", extras: [], currency: "INR",
      subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900), state: "claimed",
      paymentComponentId: PLAN_COMPONENT, paidAt: new Date(TERM_START), claimedAt: new Date(CLAIMED_AT),
      createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })] : [])]],
  ]);
}

beforeEach(() => seed());

const grant = () => grantGroupAllocation(createGroupPlanGrantStore(store.db as never), { allocationId: ALLOCATION, now: NOW });

describe("group grant store", () => {
  it("grants the term's included and purchased units once, with receipts and ledger rows", async () => {
    const plan = await grant();
    expect(plan.status).toBe("grant");
    const wallet = store.rows(tokenBalances)[0]!;
    // GROUP-qa gap 1: the shared provider subscription id is never stored on a candidate wallet.
    expect(wallet).toMatchObject({ plan: "mid_to_senior", subscriptionId: null, subscriptionStatus: "active",
      subscriptionCurrentTermStart: new Date(CLAIMED_AT), subscriptionCurrentTermEnd: new Date(SEAT_END) });
    const balances = store.rows(bandedReferralBalances);
    expect(balances.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 3, purchasedRemaining: 2 });
    expect(balances.find(row => row.level === "senior")).toMatchObject({ includedRemaining: 2 });
    const receipts = store.rows(groupPlanGrantReceipts);
    expect(receipts.map(row => row.grantKind).sort()).toEqual(["included", "included", "purchased"]);
    expect(receipts.find(row => row.grantKind === "purchased")?.providerTermKey)
      .toBe(groupPurchaseLotKey(SITE, ENVIRONMENT, INVOICE, REFERRAL_COMPONENT));
    expect(receipts.find(row => row.grantKind === "included" && row.level === "mid")?.providerTermKey)
      .toBe(groupProviderTermKey(SITE, ENVIRONMENT, SUB, new Date(CLAIMED_AT)));
    expect(store.rows(tokenTransactions).every(row => row.userId === CANDIDATE_USER && row.kind === "plan_grant" || row.kind === "purchase")).toBe(true);
    expect(store.rows(groupPlanAllocations)[0]?.state).toBe("active");
  });

  it("grants two seats that share one plan component and one provider subscription id (GROUP-qa gap 1)", async () => {
    seed({ twoSeats: true });
    const grantStore = createGroupPlanGrantStore(store.db as never);
    expect((await grantGroupAllocation(grantStore, { allocationId: ALLOCATION, now: NOW })).status).toBe("grant");
    expect((await grantGroupAllocation(grantStore, { allocationId: ALLOCATION2, now: NOW })).status).toBe("grant");
    const wallets = store.rows(tokenBalances);
    expect(wallets).toHaveLength(2);
    expect(wallets.every(wallet => wallet.subscriptionId === null && wallet.plan === "mid_to_senior")).toBe(true);
    expect(store.rows(groupPlanGrantReceipts).filter(row => row.allocationId === ALLOCATION2).map(row => row.grantKind).sort())
      .toEqual(["included", "included"]);
  });

  it("replays the same term as a duplicate with no second ledger row or balance refill", async () => {
    await grant();
    const ledgerBefore = store.rows(tokenTransactions).length;
    const again = await grant();
    expect(again.status).toBe("duplicate");
    expect(store.rows(tokenTransactions)).toHaveLength(ledgerBefore);
    expect(store.rows(bandedReferralBalances).find(row => row.level === "mid")).toMatchObject({ includedRemaining: 3, purchasedRemaining: 2 });
  });

  it("withdraws only the unspent units after a refund and leaves a spent shortfall surfaced", async () => {
    await grant();
    // One purchased unit was spent before the refund: record it as a ledger debit that the store counts.
    const purchase = store.rows(tokenTransactions).find(row => row.kind === "purchase")!;
    await store.db.insert(tokenTransactions).values({ userId: CANDIDATE_USER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:purchased:mid", referenceType: "referral_request", referenceId: "req#1", idempotencyKey: "spend-1", creditGrantId: Number(purchase.id), createdAt: NOW } as never);
    // The real banded spend decrements the purchased balance; mirror that so the lot has 1 left.
    const midBalance = store.rows(bandedReferralBalances).find(row => row.level === "mid")!;
    await store.db.update(bandedReferralBalances).set({ purchasedRemaining: 1 }).where(eq(bandedReferralBalances.id, Number(midBalance.id)));
    // Mark the allocation refunded in the store (the refund path does this).
    await store.db.update(groupPlanAllocations).set({ state: "refunded", refundedAt: new Date("2026-12-15T09:00:00.000Z") }).where(eq(groupPlanAllocations.id, ALLOCATION));
    const withdrawal = await withdrawGroupAllocation(createGroupPlanGrantStore(store.db as never), { allocationId: ALLOCATION, now: NOW });
    expect(withdrawal.status).toBe("withdraw");
    expect(withdrawal.shortfall).toBe(true);
    expect(withdrawal.lines.map(line => [line.kind, line.level, line.units]).sort())
      .toEqual([["included", "mid", 3], ["included", "senior", 2], ["purchased", "mid", 1]]);
    const balances = store.rows(bandedReferralBalances);
    expect(balances.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 0 });
    expect(store.rows(tokenTransactions).some(row => row.kind === "withdrawal_refund" && row.tokenCount === -1)).toBe(true);
  });

  // D-1358 (GROUP-purchased-spend-reversal): a spend that was returned by a withdrawal is not
  // spent, so the restored unit is withdrawn too and no shortfall is reported.
  it("withdraws a returned purchased unit with no shortfall", async () => {
    await grant();
    const purchase = store.rows(tokenTransactions).find(row => row.kind === "purchase")!;
    await store.db.insert(tokenTransactions).values(full(tokenTransactions, {
      id: 601, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: -1, kind: "credit_spend",
      source: "banded:purchased:mid", referenceType: "referral_request", referenceId: "req#1",
      idempotencyKey: "spend-1", creditGrantId: Number(purchase.id), createdAt: NOW,
    }) as never);
    await store.db.insert(tokenTransactions).values(full(tokenTransactions, {
      id: 602, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: 1, kind: "withdrawal_refund",
      source: "banded:purchased:mid", referenceType: "referral_request", referenceId: "req#refund1",
      idempotencyKey: "return-1", reversesTransactionId: 601, creditGrantId: Number(purchase.id), createdAt: NOW,
    }) as never);
    await store.db.update(groupPlanAllocations).set({ state: "refunded", refundedAt: new Date("2026-12-15T09:00:00.000Z") }).where(eq(groupPlanAllocations.id, ALLOCATION));
    const withdrawal = await withdrawGroupAllocation(createGroupPlanGrantStore(store.db as never), { allocationId: ALLOCATION, now: NOW });
    expect(withdrawal.status).toBe("withdraw");
    expect(withdrawal.shortfall).toBe(false);
    expect(withdrawal.lines.map(line => [line.kind, line.level, line.units]).sort())
      .toEqual([["included", "mid", 3], ["included", "senior", 2], ["purchased", "mid", 2]]);
    expect(store.rows(bandedReferralBalances).find(row => row.level === "mid")).toMatchObject({ purchasedRemaining: 0 });
    expect(store.rows(tokenTransactions).some(row => row.kind === "withdrawal_refund" && row.tokenCount === -2)).toBe(true);
  });
});
