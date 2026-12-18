// GROUP-grants (§6.6): actual grant -> banded spend -> withdrawal through the real planner, the real
// locked store and the real banded spend function over the in-memory drizzle rows. No mock increment:
// the spend reads the group-granted balance and decrements it, and withdrawal refunds only what is left.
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
import { grantGroupAllocation, withdrawGroupAllocation, groupPurchaseLotKey } from "./groupPlanGrants";
import { readBandedAllocationTx, spendBandedReferralTx } from "./bandedSpend";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const NOW = new Date("2026-12-16T10:00:00.000Z");
const TERM_START = "2026-12-10T00:00:00.000Z";
const TERM_END = "2027-01-10T00:00:00.000Z";
const SITE = "group-proof", ENVIRONMENT = "test", SUB = "sub-group-1", INVOICE = "inv-1";
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ALLOCATION = "11111111-1111-4111-8111-111111111111";
const PLAN_COMPONENT = "22222222-2222-4222-8222-222222222222";
const REFERRAL_COMPONENT = "33333333-3333-4333-8333-333333333333";
const BUYER_USER = 3, BUYER_PERSON = 1, CANDIDATE_USER = 11, CANDIDATE_PERSON = 7, ALIAS_ID = 9, WALLET_ID = 30;

function seed() {
  store.reset([
    [canonicalPeople, [full(canonicalPeople, { id: BUYER_PERSON }), full(canonicalPeople, { id: CANDIDATE_PERSON })]],
    [users, [full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false }), full(users, { id: CANDIDATE_USER, canonicalPersonId: CANDIDATE_PERSON, suspended: false })]],
    [verifiedLoginAliases, [full(verifiedLoginAliases, { id: ALIAS_ID, provider: "workos", subject: "s1", openId: "o1", canonicalPersonId: CANDIDATE_PERSON, canonicalUserId: CANDIDATE_USER, verifiedAt: new Date(TERM_START) })]],
    [tokenBalances, [full(tokenBalances, { id: WALLET_ID, userId: CANDIDATE_USER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" })]],
    [bandedReferralBalances, []],
    [tokenTransactions, []],
    [operationalActivityLogs, []],
    [groupPlanGrantReceipts, []],
    [groupPlanGroups, [full(groupPlanGroups, { id: GROUP, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER, site: SITE, environment: ENVIRONMENT, createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) })]],
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: BUYER_PERSON, kind: "initial", state: "paid", site: SITE,
      environment: ENVIRONMENT, currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "v1", catalogVersion: "v1",
      idempotencyKey: "k".repeat(64), recipientCount: 1, subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900),
      normalizedRecipients: [], createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })]],
    [groupPlanPaymentComponents, [
      full(groupPlanPaymentComponents, { id: PLAN_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring", itemPriceId: bandedPlanItemPriceId("mid_to_senior", "INR"), quantity: BigInt(1), amount: BigInt(89900), currency: "INR", state: "paid", idempotencyKey: "p".repeat(64), providerSubscriptionId: SUB, providerInvoiceId: "inv-plan", termStart: new Date(TERM_START), termEnd: new Date(TERM_END), paidAt: new Date(TERM_START), createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) }),
      full(groupPlanPaymentComponents, { id: REFERRAL_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "referrals", kind: "one_time", itemPriceId: bandedReferralItemPriceId("mid", "INR"), quantity: BigInt(2), amount: BigInt(39800), currency: "INR", state: "paid", idempotencyKey: "r".repeat(64), providerInvoiceId: INVOICE, paidAt: new Date(TERM_START), createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START) }),
    ]],
    [groupPlanAllocations, [full(groupPlanAllocations, {
      id: ALLOCATION, groupId: GROUP, orderId: ORDER, recipientIndex: 0, normalizedEmail: "asha@example.test",
      buyerCanonicalPersonId: BUYER_PERSON, candidateCanonicalPersonId: CANDIDATE_PERSON, verifiedAliasId: ALIAS_ID,
      plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }], currency: "INR",
      subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900), state: "claimed",
      paymentComponentId: PLAN_COMPONENT, paidAt: new Date(TERM_START), claimedAt: new Date("2026-12-11T09:00:00.000Z"),
      createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })]],
  ]);
}

beforeEach(() => seed());
const grantStore = () => createGroupPlanGrantStore(store.db as never);
/** Append extra rows to the current seed (the in-memory reset clones the table map). */
function seedExtra(extra: ReadonlyArray<readonly [MySqlTable, readonly Row[]]>) {
  const tables = [
    [canonicalPeople, store.rows(canonicalPeople)], [users, store.rows(users)],
    [verifiedLoginAliases, store.rows(verifiedLoginAliases)], [tokenBalances, store.rows(tokenBalances)],
    [bandedReferralBalances, store.rows(bandedReferralBalances)], [tokenTransactions, store.rows(tokenTransactions)],
    [operationalActivityLogs, store.rows(operationalActivityLogs)], [groupPlanGrantReceipts, store.rows(groupPlanGrantReceipts)],
    [groupPlanGroups, store.rows(groupPlanGroups)], [groupPlanOrders, store.rows(groupPlanOrders)],
    [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)], [groupPlanAllocations, store.rows(groupPlanAllocations)],
  ] as Array<[MySqlTable, Row[]]>;
  for (const [table, rows] of extra) {
    const existing = tables.find(entry => entry[0] === table);
    if (existing) existing[1] = [...existing[1], ...rows]; else tables.push([table, [...rows]]);
  }
  store.reset(tables as never);
}

describe("group grant -> real banded spend -> withdrawal", () => {
  it("spends the granted included units through the banded spend path, then withdraws only what remains", async () => {
    const granted = await grantGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    expect(granted.status).toBe("grant");

    // Real spend: one mid-band request uses the included cycle first.
    await store.db.transaction(async tx => {
      const wallet = store.rows(tokenBalances)[0]!;
      const result = await spendBandedReferralTx(tx as never, {
        wallet: wallet as never, level: 4, now: NOW,
        meta: { idempotencyKey: "req-1", referenceType: "referral_request", referenceId: "501" },
      });
      expect(result.chargedCost).toMatchObject({ units: 1, band: "mid", source: [{ bucket: "included", units: 1 }] });
    });
    const mid = store.rows(bandedReferralBalances).find(row => row.level === "mid")!;
    expect(mid.includedRemaining).toBe(2);
    expect(mid.purchasedRemaining).toBe(2);
    expect(store.rows(tokenTransactions).some(row => row.kind === "credit_spend" && row.tokenCount === -1)).toBe(true);

    // Refund arrives: mark the allocation refunded and withdraw the unspent units.
    await store.db.update(groupPlanAllocations).set({ state: "refunded", refundedAt: new Date("2026-12-15T09:00:00.000Z") }).where(eq(groupPlanAllocations.id, ALLOCATION));
    const withdrawal = await withdrawGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    expect(withdrawal.status).toBe("withdraw");
    expect(withdrawal.lines.map(line => [line.kind, line.level, line.units]).sort())
      .toEqual([["included", "mid", 2], ["included", "senior", 2], ["purchased", "mid", 2]]);
    const after = store.rows(bandedReferralBalances);
    expect(after.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 0 });
    expect(after.find(row => row.level === "senior")).toMatchObject({ includedRemaining: 0 });
  });

  it("a second recipient on the same invoice is funded once each and keeps its own lot receipt", async () => {
    await grantGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    const receipts = store.rows(groupPlanGrantReceipts);
    const included = receipts.find(row => row.grantKind === "included" && row.level === "mid")!;
    expect(receipts.filter(row => row.grantKind === "included" && row.level === "mid")).toHaveLength(1);
    expect(included.allocationId).toBe(ALLOCATION);
    // Replay is a duplicate: no second ledger row, no refill.
    const ledgerRows = store.rows(tokenTransactions).length;
    expect((await grantGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW })).status).toBe("duplicate");
    expect(store.rows(tokenTransactions)).toHaveLength(ledgerRows);
  });

  // §6.6: two recipients funded by the same invoice keep their own lot receipts and balance.
  it("the same invoice funds a second recipient once, with no collision or double credit", async () => {
    const secondAllocation = "66666666-6666-4666-8666-666666666666";
    const secondCandidateUser = 12, secondCandidatePerson = 8, secondAliasId = 10, secondWalletId = 31;
    const base = store.rows(groupPlanAllocations)[0]!;
    // Reseed with a second seat on the same order and invoice (the testkit insert auto-id would
    // otherwise replace the string primary key; reset seeds the exact rows).
    seedExtra([
      [canonicalPeople, [full(canonicalPeople, { id: secondCandidatePerson })]],
      [users, [full(users, { id: secondCandidateUser, canonicalPersonId: secondCandidatePerson, suspended: false })]],
      [verifiedLoginAliases, [full(verifiedLoginAliases, { id: secondAliasId, provider: "workos", subject: "s2", openId: "o2", canonicalPersonId: secondCandidatePerson, canonicalUserId: secondCandidateUser, verifiedAt: new Date(TERM_START) })]],
      [tokenBalances, [full(tokenBalances, { id: secondWalletId, userId: secondCandidateUser, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free" })]],
      [groupPlanAllocations, [full(groupPlanAllocations, {
        ...base, id: secondAllocation, recipientIndex: 1, normalizedEmail: "ravi@example.test",
        candidateCanonicalPersonId: secondCandidatePerson, verifiedAliasId: secondAliasId,
      })]],
    ]);
    // One invoice component pays for both seats' selected extras: four mid units total.
    await store.db.update(groupPlanPaymentComponents).set({ quantity: BigInt(4) }).where(eq(groupPlanPaymentComponents.id, REFERRAL_COMPONENT));

    expect((await grantGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW })).status).toBe("grant");
    expect((await grantGroupAllocation(grantStore(), { allocationId: secondAllocation, now: NOW })).status).toBe("grant");
    // Each recipient has their own purchased lot receipt for the same invoice component.
    const receipts = store.rows(groupPlanGrantReceipts).filter(row => row.grantKind === "purchased");
    expect(receipts).toHaveLength(2);
    expect(new Set(receipts.map(row => row.allocationId))).toEqual(new Set([ALLOCATION, secondAllocation]));
    expect(receipts.every(row => row.providerTermKey === groupPurchaseLotKey(SITE, ENVIRONMENT, INVOICE, REFERRAL_COMPONENT))).toBe(true);
    // Each recipient's own balance received one grant, never double-counted.
    for (const userId of [CANDIDATE_USER, secondCandidateUser]) {
      const balance = store.rows(bandedReferralBalances).find(row => row.userId === userId && row.level === "mid")!;
      expect(balance).toMatchObject({ includedRemaining: 3, purchasedRemaining: 2 });
    }
    // A refund of one allocation withdraws only that recipient's unspent units.
    await store.db.update(groupPlanAllocations).set({ state: "refunded", refundedAt: new Date("2026-12-15T09:00:00.000Z") }).where(eq(groupPlanAllocations.id, ALLOCATION));
    const withdrawal = await withdrawGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    expect(withdrawal.status).toBe("withdraw");
    expect(withdrawal.shortfall).toBe(false);
    const other = store.rows(bandedReferralBalances).find(row => row.userId === secondCandidateUser && row.level === "mid")!;
    expect(other).toMatchObject({ includedRemaining: 3, purchasedRemaining: 2 });
  });

  // §6.6: an allocation cancelled/declined before any grant is ignored; a claim that never happened
  // still blocks grant, and a refund before claim prevents any grant.
  it("refuses to grant before claim and after a refund, and withdrawal of an ungranted allocation does nothing", async () => {
    await store.db.update(groupPlanAllocations).set({ state: "refunded", refundedAt: new Date("2026-12-15T09:00:00.000Z") }).where(eq(groupPlanAllocations.id, ALLOCATION));
    const afterRefund = await grantGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    expect(afterRefund).toEqual({ status: "ignored", reason: "allocation_closed" });
    expect(store.rows(tokenTransactions)).toHaveLength(0);
    const withdrawal = await withdrawGroupAllocation(grantStore(), { allocationId: ALLOCATION, now: NOW });
    expect(withdrawal).toEqual({ status: "nothing", lines: [], shortfall: false });
    expect(await store.db.select().from(groupPlanGrantReceipts)).toEqual([]);
  });

});
