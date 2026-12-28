import { describe, expect, it } from "vitest";
import { bandedIncludedReferralsForPlan } from "../shared/bandedGrants";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";
import type { ReferralLevel } from "../shared/planFamily";
import {
  groupCycleIdentity, groupGrantLedgerKey, groupIncludedCycleKey, groupProviderTermKey, groupPurchaseLotKey,
  groupSeatTermEnd, groupWithdrawalLedgerKey, netPurchasedSpentUnits,
  planGroupGrant, planGroupGrantWithdrawal,
  type GroupGrantAllocationFacts, type GroupGrantBalanceFacts, type GroupGrantComponentFacts,
  type GroupGrantFacts, type GroupGrantReceiptFacts, type GroupGrantWalletFacts,
} from "./groupPlanGrants";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const TERM_START = new Date("2026-12-10T00:00:00.000Z");
const TERM_END = new Date("2027-01-10T00:00:00.000Z");
// D-413 (4): the seat term starts at the candidate claim, not at payment.
const CLAIMED_AT = new Date("2026-12-11T09:00:00.000Z");
const SEAT_END = new Date("2027-01-11T09:00:00.000Z");
const SITE = "group-proof", ENVIRONMENT = "test" as const, SUB = "sub-group-1", INVOICE = "inv-1";
const ALLOCATION = "11111111-1111-4111-8111-111111111111";
const PLAN_COMPONENT = "22222222-2222-4222-8222-222222222222";
const REFERRAL_COMPONENT = "33333333-3333-4333-8333-333333333333";

const allocation = (patch: Partial<GroupGrantAllocationFacts> = {}): GroupGrantAllocationFacts => ({
  id: ALLOCATION, groupId: "44444444-4444-4444-8444-444444444444", orderId: "55555555-5555-4555-8555-555555555555",
  site: SITE, environment: ENVIRONMENT, state: "claimed", plan: "mid_to_senior", currency: "INR",
  extras: [{ level: "mid", quantity: 2 }], candidateCanonicalPersonId: 7, verifiedAliasId: 9,
  claimedAt: CLAIMED_AT, paidAt: new Date("2026-12-10T08:00:00.000Z"),
  paymentComponentId: PLAN_COMPONENT, ...patch,
});
const planComponent = (patch: Partial<GroupGrantComponentFacts> = {}): GroupGrantComponentFacts => ({
  id: PLAN_COMPONENT, purpose: "plan", kind: "recurring", itemPriceId: bandedPlanItemPriceId("mid_to_senior", "INR"),
  quantity: 1, currency: "INR", state: "paid", providerInvoiceId: "inv-plan", providerSubscriptionId: SUB,
  termStart: TERM_START, termEnd: TERM_END, paidAt: new Date("2026-12-10T08:00:00.000Z"), ...patch,
});
const referralComponent = (level: ReferralLevel, quantity: number, patch: Partial<GroupGrantComponentFacts> = {}): GroupGrantComponentFacts => ({
  id: REFERRAL_COMPONENT, purpose: "referrals", kind: "one_time", itemPriceId: bandedReferralItemPriceId(level, "INR"),
  quantity, currency: "INR", state: "paid", providerInvoiceId: INVOICE, providerSubscriptionId: null,
  termStart: null, termEnd: null, paidAt: new Date("2026-12-10T08:00:00.000Z"), ...patch,
});
const wallet = (patch: Partial<GroupGrantWalletFacts> = {}): GroupGrantWalletFacts => ({
  id: 3, userId: 7, plan: "free", balance: 0, monthlyCreditsRemaining: 3, subscriptionId: null,
  subscriptionStatus: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null, ...patch,
});
const facts = (patch: Partial<GroupGrantFacts> = {}): GroupGrantFacts => ({
  allocation: allocation(), components: [planComponent(), referralComponent("mid", 2)], siblings: [],
  accountAvailable: true, wallet: wallet(), balances: [], receipts: [], now: NOW, ...patch,
});
const termKey = () => groupProviderTermKey(SITE, ENVIRONMENT, SUB, CLAIMED_AT);
const lotKey = (level: ReferralLevel, componentId = REFERRAL_COMPONENT) =>
  groupPurchaseLotKey(SITE, ENVIRONMENT, INVOICE, componentId);
const cycle = (level: ReferralLevel) => groupIncludedCycleKey(SITE, ENVIRONMENT, SUB, CLAIMED_AT, level);
const includedCounts = bandedIncludedReferralsForPlan("mid_to_senior");

function grantedFacts(): GroupGrantFacts {
  return facts({
    allocation: allocation({ state: "active" }),
    wallet: wallet({ plan: "mid_to_senior", subscriptionId: null, subscriptionStatus: "active",
      subscriptionCurrentTermStart: CLAIMED_AT, subscriptionCurrentTermEnd: SEAT_END }),
    balances: includedCounts.map((entry): GroupGrantBalanceFacts => ({
      level: entry.level, includedRemaining: entry.count, includedCycleKey: cycle(entry.level),
      includedExpiresAt: TERM_END, purchasedRemaining: entry.level === "mid" ? 2 : 0,
    })),
    receipts: [
      ...includedCounts.map((entry, index): GroupGrantReceiptFacts => ({
        id: index + 1, componentId: PLAN_COMPONENT, providerTermKey: termKey(), level: entry.level,
        grantKind: "included", ledgerTransactionId: 100 + index, grantedUnits: entry.count,
        remainingUnits: entry.count, revokedUnits: 0, spentUnits: 0,
      })),
      { id: 10, componentId: REFERRAL_COMPONENT, providerTermKey: lotKey("mid"), level: "mid",
        grantKind: "purchased", ledgerTransactionId: 200, grantedUnits: 2, remainingUnits: 2, revokedUnits: 0, spentUnits: 0 },
    ],
  });
}

describe("groupSeatTermEnd (D-413)", () => {
  it.each([
    ["2027-01-31", "2027-02-28"],
    ["2028-01-31", "2028-02-29"],
    ["2028-03-31", "2028-04-30"],
    ["2027-04-30", "2027-05-30"],
    ["2027-12-31", "2028-01-31"],
  ])("ends a seat claimed on %s on %s at the same UTC time of day", (from, to) => {
    const time = "T23:58:59.321Z";
    const claimedAt = new Date(from + time);
    const end = groupSeatTermEnd(claimedAt);
    expect(claimedAt.toISOString()).toBe(from + time);
    expect(end.toISOString()).toBe(to + time);
  });
});

describe("planGroupGrant", () => {
  it("grants the confirmed term's included referrals and the paid extras into the banded buckets", () => {
    const plan = planGroupGrant(facts());
    expect(plan.status).toBe("grant");
    if (plan.status !== "grant") return;
    expect(plan.term).toEqual({ start: CLAIMED_AT, end: SEAT_END, subscriptionId: SUB });
    const included = plan.lines.filter(line => line.kind === "included");
    expect(included.map(line => [line.level, line.units])).toEqual(includedCounts.map(entry => [entry.level, entry.count]));
    expect(included.every(line => line.kind === "included" && line.cycleKey === cycle(line.level))).toBe(true);
    const purchased = plan.lines.filter(line => line.kind === "purchased");
    expect(purchased.map(line => [line.level, line.units, line.providerTermKey])).toEqual([["mid", 2, lotKey("mid")]]);
  });

  it("is a no-op replay once the term's receipts and cycles already exist", () => {
    expect(planGroupGrant(grantedFacts()).status).toBe("duplicate");
  });

  it("stops granting at the exact clamped February deadline, not in March", () => {
    const claimedAt = new Date("2027-01-31T10:34:56.789Z");
    const end = new Date("2027-02-28T10:34:56.789Z");
    const seat = facts({
      allocation: allocation({ claimedAt }),
      components: [planComponent({ termStart: claimedAt, termEnd: end }), referralComponent("mid", 2)],
      now: new Date(end.getTime() - 1),
    });
    expect(planGroupGrant(seat)).toMatchObject({ status: "grant", term: { start: claimedAt, end } });
    expect(planGroupGrant({ ...seat, now: end })).toEqual({ status: "requires_review", reason: "term_elapsed" });
  });

  it("defers a paid term that has not started yet and parks an elapsed one without restarting it", () => {
    expect(planGroupGrant(facts({ now: new Date("2026-12-01T00:00:00.000Z") }))).toEqual({ status: "deferred", reason: "term_not_started" });
    expect(planGroupGrant(facts({ now: new Date("2027-02-01T00:00:00.000Z") })))
      .toEqual({ status: "requires_review", reason: "term_elapsed" });
  });

  it("never overwrites a live personal subscription", () => {
    const plan = planGroupGrant(facts({ wallet: wallet({ plan: "early_to_mid", subscriptionId: "sub-personal",
      subscriptionStatus: "active", subscriptionCurrentTermStart: TERM_START, subscriptionCurrentTermEnd: TERM_END }) }));
    expect(plan).toEqual({ status: "requires_review", reason: "existing_subscription" });
  });

  it("ignores a stale older term and anchors the seat term at the candidate claim (D-413 (4))", () => {
    const stale = planGroupGrant(facts({ wallet: wallet({ subscriptionId: SUB, subscriptionStatus: "active",
      subscriptionCurrentTermStart: new Date("2027-01-10T00:00:00.000Z"), subscriptionCurrentTermEnd: new Date("2027-02-10T00:00:00.000Z") }) }));
    expect(stale).toEqual({ status: "ignored", reason: "stale_term" });
    const renewalStart = new Date("2026-12-15T00:00:00.000Z"), renewalEnd = new Date("2027-01-15T00:00:00.000Z");
    const renewed = planGroupGrant(facts({
      components: [planComponent({ termStart: renewalStart, termEnd: renewalEnd }), referralComponent("mid", 2)],
      wallet: wallet({ plan: "mid_to_senior", subscriptionId: SUB, subscriptionStatus: "active",
        subscriptionCurrentTermStart: TERM_START, subscriptionCurrentTermEnd: new Date("2026-12-14T00:00:00.000Z") }),
    }));
    expect(renewed.status).toBe("grant");
    // The provider term moved, but the seat's own full month still starts at the candidate's claim.
    if (renewed.status === "grant") expect(renewed.term).toEqual({ start: CLAIMED_AT, end: SEAT_END, subscriptionId: SUB });
  });

  it("defers a renewal that overlaps a still-live cycle of the same subscription", () => {
    const plan = planGroupGrant(facts({
      components: [planComponent({ termStart: new Date("2026-12-15T00:00:00.000Z"), termEnd: new Date("2027-01-15T00:00:00.000Z") }), referralComponent("mid", 2)],
      wallet: wallet({ subscriptionId: SUB, subscriptionStatus: "active", subscriptionCurrentTermStart: TERM_START,
        subscriptionCurrentTermEnd: new Date("2027-01-10T00:00:00.000Z") }),
    }));
    expect(plan).toEqual({ status: "deferred", reason: "term_overlap" });
  });

  it("refuses to replace another subscription's live included cycle", () => {
    const plan = planGroupGrant(facts({ balances: [{ level: "mid", includedRemaining: 1, includedCycleKey: "other-cycle",
      includedExpiresAt: new Date("2027-01-01T00:00:00.000Z"), purchasedRemaining: 0 }] }));
    expect(plan).toEqual({ status: "requires_review", reason: "existing_included_cycle" });
  });

  it("requires candidate proof, verified payment and a confirmed plan term", () => {
    expect(planGroupGrant(facts({ allocation: allocation({ claimedAt: null }) }))).toEqual({ status: "requires_review", reason: "candidate_unclaimed" });
    expect(planGroupGrant(facts({ allocation: allocation({ state: "awaiting_payment" }) }))).toEqual({ status: "requires_review", reason: "payment_unverified" });
    expect(planGroupGrant(facts({ components: [referralComponent("mid", 2)] }))).toEqual({ status: "requires_review", reason: "plan_term_missing" });
    expect(planGroupGrant(facts({ accountAvailable: false }))).toEqual({ status: "requires_review", reason: "account_unavailable" });
    expect(planGroupGrant(facts({ wallet: null }))).toEqual({ status: "requires_review", reason: "wallet_missing" });
  });

  it("treats a closed allocation as nothing to grant", () => {
    expect(planGroupGrant(facts({ allocation: allocation({ state: "refunded" }) }))).toEqual({ status: "ignored", reason: "allocation_closed" });
  });

  it("keeps two seats funded by the same component inside its quantity", () => {
    const sibling = { state: "claimed" as const, extras: [{ level: "mid" as const, quantity: 2 }] };
    expect(planGroupGrant(facts({ components: [planComponent(), referralComponent("mid", 3)], siblings: [sibling] })))
      .toEqual({ status: "requires_review", reason: "component_underfunded" });
    const plan = planGroupGrant(facts({ components: [planComponent(), referralComponent("mid", 4)], siblings: [sibling] }));
    expect(plan.status).toBe("grant");
    if (plan.status === "grant") {
      expect(plan.lines.filter(line => line.kind === "purchased").map(line => [line.level, line.units])).toEqual([["mid", 2]]);
    }
  });

  it("refuses to refill or reinterpret an existing purchased lot receipt", () => {
    const withReceipt = grantedFacts();
    const receipts = withReceipt.receipts.map(receipt => receipt.grantKind === "purchased" ? { ...receipt, grantedUnits: 1, remainingUnits: 1 } : receipt);
    expect(planGroupGrant({ ...withReceipt, receipts })).toEqual({ status: "requires_review", reason: "receipt_mismatch" });
  });

  it("treats a cancelled allocation as closed and ignores another lot's receipts (later-purchase isolation)", () => {
    expect(planGroupGrant(facts({ allocation: allocation({ state: "cancelled" }) }))).toEqual({ status: "ignored", reason: "allocation_closed" });
    // A different allocation's purchased lot receipt with the same level must not look like this one's receipt.
    const other = grantedFacts();
    const receipts = other.receipts.map(receipt => receipt.grantKind === "purchased"
      ? { ...receipt, providerTermKey: groupPurchaseLotKey(SITE, ENVIRONMENT, "inv-other", REFERRAL_COMPONENT) }
      : receipt);
    // A receipt from another invoice's lot never covers this allocation's purchased units: only
    // the purchased line is granted again (the included term receipts already exist).
    const isolated = planGroupGrant({ ...other, receipts });
    expect(isolated.status).toBe("grant");
    if (isolated.status === "grant") expect(isolated.lines.map(line => [line.kind, line.level])).toEqual([["purchased", "mid"]]);
  });

  it("keeps the seat term anchored at claim across a provider renewal (D-413 (4))", () => {
    const renewalStart = new Date("2027-01-10T00:00:00.000Z"), renewalEnd = new Date("2027-02-10T00:00:00.000Z");
    const base = grantedFacts();
    const renewed = planGroupGrant({
      ...base,
      components: [planComponent({ termStart: renewalStart, termEnd: renewalEnd }), referralComponent("mid", 2)],
      wallet: wallet({ plan: "mid_to_senior", subscriptionId: null, subscriptionStatus: "active",
        subscriptionCurrentTermStart: CLAIMED_AT, subscriptionCurrentTermEnd: SEAT_END }),
      now: new Date("2027-01-11T00:00:00.000Z"),
    });
    // The seat's term is its own full month from claim; a provider renewal does not refill it.
    expect(renewed.status).toBe("duplicate");
  });

  it("keeps every ledger and receipt key inside its column bound", () => {
    expect(groupGrantLedgerKey("included", ALLOCATION, termKey(), "executive").length).toBeLessThanOrEqual(64);
    expect(groupGrantLedgerKey("purchased", ALLOCATION, lotKey("executive"), "executive").length).toBeLessThanOrEqual(64);
    expect(groupWithdrawalLedgerKey(ALLOCATION, termKey(), "mid").length).toBeLessThanOrEqual(64);
    expect(cycle("mid").length).toBeLessThanOrEqual(128);
    expect(groupCycleIdentity(cycle("mid"))).toMatch(/^[0-9a-f]{16}$/);
    expect(termKey().length).toBeLessThanOrEqual(255);
    expect(groupPurchaseLotKey(SITE, ENVIRONMENT, "x".repeat(300), REFERRAL_COMPONENT).length).toBeLessThanOrEqual(200);
  });
});

describe("planGroupGrantWithdrawal", () => {
  it("withdraws only unspent units and reports a spent shortfall", () => {
    const base = grantedFacts();
    const plan = planGroupGrantWithdrawal({
      ...base,
      allocation: allocation({ state: "refunded" }),
      balances: base.balances.map(balance => balance.level === "mid"
        ? { ...balance, includedRemaining: 1, purchasedRemaining: 1 }
        : balance),
      receipts: base.receipts.map(receipt => receipt.grantKind === "purchased" ? { ...receipt, spentUnits: 1 } : receipt),
    });
    expect(plan.status).toBe("withdraw");
    expect(plan.shortfall).toBe(true);
    expect(plan.lines.map(line => [line.kind, line.level, line.units]).sort())
      .toEqual([["included", "mid", 1], ["included", "senior", 2], ["purchased", "mid", 1]]);
  });

  it("has nothing to withdraw for a replaced cycle or before any grant", () => {
    const base = grantedFacts();
    const replaced = planGroupGrantWithdrawal({ ...base,
      balances: base.balances.map(balance => ({ ...balance, includedCycleKey: "newer-cycle", includedRemaining: 0, purchasedRemaining: 0 })) });
    expect(replaced).toEqual({ status: "nothing", lines: [], shortfall: false });
    expect(planGroupGrantWithdrawal(facts())).toEqual({ status: "nothing", lines: [], shortfall: false });
  });

  it("never marks a spent lot as withdrawable and never goes negative", () => {
    const base = grantedFacts();
    const plan = planGroupGrantWithdrawal({ ...base,
      balances: base.balances.map(balance => ({ ...balance, purchasedRemaining: 0, includedRemaining: 0 })),
      receipts: base.receipts.map(receipt => receipt.grantKind === "purchased"
        ? { ...receipt, grantedUnits: 2, spentUnits: 2, remainingUnits: 2 } : receipt) });
    expect(plan.status).toBe("nothing");
    expect(plan.shortfall).toBe(true);
  });

  // D-1358 (GROUP-purchased-spend-reversal): a spend returned by a withdrawal/expiry is not
  // spent; the restored unit is withdrawable and raises no shortfall.
  it("withdraws a returned purchased unit with no shortfall and nets reversal rows", () => {
    expect(netPurchasedSpentUnits([])).toBe(0);
    expect(netPurchasedSpentUnits([{ kind: "credit_spend", tokenCount: -1, reversesTransactionId: null }])).toBe(1);
    expect(netPurchasedSpentUnits([
      { kind: "credit_spend", tokenCount: -1, reversesTransactionId: null },
      { kind: "withdrawal_refund", tokenCount: 1, reversesTransactionId: 7 },
    ])).toBe(0);
    expect(netPurchasedSpentUnits([
      { kind: "credit_spend", tokenCount: -1, reversesTransactionId: null },
      { kind: "expiry_refund", tokenCount: 1, reversesTransactionId: 7 },
    ])).toBe(0);
    expect(netPurchasedSpentUnits([
      { kind: "credit_spend", tokenCount: -1, reversesTransactionId: null },
      { kind: "withdrawal_refund", tokenCount: -1, reversesTransactionId: null },
    ])).toBe(1);

    const base = grantedFacts();
    const plan = planGroupGrantWithdrawal({ ...base,
      allocation: allocation({ state: "refunded" }),
      balances: base.balances.map(balance => balance.level === "mid"
        ? { ...balance, includedRemaining: 1, purchasedRemaining: 2 }
        : balance),
      receipts: base.receipts.map(receipt => receipt.grantKind === "purchased" ? { ...receipt, spentUnits: 0 } : receipt) });
    expect(plan.status).toBe("withdraw");
    expect(plan.shortfall).toBe(false);
    expect(plan.lines.map(line => [line.kind, line.level, line.units]).sort())
      .toEqual([["included", "mid", 1], ["included", "senior", 2], ["purchased", "mid", 2]]);
  });
});
