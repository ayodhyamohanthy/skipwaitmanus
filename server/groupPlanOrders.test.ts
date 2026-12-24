import { describe, expect, it } from "vitest";
import type { GroupPlanOrder, GroupPlanAllocation } from "../shared/groupPlan";
import { createGroupPlanOrders, groupPlanBuyerOrder, groupPlanDraftFingerprint } from "./groupPlanOrders";
import type { GroupPlanStore } from "./groupPlanStore";

const id = "10000000-0000-4000-8000-000000000001";
const instant = "2026-12-06T10:00:00.000Z";
const recipient = { email: "candidate@example.test", plan: "early_to_mid", extras: [] } as const;
const order: GroupPlanOrder = {
  version: 1, id, groupId: id, buyerCanonicalPersonId: 17, site: "group-proof", environment: "test",
  kind: { kind: "initial" }, state: "draft", recipients: [recipient], currency: "INR", billingRoute: "chargebee_hosted",
  policyVersion: "unconfirmed", catalogVersion: "unconfirmed", quoteFingerprint: null,
  subtotal: 0, discount: 0, total: 0, idempotencyKey: "a".repeat(64), createdAt: instant, updatedAt: instant,
};
const allocation: GroupPlanAllocation = {
  version: 1, id, groupId: id, orderId: id, recipientIndex: 0, normalizedEmail: recipient.email,
  buyerCanonicalPersonId: 17, candidateId: 92, verifiedAliasId: 84, plan: "early_to_mid", extras: [], currency: "INR",
  amountShare: { subtotal: 22900, discount: 0, total: 22900 }, state: "active", paymentComponentId: id,
  paidAt: instant, claimedAt: instant, activatedAt: instant, refundedAt: null, createdAt: instant, updatedAt: instant,
};

describe("Group buyer boundary", () => {
  it("exposes purchased selections and coarse progress, never candidate identity, verified aliases or payment bindings", () => {
    const view = groupPlanBuyerOrder(order, [allocation]);
    expect(view.allocations).toEqual([{ id, recipientIndex: 0, email: recipient.email, plan: "early_to_mid", extras: [],
      currency: "INR", amountShare: { subtotal: 22900, discount: 0, total: 22900 }, state: "active" }]);
    expect(view.paidSeatCount).toBe(1);
    expect(Object.keys(view)).not.toContain("buyerCanonicalPersonId");
    expect(Object.keys(view)).not.toContain("idempotencyKey");
    for (const field of ["candidateId", "verifiedAliasId", "paymentComponentId", "accountExists", "verifiedEmail", "wallet"]) {
      expect(Object.keys(view.allocations[0] ?? {})).not.toContain(field);
    }
  });
  it("counts only paid, live allocation states with both stored payment witnesses", () => {
    expect(groupPlanBuyerOrder(order, [
      allocation, { ...allocation, state: "awaiting_payment" }, { ...allocation, state: "refunded" },
      { ...allocation, state: "cancelled" }, { ...allocation, state: "requires_review" },
      { ...allocation, paidAt: null }, { ...allocation, paymentComponentId: null },
    ]).paidSeatCount).toBe(1);
  });
  it("binds every selected recipient, quantity, currency, order kind and addition group in the draft witness", () => {
    const original = groupPlanDraftFingerprint(order);
    const changes: readonly Pick<GroupPlanOrder, "kind" | "recipients" | "currency">[] = [
      { ...order, recipients: [{ ...recipient, email: "another@example.test" }] },
      { ...order, recipients: [{ ...recipient, plan: "mid_to_senior" }] },
      { ...order, recipients: [{ ...recipient, extras: [{ level: "mid", quantity: 2 }] }] },
      { ...order, currency: "USD" }, { ...order, kind: { kind: "addition", groupId: id } },
      { ...order, kind: { kind: "addition", groupId: "10000000-0000-4000-8000-000000000002" } },
    ];
    for (const changed of changes) expect(groupPlanDraftFingerprint(changed)).not.toBe(original);
    expect(groupPlanDraftFingerprint({ ...order, recipients: [...order.recipients] })).toBe(original);
  });
  it("cancels a draft, is idempotent, and refuses anything past draft", async () => {
    const scope = { userId: 17, site: "group-proof", environment: "test" } as const;
    const makeStore = (state: GroupPlanOrder["state"]) => {
      const rows = new Map([[id, { ...order, state }]]);
      const store = {
        async withGroup(_scope: unknown, _groupId: string | null, run: (tx: unknown) => Promise<unknown>) {
          return run({
            groupId: id,
            async findOrder(orderId: string) { return rows.get(orderId)!; },
            async replaceDraft(next: GroupPlanOrder) { rows.set(next.id, next); },
            async allocations() { return []; },
          });
        },
      } as unknown as GroupPlanStore;
      return { store, rows };
    };
    const draft = makeStore("draft");
    const service = createGroupPlanOrders(draft.store, { enabled: () => true, now: () => instant });
    expect((await service.cancelDraft(scope, id, id)).state).toBe("cancelled");
    expect(draft.rows.get(id)!.state).toBe("cancelled");
    // Cancelling a cancelled draft is a no-op, not an error.
    expect((await service.cancelDraft(scope, id, id)).state).toBe("cancelled");
    // Past draft a buyer may already hold allocations, so the cancel refuses and changes nothing.
    for (const state of ["quoted", "paid", "complete"] as const) {
      const past = makeStore(state);
      const pastService = createGroupPlanOrders(past.store, { enabled: () => true, now: () => instant });
      await expect(pastService.cancelDraft(scope, id, id)).rejects.toMatchObject({ code: "invalid_transition", status: 409 });
      expect(past.rows.get(id)!.state).toBe(state);
    }
  });

  it("refuses disabled create/update before database work", async () => {
    let reads = 0;
    const store: GroupPlanStore = { async withGroup() { reads += 1; throw new Error("database must not run"); } };
    const service = createGroupPlanOrders(store, { enabled: () => false });
    const scope = { userId: 1, site: "group-proof", environment: "test" } as const;
    const request = { kind: "initial", recipientInput: recipient.email, diagnosticsReviewed: false, recipients: [recipient], currency: "INR" } as const;
    await expect(service.createDraft(scope, id, request)).rejects.toMatchObject({ code: "not_available", status: 404 });
    await expect(service.updateDraft(scope, id, id, "a".repeat(64), request)).rejects.toMatchObject({ code: "not_available", status: 404 });
    expect(reads).toBe(0);
  });
});
