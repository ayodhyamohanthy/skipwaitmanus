// D-64300000000 / D-065: the daily money check's line for the live Razorpay employer
// unlock-credit slice. A capture or refund parked in requires_review, a pending order
// older than a day, refund totals that disagree with the fulfillment, and employer
// credit debt are reported read-only, with ids and numbers only.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employerAccounts, employerPaymentFulfillments, employerPaymentRefunds } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDailyMoneyCheck, listEmployerUnlockPaymentFindings, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";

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
  id: 1, userId: 10, companyName: "Acme", billingEmail: "billing@acme.test", credits: 10, budgetMonthlyUsdCents: 0,
  creditDebt: 0, approvalStatus: "approved", approvedAt: new Date(NOW), approvedByUserId: null,
  submittedAt: new Date(NOW), decidedAt: new Date(NOW), decisionNote: null, evidenceVersion: "employer-application-v1",
  applicationVersion: 1, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over,
});

describe("listEmployerUnlockPaymentFindings (MONEY-check-employer-unlock-payments, D-64300000000)", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns zero findings on a clean employer slice", async () => {
    // A consistent refund (fulfilled totals equal the applied refund) stays clean.
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ refundedAmount: 2900, refundedCredits: 10 })]],
      [employerPaymentRefunds, [refund({ amount: 2900, creditsReversed: 10 })]],
      [employerAccounts, [account()]],
    ]);
    expect(await listEmployerUnlockPaymentFindings(NOW, 50)).toEqual([]);
  });

  it("reports a fulfillment parked in requires_review", async () => {
    const parkedAt = new Date(NOW - 2 * 60 * 60 * 1000);
    store.reset([[employerPaymentFulfillments, [fulfillment({ id: 4, status: "requires_review", lastError: "capture_does_not_match_order", updatedAt: parkedAt })]]]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual(`employer_payment_requires_review: fulfillment #4 (starter, 2900 INR) is parked for review (capture_does_not_match_order, since ${parkedAt.toISOString()})`);
  });

  it("reports a pending order older than a day and ignores a fresh pending order", async () => {
    const stale = new Date(NOW - 25 * 60 * 60 * 1000);
    const fresh = new Date(NOW - 60 * 60 * 1000);
    store.reset([[employerPaymentFulfillments, [
      fulfillment({ id: 6, status: "pending", lastError: null, createdAt: stale, updatedAt: stale }),
      fulfillment({ id: 7, status: "pending", lastError: null, createdAt: fresh, updatedAt: fresh }),
    ]]]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual(`employer_payment_stale_pending: order #6 (starter, 2900 INR) is still pending after a day (created ${stale.toISOString()}); no capture is recorded, so payment status at the provider is unverified`);
    expect(findings.some(finding => finding.includes("order #7"))).toBe(false);
  });

  it("reports creating and provider_create_in_progress orders older than a day", async () => {
    const stale = new Date(NOW - 2 * DAY_MS);
    store.reset([[employerPaymentFulfillments, [
      fulfillment({ id: 8, status: "creating", createdAt: stale, updatedAt: stale }),
      fulfillment({ id: 9, status: "provider_create_in_progress", createdAt: stale, updatedAt: stale }),
    ]]]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings.filter(finding => finding.startsWith("employer_payment_stale_pending:"))).toHaveLength(2);
  });

  it("reports a refund parked in requires_review", async () => {
    const parkedAt = new Date(NOW - 3 * 60 * 60 * 1000);
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 2, status: "requires_review", lastError: "refund_amount_or_currency_mismatch" })]],
      [employerPaymentRefunds, [refund({ id: 3, providerRefundId: "rfnd_9", providerPaymentId: "pay_9", fulfillmentId: 2, status: "requires_review", reason: "refund_amount_or_currency_mismatch", createdAt: parkedAt })]],
    ]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual(`employer_refund_requires_review: refund #3 (rfnd_9, payment pay_9, 1400 INR) is parked for review (refund_amount_or_currency_mismatch, since ${parkedAt.toISOString()})`);
  });

  it("reports refund totals on the fulfillment that disagree with the applied refund rows", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 5, refundedAmount: 2900, refundedCredits: 10 })]],
      [employerPaymentRefunds, [refund({ id: 11, fulfillmentId: 5, amount: 1400, creditsReversed: 5 })]],
    ]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual("employer_refund_accounting_mismatch: fulfillment #5 records refundedAmount 2900 INR but its 1 applied refund row(s) sum to 1400 INR");
    expect(findings).toContainEqual("employer_refund_accounting_mismatch: fulfillment #5 records refundedCredits 10 but its 1 applied refund row(s) reversed 5");
  });

  it("reports an applied refund with no linked fulfillment or a mismatched payment id", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 12, providerPaymentId: "pay_12" })]],
      [employerPaymentRefunds, [
        refund({ id: 21, providerRefundId: "rfnd_unlinked", fulfillmentId: null, providerPaymentId: "pay_21" }),
        refund({ id: 22, providerRefundId: "rfnd_mismatch", fulfillmentId: 12, providerPaymentId: "pay_other" }),
      ]],
    ]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual("employer_refund_accounting_mismatch: applied refund #21 (rfnd_unlinked) has no linked fulfillment");
    expect(findings).toContainEqual("employer_refund_accounting_mismatch: applied refund #22 (rfnd_mismatch) is linked to fulfillment #12 whose providerPaymentId pay_12 differs from its payment pay_other");
  });

  it("reports employer credit debt", async () => {
    store.reset([[employerAccounts, [account({ id: 7, userId: 10, credits: 0, creditDebt: 3 }), account({ id: 8, userId: 11, creditDebt: 0 })]]]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual("employer_credit_debt: employer account #7 (user #10) holds 3 credit(s) of debt");
    expect(findings.some(finding => finding.includes("employer account #8"))).toBe(false);
  });

  it("pages past the first batch and keeps the newest findings up to the limit", async () => {
    const clean = Array.from({ length: 200 }, (_, i) => fulfillment({ id: i + 1 }));
    const flaggedAt = new Date(NOW - 60 * 1000);
    const flagged = fulfillment({ id: 201, status: "requires_review", lastError: "capture_does_not_match_order", updatedAt: flaggedAt });
    store.reset([[employerPaymentFulfillments, [...clean, flagged]]]);
    const findings = await listEmployerUnlockPaymentFindings(NOW, 50);
    expect(findings).toContainEqual(`employer_payment_requires_review: fulfillment #201 (starter, 2900 INR) is parked for review (capture_does_not_match_order, since ${flaggedAt.toISOString()})`);

    const many = Array.from({ length: 5 }, (_, i) => fulfillment({ id: 300 + i, status: "requires_review", lastError: "capture_does_not_match_order", updatedAt: new Date(NOW - (5 - i) * 1000) }));
    store.reset([[employerPaymentFulfillments, many]]);
    const capped = await listEmployerUnlockPaymentFindings(NOW, 2);
    expect(capped).toHaveLength(2);
    expect(capped[0]).toContain("fulfillment #303");
    expect(capped[1]).toContain("fulfillment #304");
  });

  it("is read-only: no employer fulfillment, refund or account row moves", async () => {
    store.reset([
      [employerPaymentFulfillments, [fulfillment({ id: 5, refundedAmount: 2900, refundedCredits: 10 })]],
      [employerPaymentRefunds, [refund({ id: 11, fulfillmentId: 5 })]],
      [employerAccounts, [account({ id: 7, creditDebt: 3 })]],
    ]);
    const before = structuredClone({ f: store.rows(employerPaymentFulfillments), r: store.rows(employerPaymentRefunds), a: store.rows(employerAccounts) });
    await listEmployerUnlockPaymentFindings(NOW, 50);
    expect({ f: store.rows(employerPaymentFulfillments), r: store.rows(employerPaymentRefunds), a: store.rows(employerAccounts) }).toEqual(before);
  });
});

describe("daily money check includes employer unlock-payment findings", () => {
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

  it("emails an employer unlock-payment finding through the existing alert path", async () => {
    const { deps: value, sent } = deps({
      listEmployerUnlockFindings: vi.fn(async () => ["employer_payment_requires_review: fulfillment #4 fixture"]),
    });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("employer_payment_requires_review: fulfillment #4 fixture");
  });

  it("sends nothing when employer unlock-payment findings are empty", async () => {
    const { deps: value, sent } = deps({ listEmployerUnlockFindings: vi.fn(async () => []) });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toEqual([]);
  });
});
