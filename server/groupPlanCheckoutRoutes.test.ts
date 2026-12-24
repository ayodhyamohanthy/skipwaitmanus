import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, quoteGroupPlan } from "./groupPlanQuote";
import { GroupPlanCheckoutStoreError as CheckoutStoreError, type GroupPlanCheckoutStore } from "./groupPlanCheckout";
import type { GroupPlanFounding } from "./groupPlanFounding";
import type { GroupPlanAllocation, GroupPlanOrder } from "../shared/groupPlan";
import type { ProviderComponent } from "../shared/groupPlanPayment";
import {
  GROUP_PLAN_CHECKOUT_PATH, GROUP_PLAN_CHECKOUT_RECOVER_PATH,
  registerGroupPlanCheckoutRoutes, type GroupPlanCheckoutRouteDeps,
} from "./groupPlanCheckoutRoutes";

const SITE = "group-proof";
const ENVIRONMENT = "test" as const;
const BUYER_USER = 3;
const ORDER_ID = "10000000-0000-4000-8000-000000000021";
const GROUP_ID = "10000000-0000-4000-8000-000000000022";
const QUOTE_ID = "10000000-0000-4000-8000-000000000023";
const ISSUED = "2026-12-18T10:00:00.000Z";
const NOW = new Date("2026-12-18T10:05:00.000Z").getTime();
const CHECKOUT_ID = "gp_route_intent";
const EMAIL = "buyer@example.test";
const CUSTOMER = { id: "buyer_route", email: EMAIL, firstName: "Route", lastName: "Buyer" } as const;
const SAME_ORIGIN = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function fixture() {
  const result = quoteGroupPlan({
    request: {
      kind: "initial", recipientInput: "a@example.com", diagnosticsReviewed: false, currency: "INR",
      recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [] }],
    },
    quoteId: QUOTE_ID, orderId: ORDER_ID, site: SITE, environment: ENVIRONMENT, issuedAt: ISSUED,
    witness: {
      policy: GROUP_PLAN_APPROVED_POLICY, catalog: GROUP_PLAN_CATALOG_WITNESS,
      institutionApproved: true, volumeDiscountBasis: "order",
    },
  });
  if (!result.ok) throw new Error("fixture quote failed");
  const quote = result.quote;
  const snapshot = quote.fingerprintInput;
  const allocation: GroupPlanAllocation = {
    version: 1, id: "20000000-0000-4000-8000-000000000020", groupId: GROUP_ID, orderId: ORDER_ID,
    recipientIndex: 0, normalizedEmail: "a@example.com", buyerCanonicalPersonId: 17,
    candidateId: null, verifiedAliasId: null, plan: "early_to_mid", extras: [], currency: "INR",
    amountShare: { subtotal: snapshot.subtotal, discount: snapshot.discount, total: snapshot.total },
    state: "awaiting_payment", paymentComponentId: null, paidAt: null, claimedAt: null,
    activatedAt: null, refundedAt: null, createdAt: ISSUED, updatedAt: ISSUED,
  };
  const order: GroupPlanOrder = {
    version: 1, id: ORDER_ID, groupId: GROUP_ID, buyerCanonicalPersonId: 17,
    site: SITE, environment: ENVIRONMENT, kind: { kind: "initial" }, state: "quoted",
    recipients: snapshot.recipients, currency: "INR", billingRoute: "chargebee_hosted",
    policyVersion: snapshot.policy.policyVersion, catalogVersion: snapshot.catalog.version,
    quoteFingerprint: quote.fingerprint, subtotal: snapshot.subtotal, discount: snapshot.discount,
    total: snapshot.total, idempotencyKey: "a".repeat(64), createdAt: ISSUED, updatedAt: ISSUED,
  };
  const input = {
    checkoutIntentId: CHECKOUT_ID, quote,
    confirmation: { quoteId: QUOTE_ID, fingerprint: quote.fingerprint },
    customer: CUSTOMER, redirectUrl: "https://skipwait.me/groups?payment=pending",
    cancelUrl: "https://skipwait.me/groups?payment=cancelled", billingCountry: "IN" as const,
  };
  return { quote, order, allocation, input };
}

function world(over: Partial<GroupPlanCheckoutRouteDeps> = {}, options: { signedIn?: boolean; allowedUser?: number } = {}) {
  const data = fixture();
  const state = { order: { ...data.order }, components: [] as ProviderComponent[], binds: [] as string[] };
  const calls = {
    resolveCaller: 0, withOrder: 0, plan: 0, verifyPrices: 0, createPages: 0, retrievePage: 0, reserve: 0, release: 0,
    insertComponents: 0, bindPages: 0, discardIntent: 0, binds: [] as string[],
  };
  const activity: Array<Record<string, unknown>> = [];
  let hostedPageId = "";
  const store: GroupPlanCheckoutStore = {
    async withOrder(scope, orderId, run) {
      calls.withOrder += 1;
      const allowed = options.allowedUser ?? BUYER_USER;
      if (scope.userId !== allowed || scope.site !== SITE || scope.environment !== ENVIRONMENT || orderId !== ORDER_ID) {
        throw new CheckoutStoreError("not_found");
      }
      return run({
        groupId: GROUP_ID, buyerCanonicalPersonId: 17, order: { ...state.order }, allocations: [data.allocation],
        components: state.components.map(component => ({ ...component })),
        async setOrderState(expected, next, now) {
          if (state.order.state !== expected) throw new CheckoutStoreError("conflict");
          state.order = { ...state.order, state: next, updatedAt: now };
        },
        async insertComponents(components) {
          calls.insertComponents += 1;
          state.components = components.map(component => ({ ...component }));
        },
        async bindPages(pages, now) {
          calls.bindPages += 1;
          for (const page of pages) {
            calls.binds.push(page.hostedPageId);
            const component = state.components.find(candidate => candidate.id === page.componentIds[0]);
            if (!component) throw new CheckoutStoreError("conflict");
            state.components = state.components.map(candidate => candidate.id === component.id
              ? { ...candidate, providerPageId: page.hostedPageId, state: "pending_payment", updatedAt: now } : candidate);
          }
        },
        async discardIntent(expectedIds, now) {
          calls.discardIntent += 1;
          if (state.components.length !== expectedIds.length || state.components.some(component => !expectedIds.includes(component.id))) {
            throw new CheckoutStoreError("conflict");
          }
          state.components = [];
          state.order = { ...state.order, state: "quoted", updatedAt: now };
        },
      });
    },
  };
  const pageKinds = new Map<string, "checkout_one_time" | "checkout_new">();
  const provider = {
    site: SITE, environment: ENVIRONMENT,
    plan(request: Parameters<GroupPlanCheckoutRouteDeps["provider"]["plan"]>[0]) {
      calls.plan += 1;
      const kind = request.components[0]?.kind === "recurring" ? "subscription" as const : "one_time" as const;
      return {
        pages: [{ kind, components: request.components, idempotencyKey: "page-route" }] as never,
        requiresSeparatePages: false, discountAmount: request.discountAmount,
      };
    },
    async verifyPrices() {
      calls.verifyPrices += 1; return "available" as const;
    },
    async createPages(request: Parameters<GroupPlanCheckoutRouteDeps["provider"]["createPages"]>[0]) {
      calls.createPages += 1;
      hostedPageId = `hp_${sha256(JSON.stringify(request.components.map(component => component.id))).slice(0, 20)}`;
      const kind = request.components[0]?.kind === "recurring" ? "subscription" as const : "one_time" as const;
      pageKinds.set(hostedPageId, kind === "subscription" ? "checkout_new" : "checkout_one_time");
      return [{ kind, hostedPageId, checkoutUrl: `https://checkout.example.test/pay/${hostedPageId}`,
        site: SITE, environment: ENVIRONMENT, orderId: ORDER_ID, expectedProviderCustomerId: request.customer.id,
        componentIds: request.components.map(component => component.id), idempotencyKey: "page-route" }];
    },
    async retrievePage(binding, now) {
      calls.retrievePage += 1;
      const pageType = pageKinds.get(binding.hostedPageId) ?? "checkout_one_time" as const;
      return { site: binding.site, environment: binding.environment, orderId: binding.orderId,
        checkoutIntentId: binding.checkoutIntentId, hostedPageId: binding.hostedPageId, pageType,
        state: "created" as const, expiresAt: new Date(now.getTime() + 60_000),
        checkoutUrl: `https://checkout.example.test/pay/${binding.hostedPageId}`, canResume: true,
        providerCustomerId: null, invoice: null };
    },
  };
  const founding: GroupPlanFounding = {
    async reserve() { calls.reserve += 1; return { status: "reserved" }; },
    async release() { calls.release += 1; return { released: 1 }; },
  };
  const deps: GroupPlanCheckoutRouteDeps = {
    store, provider, founding,
    resolveCaller: async () => { calls.resolveCaller += 1; return options.signedIn === false ? undefined : { userId: BUYER_USER }; },
    site: SITE, environment: ENVIRONMENT, enabled: () => true,
    now: () => NOW, applicationApproved: async () => true,
    recordActivity: async input => { activity.push(input as unknown as Record<string, unknown>); },
    ...over,
  };
  const app = express();
  registerGroupPlanCheckoutRoutes(app, deps);
  return { app, calls, state, activity, data, hostedPageId: () => hostedPageId };
}

const start = (app: express.Express, body: unknown = undefined, headers: Record<string, string> = SAME_ORIGIN) => {
  const req = request(app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`);
  return body === undefined ? req.set(headers).send({}) : req.set(headers).send(body as object);
};
const recover = (app: express.Express, body: unknown = undefined, headers: Record<string, string> = SAME_ORIGIN) => {
  const req = request(app).post(`/api/group-plans/orders/${ORDER_ID}/checkout/recover`);
  return body === undefined ? req.set(headers).send({}) : req.set(headers).send(body as object);
};

describe("disabled and guarded route factory", () => {
  it("answers 404 on both routes before body parsing, identity or store reads while off", async () => {
    const off = world({ enabled: () => false });
    expect((await request(off.app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`)).status).toBe(404);
    expect((await request(off.app).post(`/api/group-plans/orders/${ORDER_ID}/checkout/recover`).set("Content-Type", "text/plain").send("x")).status).toBe(404);
    expect(off.calls.resolveCaller).toBe(0);
    expect(off.calls.withOrder).toBe(0);
    expect(off.calls.plan + off.calls.verifyPrices + off.calls.createPages + off.calls.retrievePage).toBe(0);
    expect(GROUP_PLAN_CHECKOUT_PATH).toBe("/api/group-plans/orders/:orderId/checkout");
    expect(GROUP_PLAN_CHECKOUT_RECOVER_PATH).toBe("/api/group-plans/orders/:orderId/checkout/recover");
  });

  it("needs a signed-in caller and a same-origin JSON POST", async () => {
    const signedOut = world({}, { signedIn: false });
    expect((await start(signedOut.app, signedOut.data.input)).status).toBe(401);
    expect(signedOut.calls.resolveCaller).toBe(1);
    expect(signedOut.calls.withOrder).toBe(0);

    const guarded = world();
    const jsonOnly = await request(guarded.app).post(`/api/group-plans/orders/${ORDER_ID}/checkout`)
      .set("Content-Type", "text/plain").send("x");
    expect(jsonOnly.status).toBe(400);
    expect(jsonOnly.body.code).toBe("invalid_input");
    const crossSite = await start(guarded.app, guarded.data.input, { "Content-Type": "application/json" });
    expect(crossSite.status).toBe(403);
    expect(crossSite.body.code).toBe("forbidden_origin");
    expect(guarded.calls.resolveCaller).toBe(0);
    expect(guarded.calls.withOrder).toBe(0);
  });

  it("returns 404 for a malformed order id or an unknown body cleanly, without provider calls", async () => {
    const invalidId = await request(world().app).post("/api/group-plans/orders/not-a-uuid/checkout")
      .set(SAME_ORIGIN).send({});
    expect(invalidId.status).toBe(404);
    expect(invalidId.body.code).toBe("not_found");
    expect(invalidId.headers["cache-control"]).toBe("private, no-store");

    const invalid = world();
    const bad = await start(invalid.app, { ...invalid.data.input, unexpected: true });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_input");
    expect(invalid.calls.withOrder).toBe(0);
    expect(invalid.calls.plan + invalid.calls.createPages).toBe(0);
  });
});

describe("checkout route outcomes and recovery", () => {
  it("starts once, returns the bound hosted page, and keeps responses and activity free of the buyer address and quote", async () => {
    const checkout = world();
    const res = await start(checkout.app, checkout.data.input);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toMatchObject({ ok: true, orderId: ORDER_ID, checkoutIntentId: CHECKOUT_ID, replayed: false });
    expect(res.body.checkoutUrl).toMatch(/^https:\/\/checkout\.example\.test\/pay\/hp_/);
    expect(res.body.hostedPageId).toBe(checkout.hostedPageId());
    expect(res.body.pages).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toContain(EMAIL);
    expect(JSON.stringify(res.body)).not.toContain(checkout.data.quote.fingerprint);

    const replay = await start(checkout.app, checkout.data.input);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.checkoutUrl).toBe(res.body.checkoutUrl);
    expect(checkout.calls.createPages).toBe(1);
    expect(checkout.calls.retrievePage).toBe(1);
    expect(checkout.activity.length).toBe(2);
    expect(JSON.stringify(checkout.activity)).not.toContain(EMAIL);
    expect(JSON.stringify(checkout.activity)).not.toContain("checkout.example.test");
  });

  it("maps refusals to plain statuses without leaking quote, buyer or provider details", async () => {
    const worldQuote = world();
    const wrongQuote = await start(worldQuote.app, {
      ...worldQuote.data.input, confirmation: { quoteId: QUOTE_ID, fingerprint: "f".repeat(64) },
    });
    expect(wrongQuote.status).toBe(409);
    expect(wrongQuote.body.code).toBe("quote_changed");
    expect(JSON.stringify(wrongQuote.body)).not.toContain(EMAIL);
    expect(JSON.stringify(wrongQuote.body)).not.toContain("f".repeat(64));
    expect(worldQuote.calls.plan + worldQuote.calls.createPages).toBe(0);
  });

  it("recovers with the signed-in buyer and returns 404 before lookup for another buyer or a missing intent", async () => {
    let callerId = BUYER_USER;
    const checkout = world({ resolveCaller: async () => ({ userId: callerId }) });
    const freshRecover = await recover(checkout.app, checkout.data.input);
    expect(freshRecover.status).toBe(404);
    expect(freshRecover.body.code).toBe("not_found");
    expect(checkout.calls.plan + checkout.calls.createPages + checkout.calls.retrievePage).toBe(0);

    expect((await start(checkout.app, checkout.data.input)).status).toBe(200);
    const again = await recover(checkout.app, checkout.data.input);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(checkout.calls.retrievePage).toBe(1);

    callerId = 99;
    const cross = await recover(checkout.app, checkout.data.input);
    expect(cross.status).toBe(404);
    expect(cross.body.code).toBe("not_found");
    expect(checkout.calls.retrievePage).toBe(1);
  });
});
