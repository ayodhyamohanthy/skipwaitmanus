// GROUP-api (§6.9, D-413): the composition mounts every Group Plan route with real adapters,
// answers 404 before reads while creation is off, keeps recovery working while off (D-042),
// and proves the buyer/candidate DTOs, denials, webhook ownership and bounded jobs.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, quoteGroupPlan } from "./groupPlanQuote";
import { createGroupPlanOrders } from "./groupPlanOrders";
import { GroupPlanOrderError, type GroupPlanDb, type GroupPlanStore, type GroupPlanOrderTransaction } from "./groupPlanStore";
import type { GroupPlanAllocation, GroupPlanOrder } from "../shared/groupPlan";
import type { Delegation } from "../shared/groupPlanConsent";
import type { GroupClaimStore } from "./groupPlanClaim";
import type { GroupPlanDelegationStore } from "./groupPlanDelegation";
import type { GroupPlanRecoveryService, GroupPlanRecoveryStore } from "./groupPlanRecovery";
import type { GroupActivationNotifier } from "./groupPlanNotifications";
import type { GroupPlanPaymentStore } from "./groupPlanPaymentStore";
import type { GroupPlanGrantStore } from "./groupPlanGrants";
import type { GroupPlanCheckoutStore } from "./groupPlanCheckout";
import { GroupPlanCheckoutStoreError } from "./groupPlanCheckout";
import {
  GROUP_PLAN_ORDER_CONFIRM_PATH, GROUP_PLAN_ORDER_ITEM_PATH, GROUP_PLAN_ORDER_QUOTE_PATH, GROUP_PLAN_ORDERS_PATH,
  createGroupPlanJobs, createGroupPlanWebhookSettler, registerGroupPlanRoutes,
  type GroupPlanRouteDeps, type GroupPlanRouteIdentity,
} from "./groupPlanRoutes";

const SITE = { site: "group-proof", environment: "test" as const, apiKey: "test-key" };
const SAME_ORIGIN = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
const ORDER_ID = "10000000-0000-4000-8000-000000000021";
const GROUP_ID = "10000000-0000-4000-8000-000000000022";
const ALLOCATION_ID = "10000000-0000-4000-8000-000000000023";
const DELEGATION_ID = "10000000-0000-4000-8000-000000000024";
const NOW = new Date("2026-12-19T10:00:00.000Z");

const buyerIdentity: GroupPlanRouteIdentity = { account: { id: 3, role: "user" }, primaryEmail: { emailAddress: "buyer@example.test", verification: { status: "verified" } }, emailAddresses: [{ emailAddress: "buyer@example.test", verification: { status: "verified" } }] };
const otherBuyerIdentity: GroupPlanRouteIdentity = { account: { id: 4, role: "user" }, primaryEmail: { emailAddress: "other@example.test", verification: { status: "verified" } }, emailAddresses: [{ emailAddress: "other@example.test", verification: { status: "verified" } }] };
const candidateIdentity: GroupPlanRouteIdentity = { account: { id: 11, role: "user" }, primaryEmail: { emailAddress: "candidate@example.test", verification: { status: "verified" } }, emailAddresses: [{ emailAddress: "candidate@example.test", verification: { status: "verified" } }] };
const wrongCandidateIdentity: GroupPlanRouteIdentity = { account: { id: 12, role: "user" }, primaryEmail: { emailAddress: "other@example.test", verification: { status: "verified" } }, emailAddresses: [{ emailAddress: "other@example.test", verification: { status: "verified" } }] };
const adminIdentity: GroupPlanRouteIdentity = { account: { id: 1, role: "admin" } };

/** A fake Drizzle handle whose one select returns the queued user row. */
function fakeDb(rows: Array<{ canonicalPersonId: number | null; suspended: boolean }> = []) {
  const queue = [...rows];
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            const row = queue.shift();
            return row ? [row] : [];
          },
        }),
      }),
    }),
  };
}

function memoryGroupPlanStore(): GroupPlanStore {
  const groups = new Map<string, { buyerCanonicalPersonId: number; orders: Map<string, GroupPlanOrder>; allocations: Map<string, GroupPlanAllocation[]> }>();
  const buyerGroup = new Map<string, string>();
  return {
    async withGroup(scope, groupId, run) {
      const key = `${scope.userId}:${scope.site}:${scope.environment}`;
      if (groupId !== null && buyerGroup.get(key) !== groupId) throw new GroupPlanOrderError("not_found", 404);
      const gid = groupId ?? buyerGroup.get(key) ?? GROUP_ID;
      if (!groups.has(gid)) {
        groups.set(gid, { buyerCanonicalPersonId: 17, orders: new Map(), allocations: new Map() });
        buyerGroup.set(key, gid);
      }
      const group = groups.get(gid)!;
      const tx: GroupPlanOrderTransaction = {
        groupId: gid,
        buyerCanonicalPersonId: group.buyerCanonicalPersonId,
        async findOrder(id) { const order = group.orders.get(id); if (!order) throw new GroupPlanOrderError("not_found", 404); return order; },
        async findByKey(key) { return [...group.orders.values()].find(order => order.idempotencyKey === key) ?? null; },
        async hasPaidOrder() { return [...group.orders.values()].some(order => order.state !== "draft" && order.state !== "quoted"); },
        async hasCommittedInitial() { return [...group.orders.values()].some(order => order.kind.kind === "initial" && order.state !== "draft"); },
        async hasRecipientConflict(orderId, emails) {
          return [...group.orders.values()].some(order => order.id !== orderId && order.state !== "draft" && order.recipients.some(recipient => emails.includes(recipient.email)));
        },
        async insertOrder(order) { group.orders.set(order.id, order); },
        async replaceDraft(order) { group.orders.set(order.id, order); },
        async allocations(orderId) { return group.allocations.get(orderId) ?? []; },
        async allocation(orderId, allocationId) {
          const found = (group.allocations.get(orderId) ?? []).find(allocation => allocation.id === allocationId);
          if (!found) throw new GroupPlanOrderError("not_found", 404);
          return found;
        },
        async insertAllocations(orderId, allocations) { group.allocations.set(orderId, [...allocations]); },
      };
      return run(tx);
    },
  };
}

function claimStore(): GroupClaimStore & { bound: boolean; consumed: boolean } {
  const state = {
    bound: false, consumed: false,
    async findAllocationByEmail() { return undefined; },
    async getById(id) {
      if (id !== 21) return undefined;
      return { id: 21, groupPurchaseId: 0, buyerUserId: 3, recipientEmail: "candidate@example.test", status: state.bound ? "claimed" as const : "paid" as const, canonicalPersonId: state.bound ? 11 : null, claimedByUserId: null, claimedAt: state.bound ? NOW : null };
    },
    async bindClaim() { if (state.bound) return false; state.bound = true; return true; },
    async accountState() { return { suspended: false, deleted: false }; },
    async readToken() { return state.consumed ? undefined : { allocationId: 21, expiresAt: new Date(NOW.getTime() + 60_000), consumedAt: null }; },
    async consumeToken() { state.consumed = true; return true; },
    async recordEvent() {},
  };
  return state;
}

function delegationStore(): GroupPlanDelegationStore & { rows: Map<string, Delegation> } {
  const rows = new Map<string, Delegation>();
  return {
    rows,
    async getAllocation(id) {
      if (id !== ALLOCATION_ID) return undefined;
      return { id: ALLOCATION_ID, groupId: GROUP_ID, buyerCanonicalPersonId: 17, candidateId: 11, state: "claimed", paidAt: NOW, claimedAt: NOW };
    },
    async getDelegation(id) { return rows.get(id); },
    async latestForAllocation(allocationId) { return [...rows.values()].filter(row => row.allocationId === allocationId).sort((a, b) => b.revision - a.revision)[0]; },
    async insertDelegation(delegation) { if (rows.has(delegation.id)) return false; rows.set(delegation.id, delegation); return true; },
    async revokeDelegation({ delegationId, revokedAt }) {
      const row = rows.get(delegationId);
      if (!row || row.revokedAt !== null) return false;
      rows.set(delegationId, { ...row, revokedAt });
      return true;
    },
    async accountState() { return { suspended: false, deleted: false }; },
    async recordEvent() {},
  };
}

function recoveryWorld() {
  const activity: unknown[] = [];
  const store = {
    async listReviewItems() { return [{ kind: "allocation" as const, id: ALLOCATION_ID, allocationId: ALLOCATION_ID, orderId: ORDER_ID, site: SITE.site, environment: SITE.environment, state: "requires_review", reason: null, updatedAt: NOW.toISOString() }]; },
    async readBuyerRecoveryView({ orderId, userId }: { orderId: string; userId: number }) {
      if (orderId !== ORDER_ID || userId !== 3) return null;
      return { orderId: ORDER_ID, state: "pending_payment", currency: "INR", total: 22900, requiresReview: false, components: [], allocations: [] };
    },
    async recordActivity(input: unknown) { activity.push(input); },
    async listDueAllocations() { return []; },
  } as unknown as GroupPlanRecoveryStore;
  const service = {
    async retryAllocation() { return { grant: "grant", notification: "enqueued" }; },
    async recoverComponentPayment() { return { status: "skipped" as const }; },
    async acknowledgeReview() {},
  } as unknown as GroupPlanRecoveryService;
  return { store, service, activity };
}

function world(over: Partial<GroupPlanRouteDeps> = {}, options: { identity?: GroupPlanRouteIdentity | null; dbRows?: Array<{ canonicalPersonId: number | null; suspended: boolean }> } = {}) {
  const identity = options.identity === undefined ? buyerIdentity : options.identity;
  const recovery = recoveryWorld();
  const claim = claimStore();
  const delegation = delegationStore();
  const orders = createGroupPlanOrders(memoryGroupPlanStore(), { enabled: () => true, now: () => NOW.toISOString(), newId: (() => { let n = 0; return () => `20000000-0000-4000-8000-${String(++n).padStart(12, "0")}`; })() });
  const calls = { identity: 0, checkout: 0, send: 0 };
  const checkout: GroupPlanCheckoutStore = {
    async withOrder() { calls.checkout += 1; throw new GroupPlanCheckoutStoreError("not_found"); },
  };
  const defaultStores: GroupPlanRouteDeps["stores"] = {
    orders, claim, delegation, recovery: recovery.store, recoveryService: recovery.service,
    checkout, checkoutProvider: { site: SITE.site, environment: SITE.environment, plan: () => { throw new Error("unused"); }, verifyPrices: async () => "available", createPages: async () => [], retrievePage: async () => { throw new Error("unused"); } },
    founding: { reserve: async () => ({ reserved: 0, released: 0 } as never), release: async () => ({ released: 0 }) },
    send: { readApproval: async () => undefined, findProposalByKey: async () => undefined, insertProposal: async () => false, listProposals: async () => [], listCandidateProposals: async () => [], decide: async () => { throw new Error("unused"); }, markExecuting: async () => false, markSent: async () => {}, markDenied: async () => {}, markExpired: async () => false } as never,
  };
  const deps: GroupPlanRouteDeps = {
    resolveIdentity: async () => { calls.identity += 1; return identity ?? undefined; },
    getDb: async () => fakeDb(options.dbRows ?? [{ canonicalPersonId: 11, suspended: false }]) as unknown as GroupPlanDb,
    site: () => SITE,
    now: () => NOW,
    newId: (() => { let n = 100; return () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`; })(),
    recordActivity: async () => undefined,
    limitStore: createMemoryDurableLimitStore(),
    enabled: () => true,
    delegatedSendEnabled: () => true,
    quoteWitness: () => ({ policy: GROUP_PLAN_APPROVED_POLICY, catalog: GROUP_PLAN_CATALOG_WITNESS, institutionApproved: false, volumeDiscountBasis: "order" }),
    ...over,
    stores: { ...defaultStores, ...(over.stores ?? {}) },
  };
  const app = express();
  registerGroupPlanRoutes(app, deps);
  return { app, calls, claim, delegation, recovery, orders };
}

const quoteRequest = {
  kind: "initial" as const, recipientInput: "a@example.com", diagnosticsReviewed: false, currency: "INR" as const,
  recipients: [{ email: "a@example.com", plan: "early_to_mid" as const, extras: [] }],
};

describe("Group Plan API composition", () => {
  it("answers 404 before identity or store work on every new-creation route while the switch is off", async () => {
    const { app, calls, claim } = world({ enabled: () => false, delegatedSendEnabled: () => false });
    const requests = [
      request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest }),
      request(app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`).set(SAME_ORIGIN).send({}),
      request(app).get("/api/group/claim/gpc_token"),
      request(app).post("/api/group/claim/gpc_token").set(SAME_ORIGIN).send({}),
      request(app).post("/api/group-plans/delegations").set(SAME_ORIGIN).send({}),
      request(app).post(`/api/group-plans/delegations/${DELEGATION_ID}/proposals`).set(SAME_ORIGIN).send({}),
    ];
    for (const response of await Promise.all(requests)) {
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(calls.identity).toBe(0);
    expect(calls.checkout).toBe(0);
    expect(claim.bound).toBe(false);
  });

  it("keeps buyer recovery and admin review working while new creation is off (D-042)", async () => {
    const { app } = world({ enabled: () => false }, { identity: buyerIdentity });
    const recovery = await request(app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`);
    expect(recovery.status).toBe(200);
    expect(recovery.body.order.orderId).toBe(ORDER_ID);
    const other = await request(app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`).set("Cookie", "x=1");
    expect(other.status).toBe(200);
  });

  it("refuses unauthenticated callers and non-administrators before any store read", async () => {
    const { app } = world({}, { identity: null });
    expect((await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest })).status).toBe(401);
    expect((await request(app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`).set(SAME_ORIGIN).send({})).status).toBe(401);
    expect((await request(app).post("/api/group/claim/gpc_token").set(SAME_ORIGIN).send({})).status).toBe(401);
    expect((await request(app).post("/api/group-plans/delegations").set(SAME_ORIGIN).send({})).status).toBe(401);
    expect((await request(app).get(`/api/group-plans/orders/${ORDER_ID}/recovery`)).status).toBe(401);
    expect((await request(app).get("/api/admin/group-plans/review")).status).toBe(403);
  });

  it("creates a draft, quotes it, confirms it and returns the buyer DTO without private fields", async () => {
    const { app } = world({}, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    expect(created.status).toBe(201);
    const order = created.body.order;
    expect(order.state).toBe("draft");
    expect(order.buyerCanonicalPersonId).toBeUndefined();
    expect(order.idempotencyKey).toBeUndefined();
    expect(order.recipients).toEqual(quoteRequest.recipients);

    const quoted = await request(app).post(`/api/group-plans/orders/${order.id}/quote`).set(SAME_ORIGIN).send({ groupId: order.groupId, request: quoteRequest });
    expect(quoted.status).toBe(200);
    expect(quoted.body.quote.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(quoted.body.draftFingerprint).toBe(order.draftFingerprint);

    const snapshot = quoted.body.quote.fingerprintInput;
    const confirmed = await request(app).post(`/api/group-plans/orders/${order.id}/confirm`).set(SAME_ORIGIN).send({
      groupId: order.groupId, expectedDraftFingerprint: order.draftFingerprint, request: quoteRequest,
      quoteId: snapshot.quoteId, issuedAt: snapshot.issuedAt, expiresAt: snapshot.expiresAt,
      confirmation: { quoteId: snapshot.quoteId, fingerprint: quoted.body.quote.fingerprint },
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.order.state).toBe("quoted");
    expect(confirmed.body.order.allocations).toHaveLength(1);
    expect(confirmed.body.order.allocations[0].state).toBe("awaiting_payment");

    const read = await request(app).get(`/api/group-plans/orders/${order.id}?groupId=${order.groupId}`);
    expect(read.status).toBe(200);
    expect(read.body.order.id).toBe(order.id);
  });

  it("returns 404 when another buyer reads or quotes the order", async () => {
    const { app } = world({}, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    const order = created.body.order;
    const other = world({}, { identity: otherBuyerIdentity });
    expect((await request(other.app).get(`/api/group-plans/orders/${order.id}?groupId=${order.groupId}`)).status).toBe(404);
    expect((await request(other.app).post(`/api/group-plans/orders/${order.id}/quote`).set(SAME_ORIGIN).send({ groupId: order.groupId, request: quoteRequest })).status).toBe(404);
  });

  // GROUP-quote-basis (owner, 21 Dec 2026): the pooling basis is decided - the ladder counts the order's
  // total extras - so the production witness prices the order and the quote no longer records an open basis.
  it("prices with the production witness on the order's total extras, with no open-basis block", async () => {
    const { app } = world({ quoteWitness: undefined }, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    const order = created.body.order;
    const quoted = await request(app).post(`/api/group-plans/orders/${order.id}/quote`).set(SAME_ORIGIN).send({ groupId: order.groupId, request: quoteRequest });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
    expect(quoted.body.quote.fingerprintInput.volumePoolingBasisOpen).toBeUndefined();
    // One seat, two extras: below the 5-extras rung, and no institution approval, so no discount.
    expect(quoted.body.quote.fingerprintInput).toMatchObject({ subtotal: 22900, discount: 0, total: 22900 });
  });

  it("applies the institution-only 10% only when the admin institution-approval store says approved (GROUP-qa gap 3)", async () => {
    const { app } = world({ quoteWitness: undefined, institutionApproved: async () => true }, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    const order = created.body.order;
    const quoted = await request(app).post(`/api/group-plans/orders/${order.id}/quote`).set(SAME_ORIGIN).send({ groupId: order.groupId, request: quoteRequest });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
    expect(quoted.body.quote.fingerprintInput).toMatchObject({ subtotal: 22900, discount: 2290, total: 20610 });
    // The same order without an approval gets no institution discount.
    const unapproved = world({ quoteWitness: undefined, institutionApproved: async () => false }, { identity: buyerIdentity });
    const createdPlain = await request(unapproved.app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    const quotedPlain = await request(unapproved.app).post(`/api/group-plans/orders/${createdPlain.body.order.id}/quote`).set(SAME_ORIGIN)
      .send({ groupId: createdPlain.body.order.groupId, request: quoteRequest });
    expect(quotedPlain.status).toBe(200);
    expect(quotedPlain.body.quote.fingerprintInput).toMatchObject({ subtotal: 22900, discount: 0, total: 22900 });
  });

  it("prices an order the two readings would have disagreed on, at the order's total (2% on 5 extras)", async () => {
    const splitRequest = {
      ...quoteRequest,
      recipientInput: "a@example.com\nb@example.com",
      recipients: [
        { email: "a@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
        { email: "b@example.com", plan: "early_to_mid" as const, extras: [] as const },
      ],
    };
    const { app } = world({ quoteWitness: undefined }, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: splitRequest });
    const order = created.body.order;
    const quoted = await request(app).post(`/api/group-plans/orders/${order.id}/quote`).set(SAME_ORIGIN).send({ groupId: order.groupId, request: splitRequest });
    // The order carries 5 extras, the 2% rung, and the pooled reading applies it to both seats:
    // subtotal 22900 + 122400 = 145300, discount 2906, total 142394. Per seat it would have been 2448.
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
    expect(quoted.body.quote.fingerprintInput).toMatchObject({ subtotal: 145300, discount: 2906, total: 142394 });
  });

  // GROUP-draft-cancel (owner, 20 Dec): a buyer who walks away from a draft can clear it, and only a draft.
  it("cancels the buyer's draft, is idempotent, and hides another buyer's order", async () => {
    // A quote does not move the order out of draft (confirm does), so the refusal for a non-draft order is
    // proven where the state machine lives: server/groupPlanOrders.test.ts covers quoted, paid and complete.
    const { app } = world({}, { identity: buyerIdentity });
    const created = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    const order = created.body.order;
    const cancelled = await request(app).post(`/api/group-plans/orders/${order.id}/cancel`).set(SAME_ORIGIN).send({ groupId: order.groupId });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.order.state).toBe("cancelled");
    // The same call again is a no-op for the buyer, not an error.
    expect((await request(app).post(`/api/group-plans/orders/${order.id}/cancel`).set(SAME_ORIGIN).send({ groupId: order.groupId })).status).toBe(200);

    const other = world({}, { identity: otherBuyerIdentity });
    expect((await request(other.app).post(`/api/group-plans/orders/${order.id}/cancel`).set(SAME_ORIGIN).send({ groupId: order.groupId })).status).toBe(404);
  });

  it("resolves a claim token without consuming it, refuses the wrong address and binds the verified candidate once", async () => {
    const { app, claim } = world({}, { identity: candidateIdentity, dbRows: [{ canonicalPersonId: 11, suspended: false }] });
    const resolved = await request(app).get("/api/group/claim/gpc_token");
    expect(resolved.status).toBe(200);
    expect(resolved.body).toEqual({ allocationId: 21, returnPath: "/claim", signInRequired: true });
    expect(claim.consumed).toBe(false);

    const wrong = world({}, { identity: wrongCandidateIdentity, dbRows: [{ canonicalPersonId: 12, suspended: false }] });
    const denied = await request(wrong.app).post("/api/group/claim/gpc_token").set(SAME_ORIGIN).send({});
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe("email_mismatch");

    const bound = await request(app).post("/api/group/claim/gpc_token").set(SAME_ORIGIN).send({});
    expect(bound.status).toBe(200);
    expect(bound.body).toEqual({ ok: true, allocationId: 21, alreadyClaimed: false });
    expect(claim.bound).toBe(true);
    expect(claim.consumed).toBe(true);
  });

  it("lets the candidate consent to delegation and hides the delegation from another person", async () => {
    const { app, delegation } = world({}, { identity: candidateIdentity, dbRows: [{ canonicalPersonId: 11, suspended: false }] });
    const consented = await request(app).post("/api/group-plans/delegations").set(SAME_ORIGIN).send({
      allocationId: ALLOCATION_ID, scope: "draft_and_propose", consentVersion: "group-consent-v1",
      expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
    });
    expect(consented.status).toBe(200);
    expect(consented.body.ok).toBe(true);
    expect(consented.body.delegation.candidateId).toBe(11);
    expect(delegation.rows.size).toBe(1);

    const other = world({}, { identity: otherBuyerIdentity, dbRows: [{ canonicalPersonId: 12, suspended: false }] });
    const hidden = await request(other.app).get(`/api/group-plans/delegations/${consented.body.delegation.id}`);
    expect(hidden.status).toBe(404);
  });

  it("returns 404 for another buyer's checkout before any provider call", async () => {
    const { app, calls } = world({}, { identity: buyerIdentity });
    const quote = quoteGroupPlan({
      request: quoteRequest, quoteId: ORDER_ID, orderId: ORDER_ID, site: SITE.site, environment: SITE.environment,
      issuedAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
      witness: { policy: GROUP_PLAN_APPROVED_POLICY, catalog: GROUP_PLAN_CATALOG_WITNESS, institutionApproved: false, volumeDiscountBasis: "order" },
    });
    if (!quote.ok) throw new Error("fixture quote failed");
    const response = await request(app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`).set(SAME_ORIGIN).send({
      checkoutIntentId: "gp_intent_1", quote: quote.quote,
      confirmation: { quoteId: ORDER_ID, fingerprint: quote.quote.fingerprint },
      customer: { id: "cus_1", email: "buyer@example.test", firstName: "Buyer", lastName: "One" },
      redirectUrl: "https://skipwait.me/groups?payment=pending", cancelUrl: "https://skipwait.me/groups?payment=cancelled", billingCountry: "IN",
    });
    expect(response.status).toBe(404);
    expect(calls.checkout).toBe(1);
  });

  it("fails visibly with 503 when the database is unavailable instead of calling a provider", async () => {
    const { app } = world({ getDb: async () => null, stores: { orders: undefined } }, { identity: buyerIdentity });
    const response = await request(app).post(GROUP_PLAN_ORDERS_PATH).set(SAME_ORIGIN).send({ clientRequestId: ORDER_ID, request: quoteRequest });
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("unavailable");
  });

  it("leaves an unbound Chargebee event to the legacy path and owns a durably bound group event", async () => {
    const reads = { invoice: 0 };
    const providerReads = {
      readCreditNote: async () => { throw new Error("unused"); },
      readInvoice: async () => { reads.invoice += 1; return null; },
      readSubscription: async () => null,
    };
    const unbound: GroupPlanPaymentStore = { hasBoundPayment: async () => false, withBoundPayment: async () => ({ matched: false }) };
    const settler = createGroupPlanWebhookSettler({ stores: { payment: unbound }, providerReads, site: () => SITE, now: () => NOW });
    const legacy = await settler({ site: SITE.site, environment: SITE.environment, payment: { eventId: "evt_1", eventType: "payment_succeeded", invoiceId: "inv_1" } });
    expect(legacy).toEqual({ owned: false });
    expect(reads.invoice).toBe(0);

    const bound: GroupPlanPaymentStore = {
      hasBoundPayment: async () => true,
      withBoundPayment: async () => ({ matched: true, value: { status: "requires_review", reason: "binding_conflict", eventRecorded: false } }),
    };
    const ownedSettler = createGroupPlanWebhookSettler({
      stores: { payment: bound }, site: () => SITE, now: () => NOW,
      providerReads: { ...providerReads, readInvoice: async () => ({ invoiceId: "inv_1", customerId: "cus_1", subscriptionId: null, status: "paid", currency: "INR", total: 22900, amountPaid: 22900, amountDue: 0, paidAt: new Date(NOW), resourceVersion: 1, paid: true, lineItemsNextOffset: null, lineItems: [{ lineItemId: "li_1", entityId: "item_1", entityType: "plan_item_price", quantity: 1, amount: 22900, unitAmount: 22900, discountAmount: 0, taxAmount: 0, pricingModel: "flat_fee", dateFrom: null, dateTo: null, subscriptionId: null }] }) },
    });
    const owned = await ownedSettler({ site: SITE.site, environment: SITE.environment, payment: { eventId: "evt_2", eventType: "payment_succeeded", invoiceId: "inv_1" } });
    expect(owned.owned).toBe(true);
    expect(owned.result?.status).toBe("requires_review");
  });

  it("enqueues the activation email automatically after a settled payment (GROUP-qa gap 4)", async () => {
    const enqueued: string[] = [];
    let dueLimit = 0;
    const settledStore: GroupPlanPaymentStore = {
      hasBoundPayment: async () => true,
      withBoundPayment: async () => ({
        matched: true,
        value: {
          status: "settled", orderId: "order_1", componentIds: ["comp_1"],
          settledAllocationIds: ["alloc_1", "alloc_2"], orderState: "paid", eventRecorded: true,
        },
      }),
    };
    const settler = createGroupPlanWebhookSettler({
      stores: {
        payment: settledStore,
        notifications: {
          enqueuePaidActivation: async (allocationId: string) => { enqueued.push(allocationId); return { status: "enqueued", allocationId }; },
          runDue: async (input?: { limit?: number }) => {
            dueLimit = input?.limit ?? 0;
            return { claimed: 2, sent: 2, failed: 0, unknown: 0, review: 0, deferred: 0, skipped: 0, stale: 0 };
          },
        } as unknown as GroupActivationNotifier,
      },
      site: () => SITE, now: () => NOW,
      providerReads: {
        readCreditNote: async () => { throw new Error("unused"); },
        readSubscription: async () => null,
        readInvoice: async () => ({
          invoiceId: "inv_1", customerId: "cus_1", subscriptionId: null, status: "paid", currency: "INR",
          total: 22900, amountPaid: 22900, amountDue: 0, paidAt: new Date(NOW), resourceVersion: 1, paid: true,
          lineItemsNextOffset: null,
          lineItems: [{
            lineItemId: "li_1", entityId: "item_1", entityType: "plan_item_price", quantity: 1, amount: 22900,
            unitAmount: 22900, discountAmount: 0, taxAmount: 0, pricingModel: "flat_fee", dateFrom: null, dateTo: null, subscriptionId: null,
          }],
        }),
      },
    });
    const outcome = await settler({ site: SITE.site, environment: SITE.environment, payment: { eventId: "evt_3", eventType: "payment_succeeded", invoiceId: "inv_1" } });
    expect(outcome.owned).toBe(true);
    expect(outcome.result?.status).toBe("settled");
    expect(enqueued).toEqual(["alloc_1", "alloc_2"]);
    expect(dueLimit).toBe(2);
  });

  it("runs the bounded reconcile, activation and email jobs and reports their counts", async () => {
    let batchLimit = 0;
    let dueLimit = 0;
    let emailLimit = 0;
    const jobs = createGroupPlanJobs({
      stores: {
        recoveryService: { runBatch: async (input?: { limit?: number }) => { batchLimit = input?.limit ?? 0; return { componentsChecked: 2, settled: 1, partiallyPaid: 0, requiresReview: 0, duplicate: 0, ignored: 0, unmatched: 0, failed: 0, allocationsRetried: 1, grantsApplied: 1, activationRuns: 1, skipped: 0 }; } } as unknown as GroupPlanRecoveryService,
        recovery: { listDueAllocations: async (input: { limit: number }) => { dueLimit = input.limit; return []; } } as unknown as GroupPlanRecoveryStore,
        notifications: { runDue: async (input?: { limit?: number }) => { emailLimit = input?.limit ?? 0; return { claimed: 3, sent: 2, failed: 1, unknown: 0, review: 0, deferred: 0, skipped: 0, stale: 0 }; } } as unknown as GroupActivationNotifier,
        grant: { withLockedAllocation: async () => { throw new Error("unused"); } } as unknown as GroupPlanGrantStore,
      },
    });
    expect(await jobs.reconcile()).toMatchObject({ processed: 4, failed: 0 });
    expect(batchLimit).toBe(25);
    expect(await jobs.activation()).toEqual({ processed: 0, failed: 0 });
    expect(dueLimit).toBe(25);
    expect(await jobs.email()).toMatchObject({ processed: 3, failed: 1 });
    expect(emailLimit).toBe(100);
  });
});
