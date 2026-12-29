import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerChargebeeRoutes } from "./chargebeeRoutes";
// These cases test selling passes and the legacy per-credit checkout itself, so
// they run with pass sales on and the Oct 25 2026 legacy-pricing pause lifted.
// The shipped states are pinned elsewhere: pass sales off (D-084) in
// server/passSalesSwitch.test.ts, and the pause keeping the single credit retired
// (PR #666 review F1) in server/chargebeeReferrerPurchase.test.ts.
vi.mock("../shared/planCatalog", async importOriginal => ({ ...(await importOriginal<typeof import("../shared/planCatalog")>()), PASS_SALES_ENABLED: true, LEGACY_PACK_SALES_PAUSED: false }));

function auth(secret: string) {
  return `Basic ${Buffer.from(`skipwait:${secret}`).toString("base64")}`;
}

beforeEach(() => {
  vi.stubEnv("BILLING_ENV", "test");
  vi.stubEnv("CHARGEBEE_SITE", "fixture-test");
  vi.stubEnv("CHARGEBEE_API_KEY", "fixture-key");
  vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("Chargebee checkout readiness", () => {
  it("does not create a provider page without subscription intent storage", async () => {
    const app = express(); app.use(express.json());
    const isAvailable = vi.fn(() => true);
    const createPlanCheckout = vi.fn();
    registerChargebeeRoutes(app, { resolveIdentity: async () => ({ account: { id: 7 } }), createPaymentIntent: vi.fn(), fulfillPayment: vi.fn(), kitCheckout: { isAvailable, createPlanCheckout } });
    const response = await request(app).post("/api/chargebee/subscription-checkout").send({ planId: "start", interval: "30d", currency: "USD", billingCountry: "INTL" });
    expect(response.status).toBe(503);
    expect(isAvailable).not.toHaveBeenCalled();
    expect(createPlanCheckout).not.toHaveBeenCalled();
  });

  it.each(["IN", "INTL"])("prefills only the known country for the %s credit route", async billingCountry => {
    const app = express(); app.use(express.json());
    const createCheckout = vi.fn(async () => ({ checkoutUrl: "https://checkout.example/tokens", hostedPageId: "hp_tokens", checkoutIntentId: "intent_tokens" }));
    registerChargebeeRoutes(app, { resolveIdentity: async () => ({ account: { id: 7 } }), createPaymentIntent: vi.fn(), fulfillPayment: vi.fn(), createCheckout });
    const response = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: `skipwait_token_1-${billingCountry === "IN" ? "INR" : "USD"}`, billingCountry });
    expect(response.status).toBe(200);
    expect(createCheckout).toHaveBeenCalledWith(expect.objectContaining({ billingAddress: billingCountry === "IN" ? { country: "IN" } : undefined }));
  });

  it.each(["Bearer", "Cookie"])("passes %s identity through the kit plan checkout and stores its intent", async transport => {
    const createPlanCheckout = vi.fn(async () => ({ checkoutUrl: "https://checkout.example/plan", hostedPageId: "hp_plan" }));
    const app = express(); app.use(express.json());
    const storeIntent = vi.fn();
    registerChargebeeRoutes(app, {
      resolveIdentity: async req => req.header(transport === "Bearer" ? "authorization" : "cookie") ? { account: { id: 7, email: "member@example.com" } } : undefined,
      createPaymentIntent: vi.fn(), fulfillPayment: vi.fn(), createSubscriptionIntent: storeIntent,
      kitCheckout: { isAvailable: () => true, createPlanCheckout, newCheckoutIntentId: () => "intent_transport" },
    });
    const response = await request(app).post("/api/chargebee/subscription-checkout").set(transport === "Bearer" ? "Authorization" : "Cookie", transport === "Bearer" ? "Bearer fixture-token" : "app_session_id=fixture-session").send({ planId: "start", interval: "30d", currency: "INR", billingCountry: "IN", role: "job_seeker" });
    expect(response.status).toBe(200);
    expect(createPlanCheckout).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ billingCountry: "IN", email: "member@example.com", itemPriceId: "skipwait_start_30d-INR", checkoutIntentId: "intent_transport" }));
    expect(storeIntent).toHaveBeenCalledWith(expect.objectContaining({ userId: 7, role: "job_seeker", hostedPageId: "hp_plan", checkoutIntentId: "intent_transport", plan: "start", amount: 29_900 }));
  });

  it.each(["/api/chargebee/checkout", "/api/chargebee/subscription-checkout"])("returns unavailable without provider access when configuration is missing at %s", async path => {
    vi.stubEnv("CHARGEBEE_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const provider = vi.fn(); vi.stubGlobal("fetch", provider);
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: async () => ({ account: { id: 7 } }), createPaymentIntent: vi.fn(), createSubscriptionIntent: vi.fn(), fulfillPayment: vi.fn() });
    expect((await request(app).post(path).send({ itemPriceId: "skipwait_token_1-INR", planId: "start", interval: "30d", currency: "INR", billingCountry: "IN" })).status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
  });
});

describe("Chargebee webhook route", () => {
  it.each(["test", "live"])("forwards the configured %s runtime regardless of request host", async environment => {
    vi.stubEnv("BILLING_ENV", environment);
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "fixture-live");
    vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "live-key");
    vi.stubEnv("CHARGEBEE_LIVE_WEBHOOK_SECRET", "live-secret");
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(async () => ({ hostedPageId: "hp_runtime", passThruContent: "intent_runtime", pageState: "succeeded", paid: true }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment });
    const payload = { id: "ev_runtime", event_type: "payment_succeeded", content: { transaction: { amount: 9900, currency_code: "INR" }, invoice: { id: "inv_runtime" } } };
    const response = await request(app).post("/api/chargebee/webhook").set("Host", "untrusted.example").set("Authorization", auth(`${environment}-secret`)).send(payload);
    expect(response.status).toBe(200);
    expect(resolveHostedPage).toHaveBeenCalledExactlyOnceWith({ invoiceId: "inv_runtime", amount: 9900, currency: "INR", site: environment === "live" ? "fixture-live" : "fixture-test", apiKey: environment === "live" ? "live-key" : "fixture-key" });
    expect(fulfillPayment).toHaveBeenCalledExactlyOnceWith({ eventId: "ev_runtime", invoiceId: "inv_runtime", amount: 9900, currency: "INR", hostedPageId: "hp_runtime", passThruContent: "intent_runtime", customerId: undefined, occurredAt: undefined, subscriptionId: undefined, subscriptionIdentityConflict: false });
  });

  it("retries without test credential fallback when the configured live key is missing", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "fixture-live");
    vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "");
    vi.stubEnv("CHARGEBEE_LIVE_WEBHOOK_SECRET", "live-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(), fulfillPayment = vi.fn();
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment });
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("live-secret")).send({ id: "ev_missing", event_type: "payment_succeeded", content: { transaction: { amount: 9900, currency_code: "INR" }, invoice: { id: "inv_missing" } } });
    expect(response.status).toBe(500);
    expect(resolveHostedPage).not.toHaveBeenCalled();
    expect(fulfillPayment).not.toHaveBeenCalled();
  });
  it("credits a paid PLAN invoice that carries no hosted page and no pass-through, by resolving its intent", async () => {
    // The real founder purchase, ev_16Bl2NVeO6l702cEJ: Chargebee v2 sends the invoice and the transaction,
    // never content.hosted_page and never pass_thru_content. Rs 229 is not a pack multiple, so before this
    // the payment arm never even asked the resolver, and the plan stayed free while the money was taken.
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(async () => ({ hostedPageId: "hp_plan_paid", passThruContent: "bp_plan_paid", pageState: "succeeded", paid: true }));
    const applySubscriptionEvent = vi.fn(async () => ({ status: "applied", plan: "early_to_mid" }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const recordActivity = vi.fn(async () => undefined);
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment, applySubscriptionEvent, recordActivity });
    const payload = { id: "ev_plan_paid", event_type: "payment_succeeded", content: { transaction: { amount: 22900, currency_code: "INR" }, invoice: { id: "inv_plan_paid", subscription_id: "AzqPtjVeO6DFEBGsi" } } };
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);
    expect(response.status).toBe(200);
    expect(applySubscriptionEvent).toHaveBeenCalledWith(expect.objectContaining({
      hostedPageId: "hp_plan_paid",
      passThruContent: "bp_plan_paid",
      subscriptionId: "AzqPtjVeO6DFEBGsi",
      eventType: "payment_succeeded",
      status: "active",
      currency: "INR",
      site: "test",
    }));
    expect(fulfillPayment).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalledWith(expect.objectContaining({ action: "billing.payment_unmatched" }));
  });

  it("still reports a paid plan invoice as unmatched when its intent cannot be resolved", async () => {
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(async () => undefined);
    const applySubscriptionEvent = vi.fn(async () => ({ status: "applied" }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const recordActivity = vi.fn(async () => undefined);
    const alertUnmatchedPayment = vi.fn(async () => undefined);
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment, applySubscriptionEvent, recordActivity, alertUnmatchedPayment });
    const payload = { id: "ev_plan_lost", event_type: "payment_succeeded", content: { transaction: { amount: 22900, currency_code: "INR" }, invoice: { id: "inv_plan_lost", subscription_id: "AzqPtjVeO6DFEBGsi" } } };
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);
    expect(response.status).toBe(200);
    expect(applySubscriptionEvent).not.toHaveBeenCalled();
    expect(fulfillPayment).not.toHaveBeenCalled();
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.payment_unmatched", outcome: "failure" }));
    expect(alertUnmatchedPayment).toHaveBeenCalledWith(expect.objectContaining({ reason: "unpriced_amount" }));
  });

  // PAY-event-log (owner, 22 Dec 2026): a subscription changing state must leave a trace in the activity log, not
  // only in the current state - if a customer disputes a cancellation, the moment it changed is the evidence.
  it("records one activity row per subscription event, applied or parked, with the provider's event id", async () => {
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "log-secret");
    const app = express(); app.use(express.json());
    const activity: Array<{ action: string; outcome?: string; resourceId?: string | number; metadata?: Record<string, unknown> }> = [];
    const answers = [{ status: "applied" }, { status: "ignored", reason: "unknown_subscription" }];
    registerChargebeeRoutes(app, {
      resolveIdentity: vi.fn(),
      createPaymentIntent: vi.fn(),
      recordActivity: async input => { activity.push(input); },
      applySubscriptionEvent: async () => answers.shift() ?? { status: "applied" },
    });
    const cancelled = { id: "ev_16CYkqVeOCgPKBMoy", event_type: "subscription_cancelled", content: { subscription: { id: "AzqPtjVeO6DFEBGsi", status: "cancelled" } } };
    const unlinked = { id: "ev_never_seen", event_type: "subscription_cancelled", content: { subscription: { id: "sub_never_seen", status: "cancelled" } } };
    await request(app).post("/api/chargebee/webhook").set("Authorization", auth("log-secret")).send(cancelled);
    await request(app).post("/api/chargebee/webhook").set("Authorization", auth("log-secret")).send(unlinked);
    expect(activity).toContainEqual(expect.objectContaining({
      action: "billing.subscription_event", outcome: "success", resourceId: "AzqPtjVeO6DFEBGsi",
      metadata: expect.objectContaining({ eventId: "ev_16CYkqVeOCgPKBMoy", eventType: "subscription_cancelled", status: "applied" }),
    }));
    expect(activity).toContainEqual(expect.objectContaining({
      action: "billing.subscription_event", outcome: "failure", resourceId: "sub_never_seen",
      metadata: expect.objectContaining({ eventId: "ev_never_seen", status: "ignored", reason: "unknown_subscription" }),
    }));
  });

  // PAY-invoice-queued (owner, 22 Dec 2026): invoice #1 was parked as an activity line only, so when the subscription
  // landed 39 minutes later nothing could go back and resolve it. The park is now a queue row as well as an alert.
  it("queues an unmatched paid invoice durably, carrying its subscription id, and still alerts at once", async () => {
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express(); app.use(express.json());
    const queued: Array<{ eventId: string; reason: string; detail?: string; subscriptionId?: string }> = [];
    const alerted: unknown[] = [];
    registerChargebeeRoutes(app, {
      resolveIdentity: vi.fn(),
      createPaymentIntent: vi.fn(),
      resolveHostedPage: vi.fn(async () => undefined),
      fulfillPayment: vi.fn(async () => ({ status: "credited" })),
      applySubscriptionEvent: vi.fn(async () => ({ status: "applied" })),
      recordActivity: vi.fn(async () => undefined),
      alertUnmatchedPayment: vi.fn(async input => { alerted.push(input); }),
      enqueueBillingReview: async input => { queued.push(input); },
    });
    const payload = { id: "ev_inv_1", event_type: "payment_succeeded", content: { transaction: { amount: 22900, currency_code: "INR" }, invoice: { id: "1", subscription_id: "AzqPtjVeO6DFEBGsi" } } };
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);
    expect(response.status).toBe(200);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ eventId: "ev_inv_1", reason: "unapplied_event", subscriptionId: "AzqPtjVeO6DFEBGsi" });
    expect(queued[0].detail).toContain("invoice=1");
    expect(queued[0].detail).toContain("amount=22900 INR");
    // The alert still fires: a queue row nobody reads is slower than an email.
    expect(alerted).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it("keeps a credit-pack payment on the pack path and never on the plan arm", async () => {
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(async () => ({ hostedPageId: "hp_pack", passThruContent: "intent_pack", pageState: "succeeded", paid: true }));
    const applySubscriptionEvent = vi.fn(async () => ({ status: "applied" }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited", tokenCount: 1 }));
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment, applySubscriptionEvent, recordActivity: vi.fn(async () => undefined) });
    const payload = { id: "ev_pack", event_type: "payment_succeeded", content: { transaction: { amount: 9900, currency_code: "INR" }, invoice: { id: "inv_pack" } } };
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);
    expect(response.status).toBe(200);
    expect(applySubscriptionEvent).not.toHaveBeenCalled();
    expect(fulfillPayment).toHaveBeenCalledWith(expect.objectContaining({ hostedPageId: "hp_pack", passThruContent: "intent_pack", amount: 9900, currency: "INR" }));
  });

  it("accepts a valid payment and keeps duplicate delivery idempotent", async () => {
    const app = express();
    app.use(express.json());
    const secret = "test-webhook-secret";
    process.env.CHARGEBEE_WEBHOOK_SECRET = secret;
    const events = new Set<string>();
    let wallet = 3;
    let fulfillmentCalls = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => undefined,
      createPaymentIntent: async () => undefined,
      fulfillPayment: async input => {
        fulfillmentCalls += 1;
        if (events.has(input.eventId)) return { status: "duplicate", tokenCount: 1 };
        events.add(input.eventId);
        wallet += input.amount === 9900 ? 1 : 0;
        return { status: "credited", tokenCount: 1, userId: 7, role: "job_seeker" };
      },
    });
    const payload = { id: "ev_paid_1", event_type: "payment_succeeded", content: { payment: { amount: 9900, currency_code: "INR", hosted_page_id: "hp_test", invoice_id: "inv_test" }, hosted_page: { pass_thru_content: "intent_paid_1" } } };
    const first = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send(payload);
    const second = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send(payload);
    expect(first.status).toBe(200);
    expect(first.body.result.status).toBe("credited");
    expect(second.status).toBe(200);
    expect(second.body.result.status).toBe("duplicate");
    expect(wallet).toBe(4);
    expect(fulfillmentCalls).toBe(2);
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("connects a checkout intent to a verified paid event and wallet refresh", async () => {
    const app = express();
    app.use(express.json());
    const secret = "flow-secret";
    process.env.CHARGEBEE_WEBHOOK_SECRET = secret;
    let intent: { hostedPageId: string; checkoutIntentId: string; tokenCount: number } | undefined;
    let wallet = 3;
    const activity: Array<{ action: string; actorUserId?: number; metadata?: Record<string, unknown> }> = [];
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      recordActivity: async input => { activity.push(input); },
      createCheckout: async () => ({ checkoutUrl: "https://chargebee.test/hp_flow", hostedPageId: "hp_flow", checkoutIntentId: "intent_flow" }),
      createPaymentIntent: async input => { intent = { hostedPageId: input.hostedPageId, checkoutIntentId: input.checkoutIntentId, tokenCount: input.tokenCount }; },
      fulfillPayment: async input => { if (intent?.hostedPageId !== input.hostedPageId || intent?.checkoutIntentId !== input.passThruContent) return { status: "ignored" }; wallet += intent.tokenCount; return { status: "credited", tokenCount: intent.tokenCount }; },
    });
    const checkout = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "job_seeker" });
    const intlCheckout = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-USD", billingCountry: "INTL", role: "job_seeker" });
    const webhook = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send({ id: "ev_flow", event_type: "payment_succeeded", content: { payment: { amount: 9900, currency_code: "INR", hosted_page_id: "hp_flow" }, hosted_page: { pass_thru_content: "intent_flow" } } });
    expect(checkout.status).toBe(200);
    expect(intlCheckout.status).toBe(200);
    expect(checkout.body.checkoutUrl).toBe("https://chargebee.test/hp_flow");
    const rejectedCurrency = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-USD", billingCountry: "IN", role: "job_seeker" });
    const rejectedInternationalInr = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "INTL", role: "job_seeker" });
    expect(rejectedCurrency.status).toBe(400);
    expect(rejectedInternationalInr.status).toBe(400);
    expect(webhook.status).toBe(200);
    expect(webhook.body.result.status).toBe("credited");
    expect(wallet).toBe(4);
    expect(activity).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "billing.credit_checkout_started", metadata: expect.objectContaining({ currency: "INR", billingCountry: "IN", tokenCount: 1 }) }));
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("persists the requested whole-token quantity and rejects an invalid quantity before checkout", async () => {
    const app = express();
    app.use(express.json());
    let checkoutQuantity = 0;
    let paymentIntent: { tokenCount: number; amount: number; currency: string } | undefined;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      createCheckout: async input => { checkoutQuantity = input.quantity ?? 1; return { checkoutUrl: "https://chargebee.test/hp_quantity", hostedPageId: "hp_quantity", checkoutIntentId: "intent_quantity" }; },
      createPaymentIntent: async input => { paymentIntent = { tokenCount: input.tokenCount, amount: input.amount, currency: input.currency }; },
      fulfillPayment: async () => ({ status: "credited" }),
    });
    const checkout = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "job_seeker", quantity: 4 });
    expect(checkout.status).toBe(200);
    expect(checkoutQuantity).toBe(4);
    expect(paymentIntent).toEqual({ tokenCount: 4, amount: 39_600, currency: "INR" });
    expect((await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", quantity: 1.5 })).status).toBe(400);
    expect((await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", quantity: 1001 })).status).toBe(400);
    expect((await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", quantity: null })).status).toBe(400);
    expect((await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "admin", quantity: 1 })).status).toBe(400);
  });

  it("builds hosted-page return URLs from the configured public origin, never a spoofed request host", async () => {
    const prev = { PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL, WORKOS_REDIRECT_URI: process.env.WORKOS_REDIRECT_URI };
    process.env.WORKOS_REDIRECT_URI = "https://skipwait.me/api/auth/workos/callback"; delete process.env.PUBLIC_BASE_URL;
    try {
      const app = express();
      app.use(express.json());
      let seen: { redirectUrl?: string; cancelUrl?: string } = {};
      registerChargebeeRoutes(app, {
        resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
        createCheckout: async input => { seen = { redirectUrl: input.redirectUrl, cancelUrl: input.cancelUrl }; return { checkoutUrl: "https://chargebee.test/hp_origin", hostedPageId: "hp_origin", checkoutIntentId: "intent_origin" }; },
        createPaymentIntent: async () => undefined,
        fulfillPayment: async () => ({ status: "credited" }),
      });
      const res = await request(app).post("/api/chargebee/checkout").set("Host", "evil.example").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "job_seeker" });
      expect(res.status).toBe(200);
      expect(seen.redirectUrl).toBe("https://skipwait.me/premium?role=job_seeker&payment=pending");
      expect(seen.cancelUrl).toBe("https://skipwait.me/premium?role=job_seeker&payment=cancelled");
    } finally {
      for (const [key, value] of Object.entries(prev)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });

  it("retires the single credit per currency once a pack is on sale, and never calls the provider", async () => {
    const app = express();
    app.use(express.json());
    let providerCalls = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      createCheckout: async () => { providerCalls += 1; return { checkoutUrl: "https://chargebee.test/hp_legacy", hostedPageId: "hp_legacy", checkoutIntentId: "intent_legacy" }; },
      createPaymentIntent: async () => undefined,
      fulfillPayment: async () => ({ status: "credited" }),
      kitCheckout: { isAvailable: async (_req, price) => price.itemPriceId === "skipwait_pack_2-INR" },
    });
    const inr = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "job_seeker" });
    expect(inr.status).toBe(410);
    expect(inr.body.code).toBe("single_credit_retired");
    expect(inr.body.error).toBe("Single credits are replaced by credit packs. Nothing has been charged.");
    const usd = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-USD", billingCountry: "INTL", role: "job_seeker" });
    expect(usd.status).toBe(200);
    expect(providerCalls).toBe(1);
  });

  it("rejects unsigned payment delivery before any fulfillment call", async () => {
    const app = express();
    app.use(express.json());
    let called = false;
    registerChargebeeRoutes(app, { resolveIdentity: async () => undefined, createPaymentIntent: async () => undefined, fulfillPayment: async () => { called = true; return { status: "credited" }; } });
    const response = await request(app).post("/api/chargebee/webhook").send({ id: "ev_unsigned", event_type: "payment_succeeded", content: { payment: { amount: 9900, currency_code: "INR", hosted_page_id: "hp_test" } } });
    expect(response.status).toBe(401);
    expect(called).toBe(false);
  });

  it("does not credit a paid event when the hosted page matches but pass-through intent does not", async () => {
    const app = express();
    app.use(express.json());
    const secret = "mismatch-secret";
    process.env.CHARGEBEE_WEBHOOK_SECRET = secret;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => undefined,
      createPaymentIntent: async () => undefined,
      fulfillPayment: async input => input.passThruContent === "expected_intent" ? { status: "credited" } : { status: "ignored", reason: "unknown_checkout" },
    });
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send({ id: "ev_mismatch", event_type: "payment_succeeded", content: { payment: { amount: 9900, currency_code: "INR", hosted_page_id: "hp_test" }, hosted_page: { pass_thru_content: "wrong_intent" } } });
    expect(response.status).toBe(200);
    expect(response.body.result).toMatchObject({ status: "requires_review", reason: "unknown_checkout" }); // #77: never credited, now parked for review
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("resolves a Chargebee v2 payment event through a verified successful hosted page before fulfillment", async () => {
    const app = express();
    app.use(express.json());
    const secret = "v2-flow-secret";
    process.env.CHARGEBEE_WEBHOOK_SECRET = secret;
    let resolved = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => undefined,
      createPaymentIntent: async () => undefined,
      resolveHostedPage: async input => {
        resolved += 1;
        expect(input).toEqual({ invoiceId: "inv_v2", amount: 9900, currency: "INR", site: "fixture-test", apiKey: "fixture-key" });
        return { hostedPageId: "hp_v2", invoiceId: "inv_v2", passThruContent: "intent_v2", amount: 9900, currency: "INR", pageState: "succeeded", paid: true };
      },
      fulfillPayment: async input => {
        expect(input).toMatchObject({ eventId: "ev_v2", invoiceId: "inv_v2", hostedPageId: "hp_v2", passThruContent: "intent_v2", amount: 9900, currency: "INR" });
        return { status: "credited", tokenCount: 1 };
      },
    });
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send({ id: "ev_v2", event_type: "payment_succeeded", api_version: "v2", content: { transaction: { amount: 9900, currency_code: "INR" }, invoice: { id: "inv_v2", total: 9900, currency_code: "INR" } } });
    expect(response.status).toBe(200);
    expect(response.body.result.status).toBe("credited");
    expect(resolved).toBe(1);
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("reconciles a returning account’s own succeeded hosted page server-side and refuses a mismatched provider record", async () => {
    const app = express();
    app.use(express.json());
    const reviewReasons: string[] = [];
    let fulfilled = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      createPaymentIntent: async () => undefined,
      fulfillPayment: async input => { fulfilled += 1; expect(input).toMatchObject({ eventId: "hosted_page:hp_recovery", hostedPageId: "hp_recovery", passThruContent: "intent_recovery", amount: 9900, currency: "INR" }); return { status: "credited", tokenCount: 1 }; },
      getPaymentRecovery: async (_userId, _role, hostedPageId) => hostedPageId === "hp_recovery" ? { id: 41, status: "pending", hostedPageId, checkoutIntentId: "intent_recovery", tokenCount: 1, amount: 9900, currency: "INR", reconciliationReason: null } : { id: 42, status: "pending", hostedPageId, checkoutIntentId: "intent_expected", tokenCount: 1, amount: 9900, currency: "INR", reconciliationReason: null },
      retrieveHostedPage: async hostedPageId => hostedPageId === "hp_recovery" ? { hostedPageId, invoiceId: "inv_recovery", passThruContent: "intent_recovery", amount: 9900, currency: "INR", pageState: "succeeded", invoiceStatus: "paid", paymentStatus: "paid", paid: true } : { hostedPageId, invoiceId: "inv_mismatch", passThruContent: "wrong_intent", amount: 9900, currency: "INR", pageState: "succeeded", invoiceStatus: "paid", paymentStatus: "paid", paid: true },
      markPaymentForReview: async (_paymentId, reason) => { reviewReasons.push(reason); },
      getCreditSummary: async () => ({ totalAvailable: 4 }),
    });
    const recovered = await request(app).post("/api/chargebee/credit-recovery").send({ role: "job_seeker", hostedPageId: "hp_recovery" });
    const mismatched = await request(app).post("/api/chargebee/credit-recovery").send({ role: "job_seeker", hostedPageId: "hp_mismatch" });
    expect(recovered.status).toBe(200);
    expect(recovered.body).toMatchObject({ status: "credited", tokenCount: 1, summary: { totalAvailable: 4 } });
    expect(mismatched.status).toBe(200);
    expect(mismatched.body.status).toBe("requires_review");
    expect(fulfilled).toBe(1);
    expect(reviewReasons).toEqual(["provider_page_mismatch"]);
  });

  it.each([
    ["matching unpaid", { pageState: "succeeded", invoiceStatus: "payment_due", paid: false }],
    ["cancelled", { pageState: "cancelled", invoiceStatus: "not_paid", paid: false }],
    ["failed", { pageState: "failed", invoiceStatus: "not_paid", paid: false }],
    ["completed page with unpaid invoice", { pageState: "succeeded", invoiceStatus: "not_paid", paid: false }],
  ])("keeps %s recovery pending without fulfillment", async (_label, providerState) => {
    const app = express(); app.use(express.json()); let fulfilled = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "test" } }), createPaymentIntent: async () => undefined,
      getPaymentRecovery: async () => ({ id: 51, status: "pending", hostedPageId: "hp_unpaid", checkoutIntentId: "intent_unpaid", tokenCount: 1, amount: 9900, currency: "INR", reconciliationReason: null }),
      retrieveHostedPage: async () => ({ hostedPageId: "hp_unpaid", invoiceId: "inv_unpaid", passThruContent: "intent_unpaid", amount: 9900, currency: "INR", paymentStatus: "pending", ...providerState }),
      fulfillPayment: async () => { fulfilled += 1; return { status: "credited" }; },
    });
    const response = await request(app).post("/api/chargebee/credit-recovery").send({ role: "job_seeker", hostedPageId: "hp_unpaid" });
    expect(response.body.status).toBe("pending"); expect(fulfilled).toBe(0);
  });

  it("creates a kit pass checkout at the catalog INR price and synchronizes its verified lifecycle event", async () => {
    const app = express();
    app.use(express.json());
    const secret = "subscription-flow-secret";
    process.env.CHARGEBEE_WEBHOOK_SECRET = secret;
    let storedIntent: Record<string, unknown> | undefined;
    let appliedEvent: Record<string, unknown> | undefined;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      createPaymentIntent: async () => undefined,
      fulfillPayment: async () => ({ status: "credited" }),
      kitCheckout: { isAvailable: () => true, createPlanCheckout: async () => ({ checkoutUrl: "https://chargebee.test/hp_start", hostedPageId: "hp_start" }), newCheckoutIntentId: () => "intent_start" },
      createSubscriptionIntent: async input => { storedIntent = input; },
      applySubscriptionEvent: async input => { appliedEvent = input; return { status: "applied", plan: "start" }; },
    });
    const checkout = await request(app).post("/api/chargebee/subscription-checkout").send({ planId: "start", interval: "30d", currency: "INR", billingCountry: "IN", role: "job_seeker" });
    const webhook = await request(app).post("/api/chargebee/webhook").set("Authorization", auth(secret)).send({ id: "ev_start_active", event_type: "subscription_created", content: { hosted_page: { id: "hp_start", pass_thru_content: "intent_start" }, subscription: { id: "sub_start_1", status: "active", currency_code: "INR", resource_version: 10, current_term_start: 1_786_900_000, current_term_end: 1_789_500_000, subscription_items: [{ item_price_id: "skipwait_start_30d-INR" }] } } });
    expect(checkout.status).toBe(200);
    expect(storedIntent).toMatchObject({ hostedPageId: "hp_start", checkoutIntentId: "intent_start", plan: "start", itemPriceId: "skipwait_start_30d-INR", amount: 29_900, currency: "INR", billingPeriod: "30d" });
    expect(webhook.status).toBe(200);
    expect(webhook.body.result).toMatchObject({ status: "applied", plan: "start" });
    expect(appliedEvent).toMatchObject({ subscriptionId: "sub_start_1", plan: "start", interval: "30d", status: "active", currency: "INR" });
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("processes both payment and subscription obligations in one delivery", async () => {
    const app = express(); app.use(express.json()); process.env.CHARGEBEE_WEBHOOK_SECRET = "mixed-secret";
    const calls: string[] = [];
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => undefined,
      createPaymentIntent: async () => undefined,
      applySubscriptionEvent: async () => { calls.push("subscription"); return { status: "applied" }; },
      fulfillPayment: async () => { calls.push("payment"); return { status: "credited" }; },
    });
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("mixed-secret")).send({
      id: "ev_mixed", event_type: "payment_succeeded",
      content: {
        transaction: { amount: 9900, currency_code: "INR", invoice_id: "inv_mixed" },
        invoice: { id: "inv_mixed", total: 9900, currency_code: "INR" },
        hosted_page: { id: "hp_mixed", pass_thru_content: "intent_mixed" },
        subscription: { id: "sub_mixed", status: "active", currency_code: "INR", resource_version: 12, subscription_items: [{ item_price_id: "skipwait_start_30d-INR" }] },
      },
    });
    expect(response.status).toBe(200);
    expect(calls).toEqual(["subscription", "payment"]);
    expect(response.body.obligations).toMatchObject({ subscription: { status: "applied" }, payment: { status: "credited" } });
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("does not acknowledge a mixed delivery when either obligation fails", async () => {
    const app = express(); app.use(express.json()); process.env.CHARGEBEE_WEBHOOK_SECRET = "mixed-fail-secret";
    let paymentCalls = 0;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => undefined,
      createPaymentIntent: async () => undefined,
      applySubscriptionEvent: async () => { throw new Error("db unavailable"); },
      fulfillPayment: async () => { paymentCalls += 1; return { status: "credited" }; },
    });
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("mixed-fail-secret")).send({
      id: "ev_mixed_fail", event_type: "payment_succeeded",
      content: { transaction: { amount: 9900, currency_code: "INR" }, subscription: { id: "sub_mixed", status: "active", subscription_items: [{ item_price_id: "skipwait_start_30d-INR" }] } },
    });
    expect(response.status).toBe(500);
    expect(paymentCalls).toBe(0);
    delete process.env.CHARGEBEE_WEBHOOK_SECRET;
  });

  it("only schedules end-of-term cancellation for the signed-in account’s own subscription", async () => {
    const app = express();
    app.use(express.json());
    let persisted: Record<string, unknown> | undefined;
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, openId: "workos_test", email: "candidate@example.com", name: "Candidate" }, primaryEmail: { emailAddress: "candidate@example.com" } }),
      createPaymentIntent: async () => undefined,
      fulfillPayment: async () => ({ status: "credited" }),
      getUserSubscription: async (userId, role) => { expect(userId).toBe(7); expect(role).toBe("job_seeker"); return { subscriptionId: "sub_owned", status: "active" }; },
      cancelSubscription: async input => { expect(input.subscriptionId).toBe("sub_owned"); return { status: "non_renewing", currentTermEnd: new Date("2026-09-18T00:00:00.000Z") }; },
      markSubscriptionNonRenewing: async (userId, role, subscriptionId) => { persisted = { userId, role, subscriptionId }; return { status: "non_renewing" }; },
    });
    const response = await request(app).post("/api/chargebee/subscription-cancel").send({ role: "job_seeker" });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("non_renewing");
    expect(persisted).toEqual({ userId: 7, role: "job_seeker", subscriptionId: "sub_owned" });
  });
});

describe("unlinked kit subscription alert (GO-LIVE-1b ruling 4)", () => {
  const kitSubscriptionEvent = {
    id: "evt_unlinked_1",
    event_type: "subscription_created",
    content: {
      subscription: {
        id: "sub_orphan_1", status: "active", currency_code: "USD",
        current_term_start: 1792531200, current_term_end: 1795123200, resource_version: 7,
        subscription_items: [{ item_price_id: "skipwait_momentum_30d-USD" }],
      },
    },
  };

  function buildApp(apply: ReturnType<typeof vi.fn>, alert: ReturnType<typeof vi.fn>) {
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    const app = express();
    app.use(express.json());
    registerChargebeeRoutes(app, {
      resolveIdentity: vi.fn(),
      createPaymentIntent: vi.fn(),
      applySubscriptionEvent: apply,
      alertRetiredPlanEvent: alert,
    });
    return app;
  }
  const postWebhook = (app: express.Express, payload: unknown) =>
    request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);

  it("alerts the owner when a kit pass subscription matches no intent or wallet", async () => {
    const alert = vi.fn(async () => undefined);
    const app = buildApp(vi.fn(async () => ({ status: "ignored", reason: "unknown_subscription" })), alert);
    const response = await postWebhook(app, kitSubscriptionEvent);
    expect(response.status).toBe(200);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatchObject({ reason: "unlinked_subscription", subscriptionId: "sub_orphan_1", itemPriceId: "skipwait_momentum_30d-USD" });
  });

  it("alerts on checkout_intent_mismatch for a kit price, but not on a duplicate", async () => {
    const alert = vi.fn(async () => undefined);
    const app = buildApp(vi.fn(async () => ({ status: "ignored", reason: "checkout_intent_mismatch" })), alert);
    expect((await postWebhook(app, kitSubscriptionEvent)).status).toBe(200);
    expect(alert).toHaveBeenCalledTimes(1);

    const quiet = vi.fn(async () => undefined);
    const app2 = buildApp(vi.fn(async () => ({ status: "duplicate" })), quiet);
    expect((await postWebhook(app2, kitSubscriptionEvent)).status).toBe(200);
    expect(quiet).not.toHaveBeenCalled();
  });
});

// GROUP-payments (§6.5, D-413): the authenticated webhook's group dispatch owns a
// durably bound group event without falling through to legacy crediting, while
// existing non-group obligations and the unsigned refusal stay unchanged.
describe("Chargebee webhook GROUP-payments dispatch", () => {
  const groupSecret = "test-secret";
  const groupPaymentPayload = {
    id: "ev_group_1",
    event_type: "payment_succeeded",
    content: {
      subscription: { id: "sub-group-1", status: "active", subscription_items: [{ item_price_id: "skipwait_early_to_mid_monthly-INR" }] },
      payment: { amount: 22900, currency_code: "INR", invoice_id: "inv-group-1", hosted_page_id: "hp-group-1" },
      hosted_page: { id: "hp-group-1", pass_thru_content: "group-intent-1" },
      invoice: { id: "inv-group-1", subscription_id: "sub-group-1" },
    },
  };
  const groupRefundPayload = {
    id: "ev_group_refund_1",
    event_type: "payment_refunded",
    content: { transaction: { type: "refund", amount: 22900, currency_code: "INR" }, invoice: { id: "inv-group-1" } },
  };
  const post = (app: express.Express, payload: unknown) =>
    request(app).post("/api/chargebee/webhook").set("Authorization", auth(groupSecret)).send(payload);

  beforeEach(() => { vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", groupSecret); });

  it("owns a bound group payment: skips legacy crediting while the subscription obligation still runs", async () => {
    const settleGroupPayment = vi.fn(async () => ({ owned: true, result: { status: "settled", orderId: "o1", componentIds: ["c1"], settledAllocationIds: ["a1"], orderState: "paid", eventRecorded: true } }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const recordSubscriptionPaymentEvidence = vi.fn(async () => ({ status: "recorded" }));
    const applySubscriptionEvent = vi.fn(async () => ({ status: "applied" }));
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, {
      resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), fulfillPayment, recordSubscriptionPaymentEvidence,
      applySubscriptionEvent, settleGroupPayment,
    });
    const response = await post(app, groupPaymentPayload);
    expect(response.status).toBe(200);
    expect(response.body.obligations.group).toMatchObject({ status: "settled" });
    expect(settleGroupPayment).toHaveBeenCalledTimes(1);
    const sent = (settleGroupPayment.mock.calls[0] as unknown as [{ site: string; environment: string; payment: Record<string, unknown> }])[0];
    expect(sent).toMatchObject({
      site: "fixture-test", environment: "test",
      payment: { eventId: "ev_group_1", eventType: "payment_succeeded", invoiceId: "inv-group-1", hostedPageId: "hp-group-1", amount: 22900, currency: "INR" },
    });
    expect(Object.keys(sent.payment)).not.toContain("passThruContent");
    expect(fulfillPayment).not.toHaveBeenCalled();
    expect(recordSubscriptionPaymentEvidence).not.toHaveBeenCalled();
    expect(applySubscriptionEvent).toHaveBeenCalledTimes(1);
  });

  it("leaves a non-group payment to existing fulfillment unchanged", async () => {
    const settleGroupPayment = vi.fn(async () => ({ owned: false }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), fulfillPayment, settleGroupPayment });
    const response = await post(app, {
      id: "ev_consumer_1", event_type: "payment_succeeded",
      content: { payment: { amount: 9900, currency_code: "INR", invoice_id: "inv-consumer-1" }, hosted_page: { pass_thru_content: "intent_consumer_1" } },
    });
    expect(response.status).toBe(200);
    expect(response.body.result.status).toBe("credited");
    expect(settleGroupPayment).toHaveBeenCalledTimes(1);
    expect(fulfillPayment).toHaveBeenCalledTimes(1);
  });

  it("rejects an unsigned delivery before any group settlement or legacy work", async () => {
    const settleGroupPayment = vi.fn(async () => ({ owned: true }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), fulfillPayment, settleGroupPayment });
    const response = await request(app).post("/api/chargebee/webhook").send(groupPaymentPayload);
    expect(response.status).toBe(401);
    expect(settleGroupPayment).not.toHaveBeenCalled();
    expect(fulfillPayment).not.toHaveBeenCalled();
  });

  it("returns a retryable 500 when group settlement fails and never credits through legacy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const settleGroupPayment = vi.fn(async () => { throw new Error("database unreachable"); });
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), fulfillPayment, settleGroupPayment });
    const response = await post(app, groupPaymentPayload);
    expect(response.status).toBe(500);
    expect(response.body.error).toBe("Group payment synchronization retry required");
    expect(fulfillPayment).not.toHaveBeenCalled();
  });

  it("owns a bound group refund and skips legacy refund handling", async () => {
    const settleGroupPayment = vi.fn(async () => ({ owned: true, result: { status: "requires_review", reason: "refund_before_paid", eventRecorded: true } }));
    const applyPaymentRefund = vi.fn(async () => ({ status: "recovered" }));
    const app = express(); app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), fulfillPayment: vi.fn(), applyPaymentRefund, settleGroupPayment });
    const response = await post(app, groupRefundPayload);
    expect(response.status).toBe(200);
    expect(settleGroupPayment).toHaveBeenCalledWith(expect.objectContaining({
      refund: expect.objectContaining({ eventId: "ev_group_refund_1", invoiceId: "inv-group-1", refundAmount: 22900 }),
    }));
    expect(applyPaymentRefund).not.toHaveBeenCalled();
  });
});

describe("a paid plan invoice takes the subscription's own status (21 Dec Rs 229 case)", () => {
  it("binds the plan as cancelled, never as a blind active, when the delivery carries a cancelled subscription", async () => {
    // The real founder purchase, replayed: pay_UETpPSpAvAIuUq, customer 16Bl2NVeO6kTE2cDy, subscription
    // AzqPtjVeO6DFEBGsi, skipwait_early_to_mid_monthly-INR, invoice #1, 22900 INR - paid at 04:50 and cancelled
    // at 05:14. Binding that as "active" leaves the account looking subscribed forever with nothing to correct it.
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "test-secret");
    const app = express(); app.use(express.json());
    const resolveHostedPage = vi.fn(async () => ({ hostedPageId: "hp_229", passThruContent: "bp_229", pageState: "succeeded", paid: true }));
    const applySubscriptionEvent = vi.fn(async () => ({ status: "applied" }));
    const fulfillPayment = vi.fn(async () => ({ status: "credited" }));
    const recordActivity = vi.fn(async () => undefined);
    registerChargebeeRoutes(app, { resolveIdentity: vi.fn(), createPaymentIntent: vi.fn(), resolveHostedPage, fulfillPayment, applySubscriptionEvent, recordActivity });
    const payload = {
      id: "ev_16Bl2NVeO6l702cEJ", event_type: "payment_succeeded",
      content: {
        transaction: { id: "pay_UETpPSpAvAIuUq", amount: 22900, currency_code: "INR", customer_id: "16Bl2NVeO6kTE2cDy" },
        invoice: { id: "1", subscription_id: "AzqPtjVeO6DFEBGsi", total: 22900, currency_code: "INR" },
        subscription: { id: "AzqPtjVeO6DFEBGsi", status: "cancelled", currency_code: "INR", customer_id: "16Bl2NVeO6kTE2cDy", subscription_items: [{ item_price_id: "skipwait_early_to_mid_monthly-INR" }] },
      },
    };
    const response = await request(app).post("/api/chargebee/webhook").set("Authorization", auth("test-secret")).send(payload);
    expect(response.status).toBe(200);
    // The plan arm is the last call: its eventId is prefixed "paid:".
    expect(applySubscriptionEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      eventId: "paid:ev_16Bl2NVeO6l702cEJ",
      subscriptionId: "AzqPtjVeO6DFEBGsi",
      eventType: "payment_succeeded",
      status: "cancelled",
      currency: "INR",
    }));
    expect(fulfillPayment).not.toHaveBeenCalled();
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.plan_payment_fulfilled", metadata: expect.objectContaining({ subscriptionStatus: "cancelled" }) }));
  });
});

describe("pack checkout records the billing site that created its hosted page (D-1307)", () => {
  it("passes the kit runtime's own environment into createPaymentIntent", async () => {
    const app = express(); app.use(express.json());
    const createPaymentIntent = vi.fn(async () => undefined);
    registerChargebeeRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7, email: "member@example.com", name: "Member One" } }),
      createPaymentIntent,
      fulfillPayment: vi.fn(),
      kitCheckout: {
        credentials: () => ({ site: "skipwait-live", apiKey: "live-key", environment: "live" }),
        isAvailable: () => true,
        createPackCheckout: async () => ({ checkoutUrl: "https://checkout.example/pack", hostedPageId: "hp_pack" }),
        newCheckoutIntentId: () => "intent_pack",
        packSalesPaused: false,
      },
    });
    const response = await request(app).post("/api/chargebee/checkout").send({ packId: "pack_60", billingCountry: "IN" });
    expect(response.status).toBe(200);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ hostedPageId: "hp_pack", billingSite: "live" }));
  });

  it("passes the configured BILLING_ENV on the legacy per-credit checkout", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    try {
      const app = express(); app.use(express.json());
      const createPaymentIntent = vi.fn(async () => undefined);
      registerChargebeeRoutes(app, {
        resolveIdentity: async () => ({ account: { id: 7, email: "member@example.com", name: "Member One" } }),
        createCheckout: async () => ({ checkoutUrl: "https://checkout.example/legacy", hostedPageId: "hp_legacy", checkoutIntentId: "intent_legacy" }),
        createPaymentIntent,
        fulfillPayment: vi.fn(),
        kitCheckout: { packSalesPaused: false, isAvailable: async () => false },
      });
      const response = await request(app).post("/api/chargebee/checkout").send({ itemPriceId: "skipwait_token_1-INR", billingCountry: "IN", role: "job_seeker" });
      expect(response.status).toBe(200);
      expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ hostedPageId: "hp_legacy", billingSite: "live" }));
    } finally { vi.unstubAllEnvs(); }
  });
});
