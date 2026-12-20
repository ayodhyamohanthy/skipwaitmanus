// GROUP-recovery routes (§6.7, D-413, D-042): authenticated buyer recovery, admin-only
// review with immutable audit, same-origin JSON writes and 404 before lookup for another
// buyer's order. Recovery routes do not read the new-creation switch.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  GROUP_PLAN_BUYER_RECOVERY_ACTION, GROUP_PLAN_BUYER_RECOVERY_PATH, GROUP_PLAN_INSTITUTION_APPROVAL_ACTION,
  GROUP_PLAN_INSTITUTION_APPROVAL_PATH, GROUP_PLAN_REFUND_RECOVERY_ACTION,
  GROUP_PLAN_REFUND_RECOVERY_PATH, GROUP_PLAN_REVIEW_ADMIN_VIEW_ACTION,
  GROUP_PLAN_REVIEW_PATH, registerGroupPlanReviewRoutes, type GroupPlanReviewRouteDeps,
} from "./groupPlanReviewRoutes";
import {
  GROUP_RECOVERY_RETRY_ACTION, type GroupBuyerRecoveryView, type GroupPlanRecoveryStore, type GroupPlanReviewItem,
  type GroupRecoveryActivityInput,
} from "./groupPlanRecovery";

const ORDER_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_ORDER_ID = "66666666-6666-4666-8666-666666666666";
const ALLOCATION_ID = "11111111-1111-4111-8111-111111111111";
const COMPONENT_PENDING = "22222222-2222-4222-8222-111111111111";
const COMPONENT_PAID = "22222222-2222-4222-8222-222222222222";
const BUYER = { userId: 3 };
const ADMIN = { userId: 1 };
const SAME_ORIGIN = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };

const REVIEW_ITEM: GroupPlanReviewItem = {
  kind: "allocation", id: ALLOCATION_ID, allocationId: ALLOCATION_ID, orderId: ORDER_ID,
  site: "group-proof", environment: "test", state: "requires_review", reason: null,
  updatedAt: "2026-12-19T09:00:00.000Z",
};

const ORDER_VIEW: GroupBuyerRecoveryView = {
  orderId: ORDER_ID, state: "pending_payment", currency: "INR", total: 22900, requiresReview: false,
  components: [
    { id: COMPONENT_PENDING, purpose: "plan", kind: "recurring", state: "pending_payment", hasInvoice: true, hasSubscription: false },
    { id: COMPONENT_PAID, purpose: "referrals", kind: "one_time", state: "paid", hasInvoice: true, hasSubscription: false },
  ],
  allocations: [{ id: ALLOCATION_ID, recipientIndex: 0, plan: "early_to_mid", state: "awaiting_payment" }],
};

function world(over: Partial<GroupPlanReviewRouteDeps> = {}, options: { caller?: { userId: number } | null; admin?: { userId: number } | null } = {}) {
  const activity: GroupRecoveryActivityInput[] = [];
  const calls = { listReviewItems: 0, readBuyerRecoveryView: 0, retryAllocation: 0, recoverComponentPayment: 0, acknowledgeReview: 0, recoverRefund: 0, institutionDecide: 0 };
  const views: Record<string, GroupBuyerRecoveryView | null> = { [ORDER_ID]: ORDER_VIEW, [OTHER_ORDER_ID]: null };
  const store: GroupPlanReviewRouteDeps["store"] = {
    async listReviewItems() { calls.listReviewItems += 1; return [REVIEW_ITEM]; },
    async readBuyerRecoveryView({ orderId }) { calls.readBuyerRecoveryView += 1; return views[orderId] ?? null; },
    async recordActivity(input) { activity.push(input); },
  };
  const recovery: GroupPlanReviewRouteDeps["recovery"] = {
    async retryAllocation() { calls.retryAllocation += 1; return { grant: "grant", notification: "enqueued" }; },
    async recoverComponentPayment(componentId) {
      calls.recoverComponentPayment += 1;
      return componentId === COMPONENT_PENDING ? { status: "settled" as const } : { status: "skipped" as const };
    },
    async acknowledgeReview() { calls.acknowledgeReview += 1; },
    async recoverRefund() {
      calls.recoverRefund += 1;
      return {
        allocationId: ALLOCATION_ID, componentId: COMPONENT_PAID, refundId: "rf_1",
        applied: { status: "revoked" as const, revokeUnits: 2, grantReference: "gp:1", level: "mid" as const },
      };
    },
  };
  const institutions: NonNullable<GroupPlanReviewRouteDeps["institutions"]> = {
    async isApproved() { return false; },
    async decide(input) {
      calls.institutionDecide += 1;
      return { status: input.action === "approve" ? "approved" as const : "revoked" as const };
    },
  };
  const app = express();
  registerGroupPlanReviewRoutes(app, {
    store, recovery, institutions, now: () => new Date("2026-12-21T10:00:00.000Z"),
    resolveCaller: async () => (options.caller === undefined ? BUYER : options.caller ?? undefined),
    resolveAdmin: async () => (options.admin === undefined ? ADMIN : options.admin ?? undefined),
    ...over,
  });
  return { app, activity, calls, views };
}

describe("Group recovery admin review routes", () => {
  it("refuses the review queue for a signed-out or non-admin caller", async () => {
    for (const options of [{ admin: null }, { caller: null, admin: null }]) {
      const { app, calls } = world({}, options);
      const response = await request(app).get(GROUP_PLAN_REVIEW_PATH);
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "Administrator access is required" });
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(calls.listReviewItems).toBe(0);
    }
  });

  it("lists the durable review queue for an administrator and audits the read", async () => {
    const { app, activity } = world();
    const response = await request(app).get(`${GROUP_PLAN_REVIEW_PATH}?limit=25`);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ items: [REVIEW_ITEM] });
    expect(activity).toEqual([expect.objectContaining({
      actorUserId: ADMIN.userId, action: GROUP_PLAN_REVIEW_ADMIN_VIEW_ACTION, outcome: "success",
      metadata: { limit: 25, queueCount: 1 },
    })]);
  });

  it("requires an administrator, a valid reference, a strict decision body and same-origin JSON", async () => {
    const nonAdmin = world({}, { admin: null });
    expect((await request(nonAdmin.app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set(SAME_ORIGIN).send({ decision: "retry" })).status).toBe(403);
    const { app, calls } = world();
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/not-a-uuid`).set(SAME_ORIGIN).send({ decision: "retry" })).status).toBe(400);
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set(SAME_ORIGIN).send({ decision: "refund_now" })).status).toBe(400);
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set(SAME_ORIGIN).send({ decision: "retry", extra: true })).status).toBe(400);
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).send({ decision: "retry" })).status).toBe(403);
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set({ "Content-Type": "application/json" }).send({ decision: "retry" })).status).toBe(403);
    expect((await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set("Content-Type", "text/plain").send("{}")).status).toBe(400);
    expect(calls.retryAllocation).toBe(0);
    expect(calls.acknowledgeReview).toBe(0);
  });

  it("records an admin acknowledgement as an immutable audit row without a money move", async () => {
    const { app, activity, calls } = world();
    const response = await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set(SAME_ORIGIN)
      .send({ decision: "acknowledge", note: "Checked with the provider" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, decision: "acknowledge", allocationId: ALLOCATION_ID });
    expect(calls.acknowledgeReview).toBe(1);
    expect(calls.retryAllocation).toBe(0);
    expect(activity).toEqual([]);
  });

  it("retries recovery for one allocation and audits the bounded outcome", async () => {
    const { app, activity, calls } = world();
    const response = await request(app).post(`${GROUP_PLAN_REVIEW_PATH}/${ALLOCATION_ID}`).set(SAME_ORIGIN).send({ decision: "retry" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, decision: "retry", allocationId: ALLOCATION_ID, result: { grant: "grant", notification: "enqueued" } });
    expect(calls.retryAllocation).toBe(1);
    expect(activity).toEqual([expect.objectContaining({
      actorUserId: ADMIN.userId, action: GROUP_RECOVERY_RETRY_ACTION, outcome: "success",
      resourceType: "group_plan_allocation", resourceId: ALLOCATION_ID,
      metadata: { grant: "grant", notification: "enqueued", note: null },
    })]);
  });

  it("mounts recoverRefund for an administrator with a strict body, site binding and audit (GROUP-qa gap 5)", async () => {
    const refundBody = {
      version: 1, site: "group-proof", environment: "test", allocationId: ALLOCATION_ID,
      componentId: COMPONENT_PAID, creditNoteId: "cn_1", refundId: "rf_1", source: "return",
    };
    const nonAdmin = world({}, { admin: null });
    expect((await request(nonAdmin.app).post(GROUP_PLAN_REFUND_RECOVERY_PATH).set(SAME_ORIGIN).send(refundBody)).status).toBe(403);
    const { app, activity, calls } = world({ site: () => ({ site: "group-proof", environment: "test" }) });
    expect((await request(app).post(GROUP_PLAN_REFUND_RECOVERY_PATH).send(refundBody)).status).toBe(403);
    expect((await request(app).post(GROUP_PLAN_REFUND_RECOVERY_PATH).set(SAME_ORIGIN).send({ ...refundBody, extra: true })).status).toBe(400);
    expect((await request(app).post(GROUP_PLAN_REFUND_RECOVERY_PATH).set(SAME_ORIGIN).send({ ...refundBody, site: "other" })).status).toBe(400);
    expect(calls.recoverRefund).toBe(0);
    const response = await request(app).post(GROUP_PLAN_REFUND_RECOVERY_PATH).set(SAME_ORIGIN).send(refundBody);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toMatchObject({ ok: true, result: { allocationId: ALLOCATION_ID, applied: { status: "revoked", revokeUnits: 2 } } });
    expect(calls.recoverRefund).toBe(1);
    expect(activity).toEqual([expect.objectContaining({
      actorUserId: ADMIN.userId, action: GROUP_PLAN_REFUND_RECOVERY_ACTION, outcome: "success",
      resourceType: "group_plan_allocation", resourceId: ALLOCATION_ID,
      metadata: { componentId: COMPONENT_PAID, creditNoteId: "cn_1", status: "revoked", source: "return" },
    })]);
  });

  it("lets an administrator approve or revoke an institution for the quote witness (GROUP-qa gap 3)", async () => {
    const body = { site: "group-proof", environment: "test", buyerCanonicalPersonId: 17, action: "approve", note: "Placement office" };
    const nonAdmin = world({}, { admin: null });
    expect((await request(nonAdmin.app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send(body)).status).toBe(403);
    const { app, activity, calls } = world({ site: () => ({ site: "group-proof", environment: "test" }) });
    expect((await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).send(body)).status).toBe(403);
    expect((await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send({ ...body, extra: true })).status).toBe(400);
    expect((await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send({ ...body, site: "other" })).status).toBe(400);
    expect((await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send({ ...body, action: "grant" })).status).toBe(400);
    expect(calls.institutionDecide).toBe(0);
    const approved = await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send(body);
    expect(approved.status).toBe(200);
    expect(approved.headers["cache-control"]).toBe("private, no-store");
    expect(approved.body).toEqual({ ok: true, status: "approved" });
    const revoked = await request(app).post(GROUP_PLAN_INSTITUTION_APPROVAL_PATH).set(SAME_ORIGIN).send({ ...body, action: "revoke" });
    expect(revoked.body).toEqual({ ok: true, status: "revoked" });
    expect(calls.institutionDecide).toBe(2);
    expect(activity).toEqual([
      expect.objectContaining({
        actorUserId: ADMIN.userId, action: GROUP_PLAN_INSTITUTION_APPROVAL_ACTION, outcome: "success",
        resourceType: "group_institution", resourceId: "17", metadata: { status: "approved", note: "Placement office" },
      }),
      expect.objectContaining({ metadata: { status: "revoked", note: "Placement office" } }),
    ]);
  });
});

describe("Group buyer recovery routes", () => {
  it("answers 401 signed out and 404 for another buyer's order before any provider work", async () => {
    const signedOut = world({}, { caller: null });
    expect((await request(signedOut.app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`)).status).toBe(401);
    const { app, calls } = world();
    const other = await request(app).get(`/api/group-plans/orders/${OTHER_ORDER_ID}/recovery`);
    expect(other.status).toBe(404);
    expect(other.headers["cache-control"]).toBe("private, no-store");
    expect((await request(app).post(`/api/group-plans/orders/${OTHER_ORDER_ID}/recovery`).set(SAME_ORIGIN).send({})).status).toBe(404);
    expect(calls.recoverComponentPayment).toBe(0);
  });

  it("returns only the buyer's sanitized recovery view with no candidate or buyer identity", async () => {
    const { app } = world();
    const response = await request(app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ order: ORDER_VIEW });
    expect(JSON.stringify(response.body)).not.toMatch(/email|candidate|buyer/i);
  });

  it("re-reads provider truth only for bound unpaid components on a same-origin buyer POST", async () => {
    const { app, activity, calls } = world();
    expect((await request(app).post(`/api/group-plans/orders/${ORDER_ID}/recovery`).send({})).status).toBe(403);
    expect((await request(app).post(`/api/group-plans/orders/${ORDER_ID}/recovery`).set("Content-Type", "text/plain").send("{}")).status).toBe(400);
    const response = await request(app).post(`/api/group-plans/orders/${ORDER_ID}/recovery`).set(SAME_ORIGIN).send({});
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls.recoverComponentPayment).toBe(1);
    expect(response.body).toMatchObject({
      ok: true, order: ORDER_VIEW,
      results: [{ componentId: COMPONENT_PENDING, status: "settled" }],
    });
    expect(activity).toEqual([expect.objectContaining({
      actorUserId: BUYER.userId, action: GROUP_PLAN_BUYER_RECOVERY_ACTION, outcome: "success",
      resourceType: "group_order", resourceId: ORDER_ID,
      metadata: { checked: 1, settled: 1, requiresReview: 0 },
    })]);
  });

  it("keeps recovery routes answering while the group creation switch is off (D-042)", async () => {
    vi.stubEnv("GROUP_PLAN_ENABLED", "false");
    try {
      const { app } = world();
      expect((await request(app).get(GROUP_PLAN_REVIEW_PATH)).status).toBe(200);
      expect((await request(app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`)).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
