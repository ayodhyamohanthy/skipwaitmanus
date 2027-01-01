import { beforeEach, describe, expect, it, vi } from "vitest";
import { bandedReferralBalances, groupPlanGrantReceipts, tokenBalances, tokenTransactions, users, canonicalPeople } from "../drizzle/schema";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import type { LedgerTx, WalletRow } from "./creditLedger";
import { AskPriceChangedError } from "./planGates";
import { readBandedAllocationTx, readBandedChargeTx, refundBandedDebitTx, spendBandedReferralTx } from "./bandedSpend";
import { supplyRewardGrants, supplyRewardLedgerCycleKey } from "./supplyReward";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const switches = vi.hoisted(() => ({ supplyRewardV2: true }));
vi.mock("../shared/supplyReward", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/supplyReward")>();
  return { ...actual, get SUPPLY_REWARD_V2_ENABLED() { return switches.supplyRewardV2; } };
});

const NOW = new Date("2026-12-15T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const SEEKER = 7;
const PERSON = 70;

const walletRow = (extra: Row = {}): Row => ({
  id: 81, userId: SEEKER, role: "job_seeker", balance: 5, monthlyCreditsRemaining: 2, monthlyAllowance: 3,
  monthlyCycleKey: "2026-12", plan: "mid_to_senior", subscriptionId: "sub-1", subscriptionStatus: "active",
  subscriptionCurrentTermStart: new Date("2026-12-01T00:00:00.000Z"), subscriptionCurrentTermEnd: new Date("2027-01-01T00:00:00.000Z"),
  ...extra,
});
const balanceRow = (extra: Row = {}): Row => ({
  id: 91, userId: SEEKER, level: "mid", includedCycleKey: "2026-12:mid", includedRemaining: 0,
  includedExpiresAt: new Date(NOW.getTime() + 20 * DAY), purchasedRemaining: 0, ...extra,
});
const grantRow = (id: number, extra: Row = {}): Row => ({
  id, inviterCanonicalPersonId: PERSON, inviterUserId: SEEKER, joinerCanonicalPersonId: 500 + id, joinerUserId: 500 + id,
  companyKey: `company:${id}`, companyDomain: "acme.com", invitationId: 20 + id, status: "unlocked", grantedMonthKey: "2026-12",
  unitsGranted: 3, unitsRemaining: 3, unlockedAt: new Date(NOW.getTime() - DAY), expiresAt: new Date(NOW.getTime() + 10 * DAY),
  unlockTransitionEventId: 1, createdAt: new Date(NOW.getTime() - DAY), updatedAt: new Date(NOW.getTime() - DAY), ...extra,
});
const debitRow = (extra: Row = {}): Row => ({
  id: 1, userId: SEEKER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:supply_reward:mid",
  sourceCycleKey: "supply:5", referenceType: "referral_request", referenceId: "501#1", idempotencyKey: "create:1#1",
  reversesTransactionId: null, rewardStatus: null, creditGrantId: 5, balanceAfter: 5, monthlyCreditsAfter: 0,
  createdAt: NOW, ...extra,
});
function seed(options: { wallet?: Row; balance?: Row; grants?: Row[]; ledger?: Row[]; receipts?: Row[] } = {}) {
  const store = createInMemoryDrizzle([
    [users, [{ id: SEEKER, canonicalPersonId: PERSON, email: "seeker@example.com", suspended: false }]],
    [canonicalPeople, [{ id: PERSON, suspended: false }]],
    [tokenBalances, [options.wallet ?? walletRow()]],
    [bandedReferralBalances, [options.balance ?? balanceRow()]],
    [supplyRewardGrants, options.grants ?? []],
    [tokenTransactions, options.ledger ?? []],
    [groupPlanGrantReceipts, options.receipts ?? []],
  ]);
  const tx = store.db as unknown as LedgerTx;
  const wallet = () => store.rows(tokenBalances)[0] as unknown as WalletRow;
  return { store, tx, wallet };
}
const supplyCost = (grantId: number, band: AcceptedAskCost["band"] = "mid"): AcceptedAskCost =>
  ({ units: 1, band, source: [{ bucket: "supply_reward", units: 1, cycleKey: `supply:${grantId}` }] });

beforeEach(() => { switches.supplyRewardV2 = true; });

describe("D-473 banded supply allocation order", () => {
  it("keeps plan-included credits ahead of everything", async () => {
    const { tx, wallet } = seed({ balance: balanceRow({ includedRemaining: 1 }), grants: [grantRow(5)] });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]?.bucket).toBe("included");
  });

  // PAY-cancel-keeps-term (owner, 22 Dec 2026): what he paid for runs out with the term. A cancellation stops the
  // renewal, so a cancelled wallet inside its term still spends its included referrals; the term end stops it.
  it("lets a cancelled wallet inside its term spend an included referral", async () => {
    const { tx, wallet } = seed({
      wallet: walletRow({ subscriptionId: null, subscriptionStatus: "cancelled" }),
      balance: balanceRow({ includedRemaining: 1 }),
    });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]?.bucket).toBe("included");
  });

  it("stops a cancelled wallet once its term has ended", async () => {
    const { tx, wallet } = seed({
      wallet: walletRow({
        subscriptionId: null,
        subscriptionStatus: "cancelled",
        subscriptionCurrentTermEnd: new Date(NOW.getTime() - DAY),
      }),
      balance: balanceRow({ includedRemaining: 1, purchasedRemaining: 4 }),
    });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]?.bucket).not.toBe("included");
    // The plan's own monthly credits are unaffected; the band's included and purchased units are gone with the term.
    expect(allocation.cost.source[0]?.bucket).toBe("free");
    expect(allocation.available).toBe(2);
  });

  it("spends monthly free credits before supply rewards", async () => {
    const { tx, wallet } = seed({ wallet: walletRow({ monthlyCreditsRemaining: 1 }), grants: [grantRow(5)] });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]).toEqual({ bucket: "free", units: 1, cycleKey: "2026-12" });
    expect(allocation.available).toBe(1 + 3);
  });

  it("spends supply rewards before purchased top-ups, across any band", async () => {
    const { tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      balance: balanceRow({ purchasedRemaining: 4 }),
      grants: [grantRow(5)],
    });
    const inBand = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(inBand.cost).toEqual(supplyCost(5));
    const otherBand = await readBandedAllocationTx(tx, wallet(), 1, NOW);
    expect(otherBand.cost).toEqual(supplyCost(5, "early"));
    expect(otherBand.available).toBe(3);
  });

  it("uses the oldest-expiring active grant and totals every active unit", async () => {
    const { tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      grants: [
        grantRow(6, { expiresAt: new Date(NOW.getTime() + 30 * DAY), unitsRemaining: 3 }),
        grantRow(5, { expiresAt: new Date(NOW.getTime() + 5 * DAY), unitsRemaining: 2 }),
      ],
    });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost).toEqual(supplyCost(5));
    expect(allocation.available).toBe(5);
  });

  it("never quotes an expired, pending or capped grant, even before a cleanup sweep", async () => {
    const { tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      balance: balanceRow({ purchasedRemaining: 2 }),
      grants: [
        grantRow(5, { expiresAt: NOW, unitsRemaining: 3 }),
        grantRow(6, { expiresAt: new Date(NOW.getTime() - DAY), unitsRemaining: 2 }),
        grantRow(7, { status: "pending_first_decision", unitsRemaining: 0 }),
        grantRow(8, { status: "capped", unitsRemaining: 0 }),
        grantRow(9, { status: "expired", unitsRemaining: 0 }),
      ],
    });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]?.bucket).toBe("purchased");
    expect(allocation.available).toBe(2);
  });

  it("keeps the legacy allocation untouched while the release switch is false", async () => {
    switches.supplyRewardV2 = false;
    const { tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      balance: balanceRow({ purchasedRemaining: 2 }),
      grants: [grantRow(5)],
    });
    const allocation = await readBandedAllocationTx(tx, wallet(), 4, NOW);
    expect(allocation.cost.source[0]?.bucket).toBe("purchased");
    expect(allocation.available).toBe(2);
  });
});

describe("D-473 supply spend and non-refundable reversal", () => {
  it("decrements the locked grant, attributes the debit and leaves wallet buckets unchanged", async () => {
    const { store, tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0, balance: 5 }),
      balance: balanceRow({ purchasedRemaining: 3 }),
      grants: [grantRow(5)],
    });
    const before = wallet();
    const result = await spendBandedReferralTx(tx, {
      wallet: before, level: 4, now: NOW, expectedCost: supplyCost(5),
      meta: { idempotencyKey: "create:1", referenceType: "referral_request", referenceId: "501" },
    });
    expect(result.chargedCost).toEqual(supplyCost(5));
    expect(result.wallet.balance).toBe(before.balance);
    expect(result.wallet.monthlyCreditsRemaining).toBe(before.monthlyCreditsRemaining);
    expect(store.rows(supplyRewardGrants)[0]).toMatchObject({ unitsRemaining: 2, status: "unlocked" });
    expect(store.rows(bandedReferralBalances)[0]?.purchasedRemaining).toBe(3);
    expect(store.rows(tokenBalances)[0]).toMatchObject({ balance: 5, monthlyCreditsRemaining: 0 });
    expect(store.rows(tokenTransactions)).toContainEqual(expect.objectContaining({
      userId: SEEKER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:supply_reward:mid",
      sourceCycleKey: "supply:5", creditGrantId: 5, referenceType: "referral_request", referenceId: "501#1", idempotencyKey: "create:1#1",
    }));
  });

  it("refuses a stale expectation with the fresh supply cost and writes nothing", async () => {
    const { store, tx, wallet } = seed({ wallet: walletRow({ monthlyCreditsRemaining: 0 }), grants: [grantRow(5)] });
    const purchased: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "purchased", units: 1, cycleKey: null }] };
    await expect(spendBandedReferralTx(tx, {
      wallet: wallet(), level: 4, now: NOW, expectedCost: purchased,
      meta: { idempotencyKey: "create:1", referenceType: "referral_request", referenceId: "501" },
    })).rejects.toBeInstanceOf(AskPriceChangedError);
    expect(store.rows(supplyRewardGrants)[0]?.unitsRemaining).toBe(3);
    expect(store.rows(tokenTransactions)).toEqual([]);
  });

  it("refuses a supply grant that belongs to another canonical person", async () => {
    const { store, tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }), balance: balanceRow({ purchasedRemaining: 0 }),
      grants: [grantRow(5, { inviterCanonicalPersonId: PERSON + 1 })],
    });
    await expect(readBandedAllocationTx(tx, wallet(), 4, NOW)).resolves.toMatchObject({ cost: { units: 0 } });
    expect(store.rows(supplyRewardGrants)[0]?.unitsRemaining).toBe(3);
  });

  it("returns zero units on a supply reversal and never touches the grant or buckets", async () => {
    const { store, tx, wallet } = seed({ grants: [grantRow(5)], ledger: [debitRow()] });
    const before = wallet();
    const result = await refundBandedDebitTx(tx, before, store.rows(tokenTransactions)[0] as never, NOW);
    expect(result).toEqual({ handled: true, restored: 0, monthly: before.monthlyCreditsRemaining });
    expect(store.rows(supplyRewardGrants)[0]?.unitsRemaining).toBe(3);
    expect(store.rows(bandedReferralBalances)[0]).toMatchObject({ purchasedRemaining: 0, includedRemaining: 0 });
    expect(store.rows(tokenBalances)[0]).toMatchObject({ balance: before.balance, monthlyCreditsRemaining: before.monthlyCreditsRemaining });
  });

  it("reconciles a large signed-INT grant id: 16-char ledger cycle key, canonical cost key on replay and refund", async () => {
    const largeId = 2_147_483_647;
    const ledgerKey = supplyRewardLedgerCycleKey(largeId);
    expect(ledgerKey).toHaveLength(16);
    expect(ledgerKey).not.toBe(`supply:${largeId}`);
    const debit = debitRow({ id: 2, sourceCycleKey: ledgerKey, creditGrantId: largeId, referenceId: "777#1" });
    const { store, tx, wallet } = seed({ grants: [grantRow(largeId)], ledger: [debit] });
    expect(await readBandedChargeTx(tx, SEEKER, 777)).toEqual(supplyCost(largeId));
    expect(await refundBandedDebitTx(tx, wallet(), store.rows(tokenTransactions)[0] as never, NOW)).toEqual({
      handled: true, restored: 0, monthly: wallet().monthlyCreditsRemaining,
    });
  });
});

// D-1358 (GROUP-purchased-spend-reversal): a Group Plan purchased lot's receipt keeps its
// remainingUnits in step with the shared banded spend and its withdrawal/expiry return.
describe("D-1358 group-plan purchased receipt keeps in step with spend and reversal", () => {
  const purchase = (extra: Row = {}): Row => ({
    id: 301, userId: SEEKER, role: "job_seeker", tokenCount: 1, kind: "purchase", source: "banded:purchased:mid",
    referenceType: "group_plan_allocation", referenceId: "alloc:mid", idempotencyKey: "gp-1",
    reversesTransactionId: null, creditGrantId: null, createdAt: NOW, ...extra,
  });
  const receipt = (extra: Row = {}): Row => ({
    id: 401, allocationId: "alloc", componentId: "comp", providerTermKey: "lot:1", level: "mid", grantKind: "purchased",
    ledgerTransactionId: 301, grantedUnits: BigInt(1), remainingUnits: BigInt(1), revokedUnits: BigInt(0), candidateProofAt: NOW, createdAt: NOW, ...extra,
  });

  it("decrements the linked receipt on a spend and restores it on a withdrawal return", async () => {
    const { store, tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      balance: balanceRow({ purchasedRemaining: 1 }),
      ledger: [purchase()],
      receipts: [receipt()],
    });
    const spent = await spendBandedReferralTx(tx, {
      wallet: wallet(), level: 4, now: NOW,
      meta: { idempotencyKey: "create:1", referenceType: "referral_request", referenceId: "501" },
    });
    const debit = store.rows(tokenTransactions).find(row => row.kind === "credit_spend")!;
    expect(debit).toMatchObject({ creditGrantId: 301, tokenCount: -1 });
    expect(store.rows(bandedReferralBalances)[0]?.purchasedRemaining).toBe(0);
    expect(store.rows(groupPlanGrantReceipts)[0]).toMatchObject({ remainingUnits: BigInt(0) });

    const refunded = await refundBandedDebitTx(tx, spent.wallet, debit as never, NOW);
    expect(refunded).toMatchObject({ handled: true, restored: 1 });
    expect(store.rows(bandedReferralBalances)[0]?.purchasedRemaining).toBe(1);
    expect(store.rows(groupPlanGrantReceipts)[0]).toMatchObject({ remainingUnits: BigInt(1) });
  });

  it("leaves every receipt untouched for a non-group banded purchase", async () => {
    const { store, tx, wallet } = seed({
      wallet: walletRow({ monthlyCreditsRemaining: 0 }),
      balance: balanceRow({ purchasedRemaining: 1 }),
      ledger: [purchase({ id: 302, referenceType: "chargebee_invoice", referenceId: "inv:1:mid", idempotencyKey: "bp-1" })],
      receipts: [receipt({ ledgerTransactionId: 999, remainingUnits: BigInt(1) })],
    });
    await spendBandedReferralTx(tx, {
      wallet: wallet(), level: 4, now: NOW,
      meta: { idempotencyKey: "create:2", referenceType: "referral_request", referenceId: "502" },
    });
    expect(store.rows(groupPlanGrantReceipts)[0]).toMatchObject({ remainingUnits: BigInt(1) });
  });
});
