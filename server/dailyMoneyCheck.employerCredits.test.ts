// D-9000000000000001 / D-065: the daily money check's line for the live employer unlock-credit
// spend slice. Each employer account satisfies credits - creditDebt = credited pack credits -
// applied refund creditsReversed - profile unlock spend - sponsorship spend; a balance that
// disagrees, an unlock whose creditsSpent is not 5 and a sponsorship whose creditsSpent is not
// its tier cost are reported read-only, with ids, amounts and counts only.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employerAccounts, employerPaymentFulfillments, employerPaymentRefunds, opportunitySponsorshipPurchases, profileUnlocks } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDailyMoneyCheck, defaultMoneyCheckDeps, FINDINGS_PREVIEW_LIMIT, listEmployerCreditSpendFindings, MONEY_CHECK_BATCH, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});
const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const fulfillment = (over: Row = {}): Row => full(employerPaymentFulfillments, {
  id: 1, provider: "razorpay", providerOrderId: "order_1", checkoutKey: "checkout_key_1", fingerprint: "f".repeat(64),
  providerReceipt: "sw_1", providerPaymentId: "pay_1", userId: 10, pack: "starter",
  amount: 2900, currency: "INR", status: "credited", attemptCount: 1,
  createLeaseOwner: null, createLeaseExpiresAt: null, lastError: null,
  creditedAt: new Date(NOW), refundedAmount: 0, refundedCredits: 0,
  createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over,
});
const refund = (over: Row = {}): Row => full(employerPaymentRefunds, {
  id: 1, provider: "razorpay", providerRefundId: "rfnd_1", providerPaymentId: "pay_1", providerOrderId: "order_1",
  fulfillmentId: 1, amount: 1400, currency: "INR", creditsReversed: 5, status: "applied", reason: null, createdAt: new Date(NOW), ...over,
});
const account = (over: Row = {}): Row => full(employerAccounts, {
  id: 1, userId: 10, companyName: "Acme", billingEmail: "billing@acme.test", credits: 0, budgetMonthlyUsdCents: 0,
  creditDebt: 0, approvalStatus: "approved", approvedAt: new Date(NOW), approvedByUserId: null,
  submittedAt: new Date(NOW), decidedAt: new Date(NOW), decisionNote: null, evidenceVersion: "employer-application-v1",
  applicationVersion: 1, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over,
});
const unlock = (over: Row = {}): Row => full(profileUnlocks, {
  id: 1, employerUserId: 10, seekerProfileUserId: 20, consentId: 1, consentPolicyVersion: "talent-consent-v1",
  employerCompanyName: "Acme", disclosedFields: "[]", profileVersion: new Date(NOW), profileSnapshot: "{}",
  unlockedAt: new Date(NOW), expiresAt: new Date(NOW + 30 * DAY_MS), revokedAt: null, revocationReason: null, creditsSpent: 5, ...over,
});
const sponsorship = (over: Row = {}): Row => full(opportunitySponsorshipPurchases, {
  id: 1, idempotencyKey: "sponsor_1", opportunityId: 5, opportunityOwnerId: 10, chargedUserId: 10, actorUserId: 10,
  tier: "featured", creditsSpent: 10, startsAt: new Date(NOW), endsAt: new Date(NOW + 7 * DAY_MS),
  opportunityUpdatedAt: new Date(NOW), createdAt: new Date(NOW), ...over,
});

/** A clean slice: every seeded row reconciles (50 credited - 10 refunded - 5 unlock - 25 sponsor = 10). */
function cleanSeed(): Array<[MySqlTable, Row[]]> {
  return [
    [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
    [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 1, creditsReversed: 10, status: "applied" })]],
    [profileUnlocks, [unlock({ id: 1, employerUserId: 10, creditsSpent: 5 })]],
    [opportunitySponsorshipPurchases, [sponsorship({ id: 1, chargedUserId: 10, tier: "spotlight", creditsSpent: 25 })]],
    [employerAccounts, [account({ id: 1, userId: 10, credits: 10, creditDebt: 0 })]],
  ];
}

const snapshot = () => JSON.stringify([
  store.rows(employerPaymentFulfillments), store.rows(employerPaymentRefunds), store.rows(employerAccounts),
  store.rows(profileUnlocks), store.rows(opportunitySponsorshipPurchases),
]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset(cleanSeed());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const balanceLine = (id: number, userId: number, credits: number, debt: number, net: number, expected: number, credited: [number, number], refunded: [number, number], unlocks: [number, number], sponsors: [number, number]) =>
  `employer_credit_balance_mismatch: employer account #${id} (user #${userId}) holds ${credits} credit(s) and ${debt} credit(s) of debt (net ${net}) but its ledger expects ${expected} (${credited[0]} credited fulfillment(s) adding ${credited[1]}, ${refunded[0]} applied refund(s) reversing ${refunded[1]}, ${unlocks[0]} unlock(s) spending ${unlocks[1]}, ${sponsors[0]} sponsorship(s) spending ${sponsors[1]})`;

describe("listEmployerCreditSpendFindings (MONEY-check-employer-credit-spend, D-9000000000000001)", () => {
  it.each(["purchase", "refund", "unlock", "sponsorship"] as const)("does not report false drift when a concurrent %s commits between scans", async operation => {
    const seed: Array<[MySqlTable, Row[]]> = operation === "purchase"
      ? [[employerAccounts, [account()]]]
      : [[employerPaymentFulfillments, [fulfillment()]], [employerAccounts, [account({ credits: 10 })]]];
    store.reset(seed);
    const commit = () => {
      const accounts = store.rows(employerAccounts);
      const fulfillments = store.rows(employerPaymentFulfillments);
      const refunds = store.rows(employerPaymentRefunds);
      const unlocks = store.rows(profileUnlocks);
      const sponsorships = store.rows(opportunitySponsorshipPurchases);
      const balance = accounts[0]!;
      if (operation === "purchase") {
        fulfillments.push(fulfillment());
        balance.credits = 10;
      } else if (operation === "refund") {
        refunds.push(refund());
        balance.credits = 5;
      } else if (operation === "unlock") {
        unlocks.push(unlock());
        balance.credits = 5;
      } else {
        sponsorships.push(sponsorship());
        balance.credits = 0;
      }
      store.reset([[employerAccounts, accounts], [employerPaymentFulfillments, fulfillments], [employerPaymentRefunds, refunds], [profileUnlocks, unlocks], [opportunitySponsorshipPurchases, sponsorships]]);
    };
    // The pool sees a commit between scans. A repeatable-read transaction keeps
    // the coherent pre-commit snapshot on its own connection.
    const select = store.db.select;
    let reads = 0;
    const commitBeforeRead = operation === "purchase" || operation === "refund" ? 3 : operation === "unlock" ? 4 : 5;
    vi.spyOn(store.db, "select").mockImplementation(projection => {
      if (++reads === commitBeforeRead) commit();
      return select(projection);
    });
    const transaction = vi.spyOn(store.db, "transaction").mockImplementation(async run => {
      const snapshotDb = createInMemoryDrizzle(seed.map(([table, rows]) => [table, structuredClone(rows)])).db;
      commit();
      return run(snapshotDb);
    });
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
    expect(store.rows(employerAccounts)[0]!.credits).toBe(operation === "purchase" ? 10 : operation === "sponsorship" ? 0 : 5);
  });

  it("counts all credited pack sizes and ignores every uncredited status", async () => {
    const uncredited = ["creating", "provider_create_in_progress", "pending", "processing", "requires_review", "expired", "canceled"];
    store.reset([
      [employerPaymentFulfillments, [fulfillment(), fulfillment({ id: 2, pack: "growth" }), fulfillment({ id: 3, pack: "scale" }), ...uncredited.map((status, i) => fulfillment({ id: i + 4, status, pack: "scale" }))]],
      [employerAccounts, [account({ credits: 260 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);
    store.reset([[employerPaymentFulfillments, store.rows(employerPaymentFulfillments)], [employerAccounts, [account({ credits: 261 })]]]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([balanceLine(1, 10, 261, 0, 261, 260, [3, 260], [0, 0], [0, 0], [0, 0])]);
  });

  it("reconciles a negative net balance after spent credits are refunded", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment()]],
      [employerPaymentRefunds, [refund({ creditsReversed: 10 })]],
      [profileUnlocks, [unlock()]],
      [employerAccounts, [account({ creditDebt: 5 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);
  });

  it("counts historical spend against the charged employer even after access or sponsorship ends", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ pack: "growth" })]],
      [profileUnlocks, [unlock({ expiresAt: new Date(NOW - DAY_MS), revokedAt: new Date(NOW - DAY_MS) })]],
      [opportunitySponsorshipPurchases, [sponsorship({ opportunityOwnerId: 11, actorUserId: 12, endsAt: new Date(NOW - DAY_MS) })]],
      [employerAccounts, [account({ credits: 35 }), account({ id: 2, userId: 11 }), account({ id: 3, userId: 12 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);
  });

  it("returns no finding on a clean slice including a credited pack, applied refund, unlock and sponsorship", async () => {
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);
  });

  it("flags a stored credits balance above and below the ledger arithmetic", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "starter", status: "credited" }), fulfillment({ id: 2, userId: 11, pack: "starter", status: "credited" })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 12, creditDebt: 0 }), account({ id: 2, userId: 11, credits: 8, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([
      balanceLine(1, 10, 12, 0, 12, 10, [1, 10], [0, 0], [0, 0], [0, 0]),
      balanceLine(2, 11, 8, 0, 8, 10, [1, 10], [0, 0], [0, 0], [0, 0]),
    ]);
  });

  it("counts creditDebt in the stored net balance", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [profileUnlocks, [unlock({ id: 1, employerUserId: 10, creditsSpent: 5 })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 50, creditDebt: 5 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);

    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [profileUnlocks, [unlock({ id: 1, employerUserId: 10, creditsSpent: 5 })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 50, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([
      balanceLine(1, 10, 50, 0, 50, 45, [1, 50], [0, 0], [1, 5], [0, 0]),
    ]);
  });

  it("lowers the expected balance by applied refunds only, and only for the refunded account", async () => {
    // applied refund of 10 credits: 50 - 10 = 40 is clean, while stored 50 disagrees.
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 1, creditsReversed: 10, status: "applied" })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 40, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);

    // A requires_review refund reverses nothing and leaves the account clean at 50.
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 1, creditsReversed: 10, status: "requires_review" })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 50, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);

    // A refund on another user's fulfillment never touches this account.
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" }), fulfillment({ id: 2, userId: 11, pack: "starter", status: "credited" })]],
      [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 2, creditsReversed: 10, status: "applied" })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 50, creditDebt: 0 }), account({ id: 2, userId: 11, credits: 0, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([]);

    // An applied refund the stored credits never absorbed is reported with its count and total.
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 1, creditsReversed: 10, status: "applied" })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 50, creditDebt: 0 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([
      balanceLine(1, 10, 50, 0, 50, 40, [1, 50], [1, 10], [0, 0], [0, 0]),
    ]);
  });

  it("flags a profile unlock whose creditsSpent is above or below the fixed cost", async () => {
    store.reset([
      [profileUnlocks, [
        unlock({ id: 1, employerUserId: 10, creditsSpent: 6 }),
        unlock({ id: 2, employerUserId: 10, creditsSpent: 4 }),
        unlock({ id: 3, employerUserId: 10, creditsSpent: 5 }),
      ]],
      [employerAccounts, [account({ id: 7, userId: 10, credits: 0, creditDebt: 0 })]],
    ]);
    const findings = await listEmployerCreditSpendFindings(NOW, 50);
    expect(findings).toContainEqual("employer_unlock_cost_mismatch: unlock #1 (employer user #10, employer account #7) recorded creditsSpent 6, expected 5");
    expect(findings).toContainEqual("employer_unlock_cost_mismatch: unlock #2 (employer user #10, employer account #7) recorded creditsSpent 4, expected 5");
    expect(findings.some(finding => finding.includes("unlock #3"))).toBe(false);
  });

  it("flags a sponsorship above or below its tier cost and accepts featured 10 and spotlight 25", async () => {
    store.reset([
      [opportunitySponsorshipPurchases, [
        sponsorship({ id: 1, chargedUserId: 10, tier: "featured", creditsSpent: 10 }),
        sponsorship({ id: 2, chargedUserId: 10, tier: "spotlight", creditsSpent: 25 }),
        sponsorship({ id: 3, chargedUserId: 10, tier: "featured", creditsSpent: 12 }),
        sponsorship({ id: 4, chargedUserId: 10, tier: "spotlight", creditsSpent: 20 }),
      ]],
    ]);
    const findings = await listEmployerCreditSpendFindings(NOW, 50);
    expect(findings).toContainEqual("employer_sponsorship_cost_mismatch: sponsorship purchase #3 (tier featured) recorded creditsSpent 12, expected 10");
    expect(findings).toContainEqual("employer_sponsorship_cost_mismatch: sponsorship purchase #4 (tier spotlight) recorded creditsSpent 20, expected 25");
    expect(findings.some(finding => finding.includes("purchase #1") || finding.includes("purchase #2"))).toBe(false);
  });

  it("pages past the first batch of every table and keeps the newest findings", async () => {
    const batch = MONEY_CHECK_BATCH;
    const pendingFulfillments = Array.from({ length: batch }, (_, i) => fulfillment({ id: i + 1, userId: 10, status: "pending" }));
    const reviewRefunds = Array.from({ length: batch }, (_, i) => refund({ id: i + 1, fulfillmentId: i + 1, status: "requires_review", creditsReversed: 99 }));
    const cleanAccounts = Array.from({ length: batch }, (_, i) => account({ id: i + 1, userId: 101 + i, credits: 0, creditDebt: 0 }));
    const cleanUnlocks = Array.from({ length: batch }, (_, i) => unlock({ id: i + 1, employerUserId: 999, creditsSpent: 5 }));
    const cleanSponsorships = Array.from({ length: batch }, (_, i) => sponsorship({ id: i + 1, chargedUserId: 999, tier: "featured", creditsSpent: 10 }));
    store.reset([
      [employerPaymentFulfillments, [...pendingFulfillments, fulfillment({ id: batch + 1, userId: 10, pack: "starter", status: "credited" })]],
      [employerPaymentRefunds, [...reviewRefunds, refund({ id: batch + 1, fulfillmentId: batch + 1, creditsReversed: 4, status: "applied" })]],
      [employerAccounts, [...cleanAccounts, account({ id: batch + 1, userId: 10, credits: 3, creditDebt: 0 })]],
      [profileUnlocks, [...cleanUnlocks, unlock({ id: batch + 1, employerUserId: 999, creditsSpent: 6 })]],
      [opportunitySponsorshipPurchases, [...cleanSponsorships, sponsorship({ id: batch + 1, chargedUserId: 999, tier: "spotlight", creditsSpent: 20 })]],
    ]);
    expect(await listEmployerCreditSpendFindings(NOW, 50)).toEqual([
      balanceLine(batch + 1, 10, 3, 0, 3, 6, [1, 10], [1, 4], [0, 0], [0, 0]),
      `employer_unlock_cost_mismatch: unlock #${batch + 1} (employer user #999) recorded creditsSpent 6, expected 5`,
      `employer_sponsorship_cost_mismatch: sponsorship purchase #${batch + 1} (tier spotlight) recorded creditsSpent 20, expected 25`,
    ]);
  });

  it("keeps the newest findings when there are more than the limit", async () => {
    store.reset([[employerAccounts, [
      account({ id: 1, userId: 10, credits: 1, updatedAt: new Date(NOW - 3000) }),
      account({ id: 2, userId: 11, credits: 1, updatedAt: new Date(NOW - 2000) }),
      account({ id: 3, userId: 12, credits: 1, updatedAt: new Date(NOW - 1000) }),
    ]]]);
    const findings = await listEmployerCreditSpendFindings(NOW, 2);
    expect(findings).toHaveLength(2);
    expect(findings.map(line => line.match(/account #(\d+)/)?.[1])).toEqual(["2", "3"]);
    expect(await listEmployerCreditSpendFindings(NOW, 0)).toEqual([]);
  });

  it("is read-only: every seeded row is byte-identical after a run with findings", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "growth", status: "credited" })]],
      [employerPaymentRefunds, [refund({ id: 1, fulfillmentId: 1, creditsReversed: 10, status: "applied" })]],
      [profileUnlocks, [unlock({ id: 1, employerUserId: 10, creditsSpent: 6 })]],
      [opportunitySponsorshipPurchases, [sponsorship({ id: 1, chargedUserId: 10, tier: "spotlight", creditsSpent: 20 })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 40, creditDebt: 0 })]],
    ]);
    const before = snapshot();
    expect((await listEmployerCreditSpendFindings(NOW, 50)).length).toBeGreaterThan(0);
    expect(snapshot()).toBe(before);
  });
});

describe("the daily money check carries the employer credit-spend findings", () => {
  function deps(overrides: Partial<DailyMoneyCheckDeps> = {}) {
    const sent: Array<{ subject: string; text: string }> = [];
    const value: DailyMoneyCheckDeps = {
      auditWallets: vi.fn(async () => ({ checkedWallets: 1, mismatches: [], integrity: [] })),
      listCreditedPayments: vi.fn(async () => []),
      countPaymentCreditRows: vi.fn(async () => []),
      listParkedPayments: vi.fn(async () => []),
      listUnmatchedRefunds: vi.fn(async () => []),
      listStaleCheckouts: vi.fn(async () => []),
      summarizeStaleCheckouts: vi.fn(async () => ({ total: 0, users: 0, oldest: null, newest: null })),
      listAllocatedAsks: vi.fn(async () => []),
      listLegacyPlanWallets: vi.fn(async () => []),
      listAskDeliverySpendsWhileWaiting: vi.fn(async () => []),
      listDoublyReversedSpends: vi.fn(async () => []),
      listAskCostMismatches: vi.fn(async () => []),
      listRefundsAfterPickup: vi.fn(async () => []),
      listReferredPastDeadline: vi.fn(async () => []),
      sendEmail: vi.fn(async (input: { subject: string; text: string }) => { sent.push(input); return true; }),
      recordActivity: vi.fn(async () => undefined),
      ...overrides,
    };
    return { deps: value, sent };
  }

  it("is wired into the default dependencies the scheduled job runs with", () => {
    expect(defaultMoneyCheckDeps.listEmployerCreditSpendFindings).toBe(listEmployerCreditSpendFindings);
  });

  it("asks for at most FINDINGS_PREVIEW_LIMIT lines and sends all three findings in the owner's one daily message", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 1, userId: 10, pack: "starter", status: "credited" })]],
      [profileUnlocks, [
        unlock({ id: 1, employerUserId: 10, creditsSpent: 5 }),
        unlock({ id: 2, employerUserId: 10, creditsSpent: 4 }),
      ]],
      [opportunitySponsorshipPurchases, [sponsorship({ id: 1, chargedUserId: 10, tier: "featured", creditsSpent: 12 })]],
      [employerAccounts, [account({ id: 1, userId: 10, credits: 9, creditDebt: 0 })]],
    ]);
    const slice = vi.fn(listEmployerCreditSpendFindings);
    const { deps: value, sent } = deps({ listEmployerCreditSpendFindings: slice });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(slice).toHaveBeenCalledWith(NOW, FINDINGS_PREVIEW_LIMIT);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("employer_credit_balance_mismatch: employer account #1 (user #10)");
    expect(sent[0]!.text).toContain("employer_unlock_cost_mismatch: unlock #2 (employer user #10, employer account #1) recorded creditsSpent 4, expected 5");
    expect(sent[0]!.text).toContain("employer_sponsorship_cost_mismatch: sponsorship purchase #1 (tier featured) recorded creditsSpent 12, expected 10");
  });

  it("sends nothing when the employer credit-spend slice is clean", async () => {
    const { deps: value, sent } = deps({ listEmployerCreditSpendFindings });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toEqual([]);
  });
});
