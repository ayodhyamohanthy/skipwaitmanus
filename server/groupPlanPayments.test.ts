// GROUP-payments (§6.5, D-413): one typed settlement service for webhook, return
// and reconcile, over the real payment store on the in-memory drizzle database.
// A verified paid provider invoice settles its durable component binding once;
// mismatches park for review with no allocation paid, no grant, no email and no
// buyer wallet or legacy credit-path effect. GROUP-checkout is an unmet
// dependency (D-315): no route mounts this yet and the branch stays a draft.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bandedReferralBalances, canonicalPeople, groupPlanAllocations, groupPlanEmailOutbox, groupPlanGrantReceipts,
  groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents, groupPlanProviderEvents, tokenBalances,
  tokenTransactions, users,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";
import { createGroupPlanPaymentStore, type GroupPlanPaymentStore } from "./groupPlanPaymentStore";
import {
  createGroupPaymentWebhookSettler, groupPaymentInvoiceEvidenceFromProvider,
  groupPlanPaymentSettlementRequestSchema, settleGroupPlanPayment,
} from "./groupPlanPayments";
import type { GroupProviderInvoice } from "./groupPlanProvider";

const mem = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const SITE = "group-proof", ENVIRONMENT = "test" as const;
const NOW = new Date("2026-12-18T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const PAID_AT = "2026-12-18T09:00:00.000Z";
const TERM_START = "2026-12-18T00:00:00.000Z";
const TERM_END = "2027-01-18T00:00:00.000Z";
const CUSTOMER = "cust-group-1", SUB = "sub-group-1";
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const BUYER_PERSON = 3, BUYER_USER = 2, WALLET_ID = 30;
const ALLOCATION_IDS = ["11111111-1111-4111-8111-111111111111", "11111111-1111-4111-8111-222222222222", "11111111-1111-4111-8111-333333333333"] as const;
const COMPONENT_IDS = ["22222222-2222-4222-8222-111111111111", "22222222-2222-4222-8222-222222222222", "22222222-2222-4222-8222-333333333333"] as const;
const INVOICE_IDS = ["inv-group-1", "inv-group-2", "inv-group-3"] as const;
const PAGE_IDS = ["hp-group-1", "hp-group-2", "hp-group-3"] as const;
const PLAN_PRICE = 22900;
const PLAN_ITEM = bandedPlanItemPriceId("early_to_mid", "INR");
const EXTRAS_ITEM = bandedReferralItemPriceId("early", "INR");

type SeedOptions = {
  readonly count?: number;
  readonly component?: (index: number, base: Row) => Row;
};

function seed(options: SeedOptions = {}) {
  const count = options.count ?? 1;
  const recipients = ALLOCATION_IDS.slice(0, count).map((_, index) => ({
    email: `asha${index + 1}@example.test`, plan: "early_to_mid", extras: [],
  }));
  const allocationRow = (index: number) => full(groupPlanAllocations, {
    id: ALLOCATION_IDS[index]!, groupId: GROUP, orderId: ORDER, recipientIndex: index,
    normalizedEmail: recipients[index]!.email, buyerCanonicalPersonId: BUYER_PERSON,
    plan: "early_to_mid", extras: [], currency: "INR", subtotal: BigInt(PLAN_PRICE), discount: BigInt(0),
    total: BigInt(PLAN_PRICE), state: "awaiting_payment", createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
  });
  const componentBase = (index: number): Row => full(groupPlanPaymentComponents, {
    id: COMPONENT_IDS[index]!, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring",
    itemPriceId: PLAN_ITEM, quantity: BigInt(1), amount: BigInt(PLAN_PRICE), currency: "INR", state: "pending_payment",
    idempotencyKey: String(index + 1).repeat(64), providerCustomerId: CUSTOMER,
    providerPageId: PAGE_IDS[index]!, providerInvoiceId: INVOICE_IDS[index]!,
    createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
  });
  const componentRow = (index: number) => options.component ? options.component(index, componentBase(index)) : componentBase(index);
  mem.reset([
    [canonicalPeople, [full(canonicalPeople, { id: BUYER_PERSON })]],
    [users, [full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false })]],
    [tokenBalances, [full(tokenBalances, {
      id: WALLET_ID, userId: BUYER_USER, role: "job_seeker", balance: 3, monthlyCreditsRemaining: 3,
      monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "free",
    })]],
    [bandedReferralBalances, []],
    [tokenTransactions, []],
    [groupPlanGrantReceipts, []],
    [groupPlanEmailOutbox, []],
    [groupPlanGroups, [full(groupPlanGroups, {
      id: GROUP, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER, site: SITE, environment: ENVIRONMENT,
      createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })]],
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: BUYER_PERSON, kind: "initial", state: "pending_payment",
      site: SITE, environment: ENVIRONMENT, currency: "INR", billingRoute: "chargebee_hosted",
      policyVersion: "v1", catalogVersion: "v1", quoteFingerprint: "f".repeat(64), idempotencyKey: "e".repeat(64),
      recipientCount: count, subtotal: BigInt(PLAN_PRICE * count), discount: BigInt(0), total: BigInt(PLAN_PRICE * count),
      normalizedRecipients: recipients, createdAt: new Date(TERM_START), updatedAt: new Date(TERM_START),
    })]],
    [groupPlanAllocations, ALLOCATION_IDS.slice(0, count).map((_, index) => allocationRow(index))],
    [groupPlanPaymentComponents, COMPONENT_IDS.slice(0, count).map((_, index) => componentRow(index))],
    [groupPlanProviderEvents, []],
  ]);
}
beforeEach(() => seed());

const store = () => createGroupPlanPaymentStore(mem.db as never);
const settle = (input: unknown, target: GroupPlanPaymentStore = store()) =>
  settleGroupPlanPayment(target, input, { now: () => NOW });

function invoice(index = 0, over: Record<string, unknown> = {}) {
  return {
    invoiceId: INVOICE_IDS[index]!, customerId: CUSTOMER, subscriptionId: SUB,
    status: "paid", currency: "INR", total: PLAN_PRICE, amountPaid: PLAN_PRICE, amountDue: 0, paidAt: PAID_AT,
    lineItems: [{ lineItemId: `li-${index + 1}`, itemPriceId: PLAN_ITEM, entityType: "plan", quantity: 1, amount: PLAN_PRICE, subscriptionId: SUB }],
    ...over,
  };
}
const subscription = (over: Record<string, unknown> = {}) => ({
  subscriptionId: SUB, customerId: CUSTOMER, status: "active", currency: "INR",
  currentTermStart: TERM_START, currentTermEnd: TERM_END, ...over,
});
function payment(index = 0, over: Record<string, unknown> = {}) {
  return {
    version: 1, kind: "payment", source: "webhook", site: SITE, environment: ENVIRONMENT,
    binding: { kind: "invoice", providerInvoiceId: INVOICE_IDS[index]! },
    invoice: invoice(index), subscription: subscription(),
    event: { eventId: `ev-${index + 1}`, eventType: "payment_succeeded", occurredAt: PAID_AT },
    ...over,
  };
}
function refundEvent(eventId: string, refundId = "rf-1") {
  return {
    version: 1, kind: "refund", source: "webhook", site: SITE, environment: ENVIRONMENT,
    invoiceId: INVOICE_IDS[0], refundId, event: { eventId, eventType: "payment_refunded", occurredAt: PAID_AT },
  };
}
const row = (table: MySqlTable, id: string) => mem.rows(table).find(candidate => candidate.id === id);

describe("group payment settlement", () => {
  it("settles a verified paid recurring invoice once, never touching the buyer wallet, grants or email", async () => {
    const walletBefore = mem.rows(tokenBalances);
    const result = await settle(payment());
    expect(result).toMatchObject({
      status: "settled", orderId: ORDER, componentIds: [COMPONENT_IDS[0]], settledAllocationIds: [ALLOCATION_IDS[0]],
      orderState: "paid", eventRecorded: true,
    });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)).toMatchObject({
      state: "paid", providerInvoiceId: INVOICE_IDS[0], providerSubscriptionId: SUB,
      termStart: new Date(TERM_START), termEnd: new Date(TERM_END), paidAt: new Date(PAID_AT),
    });
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)).toMatchObject({
      state: "paid", paymentComponentId: COMPONENT_IDS[0], paidAt: new Date(PAID_AT),
    });
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("paid");
    expect(mem.rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({
      eventId: "ev-1", componentId: COMPONENT_IDS[0], outcome: "paid", amount: 22900n, currency: "INR",
      providerInvoiceId: INVOICE_IDS[0], providerTermKey: expect.any(String),
    })]);
    expect(mem.rows(tokenBalances)).toEqual(walletBefore);
    expect(mem.rows(tokenTransactions)).toEqual([]);
    expect(mem.rows(groupPlanGrantReceipts)).toEqual([]);
    expect(mem.rows(groupPlanEmailOutbox)).toEqual([]);
    expect(mem.rows(bandedReferralBalances)).toEqual([]);
  });

  it("recognizes only a durable binding, never untrusted pass_thru_content or an unknown invoice", async () => {
    expect(groupPlanPaymentSettlementRequestSchema.safeParse({ ...payment(), passThruContent: "group-intent-1" }).success).toBe(false);
    const before = mem.rows(groupPlanOrders);
    for (const input of [
      payment(0, { binding: { kind: "invoice", providerInvoiceId: "inv-unknown" }, invoice: invoice(0, { invoiceId: "inv-unknown" }) }),
      payment(0, { binding: { kind: "page", providerPageId: "hp-unknown" } }),
    ]) {
      expect(await settle(input)).toEqual({ status: "unmatched", reason: "unknown_binding" });
    }
    expect(mem.rows(groupPlanOrders)).toEqual(before);
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("pending_payment");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.state).toBe("awaiting_payment");
    expect(mem.rows(groupPlanProviderEvents)).toEqual([]);
  });

  it("accepts a reconcile source without a provider event id and records a synthetic receipt", async () => {
    const result = await settle(payment(0, { source: "reconcile", event: null }));
    expect(result).toMatchObject({ status: "settled", orderState: "paid", eventRecorded: true });
    expect(mem.rows(groupPlanProviderEvents)[0]?.eventId).toMatch(/^settle:reconcile:/);
    expect(await settle(payment(0, { source: "reconcile", event: null }))).toMatchObject({ status: "duplicate", eventRecorded: false });
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);
  });

  it("accepts a return bound by a stored hosted page before the invoice id is bound", async () => {
    seed({ component: (_, base) => ({ ...base, providerInvoiceId: null }) });
    const input = payment(0, {
      source: "return", event: null, binding: { kind: "page", providerPageId: PAGE_IDS[0] },
    });
    const first = await settle(input);
    expect(first).toMatchObject({ status: "settled", orderState: "paid", settledAllocationIds: [ALLOCATION_IDS[0]] });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.providerInvoiceId).toBe(INVOICE_IDS[0]);
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);
    const second = await settle(input);
    expect(second).toMatchObject({ status: "duplicate", orderState: "paid", eventRecorded: false });
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.paidAt).toEqual(new Date(PAID_AT));
  });

  it("treats duplicate and reordered events as no-ops and never pays an allocation twice", async () => {
    await settle(payment());
    const paidAtBefore = row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.paidAt;
    expect(await settle(payment())).toMatchObject({ status: "duplicate", eventRecorded: false });
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);
    const laterEvent = payment(0, { event: { eventId: "ev-later", eventType: "payment_succeeded", occurredAt: "2026-12-18T09:30:00.000Z" } });
    expect(await settle(laterEvent)).toMatchObject({ status: "duplicate", eventRecorded: true });
    expect(mem.rows(groupPlanProviderEvents).map(event => event.eventId).sort()).toEqual(["ev-1", "ev-later"]);
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.paidAt).toEqual(paidAtBefore);
    // A delayed invoice notice carrying no paid evidence cannot undo a settled component.
    const stale = payment(0, {
      event: { eventId: "ev-stale", eventType: "invoice_updated", occurredAt: PAID_AT },
      invoice: invoice(0, { status: "payment_due", amountDue: PLAN_PRICE, amountPaid: 0, paidAt: null }),
    });
    expect(await settle(stale)).toEqual({ status: "ignored", reason: "stale_invoice", orderId: ORDER, componentId: COMPONENT_IDS[0] });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("paid");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.state).toBe("paid");
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(2);
  });

  it.each([
    ["subscription active but unpaid", { invoice: invoice(0, { status: "payment_due", amountDue: PLAN_PRICE, amountPaid: 0, paidAt: null }) }, "payment_unverified"],
    ["wrong customer", { invoice: invoice(0, { customerId: "cust-other" }) }, "wrong_customer"],
    ["wrong currency", { invoice: invoice(0, { currency: "USD" }) }, "wrong_currency"],
    ["wrong amount", { invoice: invoice(0, { total: PLAN_PRICE + 100, amountPaid: PLAN_PRICE + 100 }) }, "wrong_amount"],
    ["wrong item", { invoice: invoice(0, { lineItems: [{ lineItemId: "li-1", itemPriceId: EXTRAS_ITEM, entityType: "charge", quantity: 1, amount: PLAN_PRICE, subscriptionId: SUB }] }) }, "wrong_item"],
    ["wrong quantity", { invoice: invoice(0, { lineItems: [{ lineItemId: "li-1", itemPriceId: PLAN_ITEM, entityType: "plan", quantity: 2, amount: PLAN_PRICE, subscriptionId: SUB }] }) }, "wrong_quantity"],
    ["missing subscription term", { subscription: null }, "term_missing"],
    ["wrong subscription customer", { subscription: subscription({ customerId: "cust-other" }) }, "subscription_mismatch"],
  ])("parks %s for review with no allocation paid, no grant and no email", async (_label, over, reason) => {
    const result = await settle(payment(0, over));
    expect(result).toMatchObject({ status: "requires_review", reason, orderId: ORDER, componentId: COMPONENT_IDS[0], eventRecorded: true });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("requires_review");
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("requires_review");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)).toMatchObject({ state: "awaiting_payment", paymentComponentId: null, paidAt: null });
    expect(mem.rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({ eventId: "ev-1", outcome: "requires_review", componentId: COMPONENT_IDS[0] })]);
    expect(mem.rows(groupPlanEmailOutbox)).toEqual([]);
    expect(mem.rows(groupPlanGrantReceipts)).toEqual([]);
    expect(mem.rows(tokenTransactions)).toEqual([]);
  });

  it("refuses a payment for another site without touching either site's rows", async () => {
    const result = await settle(payment(0, { site: "another-site", binding: { kind: "invoice", providerInvoiceId: INVOICE_IDS[0] } }));
    expect(result).toEqual({ status: "unmatched", reason: "unknown_binding" });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("pending_payment");
    expect(mem.rows(groupPlanProviderEvents)).toEqual([]);
  });

  it("settles multiple components partially, then pays every allocation exactly once on the final invoice", async () => {
    seed({ count: 2 });
    const partial = await settle(payment(0));
    expect(partial).toMatchObject({ status: "partially_paid", orderState: "partially_paid", settledAllocationIds: [], eventRecorded: true });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("paid");
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[1]!)?.state).toBe("pending_payment");
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("partially_paid");
    expect(mem.rows(groupPlanAllocations).map(allocation => allocation.state)).toEqual(["awaiting_payment", "awaiting_payment"]);
    expect(mem.rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({ outcome: "partially_paid", componentId: COMPONENT_IDS[0] })]);

    const final = await settle(payment(1));
    expect(final).toMatchObject({
      status: "settled", orderState: "paid", componentIds: [COMPONENT_IDS[1]],
      settledAllocationIds: [ALLOCATION_IDS[0], ALLOCATION_IDS[1]],
    });
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.paymentComponentId).toBe(COMPONENT_IDS[0]);
    expect(row(groupPlanAllocations, ALLOCATION_IDS[1]!)?.paymentComponentId).toBe(COMPONENT_IDS[1]);
    expect(mem.rows(groupPlanAllocations).every(allocation => allocation.state === "paid")).toBe(true);
    expect(mem.rows(groupPlanProviderEvents).map(event => event.outcome)).toEqual(["partially_paid", "paid"]);
  });

  it("parks a refund that arrives before the paid event, and records a refund after paid without reversing here", async () => {
    const early = await settle(refundEvent("ev-refund-1"));
    expect(early).toMatchObject({ status: "requires_review", reason: "refund_before_paid", orderId: ORDER, componentId: COMPONENT_IDS[0], eventRecorded: true });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("requires_review");
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("requires_review");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.state).toBe("awaiting_payment");
    expect(mem.rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({ eventId: "ev-refund-1", refundId: "rf-1", outcome: "requires_review" })]);
    expect(await settle(refundEvent("ev-refund-1"))).toMatchObject({ status: "duplicate", eventRecorded: false });
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);

    seed();
    await settle(payment());
    const late = await settle(refundEvent("ev-refund-2", "rf-2"));
    expect(late).toMatchObject({ status: "requires_review", reason: "refund_after_paid", eventRecorded: true });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("paid");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.state).toBe("paid");
    expect(mem.rows(groupPlanProviderEvents).map(event => event.outcome)).toEqual(["paid", "refunded"]);
  });

  it("never settles a delayed paid event after an earlier refund parked the component", async () => {
    expect((await settle(refundEvent("ev-refund-early", "rf-early"))).status).toBe("requires_review");
    const latePaid = await settle(payment());
    expect(latePaid).toMatchObject({ status: "requires_review", reason: "refund_before_paid", orderId: ORDER, componentId: COMPONENT_IDS[0], eventRecorded: true });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("requires_review");
    expect(row(groupPlanAllocations, ALLOCATION_IDS[0]!)?.state).toBe("awaiting_payment");
    expect(mem.rows(groupPlanEmailOutbox)).toEqual([]);
    expect(mem.rows(tokenTransactions)).toEqual([]);
    expect(mem.rows(groupPlanProviderEvents).map(event => event.outcome)).toEqual(["requires_review", "requires_review"]);
    expect(await settle(payment())).toMatchObject({ status: "duplicate", eventRecorded: false });
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(2);
  });

  it("rolls the whole settlement back when a write fails after several allocations, then settles on retry", async () => {
    seed({ count: 3 });
    expect((await settle(payment(0))).status).toBe("partially_paid");
    expect((await settle(payment(1))).status).toBe("partially_paid");
    let allocationUpdates = 0;
    const failingDb = {
      ...mem.db,
      transaction: (run: (tx: unknown) => Promise<unknown>) => mem.db.transaction(async tx => {
        const wrapped = {
          ...tx,
          update: (table: unknown) => {
            if (table === groupPlanAllocations) {
              allocationUpdates += 1;
              if (allocationUpdates === 2) throw new Error("simulated database failure");
            }
            return (tx as { update(table: unknown): unknown }).update(table);
          },
        };
        return run(wrapped);
      }),
    };
    const failingStore = createGroupPlanPaymentStore(failingDb as never);
    await expect(settle(payment(2), failingStore)).rejects.toThrow("simulated database failure");
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[2]!)?.state).toBe("pending_payment");
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("partially_paid");
    expect(mem.rows(groupPlanAllocations).map(allocation => allocation.state)).toEqual(["awaiting_payment", "awaiting_payment", "awaiting_payment"]);
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(2);

    const retried = await settle(payment(2));
    expect(retried).toMatchObject({
      status: "settled", orderState: "paid",
      settledAllocationIds: [ALLOCATION_IDS[0], ALLOCATION_IDS[1], ALLOCATION_IDS[2]],
    });
    expect(mem.rows(groupPlanAllocations).map(allocation => allocation.state)).toEqual(["paid", "paid", "paid"]);
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(3);
    expect(allocationUpdates).toBe(2);
  });
});

describe("group payment webhook settler", () => {
  function webhookInput(index = 0) {
    return {
      site: SITE, environment: ENVIRONMENT,
      payment: {
        eventId: `ev-${index + 1}`, eventType: "payment_succeeded", invoiceId: INVOICE_IDS[index],
        hostedPageId: PAGE_IDS[index], customerId: CUSTOMER, amount: PLAN_PRICE, currency: "INR", occurredAt: PAID_AT,
      },
    };
  }
  const providerInvoice = (index = 0): GroupProviderInvoice => ({
    invoiceId: INVOICE_IDS[index]!, customerId: CUSTOMER, subscriptionId: SUB, status: "paid", currency: "INR",
    total: PLAN_PRICE, amountPaid: PLAN_PRICE, amountDue: 0, paidAt: new Date(PAID_AT), resourceVersion: 3,
    lineItems: [{
      lineItemId: "li-1", entityId: PLAN_ITEM, entityType: "plan", quantity: 1, amount: PLAN_PRICE,
      unitAmount: PLAN_PRICE, discountAmount: 0, taxAmount: 0, pricingModel: "flat_fee",
      dateFrom: new Date(TERM_START), dateTo: new Date(TERM_END), subscriptionId: SUB,
    }],
    lineItemsNextOffset: null, paid: true,
  });
  const providerSubscription = () => ({
    subscriptionId: SUB, customerId: CUSTOMER, status: "active" as const, currency: "INR" as const,
    currentTermStart: new Date(TERM_START), currentTermEnd: new Date(TERM_END), nextBillingAt: new Date(TERM_END),
    resourceVersion: 2, items: [{ itemPriceId: PLAN_ITEM, itemType: "plan" as const, quantity: 1, amount: PLAN_PRICE, currentTermStart: new Date(TERM_START), currentTermEnd: new Date(TERM_END) }],
  });

  it("maps provider invoice and subscription truth into the strict settlement evidence", () => {
    const evidence = groupPaymentInvoiceEvidenceFromProvider(providerInvoice());
    expect(evidence).toMatchObject({
      invoiceId: INVOICE_IDS[0], customerId: CUSTOMER, subscriptionId: SUB, status: "paid", currency: "INR",
      total: PLAN_PRICE, amountPaid: PLAN_PRICE, amountDue: 0, paidAt: PAID_AT,
    });
    expect(evidence?.lineItems[0]).toMatchObject({ itemPriceId: PLAN_ITEM, quantity: 1, amount: PLAN_PRICE });
    expect(groupPlanPaymentSettlementRequestSchema.safeParse({
      ...payment(), invoice: evidence,
    }).success).toBe(true);
  });

  it("ignores an unbound invoice without calling the provider and returns owned=false", async () => {
    const readInvoice = vi.fn();
    const settleWebhook = createGroupPaymentWebhookSettler({ store: store(), readInvoice, now: () => NOW });
    expect(await settleWebhook({ site: SITE, environment: ENVIRONMENT, payment: { eventId: "ev-x", eventType: "payment_succeeded" } }))
      .toEqual({ owned: false });
    expect(readInvoice).not.toHaveBeenCalled();
    expect(mem.rows(groupPlanPaymentComponents)[0]?.state).toBe("pending_payment");
  });

  it("settles a durably bound webhook invoice through provider truth", async () => {
    const readInvoice = vi.fn(async () => providerInvoice());
    const readSubscription = vi.fn(async () => providerSubscription());
    const settleWebhook = createGroupPaymentWebhookSettler({ store: store(), readInvoice, readSubscription, now: () => NOW });
    const outcome = await settleWebhook(webhookInput());
    expect(outcome).toMatchObject({ owned: true, result: { status: "settled", orderState: "paid" } });
    expect(readInvoice).toHaveBeenCalledExactlyOnceWith(INVOICE_IDS[0]);
    expect(readSubscription).toHaveBeenCalledExactlyOnceWith(SUB);
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.state).toBe("paid");
    expect(mem.rows(groupPlanProviderEvents)[0]).toMatchObject({ eventId: "ev-1", outcome: "paid", componentId: COMPONENT_IDS[0] });
  });

  it("falls back to the stored hosted-page binding when only the page is bound, and ignores unbound refunds", async () => {
    seed({ component: (_, base) => ({ ...base, providerInvoiceId: null }) });
    const readInvoice = vi.fn(async () => providerInvoice());
    const settleWebhook = createGroupPaymentWebhookSettler({ store: store(), readInvoice, readSubscription: async () => providerSubscription(), now: () => NOW });
    expect(await settleWebhook(webhookInput())).toMatchObject({ owned: true, result: { status: "settled" } });
    expect(row(groupPlanPaymentComponents, COMPONENT_IDS[0]!)?.providerInvoiceId).toBe(INVOICE_IDS[0]);

    seed();
    const refund = vi.fn(async () => ({ owned: true, result: { status: "requires_review", eventRecorded: true } }));
    const storeSpy = store();
    const readRefundInvoice = vi.fn(async () => { throw new Error("provider must not be read for an unbound refund"); });
    const unknownRefund = createGroupPaymentWebhookSettler({ store: storeSpy, readInvoice: readRefundInvoice, now: () => NOW });
    expect(await unknownRefund({ site: SITE, environment: ENVIRONMENT, refund: { eventId: "ev-r", invoiceId: "inv-unknown" } })).toEqual({ owned: false });
    expect(readRefundInvoice).not.toHaveBeenCalled();
    expect(refund).not.toHaveBeenCalled();
  });
});
