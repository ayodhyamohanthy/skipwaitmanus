import { describe, expect, it } from "vitest";
import type { groupPlanOrders, groupPlanAllocations } from "../drizzle/schema";
import { decodeGroupPlanOrder, decodeGroupPlanAllocation } from "./groupPlanStore";

const time = new Date("2026-12-06T10:00:00.000Z");
const id = "10000000-0000-4000-8000-000000000001";
const recipient = { email: "candidate@example.test", plan: "early_to_mid", extras: [] } as const;
const order: typeof groupPlanOrders.$inferSelect = {
  id, groupId: id, buyerCanonicalPersonId: 1, kind: "initial", state: "draft", site: "group-proof", environment: "test",
  currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "unconfirmed", catalogVersion: "unconfirmed",
  quoteFingerprint: null, idempotencyKey: "a".repeat(64), recipientCount: 1, normalizedRecipients: [recipient],
  subtotal: BigInt(0), discount: BigInt(0), total: BigInt(0), createdAt: time, updatedAt: time,
};
const allocation: typeof groupPlanAllocations.$inferSelect = {
  id, groupId: id, orderId: id, recipientIndex: 0, normalizedEmail: recipient.email, buyerCanonicalPersonId: 1,
  candidateCanonicalPersonId: null, verifiedAliasId: null, plan: "early_to_mid", extras: [], currency: "INR",
  subtotal: BigInt(22900), discount: BigInt(0), total: BigInt(22900), state: "awaiting_payment",
  paymentComponentId: null, paidAt: null, claimedAt: null, activatedAt: null, refundedAt: null,
  createdAt: time, updatedAt: time,
};

describe("Group persisted row admission", () => {
  it("decodes exact integer amounts, normalized selections and millisecond UTC timestamps", () => {
    expect(decodeGroupPlanOrder(order)).toMatchObject({ recipients: [recipient], subtotal: 0, total: 0,
      createdAt: "2026-12-06T10:00:00.000Z", kind: { kind: "initial" } });
    expect(decodeGroupPlanAllocation(allocation)).toMatchObject({ amountShare: { subtotal: 22900, discount: 0, total: 22900 },
      candidateId: null, paidAt: null, state: "awaiting_payment" });
  });
  it("does not round an unsafe database BIGINT into a buyer amount", () => {
    expect(() => decodeGroupPlanOrder({ ...order, subtotal: BigInt("9007199254740993"), total: BigInt("9007199254740993") })).toThrow();
    expect(() => decodeGroupPlanAllocation({ ...allocation, total: BigInt("9007199254740993") })).toThrow();
  });
  it("refuses incomplete payment/candidate bindings and priced orders without a fingerprint", () => {
    expect(() => decodeGroupPlanOrder({ ...order, state: "paid" })).toThrow();
    expect(() => decodeGroupPlanAllocation({ ...allocation, state: "paid" })).toThrow();
    expect(() => decodeGroupPlanAllocation({ ...allocation, candidateCanonicalPersonId: 2 })).toThrow();
    expect(() => decodeGroupPlanAllocation({ ...allocation, normalizedEmail: "Candidate@example.test" })).toThrow();
  });
  it("keeps an addition bound to its stored group and refuses malformed selection JSON", () => {
    expect(decodeGroupPlanOrder({ ...order, kind: "addition" }).kind).toEqual({ kind: "addition", groupId: id });
    expect(() => decodeGroupPlanOrder({ ...order, normalizedRecipients: [] })).toThrow();
    expect(() => decodeGroupPlanOrder({ ...order, normalizedRecipients: [recipient, recipient] })).toThrow();
    expect(() => decodeGroupPlanOrder({ ...order, recipientCount: 2 })).toThrow();
  });
});
