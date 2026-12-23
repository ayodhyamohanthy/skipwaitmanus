// GROUP-payments storage (§6.5, D-413): the real settlement store over the
// in-memory drizzle database, so locks, compare-and-set updates and rollback
// are exercised the way they run in MySQL. A payment is recognized only by a
// durable stored component binding (site/environment + invoice or page id).
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  canonicalPeople, groupPlanAllocations, groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents,
  groupPlanProviderEvents, users,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { bandedPlanItemPriceId } from "../shared/bandedCatalog";
import { createGroupPlanPaymentStore, groupPaymentBindingLocatorSchema, type GroupPlanPaymentStore } from "./groupPlanPaymentStore";

const mem = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

const SITE = "group-proof", ENVIRONMENT = "test" as const;
const NOW = new Date("2026-12-18T10:00:00.000Z");
const TERM_START = new Date("2026-12-18T00:00:00.000Z");
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ALLOCATION_1 = "11111111-1111-4111-8111-111111111111";
const ALLOCATION_2 = "11111111-1111-4111-8111-222222222222";
const COMPONENT_1 = "22222222-2222-4222-8222-111111111111";
const COMPONENT_2 = "22222222-2222-4222-8222-222222222222";
const BUYER_USER = 2, BUYER_PERSON = 3;
const ITEM = bandedPlanItemPriceId("early_to_mid", "INR");

function seed() {
  const recipients = [
    { email: "asha@example.test", plan: "early_to_mid", extras: [] },
    { email: "ravi@example.test", plan: "early_to_mid", extras: [] },
  ];
  const allocation = (id: string, index: number) => full(groupPlanAllocations, {
    id, groupId: GROUP, orderId: ORDER, recipientIndex: index, normalizedEmail: recipients[index]!.email,
    buyerCanonicalPersonId: BUYER_PERSON, plan: "early_to_mid", extras: [], currency: "INR",
    subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900), state: "awaiting_payment",
    createdAt: TERM_START, updatedAt: TERM_START,
  });
  const component = (id: string, index: number) => full(groupPlanPaymentComponents, {
    id, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring",
    itemPriceId: ITEM, quantity: BigInt(1), amount: BigInt(22900), currency: "INR", state: "pending_payment",
    idempotencyKey: String(index + 1).repeat(64), providerCustomerId: "cust-group-1",
    providerPageId: `hp-group-${index + 1}`, providerInvoiceId: `inv-group-${index + 1}`,
    createdAt: TERM_START, updatedAt: TERM_START,
  });
  mem.reset([
    [canonicalPeople, [full(canonicalPeople, { id: BUYER_PERSON })]],
    [users, [full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false })]],
    [groupPlanGroups, [full(groupPlanGroups, {
      id: GROUP, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER, site: SITE, environment: ENVIRONMENT,
      createdAt: TERM_START, updatedAt: TERM_START,
    })]],
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: BUYER_PERSON, kind: "initial", state: "pending_payment",
      site: SITE, environment: ENVIRONMENT, currency: "INR", billingRoute: "chargebee_hosted",
      policyVersion: "v1", catalogVersion: "v1", quoteFingerprint: "f".repeat(64), idempotencyKey: "e".repeat(64),
      recipientCount: 2, subtotal: BigInt(45800), discount: BigInt(0), total: BigInt(45800),
      normalizedRecipients: recipients, createdAt: TERM_START, updatedAt: TERM_START,
    })]],
    [groupPlanAllocations, [allocation(ALLOCATION_1, 0), allocation(ALLOCATION_2, 1)]],
    [groupPlanPaymentComponents, [component(COMPONENT_1, 0), component(COMPONENT_2, 1)]],
    [groupPlanProviderEvents, []],
  ]);
}
beforeEach(seed);

const store = () => createGroupPlanPaymentStore(mem.db as never);
const invoiceLocator = (providerInvoiceId: string, site = SITE, environment: "test" | "live" = ENVIRONMENT) =>
  ({ site, environment, binding: { kind: "invoice" as const, providerInvoiceId } });

describe("group payment store", () => {
  it("binds only inside the exact site and environment, by invoice or stored hosted page", async () => {
    expect(await store().hasBoundPayment(invoiceLocator("inv-group-1"))).toBe(true);
    expect(await store().hasBoundPayment({ site: SITE, environment: ENVIRONMENT, binding: { kind: "page", providerPageId: "hp-group-1" } })).toBe(true);
    expect(await store().hasBoundPayment(invoiceLocator("inv-group-1", "another-site"))).toBe(false);
    expect(await store().hasBoundPayment(invoiceLocator("inv-group-1", SITE, "live"))).toBe(false);
    expect(await store().hasBoundPayment(invoiceLocator("inv-unknown"))).toBe(false);
    expect(await store().hasBoundPayment({ site: SITE, environment: ENVIRONMENT, binding: { kind: "page", providerPageId: "hp-unknown" } })).toBe(false);
  });

  it("rejects a malformed locator before any database work", () => {
    expect(groupPaymentBindingLocatorSchema.safeParse({ kind: "invoice", providerInvoiceId: "" }).success).toBe(false);
    expect(groupPaymentBindingLocatorSchema.safeParse({ kind: "pass_thru", providerPageId: "group-abc" }).success).toBe(false);
  });

  it("returns matched=false without locking when no durable binding exists", async () => {
    const result = await store().withBoundPayment(invoiceLocator("inv-unknown"), async tx => tx.components.length);
    expect(result).toEqual({ matched: false });
  });

  it("locks the order graph and applies paid states through compare-and-set updates", async () => {
    const result = await store().withBoundPayment(invoiceLocator("inv-group-1"), async tx => {
      expect(tx.order.id).toBe(ORDER);
      expect(tx.allocations.map(row => row.id)).toEqual([ALLOCATION_1, ALLOCATION_2]);
      expect(tx.matchedComponentIds).toEqual([COMPONENT_1]);
      await tx.applyComponentPaid(COMPONENT_1, {
        providerInvoiceId: "inv-group-1", providerSubscriptionId: "sub-group-1",
        termStart: TERM_START.toISOString(), termEnd: "2027-01-18T00:00:00.000Z",
        paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString(),
      });
      await tx.applyOrderState("paid", NOW.toISOString());
      await tx.applyAllocationPaid(ALLOCATION_1, { paymentComponentId: COMPONENT_1, paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString() });
      await tx.applyAllocationPaid(ALLOCATION_2, { paymentComponentId: COMPONENT_1, paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString() });
      return "applied";
    });
    expect(result).toEqual({ matched: true, value: "applied" });
    expect(mem.rows(groupPlanPaymentComponents).find(row => row.id === COMPONENT_1)).toMatchObject({
      state: "paid", providerInvoiceId: "inv-group-1", providerSubscriptionId: "sub-group-1", paidAt: new Date("2026-12-18T09:00:00.000Z"),
    });
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("paid");
    for (const id of [ALLOCATION_1, ALLOCATION_2]) {
      expect(mem.rows(groupPlanAllocations).find(row => row.id === id)).toMatchObject({
        state: "paid", paymentComponentId: COMPONENT_1, paidAt: new Date("2026-12-18T09:00:00.000Z"),
      });
    }
  });

  it("rolls every write back when the transaction callback fails", async () => {
    await expect(store().withBoundPayment(invoiceLocator("inv-group-1"), async tx => {
      await tx.applyComponentPaid(COMPONENT_1, {
        providerInvoiceId: "inv-group-1", providerSubscriptionId: null, termStart: null, termEnd: null,
        paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString(),
      });
      await tx.applyAllocationPaid(ALLOCATION_1, { paymentComponentId: COMPONENT_1, paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString() });
      throw new Error("simulated failure after allocation 1");
    })).rejects.toThrow("simulated failure after allocation 1");
    expect(mem.rows(groupPlanPaymentComponents).find(row => row.id === COMPONENT_1)?.state).toBe("pending_payment");
    expect(mem.rows(groupPlanAllocations)[0]?.state).toBe("awaiting_payment");
    expect(mem.rows(groupPlanOrders)[0]?.state).toBe("pending_payment");
  });

  it("records provider events once by site/event id and reads them back under the same lock", async () => {
    const event = {
      eventId: "ev-store-1", refundId: null, componentId: COMPONENT_1, outcome: "paid" as const,
      amount: 22900, currency: "INR" as const, providerInvoiceId: "inv-group-1", providerTermKey: null,
      processedAt: NOW.toISOString(), createdAt: NOW.toISOString(),
    };
    const storeUnderTest: GroupPlanPaymentStore = store();
    await storeUnderTest.withBoundPayment(invoiceLocator("inv-group-1"), async tx => {
      expect(await tx.findProviderEvent("ev-store-1")).toBeNull();
      await tx.recordProviderEvent(event);
      expect(await tx.findProviderEvent("ev-store-1")).toMatchObject({ eventId: "ev-store-1", outcome: "paid", amount: 22900 });
    });
    await expect(storeUnderTest.withBoundPayment(invoiceLocator("inv-group-1"), async tx => tx.recordProviderEvent(event)))
      .rejects.toThrow();
    expect(mem.rows(groupPlanProviderEvents)).toHaveLength(1);
  });

  it("throws a conflict when a compare-and-set state changes underneath the settlement", async () => {
    const result = await store().withBoundPayment(invoiceLocator("inv-group-1"), async tx => {
      await tx.applyAllocationPaid(ALLOCATION_1, { paymentComponentId: COMPONENT_1, paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString() });
      await expect(tx.applyAllocationPaid(ALLOCATION_1, { paymentComponentId: COMPONENT_1, paidAt: "2026-12-18T09:00:00.000Z", now: NOW.toISOString() }))
        .rejects.toThrow();
      return "checked";
    });
    expect(result).toEqual({ matched: true, value: "checked" });
  });
});
