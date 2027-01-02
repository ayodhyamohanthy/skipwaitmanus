import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BANDED_REFUSALS, bandedOfferResponseSchema, checkoutResponseSchema } from "../shared/subscriptionManagement";
import { bandedPlanItemPriceId } from "../shared/bandedCatalog";
import { planFeeMinor } from "../shared/planFamily";
import { REFERRER_PURCHASE_REFUSED_CODE } from "../shared/referrerPurchases";
import { bandedCheckoutIntentId } from "./bandedCheckout";
import { BANDED_DEMO_RUNTIME_UNWIRED, BANDED_OFFER_SLOW, BANDED_OFFER_UNAVAILABLE, BANDED_OFFER_UNWIRED, BANDED_PLAN_CHECKOUT_INTENT_FAILED, BANDED_PLAN_CHECKOUT_START_FAILED, BANDED_REFERRAL_CHECKOUT_FAILED, registerBandedCheckoutRoutes, slowOfferRead, type BandedRouteDeps } from "./bandedCheckoutRoutes";
import { registerChargebeeRoutes } from "./chargebeeRoutes";
import { fakeBandedDeps, KEY } from "./bandedCheckout.fixtures";

const identity = { account: { id: 7, email: "member@example.com", name: "Sam Lee" } };
const planBody = { planId: "early_to_mid", billingCountry: "IN", idempotencyKey: KEY };
const cartBody = { items: [{ level: "early", quantity: 3 }, { level: "mid", quantity: 2 }], billingCountry: "IN", idempotencyKey: KEY };

function appWith(over: Partial<BandedRouteDeps> = {}) {
  const deps: BandedRouteDeps = {
    resolveIdentity: vi.fn(async () => identity),
    recordActivity: vi.fn(async () => undefined),
    checkout: fakeBandedDeps({ membership: vi.fn(async () => ({ bandedPlan: "early_to_mid" as const, activeSubscription: false })) }),
    createSubscriptionIntent: vi.fn(async () => undefined),
    ...over,
  };
  const app = express();
  app.use(express.json());
  registerBandedCheckoutRoutes(app, deps);
  return { app, deps };
}

describe("banded routes while the switch is off", () => {
  it("answer 409 not_on_sale on every checkout route before sign-in, a read or a provider call", async () => {
    const checkout = fakeBandedDeps({ salesEnabled: () => false });
    const { app, deps } = appWith({ checkout });
    for (const [path, body] of [["/api/chargebee/banded/plan-checkout", planBody], ["/api/chargebee/banded/referral-checkout", cartBody]] as const) {
      const res = await request(app).post(path).send(body);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe(BANDED_REFUSALS.notOnSale);
      expect(res.body.error).toMatch(/Nothing has been charged/);
    }
    expect(deps.resolveIdentity).not.toHaveBeenCalled();
    expect(checkout.membership).not.toHaveBeenCalled();
    expect(checkout.reserveFoundingPlace).not.toHaveBeenCalled();
    expect(checkout.createPlanPage).not.toHaveBeenCalled();
    expect(checkout.createReferralPage).not.toHaveBeenCalled();
    expect(deps.createSubscriptionIntent).not.toHaveBeenCalled();
  });

  it("read the switch from the environment when the server wires no override, and stay off by default", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "");
    const checkout = fakeBandedDeps();
    delete checkout.salesEnabled;
    const { app } = appWith({ checkout });
    expect((await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody)).status).toBe(409);
    vi.unstubAllEnvs();
  });

  it("tell the plans page nothing is on sale", async () => {
    const { app, deps } = appWith({ checkout: fakeBandedDeps({ salesEnabled: () => false }) });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ onSale: false });
    expect(bandedOfferResponseSchema.parse(res.body)).toEqual({ onSale: false });
    expect(deps.resolveIdentity).not.toHaveBeenCalled();
  });
});

describe("banded plan checkout route", () => {
  it("asks a signed-out visitor to sign in", async () => {
    const { app } = appWith({ resolveIdentity: vi.fn(async () => undefined) });
    expect((await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody)).status).toBe(401);
  });

  it("refuses a referrer-role body (referrers never pay) before parsing anything else", async () => {
    const { app, deps } = appWith();
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send({ ...planBody, role: "referrer" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(REFERRER_PURCHASE_REFUSED_CODE);
    expect(deps.checkout!.createPlanPage).not.toHaveBeenCalled();
  });

  it("rejects a malformed body or a client price with 400 and no provider call", async () => {
    const { app, deps } = appWith();
    for (const body of [{}, { ...planBody, amount: 1 }, { ...planBody, idempotencyKey: "x" }]) {
      expect((await request(app).post("/api/chargebee/banded/plan-checkout").send(body)).status).toBe(400);
    }
    expect(deps.checkout!.createPlanPage).not.toHaveBeenCalled();
  });

  it("returns the hosted page and records the pending intent at the catalog price", async () => {
    const checkout = fakeBandedDeps();
    const { app, deps } = appWith({ checkout });
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(200);
    expect(checkoutResponseSchema.parse(res.body)).toEqual({ checkoutUrl: "https://fixture-test.chargebee.com/pages/v4/plan/checkout", hostedPageId: "hp_plan" });
    expect(deps.createSubscriptionIntent).toHaveBeenCalledWith({
      hostedPageId: "hp_plan", checkoutIntentId: bandedCheckoutIntentId("plan", "test", 7, KEY), userId: 7, role: "job_seeker",
      plan: "early_to_mid", itemPriceId: bandedPlanItemPriceId("early_to_mid", "INR"), amount: planFeeMinor("early_to_mid", "INR"), currency: "INR",
    });
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 7, action: "billing.banded_checkout_started", outcome: "success" }));
  });

  it("passes refusals through with their code and records them", async () => {
    const checkout = fakeBandedDeps({ reserveFoundingPlace: vi.fn(async () => ({ status: "full" as const })) });
    const { app, deps } = appWith({ checkout });
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: BANDED_REFUSALS.foundingFull, error: "Founding places for Early to Mid are taken. Nothing has been charged." });
    expect(deps.createSubscriptionIntent).not.toHaveBeenCalled();
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.banded_checkout_refused", outcome: "denied" }));
  });

  it("answers 502 in plain words when the provider fails, and the reservation is released", async () => {
    const checkout = fakeBandedDeps({ createPlanPage: vi.fn(async () => { throw new Error("provider down"); }) });
    const { app, deps } = appWith({ checkout });
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/Nothing has been charged/);
    expect(checkout.releaseFoundingPlace).toHaveBeenCalled();
    expect(deps.createSubscriptionIntent).not.toHaveBeenCalled();
  });

  it("names a provider failure in the server log while the buyer still reads the plain sentence", async () => {
    const checkout = fakeBandedDeps({ createPlanPage: vi.fn(async () => { throw new Error("provider down"); }) });
    const { app, deps } = appWith({ checkout });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Unable to start the secure plan checkout. Nothing has been charged." });
    const line = logged.mock.calls.find(([label]) => label === "[Chargebee] banded plan checkout error");
    expect(line?.[1]).toMatchObject({ code: BANDED_PLAN_CHECKOUT_START_FAILED, stage: "start", userId: 7, error: "Error", message: "provider down" });
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 7, action: "billing.banded_checkout_failed", outcome: "failure" }));
    logged.mockRestore();
  });

  it("names an intent write failure differently from a provider failure", async () => {
    // The route refuses a member who already holds a banded plan before it reaches the intent write
    // (server/bandedCheckout.ts:146, `membership.activeSubscription || membership.bandedPlan`), and appWith's
    // default checkout reports a plan. This fixture reports none, and the assertions below pin that: if the
    // default ever comes back, the 409 returns and this test stops being about the intent write.
    const membership = vi.fn(async () => ({ bandedPlan: null, activeSubscription: false }));
    const { app, deps } = appWith({ checkout: fakeBandedDeps({ membership }), createSubscriptionIntent: vi.fn(async () => { throw new Error("intent write failed"); }) });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Unable to start the secure plan checkout. Nothing has been charged." });
    const line = logged.mock.calls.find(([label]) => label === "[Chargebee] banded plan checkout error");
    expect(line?.[1]).toMatchObject({ code: BANDED_PLAN_CHECKOUT_INTENT_FAILED, stage: "intent", userId: 7, message: "intent write failed" });
    // The gate saw a member with no plan, which is what let the request reach the intent write at all.
    expect(membership).toHaveBeenCalled();
    expect(await membership.mock.results[0]?.value).toEqual({ bandedPlan: null, activeSubscription: false });
    logged.mockRestore();
  });

  it("answers 503 when the server has not wired banded checkout at all", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const { app } = appWith({ checkout: undefined });
    expect((await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody)).status).toBe(503);
    vi.unstubAllEnvs();
  });
});

describe("banded extra-referral checkout route", () => {
  it("returns the hosted page and never writes a legacy credit-pack intent", async () => {
    const createPaymentIntent = vi.fn();
    const fulfillPayment = vi.fn();
    const checkout = fakeBandedDeps({ membership: vi.fn(async () => ({ bandedPlan: "early_to_mid" as const, activeSubscription: true })) });
    const app = express();
    app.use(express.json());
    registerChargebeeRoutes(app, { resolveIdentity: async () => identity, createPaymentIntent, fulfillPayment, banded: { checkout, createSubscriptionIntent: vi.fn() } });
    const res = await request(app).post("/api/chargebee/banded/referral-checkout").send(cartBody);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ checkoutUrl: "https://fixture-test.chargebee.com/pages/v4/referral/checkout", hostedPageId: "hp_referral" });
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it("refuses levels outside the member's band", async () => {
    const { app } = appWith();
    const res = await request(app).post("/api/chargebee/banded/referral-checkout").send({ ...cartBody, items: [{ level: "executive", quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(BANDED_REFUSALS.outsideBand);
  });

  it("names a referral checkout failure in the server log while the buyer still reads the plain sentence", async () => {
    // The extra-referral route requires a plan member, and refuses with no_plan otherwise, so this fixture must
    // report a banded plan. The assertions at the end pin that: if the fixture stops reporting one, the request is
    // refused before the provider call and this test stops being about the catch.
    const membership = vi.fn(async () => ({ bandedPlan: "early_to_mid", activeSubscription: false }));
    const checkout = fakeBandedDeps({ membership, createReferralPage: vi.fn(async () => { throw new Error("provider down"); }) });
    const { app, deps } = appWith({ checkout });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await request(app).post("/api/chargebee/banded/referral-checkout").send(cartBody);
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Unable to start the secure checkout. Nothing has been charged." });
    const line = logged.mock.calls.find(([label]) => label === "[Chargebee] banded referral checkout error");
    expect(line?.[1]).toMatchObject({ code: BANDED_REFERRAL_CHECKOUT_FAILED, stage: "start", userId: 7, error: "Error", message: "provider down" });
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 7, action: "billing.banded_referral_checkout_failed", outcome: "failure" }));
    // The gate saw a plan member, which is what let the request reach the provider call at all.
    expect(membership).toHaveBeenCalled();
    expect(await membership.mock.results[0]?.value).toEqual({ bandedPlan: "early_to_mid", activeSubscription: false });
    logged.mockRestore();
  });
});

describe("banded offer while on sale", () => {
  it("lists every plan with its real founding places left and the member's own band", async () => {
    const checkout = fakeBandedDeps({ foundingPlacesLeft: vi.fn(async () => ({ early_to_mid: 12, mid_to_senior: 0, senior_to_executive: 100 })) });
    const { app } = appWith({ checkout, resolveIdentity: vi.fn(async () => identity) });
    vi.mocked(checkout.membership).mockResolvedValue({ bandedPlan: "early_to_mid", activeSubscription: true });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(200);
    expect(bandedOfferResponseSchema.parse(res.body)).toEqual({
      onSale: true,
      memberPlan: "early_to_mid",
      plans: [
        { planId: "early_to_mid", byApplication: false, foundingPlacesLeft: 12 },
        { planId: "mid_to_senior", byApplication: false, foundingPlacesLeft: 0 },
        { planId: "senior_to_executive", byApplication: true, foundingPlacesLeft: 100 },
      ],
    });
    expect(checkout.foundingPlacesLeft).toHaveBeenCalledWith("test", expect.any(Date));
  });

  // BANDED-offer-503-branch (23 Dec 2026): a 503 has to say which branch fired, or the alert cannot be read.
  it("names the missing wiring when this process has no banded checkout", async () => {
    vi.stubEnv("BANDED_SALES_ENABLED", "true");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, deps } = appWith({ checkout: undefined });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe(BANDED_OFFER_UNWIRED);
    expect(res.body.error).toMatch(/Nothing has been charged/);
    expect(logged.mock.calls.some(([message, fields]) => message === "[Chargebee] banded offer 503" && (fields as { code?: string })?.code === BANDED_OFFER_UNWIRED)).toBe(true);
    // RECORD-the-branch (2 Jan 2027): the branch is also in the activity record, not only in a console line.
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.banded_offer_refused", outcome: "failure", resourceType: "banded_offer", actorUserId: 7, metadata: expect.objectContaining({ code: BANDED_OFFER_UNWIRED, wired: false, runtime: false, actor: "known" }) }));
    logged.mockRestore();
    vi.unstubAllEnvs();
  });

  it("names the provider path when the offer read fails, and keeps the same words", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const checkout = fakeBandedDeps({ foundingPlacesLeft: vi.fn(async () => { throw new Error("provider down"); }) });
    const { app, deps } = appWith({ checkout });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe(BANDED_OFFER_UNAVAILABLE);
    expect(res.body.error).toMatch(/Nothing has been charged/);
    expect(logged.mock.calls.some(([message, fields]) => message === "[Chargebee] banded offer error" && (fields as { code?: string })?.code === BANDED_OFFER_UNAVAILABLE)).toBe(true);
    // RECORD-the-branch (2 Jan 2027): the catch-all names the error it caught, durably.
    expect(deps.recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.banded_offer_refused", outcome: "failure", resourceType: "banded_offer", actorUserId: 7, metadata: expect.objectContaining({ code: BANDED_OFFER_UNAVAILABLE, error: "Error", message: "provider down", actor: "known" }) }));
    logged.mockRestore();
  });

  it("says unresolved, not no user, when the offer 503 fires without an identity", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const checkout = fakeBandedDeps({ foundingPlacesLeft: vi.fn(async () => { throw new Error("provider down"); }) });
    const { app, deps } = appWith({ checkout, resolveIdentity: vi.fn(async () => undefined) });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(503);
    const last = (deps.recordActivity as unknown as { mock: { calls: [{ actorUserId?: number; metadata?: Record<string, unknown> }][] } }).mock.calls.at(-1)?.[0];
    expect(last?.metadata?.code).toBe(BANDED_OFFER_UNAVAILABLE);
    expect(last?.metadata?.actor).toBe("unresolved");
    expect(last?.actorUserId).toBeUndefined();
    vi.restoreAllMocks();
  });

  it("answers a signed-out visitor without a member plan", async () => {
    const { app } = appWith({ resolveIdentity: vi.fn(async () => undefined) });
    const res = await request(app).get("/api/chargebee/banded/offer");
    expect(res.status).toBe(200);
    expect(res.body.memberPlan).toBeNull();
  });
});

describe("demo checkout with the TEST keys missing (BANDED-demo-runtime-unwired, 24 Dec 2026)", () => {
  // The live 502: DEMO_TEST_BILLING_ENABLED on in production with CHARGEBEE_SITE/CHARGEBEE_API_KEY unset for the
  // reviewer demo seeker. resolveBillingRuntimeForAccount throws, so the route used to answer 502 through its catch-all.
  const demoIdentity = { account: { id: 128, email: "seeker@reviewer.skipwait.me", name: "Demo Seeker" } };
  const unwire = () => {
    vi.stubEnv("DEMO_TEST_BILLING_ENABLED", "true");
    vi.stubEnv("CHARGEBEE_SITE", "");
    vi.stubEnv("CHARGEBEE_API_KEY", "");
  };
  afterEach(() => vi.unstubAllEnvs());

  it("answers 503 banded_demo_runtime_unwired on the plan checkout, not a 502, and calls no provider", async () => {
    unwire();
    const checkout = fakeBandedDeps({ salesEnabled: () => false });
    const { app } = appWith({ checkout, resolveIdentity: vi.fn(async () => demoIdentity) });
    const res = await request(app).post("/api/chargebee/banded/plan-checkout").send(planBody);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe(BANDED_DEMO_RUNTIME_UNWIRED);
    expect(res.body.error).toMatch(/Nothing has been charged/);
    expect(checkout.createPlanPage).not.toHaveBeenCalled();
  });

  it("answers the same on the referral checkout", async () => {
    unwire();
    const checkout = fakeBandedDeps({ salesEnabled: () => false });
    const { app } = appWith({ checkout, resolveIdentity: vi.fn(async () => demoIdentity) });
    const res = await request(app).post("/api/chargebee/banded/referral-checkout").send(cartBody);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe(BANDED_DEMO_RUNTIME_UNWIRED);
    expect(res.body.error).toMatch(/Nothing has been charged/);
    expect(checkout.createReferralPage).not.toHaveBeenCalled();
  });
});

describe("slow offer read watch (BANDED-offer-slow-call, 24 Dec 2026)", () => {
  it("names the leg still pending and the legs that answered, 8s in", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const watch = slowOfferRead(8_000);
      let release: () => void = () => undefined;
      const pending = watch.track("membership", () => new Promise<void>(resolve => { release = resolve; }));
      await watch.track("identity", async () => undefined);
      vi.advanceTimersByTime(8_000);
      expect(logged).toHaveBeenCalledTimes(1);
      const [label, facts] = logged.mock.calls[0] as [string, { code: string; atMs: number; legs: string }];
      expect(label).toBe("[Chargebee] banded offer slow");
      expect(facts.code).toBe(BANDED_OFFER_SLOW);
      expect(facts.atMs).toBeGreaterThanOrEqual(8_000);
      expect(facts.legs).toMatch(/identity=\d+/);
      expect(facts.legs).toMatch(/membership=pending/);
      release();
      await pending;
      watch.done();
    } finally {
      vi.useRealTimers();
      logged.mockRestore();
    }
  });

  it("says nothing at all when the read answers in time", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const watch = slowOfferRead(8_000);
      await watch.track("identity", async () => undefined);
      await watch.track("founding_places", async () => ({ early_to_mid: 3 }));
      watch.done();
      vi.advanceTimersByTime(20_000);
      expect(logged).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      logged.mockRestore();
    }
  });
});
