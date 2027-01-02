/**
 * BANDED-checkout routes (D-367). While BANDED_SALES_ENABLED is off every
 * checkout route answers 409 not_on_sale first: before sign-in, a database read
 * or a provider call. The decision lives in server/bandedCheckout.ts.
 *
 * A plan checkout records a pending subscriptionCheckoutIntents row (the banded
 * ids are storable since 0123). Until BANDED-grants lands, a paid banded
 * subscription is parked for review as unsupported_plan, never credited. An
 * extra-referral checkout writes no legacy credit-pack intent, so the legacy
 * fulfilment can never add old credits for it; a paid one arrives unmatched and
 * alerts the owner until BANDED-grants credits it from the provider invoice.
 */
import type { Express, Request } from "express";
import { publicOutboundOrigin } from "./_core/authPostGuard";
import { PLAN_FAMILY, type PlanFamilyId } from "../shared/planFamily";
import { REFERRER_PURCHASE_REFUSED_CODE, REFERRER_PURCHASE_REFUSED_ERROR, isReferrerPurchaseRefused } from "../shared/referrerPurchases";
import { BANDED_REFUSALS, bandedOfferResponseSchema, bandedPlanCheckoutRequestSchema, bandedReferralCheckoutRequestSchema, type BandedOfferResponse, type BandedReferralCheckoutRequest } from "../shared/subscriptionManagement";
import { BANDED_NOT_ON_SALE, bandedRuntime, bandedSalesEnabled, startBandedPlanCheckout, startBandedReferralCheckout, type BandedCheckoutDeps, type BandedRefusal, type BandedRuntime } from "./bandedCheckout";
import { demoTestBillingEnabled, isDemoTestBillingAccount, resolveBillingRuntimeForAccount } from "./demoTestBilling";
import type { ChargebeeIdentity } from "./chargebeeRoutes";

export type Activity = { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> };

export type BandedSubscriptionIntentInput = { hostedPageId: string; checkoutIntentId: string; userId: number; role: "job_seeker"; plan: PlanFamilyId; itemPriceId: string; amount: number; currency: "INR" | "USD" };

export type BandedRouteDeps = {
  resolveIdentity: (req: Request) => Promise<ChargebeeIdentity | undefined>;
  recordActivity?: (input: Activity) => Promise<void>;
  /** Unset when the server has not wired banded checkout: a switched-on route then answers 503. */
  checkout?: BandedCheckoutDeps;
  createSubscriptionIntent?: (input: BandedSubscriptionIntentInput) => Promise<unknown>;
};

const notOnSaleBody = { error: BANDED_NOT_ON_SALE.error, code: BANDED_REFUSALS.notOnSale };
const notConfigured = { error: "Plan checkout is not available right now. Nothing has been charged." };
/**
 * BANDED-offer-503-branch (23 Dec 2026): the offer route answers 503 from two places and both used to return the
 * same body, so an alert could not say which one fired. Each branch now carries its own code and logs it, so the
 * alert mail and Sentry name the branch without anyone opening a container log. The words and the status are
 * unchanged: the client reads only the status.
 */
export const BANDED_OFFER_UNWIRED = "banded_offer_unwired";
export const BANDED_OFFER_UNAVAILABLE = "banded_offer_unavailable";

/**
 * BANDED-checkout-502-identity (24 Dec 2026): the plan checkout's catch-all answered every failure with the same
 * sentence and left nothing behind that named the cause, so one live 502 on 24 Dec could not be explained after the
 * fact. The buyer's words and the status are unchanged. The log line now carries the stage, a code, and the error's
 * name and message, the shape the offer route above already uses, so the next 502 names itself.
 */
export const BANDED_PLAN_CHECKOUT_START_FAILED = "banded_plan_checkout_start_failed";
export const BANDED_PLAN_CHECKOUT_INTENT_FAILED = "banded_plan_checkout_intent_failed";
/**
 * BANDED-referral-checkout-502-identity (24 Dec 2026): the extra-referral checkout had the identical blind catch as
 * the plan checkout, so its 502 also named nothing. One code, because this route has a single stage: the provider
 * page. The buyer's words and the status are unchanged.
 */
export const BANDED_REFERRAL_CHECKOUT_FAILED = "banded_referral_checkout_failed";
/**
 * BANDED-demo-runtime-unwired (24 Dec 2026): both checkout routes resolve the reviewer demo account's TEST
 * runtime without a guard, so a demo switch left on with the TEST keys missing threw and the catch-all
 * answered 502 - a checkout failing for a configuration reason, with nothing naming it. It is a named refusal
 * now, 503 with nothing charged. There is deliberately no fallback to the live runtime: a demo account must
 * never be handed a page it could really pay on.
 */
export const BANDED_DEMO_RUNTIME_UNWIRED = "banded_demo_runtime_unwired";

/**
 * BANDED-offer-slow-call (24 Dec 2026): one live offer read hung past the client's own 10s bound and nothing in
 * the log said which call stalled, so the diagnosis had to be rebuilt from the edge. This watch logs one line
 * per slow read, 8s in and before the client gives up: each leg's own duration, or "pending" for a leg that has
 * not answered. It carries no payload, no identity and no request data, and the timer is cleared the moment the
 * read answers, so the route's behaviour and its latency are unchanged.
 */
export const BANDED_OFFER_SLOW = "banded_offer_slow";
export const BANDED_OFFER_SLOW_AFTER_MS = 8_000;

export function slowOfferRead(thresholdMs: number = BANDED_OFFER_SLOW_AFTER_MS) {
  const startedAt = Date.now();
  const legs: { leg: string; ms?: number }[] = [];
  const timer = setTimeout(() => {
    console.error("[Chargebee] banded offer slow", { code: BANDED_OFFER_SLOW, atMs: Date.now() - startedAt, legs: legs.map(leg => `${leg.leg}=${leg.ms ?? "pending"}`).join(" ") });
  }, thresholdMs);
  return {
    /** Times one leg of the read. The leg's name is the only thing logged about it. */
    track<T>(leg: string, work: () => Promise<T>): Promise<T> {
      const entry: { leg: string; ms?: number } = { leg };
      legs.push(entry);
      const legStartedAt = Date.now();
      return work().finally(() => { entry.ms = Date.now() - legStartedAt; });
    },
    done: () => clearTimeout(timer),
  };
}

/**
 * The demo account's TEST runtime, or a refusal when the switch is on and the TEST keys are not.
 * A missing TEST runtime is a configuration state the buyer is told about, not a server fault.
 */
function demoRuntimeFor(identity: ChargebeeIdentity, demo: boolean, route: "plan" | "referral"): { runtime: ReturnType<typeof resolveBillingRuntimeForAccount> | undefined; unwired: boolean } {
  if (!demo) return { runtime: undefined, unwired: false };
  try {
    return { runtime: resolveBillingRuntimeForAccount(identity.account), unwired: false };
  } catch (error) {
    console.error("[Chargebee] banded demo runtime unwired", { code: BANDED_DEMO_RUNTIME_UNWIRED, route, ...failureFacts(error) });
    return { runtime: undefined, unwired: true };
  }
}

/** The server-side identity of a thrown failure. Logged, never sent to the buyer. */
function failureFacts(error: unknown): { error: string; message: string } {
  if (error instanceof Error) return { error: error.name || "Error", message: error.message };
  return { error: typeof error, message: String(error) };
}

function customerOf(identity: ChargebeeIdentity) {
  const [firstName, ...rest] = (identity.account.name ?? "").trim().split(/\s+/);
  return { email: identity.primaryEmail?.emailAddress ?? identity.account.email ?? undefined, firstName: firstName || undefined, lastName: rest.join(" ") || undefined };
}

/** The provider customer fields every banded checkout sends; shared with Skippy's money card. */
export { customerOf };

function refusalBody(refusal: BandedRefusal): { error: string; code?: string } {
  return refusal.code ? { code: refusal.code, error: refusal.error } : { error: refusal.error };
}

type Customer = Parameters<typeof startBandedReferralCheckout>[0]["customer"];
type ReturnUrls = Parameters<typeof startBandedReferralCheckout>[0]["urls"];

export type ReferralCheckoutStart =
  | { ok: true; started: Extract<Awaited<ReturnType<typeof startBandedReferralCheckout>>, { ok: true }> }
  | { ok: false; status: number; code?: string; error: string };

/**
 * The one shared extra-referral checkout path (D-137, SKIPPY-3): the
 * POST /api/chargebee/banded/referral-checkout route and Skippy's money card
 * both call this, so neither can drift from the other. Behaviour is unchanged
 * from the route's original body: a missing wiring answers 503, and every
 * refusal keeps its own status, code and plain words.
 */
export async function beginBandedReferralCheckout(input: {
  userId: number;
  request: BandedReferralCheckoutRequest;
  customer: Customer;
  urls: ReturnUrls;
  checkout: BandedCheckoutDeps | undefined;
  /** QA-demo-test-billing (D-393): the reviewer demo seeker on the TEST site. */
  demo?: boolean;
  runtime?: BandedRuntime;
}): Promise<ReferralCheckoutStart> {
  if (!input.checkout) return { ok: false, status: 503, error: notConfigured.error };
  const started = await startBandedReferralCheckout({ userId: input.userId, request: input.request, customer: input.customer, urls: input.urls, deps: input.checkout, demo: input.demo, runtime: input.runtime });
  return started.ok ? { ok: true, started } : { ok: false, status: started.status, code: started.code, error: started.error };
}

/** The offer read's answer: the parsed response body, or the 503 branch that fired. */
export type BandedOfferRead =
  | { ok: true; body: BandedOfferResponse }
  | { ok: false; status: 503; error: string; code: typeof BANDED_OFFER_UNWIRED | typeof BANDED_OFFER_UNAVAILABLE };

export type BandedOfferReadInput = {
  /** The caller's resolved identity, or none for a signed-out read. */
  identity: Pick<ChargebeeIdentity, "account"> | undefined;
  /** True only for the reviewer demo account while QA-demo-test-billing is on (D-393). */
  demo: boolean;
  /** The same sale gate the person route reads (`onSale()`). */
  onSale: boolean;
  /** The wired banded checkout deps, or undefined when this process has none. */
  checkout: BandedCheckoutDeps | undefined;
  /** The durable activity recorder (the person route passes its own `record`). */
  record: (input: Activity) => void;
  /** Optional slow-read tracker; the person route passes its own so the 8 s line keeps both legs. */
  slowRead?: ReturnType<typeof slowOfferRead>;
};

/**
 * AGENT-ACT-banded-offer (D-443 (2), D-4012): the one banded offer read both the person's
 * `GET /api/chargebee/banded/offer` and the agent's `GET /api/agent/v1/offer` (wired in
 * server/seekerAgentDeps.ts) call. It keeps the person route's exact sale gate, demo
 * handling, founding-places and membership reads, `bandedOfferResponseSchema` parse, console
 * log lines and activity records; a sale that is off and no demo answers `{ onSale: false }`
 * before any provider read, and the two 503 branches keep their codes and words.
 */
export async function readBandedOffer(input: BandedOfferReadInput): Promise<BandedOfferRead> {
  const slowRead = input.slowRead ?? slowOfferRead();
  if (!input.onSale && !input.demo) return { ok: true, body: bandedOfferResponseSchema.parse({ onSale: false }) };
  const identity = input.identity;
  const checkout = input.checkout;
  let runtime: BandedRuntime | null = null;
  try {
    runtime = input.demo ? resolveBillingRuntimeForAccount(identity?.account) : checkout ? bandedRuntime(checkout) : null;
  } catch {
    // The demo TEST-site runtime is unavailable (TEST keys not configured). The offer read must not fail
    // the page: fall back to the normal runtime so the demo seeker still gets a truthful offer.
    runtime = input.demo && checkout ? bandedRuntime(checkout) : null;
  }
  if (!checkout || !runtime) {
    slowRead.done();
    console.error("[Chargebee] banded offer 503", { code: BANDED_OFFER_UNWIRED, wired: Boolean(checkout), runtime: Boolean(runtime) });
    // RECORD-the-branch (owner, 2 Jan 2027): the branch that answered used to exist only in a console line the
    // observability dataset does not keep, so neither the alert mail nor the log could say which of the route's two
    // 503s fired. The activity record is the durable copy: it names the code and, for this branch, whether the
    // wiring or the config was missing - two different fixes that looked identical from outside.
    input.record({ actorUserId: identity?.account.id, action: "billing.banded_offer_refused", outcome: "failure", resourceType: "banded_offer", metadata: { code: BANDED_OFFER_UNWIRED, wired: Boolean(checkout), runtime: Boolean(runtime), actor: identity ? "known" : "unresolved" } });
    return { ok: false, status: 503, code: BANDED_OFFER_UNWIRED, error: notConfigured.error };
  }
  try {
    const now = (checkout.now ?? (() => new Date()))();
    const [left, membership] = await Promise.all([
      slowRead.track("founding_places", () => checkout.foundingPlacesLeft(runtime.environment, now)),
      identity ? slowRead.track("membership", () => checkout.membership(identity.account.id)) : Promise.resolve(null),
    ]);
    return { ok: true, body: bandedOfferResponseSchema.parse({
      onSale: true,
      memberPlan: membership?.bandedPlan ?? null,
      plans: PLAN_FAMILY.map(plan => ({ planId: plan.id, byApplication: plan.byApplication === true, foundingPlacesLeft: Math.max(0, left[plan.id] ?? 0) })),
    }) };
  } catch (error) {
    console.error("[Chargebee] banded offer error", { code: BANDED_OFFER_UNAVAILABLE }, error);
    // RECORD-the-branch (owner, 2 Jan 2027): same reason as the unwired branch above - the code and the error's
    // name go into the activity record, so a 503 can be named after the fact without a caller's response body.
    input.record({ actorUserId: identity?.account.id, action: "billing.banded_offer_refused", outcome: "failure", resourceType: "banded_offer", metadata: { code: BANDED_OFFER_UNAVAILABLE, error: error instanceof Error ? error.name : "unknown", message: (error instanceof Error ? error.message : String(error)).replace(/[\r\n\t]+/g, " ").slice(0, 200), actor: identity ? "known" : "unresolved" } });
    return { ok: false, status: 503, code: BANDED_OFFER_UNAVAILABLE, error: notConfigured.error };
  } finally {
    slowRead.done();
  }
}

export function registerBandedCheckoutRoutes(app: Express, deps: BandedRouteDeps) {
  const record = (input: Activity) => { void deps.recordActivity?.(input).catch(() => undefined); };
  const onSale = () => (deps.checkout?.salesEnabled ?? bandedSalesEnabled)();
  // QA-demo-test-billing (D-393): only while the switch is on is identity read
  // before the sale gate, so the default path still answers 409 before any read.
  const demoIdentity = async (req: Request) => {
    if (!demoTestBillingEnabled()) return undefined;
    return deps.resolveIdentity(req).catch(() => undefined);
  };
  const urlsFor = (req: Request) => {
    const origin = publicOutboundOrigin(req);
    return { redirectUrl: `${origin}/plans?payment=pending`, cancelUrl: `${origin}/plans?payment=cancelled` };
  };
  const refused = (actorUserId: number, kind: "plan" | "referral", refusal: BandedRefusal) =>
    record({ actorUserId, action: "billing.banded_checkout_refused", outcome: "denied", resourceType: "banded_checkout", metadata: { kind, reason: refusal.code ?? `http_${refusal.status}` } });

  app.get("/api/chargebee/banded/offer", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const slowRead = slowOfferRead();
    // QA-demo-test-billing (D-393): the demo seeker sees the offer as on sale
    // even while BANDED_SALES_ENABLED is off for everyone else.
    const probe = await slowRead.track("demo_probe", () => demoIdentity(req));
    const demo = probe ? isDemoTestBillingAccount(probe.account) : false;
    const onSaleNow = onSale();
    // A sale that is off and no demo answers { onSale: false } before any identity read.
    const identity = onSaleNow || demo ? probe ?? await slowRead.track("identity", () => deps.resolveIdentity(req).catch(() => undefined)) : probe;
    // AGENT-ACT-banded-offer (D-443 (2), D-4012): the same shared read the agent's
    // GET /api/agent/v1/offer calls, so both routes answer one body for the same offer deps.
    const outcome = await readBandedOffer({ identity, demo, onSale: onSaleNow, checkout: deps.checkout, record, slowRead });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    return res.json(outcome.body);
  });

  app.post("/api/chargebee/banded/plan-checkout", async (req, res) => {
    // Which half threw is what names the 502: the provider page, or the intent write after it.
    let stage: "start" | "intent" = "start";
    let actorUserId: number | undefined;
    try {
      const probe = await demoIdentity(req);
      const demo = probe ? isDemoTestBillingAccount(probe.account) : false;
      if (!onSale() && !demo) return res.status(409).json(notOnSaleBody);
      const identity = probe ?? await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before choosing a plan" });
      const userId = identity.account.id;
      actorUserId = userId;
      if (isReferrerPurchaseRefused(req.body?.role)) {
        record({ actorUserId: userId, action: "billing.banded_checkout_refused", outcome: "denied", resourceType: "banded_checkout", metadata: { kind: "plan", reason: REFERRER_PURCHASE_REFUSED_CODE } });
        return res.status(403).json({ error: REFERRER_PURCHASE_REFUSED_ERROR, code: REFERRER_PURCHASE_REFUSED_CODE });
      }
      const parsed = bandedPlanCheckoutRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Choose a plan on a supported billing route. Nothing has been charged." });
      if (!deps.checkout || !deps.createSubscriptionIntent) return res.status(503).json(notConfigured);
      const demoRuntime = demoRuntimeFor(identity, demo, "plan");
      if (demoRuntime.unwired) return res.status(503).json({ ...notConfigured, code: BANDED_DEMO_RUNTIME_UNWIRED });
      const runtime = demoRuntime.runtime;
      const started = await startBandedPlanCheckout({ userId, request: parsed.data, customer: customerOf(identity), urls: urlsFor(req), deps: deps.checkout, demo, runtime });
      if (!started.ok) {
        refused(userId, "plan", started);
        return res.status(started.status).json(refusalBody(started));
      }
      // Everything past this line is the intent write, so a throw here is named differently from a provider failure.
      stage = "intent";
      // Written after the page exists, as for every plan checkout; if this write fails the
      // reservation simply expires, and a retry with the same key reopens the same page.
      await deps.createSubscriptionIntent({ hostedPageId: started.checkout.hostedPageId, checkoutIntentId: started.checkoutIntentId, userId, role: "job_seeker", plan: started.price.plan, itemPriceId: started.price.itemPriceId, amount: started.price.amount, currency: started.price.currency });
      record({ actorUserId: userId, action: "billing.banded_checkout_started", outcome: "success", resourceType: "subscription_intent", resourceId: started.checkout.hostedPageId, metadata: { kind: "plan", plan: started.price.plan, amount: started.price.amount, currency: started.price.currency, site: started.site, demoTest: demo } });
      return res.json({ checkoutUrl: started.checkout.checkoutUrl, hostedPageId: started.checkout.hostedPageId });
    } catch (error) {
      const code = stage === "intent" ? BANDED_PLAN_CHECKOUT_INTENT_FAILED : BANDED_PLAN_CHECKOUT_START_FAILED;
      console.error("[Chargebee] banded plan checkout error", { code, stage, userId: actorUserId, ...failureFacts(error) }, error);
      record({ actorUserId, action: "billing.banded_checkout_failed", outcome: "failure", resourceType: "banded_checkout", metadata: { kind: "plan", stage, code } });
      return res.status(502).json({ error: "Unable to start the secure plan checkout. Nothing has been charged." });
    }
  });

  app.post("/api/chargebee/banded/referral-checkout", async (req, res) => {
    let actorUserId: number | undefined;
    try {
      const probe = await demoIdentity(req);
      const demo = probe ? isDemoTestBillingAccount(probe.account) : false;
      if (!onSale() && !demo) return res.status(409).json(notOnSaleBody);
      const identity = probe ?? await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before buying referral requests" });
      const userId = identity.account.id;
      actorUserId = userId;
      if (isReferrerPurchaseRefused(req.body?.role)) {
        record({ actorUserId: userId, action: "billing.banded_checkout_refused", outcome: "denied", resourceType: "banded_checkout", metadata: { kind: "referral", reason: REFERRER_PURCHASE_REFUSED_CODE } });
        return res.status(403).json({ error: REFERRER_PURCHASE_REFUSED_ERROR, code: REFERRER_PURCHASE_REFUSED_CODE });
      }
      const parsed = bandedReferralCheckoutRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Choose referral levels and whole quantities on a supported billing route. Nothing has been charged." });
      const demoRuntime = demoRuntimeFor(identity, demo, "referral");
      if (demoRuntime.unwired) return res.status(503).json({ error: "Secure checkout is not available right now. Nothing has been charged.", code: BANDED_DEMO_RUNTIME_UNWIRED });
      const runtime = demoRuntime.runtime;
      const started = await beginBandedReferralCheckout({ userId, request: parsed.data, customer: customerOf(identity), urls: urlsFor(req), checkout: deps.checkout, demo, runtime });
      if (!started.ok) {
        refused(userId, "referral", started);
        return res.status(started.status).json(refusalBody(started));
      }
      record({ actorUserId: userId, action: "billing.banded_checkout_started", outcome: "success", resourceType: "banded_referral_checkout", resourceId: started.started.checkout.hostedPageId, metadata: { kind: "referral", quantity: started.started.quote.quantity, subtotal: started.started.quote.subtotal, discount: started.started.quote.discount, total: started.started.quote.total, currency: started.started.quote.currency, levels: started.started.quote.lines.map(line => `${line.level}:${line.quantity}`).join(","), site: started.started.site, checkoutIntentId: started.started.checkoutIntentId, demoTest: demo } });
      return res.json({ checkoutUrl: started.started.checkout.checkoutUrl, hostedPageId: started.started.checkout.hostedPageId });
    } catch (error) {
      console.error("[Chargebee] banded referral checkout error", { code: BANDED_REFERRAL_CHECKOUT_FAILED, stage: "start", userId: actorUserId, ...failureFacts(error) }, error);
      record({ actorUserId, action: "billing.banded_referral_checkout_failed", outcome: "failure", resourceType: "banded_checkout", metadata: { kind: "referral", stage: "start", code: BANDED_REFERRAL_CHECKOUT_FAILED } });
      return res.status(502).json({ error: "Unable to start the secure checkout. Nothing has been charged." });
    }
  });
}
