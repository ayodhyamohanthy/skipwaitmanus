import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bandedCheckoutIntents,
  bandedFoundingCounters,
  bandedFoundingMemberships,
  bandedReferralBalances,
  tokenTransactions,
} from "../drizzle/schema";
import { listBandedMoneyCheckFindings } from "./dailyMoneyCheck";
import { cycleIdentity } from "./bandedGrants";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

describe("listBandedMoneyCheckFindings (BANDED-grants D-367)", () => {
  const store = createInMemoryDrizzle();
  const NOW = Date.parse("2026-11-23T12:00:00.000Z");
  const DAY_MS = 24 * 60 * 60 * 1000;

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns zero findings on a clean banded state", async () => {
    store.reset([
      [bandedFoundingCounters, [
        { site: "test", planId: "early_to_mid", issuedCount: 1, reservedCount: 0, updatedAt: new Date(NOW) },
      ]],
      [bandedFoundingMemberships, [
        { id: 1, site: "test", planId: "early_to_mid", userId: 10, checkoutIntentId: "bp_1", status: "issued", issuedSequence: 1, expiresAt: new Date(NOW), issuedAt: new Date(NOW), createdAt: new Date(NOW) },
      ]],
      [bandedReferralBalances, [
        { id: 1, userId: 10, level: "mid", includedRemaining: 0, purchasedRemaining: 2, updatedAt: new Date(NOW) },
      ]],
      [tokenTransactions, [
        { id: 100, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "chargebee_invoice", referenceId: "inv_1:mid", creditGrantId: null, createdAt: new Date(NOW) },
      ]],
    ]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings).toEqual([]);
  });

  it("flags founding cap exceeded and membership count mismatches", async () => {
    store.reset([
      [bandedFoundingCounters, [
        // senior_to_executive foundingCap is 100; here issued (100) + reserved (2) = 102 > 100
        { site: "test", planId: "senior_to_executive", issuedCount: 100, reservedCount: 2, updatedAt: new Date(NOW) },
      ]],
      [bandedFoundingMemberships, [
        // Only 1 issued membership row despite counter saying 100
        { id: 1, site: "test", planId: "senior_to_executive", userId: 10, checkoutIntentId: "bp_1", status: "issued", issuedSequence: 1, expiresAt: new Date(NOW), issuedAt: new Date(NOW), createdAt: new Date(NOW) },
      ]],
    ]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings.some(f => f.includes("banded_founding_cap_exceeded"))).toBe(true);
    expect(findings.some(f => f.includes("banded_founding_issued_count_mismatch"))).toBe(true);
  });

  it("flags paid unfulfilled intents older than 24 hours", async () => {
    store.reset([
      [bandedCheckoutIntents, [
        {
          id: 5,
          site: "test",
          checkoutIntentId: "br_unfulfilled",
          userId: 10,
          kind: "referral",
          billingRoute: "IN",
          currency: "INR",
          expectedTotal: 10000,
          fingerprint: "abc",
          cart: {},
          invoiceId: "inv_paid_unfulfilled",
          status: "pending",
          createdAt: new Date(NOW - 2 * DAY_MS),
          updatedAt: new Date(NOW - 2 * DAY_MS),
          expiresAt: new Date(NOW + DAY_MS),
          replayDeadline: new Date(NOW - DAY_MS),
        },
      ]],
    ]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings.some(f => f.includes("banded_paid_unfulfilled_intent"))).toBe(true);
  });

  it("reports a paid unfulfilled intent past the first 50 candidates (MONEY-check-banded-group-review-scans)", async () => {
    const intent = (id: number, createdAt: Date) => ({
      id, site: "test", checkoutIntentId: `br_unfulfilled_${id}`, status: "pending",
      invoiceId: `inv_unfulfilled_${id}`, createdAt,
    });
    const intents = Array.from({ length: 50 }, (_, i) => intent(i + 1, new Date(NOW - 5 * DAY_MS)));
    intents.push(intent(51, new Date(NOW - 2 * DAY_MS)));
    store.reset([[bandedCheckoutIntents, intents]]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual("banded_paid_unfulfilled_intent: intent #51 (test/br_unfulfilled_51, invoice inv_unfulfilled_51) is pending despite invoice bound over a day ago");
  });

  it("flags duplicate purchase grants and duplicate term grants", async () => {
    store.reset([
      [tokenTransactions, [
        { id: 1, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", referenceType: "chargebee_invoice", referenceId: "inv_dup:mid", creditGrantId: null, createdAt: new Date(NOW) },
        { id: 2, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", referenceType: "chargebee_invoice", referenceId: "inv_dup:mid", creditGrantId: null, createdAt: new Date(NOW) },
        { id: 3, userId: 10, role: "job_seeker", tokenCount: 3, kind: "plan_grant", referenceType: "subscription_term", referenceId: "sub_1:early:1000", idempotencyKey: "grant_dup_term", creditGrantId: null, createdAt: new Date(NOW) },
        { id: 4, userId: 10, role: "job_seeker", tokenCount: 3, kind: "plan_grant", referenceType: "subscription_term", referenceId: "sub_1:early:1000", idempotencyKey: "grant_dup_term", creditGrantId: null, createdAt: new Date(NOW) },
      ]],
    ]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings.filter(f => f.includes("banded_duplicate_grant"))).toHaveLength(2);
  });

  it("flags purchased balance mismatch against ledger lots", async () => {
    store.reset([
      [bandedReferralBalances, [
        // Balance says 5, but purchase only granted 2
        { id: 1, userId: 10, level: "senior", includedRemaining: 0, purchasedRemaining: 5, updatedAt: new Date(NOW) },
      ]],
      [tokenTransactions, [
        { id: 10, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:senior", referenceType: "chargebee_invoice", referenceId: "inv_lot:senior", creditGrantId: null, createdAt: new Date(NOW) },
      ]],
    ]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings.some(f => f.includes("banded_purchased_balance_mismatch"))).toBe(true);
  });

  it("reports a duplicate invoice grant past the first page of purchase rows (D-1255)", async () => {
    const rows = Array.from({ length: 199 }, (_, i) => ({
      id: i + 1, userId: 10 + i, role: "job_seeker", tokenCount: 2, kind: "purchase",
      referenceType: "chargebee_invoice", referenceId: `inv_${i + 1}:mid`, creditGrantId: null, createdAt: new Date(NOW),
    }));
    rows.push(
      { id: 200, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", referenceType: "chargebee_invoice", referenceId: "inv_beyond:mid", creditGrantId: null, createdAt: new Date(NOW) },
      { id: 201, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", referenceType: "chargebee_invoice", referenceId: "inv_beyond:mid", creditGrantId: null, createdAt: new Date(NOW) },
    );
    store.reset([[tokenTransactions, rows]]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual("banded_duplicate_grant: invoice inv_beyond:mid has 2 purchase ledger rows");
  });

  it("reports a duplicate term grant past the first page of plan_grant rows (D-1255)", async () => {
    const rows = Array.from({ length: 199 }, (_, i) => ({
      id: i + 1, userId: 10 + i, role: "job_seeker", tokenCount: 3, kind: "plan_grant",
      referenceType: "subscription_term", referenceId: `sub_${i + 1}:early:1000`, idempotencyKey: `term_${i + 1}`, creditGrantId: null, createdAt: new Date(NOW),
    }));
    rows.push(
      { id: 200, userId: 10, role: "job_seeker", tokenCount: 3, kind: "plan_grant", referenceType: "subscription_term", referenceId: "sub_beyond:early:1000", idempotencyKey: "term_beyond", creditGrantId: null, createdAt: new Date(NOW) },
      { id: 201, userId: 10, role: "job_seeker", tokenCount: 3, kind: "plan_grant", referenceType: "subscription_term", referenceId: "sub_beyond:early:1000", idempotencyKey: "term_beyond", creditGrantId: null, createdAt: new Date(NOW) },
    );
    store.reset([[tokenTransactions, rows]]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual("banded_duplicate_grant: subscription term term_beyond has 2 plan_grant ledger rows");
  });

  it("reports a balance mismatch past the first page of banded balances (D-1255)", async () => {
    const balances = Array.from({ length: 201 }, (_, i) => ({
      id: i + 1, userId: i + 1, level: "mid", includedRemaining: 0, purchasedRemaining: i === 200 ? 5 : 0, updatedAt: new Date(NOW),
    }));
    store.reset([[bandedReferralBalances, balances]]);

    const findings = await listBandedMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual("banded_purchased_balance_mismatch: user #201 level mid has balance 5 but ledger expects 0");
  });

  describe("MONEY-check-banded-refund-double-count: withdrawal reversal rows in the balance reconciliation (D-1326)", () => {
    const ledgerRows = (reversalKind: "withdrawal_refund" | "expiry_refund") => [
      { id: 100, userId: 10, role: "job_seeker", tokenCount: 1, kind: "purchase", source: "banded:purchased:mid", referenceType: "chargebee_invoice", referenceId: "inv_1:mid", creditGrantId: null, reversesTransactionId: null, createdAt: new Date(NOW) },
      { id: 101, userId: 10, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:purchased:mid", referenceType: "referral_request", referenceId: "42#1", creditGrantId: 100, reversesTransactionId: null, createdAt: new Date(NOW) },
      { id: 102, userId: 10, role: "job_seeker", tokenCount: 1, kind: reversalKind, source: "banded:purchased:mid", referenceType: "referral_request", referenceId: "42#refund#1", creditGrantId: 100, reversesTransactionId: 101, createdAt: new Date(NOW) },
    ];
    const balance = (purchasedRemaining: number) => [
      { id: 1, userId: 10, level: "mid", includedRemaining: 0, purchasedRemaining, updatedAt: new Date(NOW) },
    ];

    it("reports no mismatch for a healthy buy, spend and withdrawal return (reversal counted once)", async () => {
      store.reset([
        [bandedReferralBalances, balance(1)],
        [tokenTransactions, ledgerRows("withdrawal_refund")],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toEqual([]);
    });

    it("names a lost restore of one purchased credit after the withdrawal returned it", async () => {
      store.reset([
        [bandedReferralBalances, balance(0)],
        [tokenTransactions, ledgerRows("withdrawal_refund")],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toContainEqual("banded_purchased_balance_mismatch: user #10 level mid has balance 0 but ledger expects 1");
    });

    it("keeps an expired unclaimed ask's purchased credit clean (expiry_refund reversal)", async () => {
      store.reset([
        [bandedReferralBalances, balance(1)],
        [tokenTransactions, ledgerRows("expiry_refund")],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toEqual([]);
    });
  });

  describe("MONEY-check-included-balance: included monthly referrals against their ledger rows (D-1385)", () => {
    const cycleKey = "banded:test:sub_included:mid:cycle-1";
    const cycleHash = cycleIdentity(cycleKey);
    const includedBalance = (includedRemaining: number) => [
      { id: 1, userId: 10, level: "mid", includedRemaining, includedCycleKey: cycleKey, includedExpiresAt: new Date(NOW + DAY_MS), purchasedRemaining: 0, updatedAt: new Date(NOW) },
    ];
    const includedRow = (id: number, kind: string, tokenCount: number, extra: Record<string, unknown> = {}) => ({
      id, userId: 10, role: "job_seeker", tokenCount, kind, source: "banded:included:mid", sourceCycleKey: cycleHash,
      referenceType: "referral_request", referenceId: String(id), creditGrantId: null, reversesTransactionId: null, createdAt: new Date(NOW), ...extra,
    });

    it("reports no mismatch for a healthy included cycle across grant, spend, reversal and expiry", async () => {
      store.reset([
        [bandedReferralBalances, includedBalance(1)],
        [tokenTransactions, [
          includedRow(100, "plan_grant", 3),
          includedRow(101, "credit_spend", -1),
          includedRow(102, "withdrawal_refund", 1, { reversesTransactionId: 101 }),
          includedRow(103, "credit_spend", -1),
          includedRow(104, "plan_credit_expiry", -1),
        ]],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toEqual([]);
    });

    it("reports an included balance above its ledger (drift high)", async () => {
      store.reset([
        [bandedReferralBalances, includedBalance(3)],
        [tokenTransactions, [includedRow(100, "plan_grant", 1)]],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toContainEqual("banded_included_balance_mismatch: user #10 level mid has included balance 3 but ledger expects 1");
    });

    it("reports an included balance below its ledger (drift low)", async () => {
      store.reset([
        [bandedReferralBalances, includedBalance(0)],
        [tokenTransactions, [includedRow(100, "plan_grant", 2)]],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toContainEqual("banded_included_balance_mismatch: user #10 level mid has included balance 0 but ledger expects 2");
    });

    it("ignores included rows for another cycle, level, user, source or kind", async () => {
      store.reset([
        [bandedReferralBalances, includedBalance(1)],
        [tokenTransactions, [
          includedRow(100, "plan_grant", 1),
          includedRow(101, "plan_grant", 5, { sourceCycleKey: cycleIdentity("other-cycle") }),
          includedRow(102, "plan_grant", 5, { source: "banded:included:senior" }),
          includedRow(103, "plan_grant", 5, { userId: 11 }),
          includedRow(104, "plan_grant", 5, { source: "banded:purchased:mid" }),
          includedRow(105, "purchase", 5),
        ]],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toEqual([]);
    });

    it("keeps a balance with no included cycle clean when it holds zero, ignoring null-key expiry rows", async () => {
      store.reset([
        [bandedReferralBalances, [
          { id: 1, userId: 10, level: "mid", includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, purchasedRemaining: 0, updatedAt: new Date(NOW) },
        ]],
        [tokenTransactions, [
          includedRow(100, "plan_credit_expiry", -4, { sourceCycleKey: null, referenceType: "subscription_cancellation" }),
        ]],
      ]);

      const findings = await listBandedMoneyCheckFindings(NOW, 50);
      expect(findings).toEqual([]);
    });
  });

// MONEY-check-banded-snapshot: the banded balance/ledger reconciliation reads one committed state.
// The purchase writer updates the balance row and its ledger row in one transaction
// (server/bandedGrants.ts:294-316), so a commit landing between the balance page read and that
// balance's ledger read must not report drift. The employer and supply slices already read their
// related pages in one repeatable-read, read-only transaction for this reason.
describe("listBandedMoneyCheckFindings banded snapshot (MONEY-check-banded-snapshot)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const balance = (over: Row = {}): Row => ({
    id: 1, userId: 10, level: "mid", includedRemaining: 0, includedCycleKey: null,
    includedExpiresAt: null, purchasedRemaining: 0, updatedAt: new Date(NOW), ...over,
  });
  const purchase = (over: Row = {}): Row => ({
    id: 100, userId: 10, role: "job_seeker", tokenCount: 1, kind: "purchase", source: "banded:purchased:mid",
    referenceType: "chargebee_invoice", referenceId: "inv_1:mid", creditGrantId: null, createdAt: new Date(NOW), ...over,
  });

  /**
   * The commit the writers make atomically: balance row and ledger row in one transaction. It lands
   * on the `afterRead`th select of the pool, i.e. between two logical reads of the check.
   */
  const interleave = (initial: Seed, afterRead: number, commit: () => void) => {
    const select = store.db.select;
    let reads = 0;
    vi.spyOn(store.db, "select").mockImplementation(projection => {
      if (++reads === afterRead) commit();
      return select(projection);
    });
    // A repeatable-read transaction keeps the pre-commit snapshot on its own connection, as MySQL
    // does; the commit is visible to the pool but never to the transaction that already started.
    return vi.spyOn(store.db, "transaction").mockImplementation(async run => {
      const snapshot = createInMemoryDrizzle(initial.map(([table, rows]) => [table, structuredClone([...rows])] as const)).db;
      commit();
      return run(snapshot);
    });
  };

  it("reports no mismatch when a purchase commits between the balance read and its ledger read", async () => {
    const initial: Seed = [[bandedReferralBalances, [balance()]]];
    store.reset(initial);
    const transaction = interleave(initial, 6, () => store.reset([
      [bandedReferralBalances, [balance({ purchasedRemaining: 1 })]],
      [tokenTransactions, [purchase()]],
    ]));

    expect(await listBandedMoneyCheckFindings(NOW, 50)).toEqual([]);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
  });

  it("reports no mismatch when a spend, a refund and an included-cycle grant commit between reads", async () => {
    const initial: Seed = [
      [bandedReferralBalances, [balance({ purchasedRemaining: 2, includedRemaining: 0, includedCycleKey: "cycle-2027-01" })]],
      [tokenTransactions, [purchase({ tokenCount: 2 })]],
    ];
    store.reset(initial);
    interleave(initial, 6, () => store.reset([
      // The purchase lot is now one unit spent, and the plan's monthly grant has landed.
      [bandedReferralBalances, [balance({ purchasedRemaining: 1, includedRemaining: 3, includedCycleKey: "cycle-2027-01" })]],
      [tokenTransactions, [
        purchase({ tokenCount: 2 }),
        purchase({ id: 101, tokenCount: -1, kind: "credit_spend", creditGrantId: 100, source: "banded:purchased:mid" }),
        purchase({ id: 102, tokenCount: 3, kind: "plan_grant", source: "banded:included:mid", sourceCycleKey: cycleIdentity("cycle-2027-01"), referenceType: "subscription_term", referenceId: "sub_1:mid:cycle-2027-01" }),
      ]],
    ]));

    expect(await listBandedMoneyCheckFindings(NOW, 50)).toEqual([]);
  });

  it("keeps one snapshot across every balance page", async () => {
    // Two pages: the first page is full, so the balance captured on it is reconciled after the
    // second page is read. A commit in between must not make that captured balance look stale.
    const balances: Row[] = Array.from({ length: 201 }, (_, i) => balance({ id: i + 1, userId: 100 + i }));
    const initial: Seed = [[bandedReferralBalances, balances]];
    store.reset(initial);
    interleave(initial, 7, () => store.reset([
      [bandedReferralBalances, balances.map((row, i) => (i === 0 ? { ...row, purchasedRemaining: 1 } : row))],
      [tokenTransactions, [purchase({ userId: 100 })]],
    ]));

    expect(await listBandedMoneyCheckFindings(NOW, 50)).toEqual([]);
  });

  it("keeps a failed snapshot observable instead of reporting a clean read", async () => {
    store.reset([[bandedReferralBalances, [balance()]]]);
    vi.spyOn(store.db, "transaction").mockRejectedValue(new Error("banded snapshot connection lost"));

    await expect(listBandedMoneyCheckFindings(NOW, 50)).rejects.toThrow("banded snapshot connection lost");
  });

  it("still reports a stored balance that disagrees with its ledger", async () => {
    store.reset([
      [bandedReferralBalances, [balance({ purchasedRemaining: 2 })]],
      [tokenTransactions, [purchase()]],
    ]);
    expect(await listBandedMoneyCheckFindings(NOW, 50)).toEqual([
      "banded_purchased_balance_mismatch: user #10 level mid has balance 2 but ledger expects 1",
    ]);
    store.reset([
      [bandedReferralBalances, [balance({ includedRemaining: 2, includedCycleKey: "cycle-2027-01" })]],
      [tokenTransactions, [purchase({ tokenCount: 1, kind: "plan_grant", source: "banded:included:mid", sourceCycleKey: cycleIdentity("cycle-2027-01") })]],
    ]);
    expect(await listBandedMoneyCheckFindings(NOW, 50)).toEqual([
      "banded_included_balance_mismatch: user #10 level mid has included balance 2 but ledger expects 1",
    ]);
  });
});
});
