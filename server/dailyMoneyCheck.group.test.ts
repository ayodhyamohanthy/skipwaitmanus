// GROUP-recovery (§6.7, D-413): the daily money check reconciles Group Plan money rows
// (paid totals, allocation shares, seat and founding counts, grant receipts, revocation
// ledger rows and durable review obligations) without writing anything.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bandedFoundingCounters, bandedFoundingMemberships, groupPlanAllocations, groupPlanEmailOutbox,
  groupPlanGrantReceipts, groupPlanOrders, groupPlanPaymentComponents, tokenTransactions,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createDailyMoneyCheck, listGroupPlanMoneyCheckFindings, type DailyMoneyCheckDeps } from "./dailyMoneyCheck";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), sendEmail: vi.fn(), recordActivity: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./emailDelivery", () => ({ sendTransactionalEmail: mocks.sendEmail }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getFullCreditLedgerAudit: vi.fn(async () => ({ checkedWallets: 0, mismatches: [], integrity: [] })),
  recordOperationalActivity: mocks.recordActivity,
}));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});
const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ALLOCATION_A = "11111111-1111-4111-8111-111111111111";
const ALLOCATION_B = "11111111-1111-4111-8111-222222222222";
const PLAN_COMPONENT = "22222222-2222-4222-8222-111111111111";
const REFERRAL_COMPONENT = "22222222-2222-4222-8222-222222222222";

function seed(over: { orderState?: string; allocationState?: string; componentState?: string } = {}) {
  store.reset([
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: 1, kind: "initial", state: over.orderState ?? "complete",
      site: "test", environment: "test", currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "v1",
      catalogVersion: "v1", quoteFingerprint: "f".repeat(64), idempotencyKey: "e".repeat(64), recipientCount: 2,
      subtotal: BigInt(80000), discount: BigInt(0), total: BigInt(80000),
      normalizedRecipients: [{ email: "a@example.test", plan: "mid_to_senior", extras: [] }, { email: "b@example.test", plan: "mid_to_senior", extras: [] }],
      createdAt: new Date(NOW), updatedAt: new Date(NOW),
    })]],
    [groupPlanAllocations, [
      full(groupPlanAllocations, {
        id: ALLOCATION_A, groupId: GROUP, orderId: ORDER, recipientIndex: 0, normalizedEmail: "a@example.test",
        buyerCanonicalPersonId: 1, plan: "mid_to_senior", extras: [], currency: "INR",
        subtotal: BigInt(40000), discount: BigInt(0), total: BigInt(40000), state: over.allocationState ?? "active",
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }),
      full(groupPlanAllocations, {
        id: ALLOCATION_B, groupId: GROUP, orderId: ORDER, recipientIndex: 1, normalizedEmail: "b@example.test",
        buyerCanonicalPersonId: 1, plan: "mid_to_senior", extras: [], currency: "INR",
        subtotal: BigInt(40000), discount: BigInt(0), total: BigInt(40000), state: "active",
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }),
    ]],
    [groupPlanPaymentComponents, [
      full(groupPlanPaymentComponents, {
        id: PLAN_COMPONENT, orderId: ORDER, site: "test", environment: "test", purpose: "plan", kind: "recurring",
        itemPriceId: "plan_mid", quantity: BigInt(2), amount: BigInt(80000), currency: "INR",
        state: over.componentState ?? "paid", idempotencyKey: "p".repeat(64), paidAt: new Date(NOW),
        createdAt: new Date(NOW), updatedAt: new Date(NOW),
      }),
    ]],
    [groupPlanGrantReceipts, [
      full(groupPlanGrantReceipts, {
        id: 1, allocationId: ALLOCATION_A, componentId: PLAN_COMPONENT, providerTermKey: "t:1", level: "mid",
        grantKind: "included", ledgerTransactionId: 400, grantedUnits: BigInt(5), remainingUnits: BigInt(5),
        revokedUnits: BigInt(0), candidateProofAt: new Date(NOW), createdAt: new Date(NOW),
      }),
      full(groupPlanGrantReceipts, {
        id: 2, allocationId: ALLOCATION_A, componentId: REFERRAL_COMPONENT, providerTermKey: "l:1", level: "mid",
        grantKind: "purchased", ledgerTransactionId: 500, grantedUnits: BigInt(2), remainingUnits: BigInt(2),
        revokedUnits: BigInt(0), candidateProofAt: new Date(NOW), createdAt: new Date(NOW),
      }),
    ]],
    [tokenTransactions, [
      full(tokenTransactions, { id: 500, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "group_plan_allocation", referenceId: `${ALLOCATION_A}:mid`, idempotencyKey: "pur" }),
    ]],
    [bandedFoundingCounters, [
      full(bandedFoundingCounters, { site: "test", planId: "mid_to_senior", issuedCount: 0, reservedCount: 1, updatedAt: new Date(NOW) }),
    ]],
    [bandedFoundingMemberships, [
      full(bandedFoundingMemberships, { id: 1, site: "test", planId: "mid_to_senior", userId: 10, checkoutIntentId: "gf:one:0", status: "reserved", expiresAt: new Date(NOW + DAY_MS), createdAt: new Date(NOW) }),
    ]],
    [groupPlanEmailOutbox, []],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("listGroupPlanMoneyCheckFindings (GROUP-recovery §6.7)", () => {
  it("returns zero findings on a clean Group Plan state", async () => {
    expect(await listGroupPlanMoneyCheckFindings(NOW, 50)).toEqual([]);
  });

  it("flags a payment component total that differs from the order total and allocations whose shares disagree", async () => {
    const order = store.rows(groupPlanOrders)[0]!;
    order.total = 90000n;
    const component = store.rows(groupPlanPaymentComponents)[0]!;
    component.amount = 85000n;
    store.reset([
      [groupPlanOrders, [order]],
      [groupPlanPaymentComponents, [component]],
      [groupPlanAllocations, store.rows(groupPlanAllocations).map((row, index) => index === 0 ? { ...row, total: 30000n, subtotal: 30000n } : row)],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toEqual(expect.arrayContaining([
      expect.stringContaining("group_plan_component_total_mismatch: order"),
      expect.stringContaining("group_plan_allocation_share_mismatch: order"),
    ]));
  });

  it("flags seat count and index mismatches", async () => {
    const order = store.rows(groupPlanOrders)[0]!;
    order.recipientCount = 3;
    store.reset([
      [groupPlanOrders, [order]],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings.filter(line => line.startsWith("group_plan_seat_count_mismatch"))).toHaveLength(2);
  });

  it("never flags a draft for missing allocations, because a draft cannot have any", async () => {
    // insertAllocations only accepts a "quoted" order, so a draft with recipients and no allocation rows is
    // the normal state of an abandoned checkout, not a money finding. The order row is carried through
    // the reset explicitly: dropping it empties the table and the case would pass for the wrong reason.
    seed({ orderState: "draft" });
    const draft = store.rows(groupPlanOrders)[0]!;
    store.reset([[groupPlanOrders, [draft]], [groupPlanAllocations, []]]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(store.rows(groupPlanOrders)).toHaveLength(1);
    expect(findings.filter(line => line.startsWith("group_plan_seat_count_mismatch"))).toEqual([]);
  });

  it("still flags a quoted order whose allocations do not match its recipients", async () => {
    seed({ orderState: "quoted" });
    const quoted = store.rows(groupPlanOrders)[0]!;
    store.reset([[groupPlanOrders, [quoted]], [groupPlanAllocations, []]]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(store.rows(groupPlanOrders)).toHaveLength(1);
    expect(findings.filter(line => line.startsWith("group_plan_seat_count_mismatch"))).toHaveLength(1);
  });

  it("flags a paid order with an unpaid allocation or component", async () => {
    seed({ orderState: "paid", allocationState: "awaiting_payment", componentState: "pending_payment" });
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(expect.stringContaining(`group_plan_paid_order_unpaid_allocation: order ${ORDER} is paid but allocation ${ALLOCATION_A} is awaiting_payment`));
    expect(findings).toContainEqual(expect.stringContaining(`group_plan_paid_order_unpaid_component: order ${ORDER} is paid but component ${PLAN_COMPONENT} is pending_payment`));
  });

  it("flags a purchased receipt whose remaining units disagree with its spend ledger", async () => {
    const rows = store.rows(groupPlanGrantReceipts);
    rows[1]!.remainingUnits = 2n;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, rows],
      [tokenTransactions, [
        ...store.rows(tokenTransactions),
        full(tokenTransactions, { id: 501, userId: 10, role: "job_seeker", tokenCount: -1, kind: "credit_spend", creditGrantId: 500, referenceType: "ask", referenceId: "1", idempotencyKey: "spend" }),
      ]],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(expect.stringContaining("group_plan_grant_receipt_mismatch: purchased receipt #2"));
  });

  // D-1358 (GROUP-purchased-spend-reversal): a healthy group-plan purchased spend keeps the
  // receipt's remainingUnits in step, and a withdrawal/expiry return nets the spend instead
  // of being counted as spent.
  it("does not flag a healthy purchased spend or a spend returned by a withdrawal", async () => {
    const rows = store.rows(groupPlanGrantReceipts);
    rows[1]!.remainingUnits = 1n;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, rows],
      [tokenTransactions, [
        ...store.rows(tokenTransactions),
        full(tokenTransactions, { id: 501, userId: 10, role: "job_seeker", tokenCount: -1, kind: "credit_spend", creditGrantId: 500, referenceType: "ask", referenceId: "1", idempotencyKey: "spend" }),
      ]],
    ]);
    const spent = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(spent.filter(line => line.includes("group_plan_grant_receipt_mismatch"))).toEqual([]);

    const restored = store.rows(groupPlanGrantReceipts);
    restored[1]!.remainingUnits = 2n;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, restored],
      [tokenTransactions, [
        ...store.rows(tokenTransactions),
        full(tokenTransactions, { id: 502, userId: 10, role: "job_seeker", tokenCount: 1, kind: "withdrawal_refund", reversesTransactionId: 501, creditGrantId: 500, referenceType: "referral_request", referenceId: "1#refund1", idempotencyKey: "return" }),
      ]],
    ]);
    const returned = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(returned.filter(line => line.includes("group_plan_grant_receipt_mismatch"))).toEqual([]);
  });

  it("flags revoked units with no matching ledger reversal row", async () => {
    const rows = store.rows(groupPlanGrantReceipts);
    rows[1]!.revokedUnits = 2n;
    rows[1]!.remainingUnits = 0n;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, rows],
      [tokenTransactions, store.rows(tokenTransactions)],
      [bandedFoundingCounters, store.rows(bandedFoundingCounters)],
      [bandedFoundingMemberships, store.rows(bandedFoundingMemberships)],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(expect.stringContaining(`group_plan_revocation_ledger_missing: receipt #2 (allocation ${ALLOCATION_A}, level mid)`));
  });

  it("flags founding reserved counts that disagree with reserved membership rows", async () => {
    const counters = store.rows(bandedFoundingCounters);
    counters[0]!.reservedCount = 3;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, store.rows(groupPlanAllocations)],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, store.rows(groupPlanGrantReceipts)],
      [tokenTransactions, store.rows(tokenTransactions)],
      [bandedFoundingCounters, counters],
      [bandedFoundingMemberships, store.rows(bandedFoundingMemberships)],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(expect.stringContaining("group_plan_founding_reserved_count_mismatch: test/mid_to_senior counter has 3 reserved but memberships table has 1"));
  });

  it("lists allocation and activation-email review obligations older than a day", async () => {
    seed({ allocationState: "requires_review" });
    const old = new Date(NOW - 2 * DAY_MS);
    const allocations = store.rows(groupPlanAllocations);
    allocations[0]!.updatedAt = old;
    store.reset([
      [groupPlanOrders, store.rows(groupPlanOrders)],
      [groupPlanAllocations, allocations],
      [groupPlanPaymentComponents, store.rows(groupPlanPaymentComponents)],
      [groupPlanGrantReceipts, store.rows(groupPlanGrantReceipts)],
      [tokenTransactions, store.rows(tokenTransactions)],
      [bandedFoundingCounters, store.rows(bandedFoundingCounters)],
      [bandedFoundingMemberships, store.rows(bandedFoundingMemberships)],
      [groupPlanEmailOutbox, [full(groupPlanEmailOutbox, {
        id: 77, allocationId: ALLOCATION_A, purpose: "activation", destination: "a@example.test",
        attempts: 5, nextAttemptAt: old, providerState: "review", failureCode: "delivery_failed",
        createdAt: old, updatedAt: old,
      })]],
    ]);
    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(expect.stringContaining(`group_plan_review_required: allocation ${ALLOCATION_A}`));
    expect(findings).toContainEqual(expect.stringContaining("group_plan_email_review: activation email outbox #77"));
  });

  const orderId = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

  it("reports a group-plan order mismatch past the first page of orders (D-1255)", async () => {
    const cleanOrder = (n: number) => full(groupPlanOrders, {
      id: orderId(n), groupId: GROUP, buyerCanonicalPersonId: 1, kind: "initial", state: "complete",
      site: "test", environment: "test", currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "v1",
      catalogVersion: "v1", quoteFingerprint: "f".repeat(64), idempotencyKey: "e".repeat(64), recipientCount: 0,
      subtotal: BigInt(0), discount: BigInt(0), total: BigInt(0), normalizedRecipients: [],
      createdAt: new Date(NOW), updatedAt: new Date(NOW),
    });
    const orders = Array.from({ length: 400 }, (_, i) => cleanOrder(i + 1));
    orders.push(full(groupPlanOrders, {
      ...cleanOrder(401),
      recipientCount: 1,
      normalizedRecipients: [{ email: "late@example.test", plan: "mid_to_senior", extras: [] }],
    }));
    store.reset([[groupPlanOrders, orders]]);

    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(`group_plan_seat_count_mismatch: order ${orderId(401)} has recipientCount 1 but 0 allocation row(s)`);
  });

  it("reports a group-plan grant receipt mismatch past the first page of receipts (D-1255)", async () => {
    const receipt = (id: number, revoked: number) => full(groupPlanGrantReceipts, {
      id, allocationId: ALLOCATION_A, componentId: PLAN_COMPONENT, providerTermKey: `term:${id}`, level: "mid",
      grantKind: "included", ledgerTransactionId: null, grantedUnits: BigInt(1), remainingUnits: BigInt(1),
      revokedUnits: BigInt(revoked), candidateProofAt: new Date(NOW), createdAt: new Date(NOW),
    });
    const receipts = Array.from({ length: 400 }, (_, i) => receipt(i + 1, 0));
    receipts.push(receipt(401, 2));
    store.reset([[groupPlanGrantReceipts, receipts]]);

    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual("group_plan_grant_receipt_mismatch: receipt #401 has 2 revoked + 1 remaining above 1 granted");
  });

  it("reports a requires_review allocation past the first 50 candidates (MONEY-check-banded-group-review-scans)", async () => {
    const older = new Date(NOW - 5 * DAY_MS);
    const newer = new Date(NOW - 2 * DAY_MS);
    const allocationId = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-000000000000`;
    const allocation = (n: number, updatedAt: Date) => full(groupPlanAllocations, {
      id: allocationId(n), groupId: GROUP, orderId: ORDER, recipientIndex: n, normalizedEmail: `alloc${n}@example.test`,
      buyerCanonicalPersonId: 1, plan: "mid_to_senior", extras: [], currency: "INR",
      subtotal: BigInt(40000), discount: BigInt(0), total: BigInt(40000), state: "requires_review",
      createdAt: older, updatedAt,
    });
    const allocations = Array.from({ length: 50 }, (_, i) => allocation(i + 1, older));
    allocations.push(allocation(51, newer));
    store.reset([[groupPlanAllocations, allocations]]);

    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(`group_plan_review_required: allocation ${allocationId(51)} (order ${ORDER}) has been in requires_review since ${newer.toISOString()}`);
  });

  it("reports a review-state activation email past the first 50 candidates (MONEY-check-banded-group-review-scans)", async () => {
    const older = new Date(NOW - 5 * DAY_MS);
    const newer = new Date(NOW - 2 * DAY_MS);
    const email = (id: number, updatedAt: Date) => full(groupPlanEmailOutbox, {
      id, allocationId: ALLOCATION_A, purpose: "activation", destination: "a@example.test",
      attempts: 5, nextAttemptAt: updatedAt, providerState: "review", failureCode: "delivery_failed",
      createdAt: older, updatedAt,
    });
    const emails = Array.from({ length: 50 }, (_, i) => email(i + 1, older));
    emails.push(email(51, newer));
    store.reset([[groupPlanEmailOutbox, emails]]);

    const findings = await listGroupPlanMoneyCheckFindings(NOW, 50);
    expect(findings).toContainEqual(`group_plan_email_review: activation email outbox #51 (allocation ${ALLOCATION_A}) is in review (delivery_failed) since ${newer.toISOString()}`);
  });
});

describe("daily money check includes Group Plan findings", () => {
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

  it("emails a Group Plan reconciliation finding through the existing alert path", async () => {
    const { deps: value, sent } = deps({
      listGroupPlanFindings: vi.fn(async () => ["group_plan_component_total_mismatch: order fixture"]),
    });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-19T12:00Z" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("group_plan_component_total_mismatch: order fixture");
  });

  it("sends nothing when Group Plan findings are empty", async () => {
    const { deps: value, sent } = deps({ listGroupPlanFindings: vi.fn(async () => []) });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-19T12:00Z" });
    expect(sent).toEqual([]);
  });
});
