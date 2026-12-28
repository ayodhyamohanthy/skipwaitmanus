import type { Express, Request, Response } from "express";
import { publicOutboundOrigin } from "./_core/authPostGuard";
import { basicAuthMatches, CHARGEBEE_TOKEN_PACKS, createChargebeeCheckout, isTokenPackId, isTokenQuantity, parseGiftEvent, parsePaidPaymentEvent, parsePaymentSourceEvent, parseRefundEvent, parseSubscriptionEvent, retrieveChargebeeHostedPage, scheduleChargebeeSubscriptionCancellation, tokenPackFromAmount } from "./chargebee";
import type { TokenRole, VerifiedChargebeeHostedPage } from "./chargebee";
import { resolveBillingEnvironment, resolveChargebeeRuntime, resolveChargebeeRuntimeForEnvironment, resolveChargebeeWebhookSecret } from "./chargebeeEnvironment";
import { retrieveCheckoutSubscription, subscriptionEventFromCheckoutPage, type RetrievedCheckoutSubscription } from "./chargebeeSubscriptionApi";
import { freeCreditsRequireCardValidation } from "./billingSettings";
import { giftClaimRequestSchema } from "../shared/giftSubscriptions";
import { PLAN_RETIRED_CODE, kitPlanCheckoutRequestSchema, packCheckoutRequestSchema } from "../shared/subscriptionManagement";
import { isRetiredPlanId, isRetiredPlanItemPrice, resolvePlanItemPrice, type BillablePlanId, type BillingPeriod, type RetiredPlanId } from "../shared/billingCatalog";
import { LEGACY_PACK_SALES_PAUSED, SINGLE_CREDIT_RETIRED_CODE, SINGLE_CREDIT_RETIRED_ERROR, singleCreditRetired } from "../shared/planCatalog";
import { anyPackAvailableForCurrency, refusalBody, startKitPackCheckout, startKitPlanCheckout, type KitCheckoutDeps } from "./kitCheckout";
import { REFERRER_PURCHASE_REFUSED_CODE, REFERRER_PURCHASE_REFUSED_ERROR, isReferrerPurchaseRefused } from "../shared/referrerPurchases";
import type { RetiredPlanAlertInput } from "./errorAlerting";
import { isWebhookProbe, recordWebhookProbeRefused, recordWebhookUnauthorized, WEBHOOK_PROBE_HEADER } from "./webhookAuthAlarm";
import { registerBandedCheckoutRoutes, type BandedRouteDeps } from "./bandedCheckoutRoutes";
import type { GroupPaymentWebhookInput, GroupPaymentWebhookOutcome } from "./groupPlanPayments";
import { defaultDemoTestWebhookDeps, registerDemoTestBillingWebhookRoute } from "./demoTestBillingWebhook";
import { recoverCallerPendingCheckout, type PendingRecoveryOutcome } from "./pendingRecovery";

export type ChargebeeIdentity = { account: { id: number; email?: string | null; name?: string | null }; primaryEmail?: { emailAddress?: string | null } | null };

type SubscriptionCheckoutIntentRow = { hostedPageId: string; checkoutIntentId: string; userId: number; role: "job_seeker" | "referrer"; plan: string; itemPriceId: string; currency: string; status: string; failureReason?: string | null; site?: "test" | "live" | null };

type Deps = {
  resolveIdentity: (req: Request) => Promise<ChargebeeIdentity | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;
  createCheckout?: typeof createChargebeeCheckout;
  createPaymentIntent: (input: { hostedPageId: string; checkoutIntentId: string; userId: number; role: TokenRole; tokenCount: number; amount: number; currency: string; billingSite: "test" | "live" }) => Promise<unknown>;
  fulfillPayment: (input: { eventId: string; hostedPageId?: string; invoiceId?: string; passThruContent?: string; amount: number; currency: string; site?: "test" | "live" }) => Promise<unknown>;
  createSubscriptionIntent?: (input: { hostedPageId: string; checkoutIntentId: string; userId: number; role: TokenRole; plan: BillablePlanId; itemPriceId: string; amount: number; currency: "INR" | "USD"; billingPeriod?: BillingPeriod; kind?: "new" | "change"; site: "test" | "live" }) => Promise<unknown>;
  /** Kit checkout (a 30/90-day pass, Keep warm yearly, a credit pack): availability and provider calls. */
  kitCheckout?: KitCheckoutDeps;
  /** `site` lets the demo TEST webhook apply a TEST-site event through the same handler (D-393). */
  applySubscriptionEvent?: (input: NonNullable<ReturnType<typeof parseSubscriptionEvent>> & { site?: "test" | "live" }) => Promise<unknown>;
  recordSubscriptionPaymentEvidence?: (input: { eventId: string; subscriptionId: string; occurredAt?: Date }) => Promise<unknown>;
  getUserSubscription?: (userId: number, role: TokenRole) => Promise<{ subscriptionId: string; status: string; currentTermEnd?: Date } | undefined>;
  markSubscriptionNonRenewing?: (userId: number, role: TokenRole, subscriptionId: string, currentTermEnd?: Date) => Promise<unknown>;
  cancelSubscription?: typeof scheduleChargebeeSubscriptionCancellation;
  resolveHostedPage?: (input: { invoiceId?: string; amount: number; currency: string; site: string; apiKey: string }) => Promise<{ hostedPageId: string; invoiceId?: string; passThruContent?: string; amount?: number; currency?: string; pageState: string; invoiceStatus?: string; paymentStatus?: string; paid: boolean } | undefined>;
  getPaymentRecovery?: (userId: number, role: TokenRole, hostedPageId: string) => Promise<{ id: number; status: "pending" | "credited" | "requires_review" | "rejected" | "refunded"; hostedPageId: string | null; checkoutIntentId: string | null; tokenCount: number; amount: number; currency: string; reconciliationReason: string | null } | undefined>;
  getSubscriptionCheckoutIntent?: (hostedPageId: string) => Promise<SubscriptionCheckoutIntentRow | undefined>;
  markSubscriptionCheckoutIntentCancelled?: (hostedPageId: string, failureReason: string) => Promise<void>;
  markSubscriptionCheckoutIntentReview?: (hostedPageId: string, reviewReason: string) => Promise<void>;
  retrieveCheckout?: (hostedPageId: string) => Promise<RetrievedCheckoutSubscription | null>;
  markPaymentForReview?: (paymentId: number, reason: "provider_page_mismatch" | "provider_page_incomplete" | "reconciliation_rejected", evidence?: { invoiceId?: string; paidAmount?: number; paidCurrency?: string }) => Promise<unknown>;
  retrieveHostedPage?: typeof retrieveChargebeeHostedPage;
  getCreditSummary?: (userId: number, role: TokenRole) => Promise<unknown>;
  /** PENDING-recovery: injected in tests; the route defaults to the real module. */
  recoverPendingCheckout?: (input: { userId: number; role: TokenRole }) => Promise<PendingRecoveryOutcome>;
  alertPaymentReview?: (input: { paymentId: number; reason: string; expectedAmount: number; expectedCurrency: string; paidAmount: number; paidCurrency: string }) => Promise<unknown>;
  applyPaymentRefund?: (input: { eventId: string; invoiceId?: string; refundAmount?: number; currency?: string; site?: "test" | "live" }) => Promise<{ status: string; paymentId?: number; reason?: string }>;
  alertPaymentRefund?: (input: { eventId: string; invoiceId?: string; paymentId?: number; reason: string; refundAmount?: number; currency?: string }) => Promise<unknown>;
  alertUnmatchedPayment?: (input: { eventId: string; invoiceId?: string; hostedPageId?: string; reason: string; paidAmount: number; paidCurrency: string }) => Promise<unknown>;
  /**
   * PAY-invoice-queued (owner, 22 Dec 2026): a paid invoice we cannot tie to anything becomes a durable queue entry,
   * not only an activity line. Invoice #1 was parked as billing.payment_unmatched at 23:21:05Z and the plan was
   * granted at 00:00:22Z, and because the park was only a log line nothing could ever go back and resolve it.
   */
  enqueueBillingReview?: (input: { eventId: string; eventType?: string; subscriptionId?: string; reason: "unapplied_event" | "unknown_subscription"; detail?: string }) => Promise<unknown>;
  /** PAY-invoice-reconcile: re-answer parked rows once a subscription lands, so a park that predates it is not stranded. */
  reconcileBillingReview?: () => Promise<unknown>;
  /** Durable receipt for a provider gift event (D-067: receipts only; a claimed gift is parked as plan_retired). */
  recordGiftEvent?: (input: { eventId: string; eventType: string; giftId: string; status: string; receiverEmail?: string; receiverCustomerId?: string; subscriptionId?: string; buyerUserId?: number }) => Promise<{ giftId: string; fulfillmentStatus: string; parked: boolean }>;
  listBuyerGifts?: (buyerUserId: number) => Promise<Array<{ giftId: string; plan: RetiredPlanId | null; currency: string | null; amount: number | null; receiverEmail: string | null; providerStatus: string | null; fulfillmentStatus: string; subscriptionId: string | null; creditedAt: Date | null; createdAt: Date }>>;
  listClaimableGifts?: (userId: number) => Promise<Array<{ giftId: string; plan: RetiredPlanId | null; currency: string | null; amount: number | null; subscriptionId: string | null; receiverEmail: string | null; createdAt: Date }>>;
  /** Never credits (D-067): "retired" for a gift not credited (`parked` when this call parked it), "duplicate" for one credited before D-067. */
  claimGift?: (userId: number, giftId: string) => Promise<{ status: "retired"; giftId: string; parked: boolean } | { status: "duplicate" }>;
  /** D-067: anything Chargebee sends for the retired Pro/Max plans, or a claim of such a gift (a human cancels and refunds it), or an item price skipwait.me cannot place (unsupported_plan: reviewed, worded neutrally). */
  alertRetiredPlanEvent?: (input: RetiredPlanAlertInput) => Promise<unknown>;
  /** D-079: apply a provider payment-source event (card validation for free credits). */
  applyCardValidationEvent?: (input: NonNullable<ReturnType<typeof parsePaymentSourceEvent>>) => Promise<{ status: string; userId?: number; granted?: boolean; reason?: string }>;
  /** D-079: every validation failure (unmatched customer, declined or invalid source) reaches the owner at once. */
  alertCardValidationEvent?: (input: { eventId: string; eventType: string; customerId: string; paymentSourceId: string; reason: string }) => Promise<unknown>;
  /** D-079: the provider-hosted page where the seeker validates a card (no charge; provider voids its check). */
  createCardValidationPage?: (input: { userId: number; email?: string | null; name?: string | null; origin: string }) => Promise<{ url: string }>;
  /** D-079: a failure to create that page reaches the owner at once (validation is broken until fixed). */
  alertCardValidationPageError?: (error: unknown) => Promise<unknown>;
  /** BANDED-checkout (D-367): banded plan and extra-referral checkout, behind BANDED_SALES_ENABLED (off). */
  banded?: Omit<BandedRouteDeps, "resolveIdentity" | "recordActivity">;
  /** GROUP-payments (§6.5, D-413): durable group payment dispatch; owned=false leaves legacy obligations unchanged. */
  settleGroupPayment?: (input: GroupPaymentWebhookInput) => Promise<GroupPaymentWebhookOutcome>;
};

/** What a recipient reads when a gift (always a retired Pro/Max gift) is claimed. */
const GIFT_RETIRED_MESSAGE = "This gift was for a plan skipwait.me no longer offers, so it cannot be added to your account. We have told our team so the person who sent it can be refunded.";

type ReviewResult = { status: "requires_review"; reason: string; paymentId: number; expectedAmount: number; expectedCurrency: string; paidAmount: number; paidCurrency: string };

/** What a hosted page says was paid, kept with a payment that recovery holds (only the fields it actually carries). */
function paidEvidence(page: VerifiedChargebeeHostedPage): { invoiceId?: string; paidAmount?: number; paidCurrency?: string } {
  return { invoiceId: page.invoiceId, paidAmount: Number.isInteger(page.amount) ? page.amount : undefined, paidCurrency: page.currency || undefined };
}
function isReviewResult(value: unknown): value is ReviewResult {
  return typeof value === "object" && value !== null && (value as { status?: unknown }).status === "requires_review" && typeof (value as { paymentId?: unknown }).paymentId === "number";
}

function roleFromBody(value: unknown): TokenRole {
  return value === "referrer" ? "referrer" : "job_seeker";
}

function isChargebeeNotConfigured(error: unknown): boolean {
  return error instanceof Error && /Chargebee API key(?:\/site)? is not configured/.test(error.message);
}

export function registerChargebeeRoutes(app: Express, deps: Deps) {
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void deps.recordActivity?.(input).catch(() => undefined); };
  // Always registered, so a switched-off route answers 409 not_on_sale rather than falling through.
  registerBandedCheckoutRoutes(app, { ...deps.banded, resolveIdentity: deps.resolveIdentity, recordActivity: deps.recordActivity });
  // QA-demo-test-billing-parts (D-393): the TEST-site webhook exists only while the demo switch is on.
  // It reuses the same parsers and applies TEST grants through the handlers this server already wired.
  registerDemoTestBillingWebhookRoute(app, {
    ...defaultDemoTestWebhookDeps,
    applySubscription: async input => deps.applySubscriptionEvent ? (await deps.applySubscriptionEvent(input)) as { status?: string; reason?: string } | undefined : { status: "ignored", reason: "subscription_unwired" },
    fulfillPayment: async input => (await deps.fulfillPayment(input)) as { status?: string; reason?: string } | undefined,
    applyRefund: async input => deps.applyPaymentRefund ? await deps.applyPaymentRefund(input) : { status: "unmatched", reason: "refund_unwired" },
    recordActivity: deps.recordActivity,
  });
  // D-055: referrers never pay (shared/referrerPurchases.ts, switched off, not deleted).
  // Answered before any availability probe, provider call or intent row.
  const refuseReferrerPurchase = (res: Response, actorUserId: number, action: "billing.credit_checkout_refused" | "billing.subscription_checkout_refused") => {
    record({ actorUserId, action, outcome: "denied", resourceType: action === "billing.credit_checkout_refused" ? "payment_intent" : "subscription_intent", metadata: { reason: REFERRER_PURCHASE_REFUSED_CODE, role: "referrer" } });
    return res.status(403).json({ error: REFERRER_PURCHASE_REFUSED_ERROR, code: REFERRER_PURCHASE_REFUSED_CODE });
  };
  app.post("/api/chargebee/checkout", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before purchasing tokens" });
      // Covers both arms below: a kit credit pack and the /premium per-credit token checkout.
      if (isReferrerPurchaseRefused(req.body?.role)) return refuseReferrerPurchase(res, identity.account.id, "billing.credit_checkout_refused");
      const itemPriceId = req.body?.itemPriceId;
      // A kit credit pack names a pack, not a legacy token item price. Refuse
      // before anything else so a pack body never falls through to "unsupported".
      const kitPack = packCheckoutRequestSchema.safeParse(req.body);
      if (kitPack.success) {
        const origin = publicOutboundOrigin(req);
        const started = await startKitPackCheckout({
          req,
          request: kitPack.data,
          customer: { email: identity.primaryEmail?.emailAddress ?? identity.account.email ?? undefined, firstName: identity.account.name?.split(" ")[0], lastName: identity.account.name?.split(" ").slice(1).join(" "), billingCountry: kitPack.data.billingCountry },
          urls: { redirectUrl: `${origin}/plans?role=${kitPack.data.role}&payment=pending`, cancelUrl: `${origin}/plans?role=${kitPack.data.role}&payment=cancelled` },
          deps: deps.kitCheckout,
        });
        if (!started.ok) return res.status(started.status).json(refusalBody(started));
        await deps.createPaymentIntent({ hostedPageId: started.checkout.hostedPageId, checkoutIntentId: started.checkoutIntentId, userId: identity.account.id, role: kitPack.data.role, tokenCount: started.price.credits, amount: started.price.amount, currency: started.price.currency, billingSite: started.billingSite });
        record({ actorUserId: identity.account.id, action: "billing.credit_checkout_started", outcome: "success", resourceType: "payment_intent", resourceId: started.checkout.hostedPageId, metadata: { role: kitPack.data.role, packId: kitPack.data.packId, tokenCount: started.price.credits, amount: started.price.amount, currency: started.price.currency, billingCountry: kitPack.data.billingCountry } });
        return res.json({ checkoutUrl: started.checkout.checkoutUrl, hostedPageId: started.checkout.hostedPageId });
      }
      if (!isTokenPackId(itemPriceId)) return res.status(400).json({ error: "Choose a supported token currency" });
      const billingCountry = req.body?.billingCountry;
      if (billingCountry !== "IN" && billingCountry !== "INTL") return res.status(400).json({ error: "Choose India or international billing" });
      const rawRole = req.body?.role;
      if (rawRole !== undefined && rawRole !== "job_seeker" && rawRole !== "referrer") return res.status(400).json({ error: "Choose a valid account role" });
      const role = roleFromBody(rawRole);
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, "quantity") && req.body.quantity === null) return res.status(400).json({ error: "Choose a whole number of tokens between 1 and 1,000" });
      const quantity = req.body?.quantity ?? 1;
      if (!isTokenQuantity(quantity)) return res.status(400).json({ error: "Choose a whole number of tokens between 1 and 1,000" });
      const pack = CHARGEBEE_TOKEN_PACKS[itemPriceId];
      if ((billingCountry === "IN" && pack.currency !== "INR") || (billingCountry === "INTL" && pack.currency !== "USD")) {
        return res.status(400).json({ error: "That currency is not available for the selected billing route" });
      }
      // D-036: the per-credit checkout retires in a currency once any pack is on
      // sale in it. Pending single-credit checkouts from before the switch still
      // recover and credit; only NEW checkouts are refused. While the Oct 25 2026
      // legacy-pricing pause holds it stays retired, answered before any provider
      // probe, so archived packs never re-open it (PR #666 review F1).
      const packSalesPaused = deps.kitCheckout?.packSalesPaused ?? LEGACY_PACK_SALES_PAUSED;
      if (packSalesPaused || singleCreditRetired({ currency: pack.currency, packSalesPaused, anyPackAvailable: await anyPackAvailableForCurrency(req, pack.currency, deps.kitCheckout) })) {
        return res.status(410).json({ error: SINGLE_CREDIT_RETIRED_ERROR, code: SINGLE_CREDIT_RETIRED_CODE });
      }
      const origin = publicOutboundOrigin(req);
      const runtime = deps.createCheckout ? undefined : resolveChargebeeRuntime(req.hostname);
      const checkout = await (deps.createCheckout ?? createChargebeeCheckout)({
        itemPriceId,
        quantity,
        email: identity.primaryEmail?.emailAddress ?? identity.account.email ?? undefined,
        firstName: identity.account.name?.split(" ")[0],
        lastName: identity.account.name?.split(" ").slice(1).join(" "),
        billingAddress: billingCountry === "IN" ? { country: "IN" } : undefined,
        ...(runtime ? { site: runtime.site, apiKey: runtime.apiKey } : {}),
        redirectUrl: `${origin}/premium?role=${role}&payment=pending`,
        cancelUrl: `${origin}/premium?role=${role}&payment=cancelled`,
      });
      await deps.createPaymentIntent({ hostedPageId: checkout.hostedPageId, checkoutIntentId: checkout.checkoutIntentId, userId: identity.account.id, role, tokenCount: pack.tokenCount * quantity, amount: pack.amount * quantity, currency: pack.currency, billingSite: runtime?.environment ?? resolveBillingEnvironment() });
      record({ actorUserId: identity.account.id, action: "billing.credit_checkout_started", outcome: "success", resourceType: "payment_intent", resourceId: checkout.hostedPageId, metadata: { role, tokenCount: pack.tokenCount * quantity, amount: pack.amount * quantity, currency: pack.currency, billingCountry } });
      return res.json({ checkoutUrl: checkout.checkoutUrl, hostedPageId: checkout.hostedPageId });
    } catch (error) {
      console.error("[Chargebee] checkout error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "Unable to start Chargebee checkout" });
    }
  });

  app.post("/api/chargebee/subscription-checkout", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in before choosing a plan" });
      if (isReferrerPurchaseRefused(req.body?.role)) return refuseReferrerPurchase(res, identity.account.id, "billing.subscription_checkout_refused");
      // A kit pass/Keep warm body names a plan term. The pre-kit monthly body
      // ({plan: "pro" | "max", ...}) is retired (D-067) and refused below.
      const kitPlan = kitPlanCheckoutRequestSchema.safeParse(req.body);
      if (kitPlan.success) {
        if (!deps.createSubscriptionIntent) return res.status(503).json({ error: "Subscription checkout is not configured" });
        const origin = publicOutboundOrigin(req);
        const started = await startKitPlanCheckout({
          req,
          request: kitPlan.data,
          customer: { email: identity.primaryEmail?.emailAddress ?? identity.account.email ?? undefined, firstName: identity.account.name?.split(" ")[0], lastName: identity.account.name?.split(" ").slice(1).join(" "), billingCountry: kitPlan.data.billingCountry },
          urls: { redirectUrl: `${origin}/plans?role=${kitPlan.data.role}&payment=pending`, cancelUrl: `${origin}/plans?role=${kitPlan.data.role}&payment=cancelled` },
          deps: deps.kitCheckout,
        });
        if (!started.ok) return res.status(started.status).json(refusalBody(started));
        await deps.createSubscriptionIntent({ hostedPageId: started.checkout.hostedPageId, checkoutIntentId: started.checkoutIntentId, userId: identity.account.id, role: kitPlan.data.role, plan: started.price.plan, itemPriceId: started.price.itemPriceId, amount: started.price.amount, currency: started.price.currency, billingPeriod: started.price.interval, kind: "new", site: resolveBillingEnvironment() });
        record({ actorUserId: identity.account.id, action: "billing.subscription_checkout_started", outcome: "success", resourceType: "subscription_intent", resourceId: started.checkout.hostedPageId, metadata: { role: kitPlan.data.role, plan: started.price.plan, interval: started.price.interval, amount: started.price.amount, currency: started.price.currency, billingCountry: kitPlan.data.billingCountry } });
        return res.json({ checkoutUrl: started.checkout.checkoutUrl, hostedPageId: started.checkout.hostedPageId });
      }
      // D-067: Pro and Max are removed completely. An old client's pre-kit body is
      // refused before any availability probe, provider call or intent row.
      if (isRetiredPlanId(req.body?.plan)) {
        record({ actorUserId: identity.account.id, action: "billing.subscription_checkout_refused", outcome: "denied", resourceType: "subscription_intent", metadata: { reason: PLAN_RETIRED_CODE, plan: req.body.plan } });
        return res.status(410).json({ error: "That plan is no longer sold. Nothing has been charged.", code: PLAN_RETIRED_CODE });
      }
      return res.status(400).json({ error: "Choose a plan and a term on a supported billing route. Nothing has been charged." });
    } catch (error) {
      console.error("[Chargebee] subscription checkout error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "Unable to start the secure plan checkout" });
    }
  });

  // D-067: gifts only ever sold Pro or Max, which are removed completely. The
  // route stays registered so an old client gets a plain answer, and it is off
  // whatever the environment says: no identity read, no provider call, no intent.
  app.post("/api/chargebee/gift-checkout", (_req, res) => res.status(503).json({ error: "Gifting is not available. Nothing has been charged." }));

  app.get("/api/chargebee/gifts/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your gifts" });
      const [sent, claimable] = await Promise.all([
        deps.listBuyerGifts ? deps.listBuyerGifts(identity.account.id) : [],
        deps.listClaimableGifts ? deps.listClaimableGifts(identity.account.id) : [],
      ]);
      return res.json({ sent, claimable });
    } catch {
      return res.status(500).json({ error: "We could not load your gifts right now" });
    }
  });

  app.post("/api/chargebee/gifts/claim", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to claim your gift" });
      const parsed = giftClaimRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "That gift reference is not valid" });
      if (!deps.claimGift) return res.status(503).json({ error: "Gift claiming is temporarily unavailable" });
      const result = await deps.claimGift(identity.account.id, parsed.data.giftId);
      // D-067: no gift is ever credited. The recipient is told plainly, and a human refunds the sender.
      // The admin is told once per gift: only the call that parked it alerts (a repeat claim, or a gift
      // the provider receipt already parked and alerted, gets the same answer without another email).
      if (result.status === "retired") {
        record({ actorUserId: identity.account.id, action: "billing.gift_claim_refused", outcome: "denied", resourceType: "gift", resourceId: parsed.data.giftId, metadata: { reason: PLAN_RETIRED_CODE, parked: result.parked } });
        return res.status(409).json({ error: GIFT_RETIRED_MESSAGE, code: PLAN_RETIRED_CODE });
      }
      return res.json({ status: result.status });
    } catch (error) {
      if (error instanceof Error && error.message === "We could not find this gift") return res.status(404).json({ error: "We could not find this gift" });
      if (error instanceof Error && error.message === "This gift was sent to a different email address") return res.status(403).json({ error: "This gift was sent to a different email address" });
      console.error("[Chargebee] gift claim error", error);
      return res.status(400).json({ error: error instanceof Error ? error.message : "We could not claim this gift right now" });
    }
  });

  app.post("/api/chargebee/subscription-cancel", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage your plan" });
      const role = roleFromBody(req.body?.role);
      const subscription = await deps.getUserSubscription?.(identity.account.id, role);
      if (!subscription) return res.status(404).json({ error: "No active subscription was found for this account" });
      if (subscription.status === "non_renewing") return res.json({ status: "non_renewing", currentTermEnd: subscription.currentTermEnd });
      const runtime = deps.cancelSubscription ? undefined : resolveChargebeeRuntime(req.hostname);
      const result = await (deps.cancelSubscription ?? scheduleChargebeeSubscriptionCancellation)({ subscriptionId: subscription.subscriptionId, ...(runtime ? { site: runtime.site, apiKey: runtime.apiKey } : {}) });
      await deps.markSubscriptionNonRenewing?.(identity.account.id, role, subscription.subscriptionId, result.currentTermEnd);
      record({ actorUserId: identity.account.id, action: "billing.subscription_cancellation_scheduled", outcome: "success", resourceType: "subscription", resourceId: subscription.subscriptionId, metadata: { role, status: result.status } });
      return res.json({ status: result.status, currentTermEnd: result.currentTermEnd });
    } catch (error) {
      console.error("[Chargebee] subscription cancellation error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "We could not schedule your cancellation. Please try again." });
    }
  });

  app.post("/api/chargebee/credit-recovery", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to confirm your referral credits" });
      const role = roleFromBody(req.body?.role);
      const hostedPageId = typeof req.body?.hostedPageId === "string" ? req.body.hostedPageId.trim() : "";
      if (!hostedPageId || hostedPageId.length > 255) return res.status(400).json({ error: "Your secure payment reference is unavailable. Your credits will still appear after provider verification." });
      if (!deps.getPaymentRecovery) return res.status(503).json({ error: "Payment confirmation is temporarily unavailable" });
      const payment = await deps.getPaymentRecovery(identity.account.id, role, hostedPageId);
      if (!payment) return res.status(404).json({ error: "We could not find this payment for your account" });
      const summary = async () => deps.getCreditSummary ? await deps.getCreditSummary(identity.account.id, role) : undefined;
      if (payment.status === "credited") return res.json({ status: "credited", tokenCount: payment.tokenCount, summary: await summary() });
      if (payment.status === "requires_review") return res.json({ status: "requires_review", summary: await summary() });

      const runtime = deps.retrieveHostedPage ? undefined : resolveChargebeeRuntime(req.hostname);
      const hostedPage = await (deps.retrieveHostedPage ?? retrieveChargebeeHostedPage)(hostedPageId, runtime ? { site: runtime.site, apiKey: runtime.apiKey } : undefined);
      if (!hostedPage) return res.json({ status: "pending", summary: await summary() });
      // Recovery is a convenience read, never an alternate trust path: only an
      // explicitly succeeded page with a paid source-of-truth invoice can credit.
      if (!hostedPage.paid) return res.json({ status: "pending", summary: await summary() });
      if (!hostedPage.passThruContent || !Number.isInteger(hostedPage.amount) || !hostedPage.currency) {
        await deps.markPaymentForReview?.(payment.id, "provider_page_incomplete", paidEvidence(hostedPage));
        return res.json({ status: "requires_review", summary: await summary() });
      }
      if (hostedPage.passThruContent !== payment.checkoutIntentId || hostedPage.amount !== payment.amount || hostedPage.currency !== payment.currency) {
        await deps.markPaymentForReview?.(payment.id, "provider_page_mismatch", paidEvidence(hostedPage));
        void deps.alertPaymentReview?.({ paymentId: payment.id, reason: "provider_page_mismatch", expectedAmount: payment.amount, expectedCurrency: payment.currency, paidAmount: hostedPage.amount as number, paidCurrency: hostedPage.currency as string }).catch(() => undefined);
        return res.json({ status: "requires_review", summary: await summary() });
      }
      const result = await deps.fulfillPayment({ eventId: `hosted_page:${hostedPage.hostedPageId}`, hostedPageId: hostedPage.hostedPageId, invoiceId: hostedPage.invoiceId, passThruContent: hostedPage.passThruContent, amount: hostedPage.amount, currency: hostedPage.currency });
      if ((result as { status?: string }).status === "credited" || (result as { status?: string }).status === "duplicate") return res.json({ status: "credited", tokenCount: payment.tokenCount, summary: await summary() });
      await deps.markPaymentForReview?.(payment.id, "reconciliation_rejected", paidEvidence(hostedPage));
      return res.json({ status: "requires_review", summary: await summary() });
    } catch (error) {
      console.error("[Chargebee] payment recovery error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "We are still securely confirming this payment. No action is needed from you." });
    }
  });

  // GO-LIVE-1b ruling 2: a paid pass always activates. When the webhook never
  // arrived, the seeker's return (and the hourly reconcile) recovers the pass
  // from the provider's own checkout page - ownership is proven before the
  // provider is ever called, the activation input is built from the provider
  // QA review (#359 finding 5): recovery re-reads the provider on every call, so a
  // caller gets five tries a minute, not an unbounded provider loop.
  const recoveryTries = new Map<string, number[]>();
  const recoveryThrottled = (userId: number, role: TokenRole): boolean => {
    const now = Date.now();
    const key = `${userId}:${role}`;
    const recent = (recoveryTries.get(key) ?? []).filter(t => now - t < 60_000);
    if (recoveryTries.size > 10_000) recoveryTries.clear();
    if (recent.length >= 5) { recoveryTries.set(key, recent); return true; }
    recent.push(now);
    recoveryTries.set(key, recent);
    return false;
  };

  // page and never the client, and the shared apply grants it exactly once
  // (event id hosted_page:<id>); a webhook for the same subscription afterwards
  // is an ordinary update, not a second grant.
  app.post("/api/chargebee/subscription-recovery", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to confirm your pass" });
      const role = roleFromBody(req.body?.role);
      if (recoveryThrottled(identity.account.id, role)) return res.status(429).json({ error: "Too many confirmation tries. Give it a minute and try again." });
      const hostedPageId = typeof req.body?.hostedPageId === "string" ? req.body.hostedPageId.trim() : "";
      if (!hostedPageId || hostedPageId.length > 255) return res.status(400).json({ error: "Your secure checkout reference is unavailable. Your pass will still activate after provider verification." });
      if (!deps.getSubscriptionCheckoutIntent || !deps.applySubscriptionEvent) return res.status(503).json({ error: "Pass confirmation is temporarily unavailable" });
      const intent = await deps.getSubscriptionCheckoutIntent(hostedPageId);
      if (!intent || intent.userId !== identity.account.id || intent.role !== role) return res.status(404).json({ error: "We could not find this checkout for your account" });
      const summary = async () => deps.getCreditSummary ? await deps.getCreditSummary(identity.account.id, role) : undefined;
      if (intent.status === "activated") return res.json({ status: "activated", summary: await summary() });
      if (intent.status === "cancelled") return res.json({ status: "cancelled", summary: await summary() });
      // Parked for human review (mismatch, refused or a non-access subscription status): say so,
      // never "cancelled", and never alert again - the park already alerted once.
      if (intent.failureReason) return res.json({ status: "requires_review", summary: await summary() });
      // QA review (#359 finding 4): no non-null assertion - the injected reader wins,
      // else the configured site is resolved and a missing one answers 503.
      let page: RetrievedCheckoutSubscription | null;
      if (deps.retrieveCheckout) {
        page = await deps.retrieveCheckout(hostedPageId);
      } else {
        // RECOVERY-site-from-intent (28 Dec 2026): ask the site that issued this page, not the process current pair.
        let runtime: ReturnType<typeof resolveChargebeeRuntimeForEnvironment>;
        try {
          runtime = resolveChargebeeRuntimeForEnvironment(intent.site ?? resolveBillingEnvironment());
        } catch {
          return res.status(503).json({ error: "Chargebee is not configured" });
        }
        page = await retrieveCheckoutSubscription(runtime, hostedPageId);
      }
      if (!page) return res.json({ status: "pending", summary: await summary() });
      if (page.state === "cancelled" || page.state === "expired") {
        await deps.markSubscriptionCheckoutIntentCancelled?.(hostedPageId, "checkout_expired");
        return res.json({ status: "cancelled", summary: await summary() });
      }
      if (page.state !== "succeeded") return res.json({ status: "pending", summary: await summary() });
      const event = subscriptionEventFromCheckoutPage(page);
      if (!event) return res.json({ status: "pending", summary: await summary() });
      // Recovery never grants a checkout that disagrees with its own intent: a
      // different intent id, term (item price) or currency is a human review,
      // and the owner hears about it.
      if (page.passThruContent !== intent.checkoutIntentId || (event.itemPriceId && event.itemPriceId !== intent.itemPriceId) || (event.currency && event.currency !== intent.currency)) {
        await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_mismatch");
        record({ action: "billing.subscription_recovery_mismatch", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: "provider_page_mismatch", itemPriceId: event.itemPriceId } });
        void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
        return res.json({ status: "requires_review", summary: await summary() });
      }
      // QA review (#359 finding 2): only a subscription whose status keeps access
      // (active / non_renewing) may be told "Your pass is active". A cancelled,
      // paused or future subscription at read time is human review, not a grant.
      if (event.status !== "active" && event.status !== "non_renewing") {
        await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_status");
        record({ action: "billing.subscription_recovery_refused", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: `subscription_status_${event.status}`, itemPriceId: event.itemPriceId } });
        void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
        return res.json({ status: "requires_review", summary: await summary() });
      }
      const result = (await deps.applySubscriptionEvent(event)) as { status?: string; reason?: string } | undefined;
      if (result?.status === "applied" || result?.status === "duplicate") return res.json({ status: "activated", summary: await summary() });
      await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_refused");
      record({ action: "billing.subscription_recovery_refused", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: result?.reason ?? result?.status ?? "unknown", itemPriceId: event.itemPriceId } });
      void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
      return res.json({ status: "requires_review", summary: await summary() });
    } catch (error) {
      console.error("[Chargebee] subscription recovery error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "We are still securely confirming your pass. No action is needed from you." });
    }
  });

  // PENDING-recovery (28 Dec 2026): the caller asks "is my newest checkout paid?" with nothing but their session.
  // The return page used to be the only thing that recovered a paid checkout and it needed a sessionStorage marker,
  // so a closed tab or a cleared browser left the money at the provider and the pass pending. This route needs no
  // page id: it looks at the caller's OWN open intents from the last day, newest first, and hands that one row to
  // the same per-intent reconcile body the hourly job uses. It never creates a checkout and never charges.
  app.post("/api/chargebee/pending-recovery", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to confirm your pass" });
      const role = roleFromBody(req.body?.role);
      if (recoveryThrottled(identity.account.id, role)) return res.status(429).json({ error: "Too many confirmation tries. Give it a minute and try again." });
      const recover = deps.recoverPendingCheckout ?? recoverCallerPendingCheckout;
      const outcome = await recover({ userId: identity.account.id, role });
      const summary = deps.getCreditSummary ? await deps.getCreditSummary(identity.account.id, role) : undefined;
      if (outcome.status === "activated") {
        record({ action: "billing.pending_recovery_activated", outcome: "success", resourceType: "chargebee_subscription", resourceId: outcome.hostedPageId, metadata: { site: outcome.site ?? null } });
      }
      return res.json({ ...outcome, summary });
    } catch (error) {
      console.error("[Chargebee] pending recovery error", error);
      if (isChargebeeNotConfigured(error)) return res.status(503).json({ error: "Chargebee is not configured" });
      return res.status(502).json({ error: "We are still securely confirming your pass. No action is needed from you." });
    }
  });

  // D-079: the provider-hosted page where a signed-in seeker validates a card.
  // No charge is made here; the provider's own card verification (which it
  // voids automatically) is the whole check.
  app.post("/api/chargebee/card-validation", async (req, res) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return res.status(401).json({ error: "Sign in to validate your card. Nothing has been charged." });
    // QA review (D-079): gated on the flag so a flag-off deploy is byte-for-byte today.
    if (!freeCreditsRequireCardValidation() || !deps.createCardValidationPage) return res.status(503).json({ error: "Card validation is not available. Nothing has been charged." });
    try {
      const page = await deps.createCardValidationPage({ userId: identity.account.id, email: identity.account.email ?? identity.primaryEmail?.emailAddress ?? null, name: identity.account.name ?? null, origin: publicOutboundOrigin(req) });
      return res.json(page);
    } catch (error) {
      console.error("[Chargebee] card-validation page failed", error);
      void Promise.resolve(deps.alertCardValidationPageError?.(error)).catch(() => undefined);
      return res.status(502).json({ error: "Card validation is unavailable right now. Nothing has been charged." });
    }
  });

  app.post("/api/chargebee/webhook", async (req, res) => {
    const secret = resolveChargebeeWebhookSecret(req.hostname);
    if (!secret || !basicAuthMatches(req.header("authorization"), secret)) {
      // D-212: a drifted secret refuses every refund and renewal; record it (no headers or body) and tell Sentry, throttled.
      // PAY-probe-signature: our own probe carries the exact probe header, so its refusal is recorded under the probe
      // action and never counted as a delivery a provider attempted. The refusal itself is unchanged.
      if (isWebhookProbe(req.header(WEBHOOK_PROBE_HEADER))) recordWebhookProbeRefused(deps.recordActivity);
      else recordWebhookUnauthorized(deps.recordActivity);
      return res.status(401).send("Unauthorized");
    }
    const subscription = parseSubscriptionEvent(req.body);
    const payment = parsePaidPaymentEvent(req.body);
    const refund = parseRefundEvent(req.body);
    const cardEvent = parsePaymentSourceEvent(req.body);
    const obligations: Record<string, unknown> = {};
    let handled = false;
    let groupOwned = false;

    // GROUP-payments (§6.5, D-413): an already-authenticated group event is owned only
    // through a durable stored component binding (invoice or hosted page id), never
    // through pass_thru_content. A recognized group event never falls through to legacy
    // buyer crediting; non-group events and independent obligations stay unchanged.
    if (deps.settleGroupPayment && (payment || refund)) {
      let runtime: ReturnType<typeof resolveChargebeeRuntime>;
      try {
        runtime = resolveChargebeeRuntime(req.hostname);
      } catch (error) {
        console.error("[Chargebee] group payment environment error", error);
        return res.status(500).json({ error: "Group payment synchronization retry required" });
      }
      const groupInput: GroupPaymentWebhookInput = {
        site: runtime.site,
        environment: runtime.environment,
        ...(payment ? {
          payment: {
            eventId: payment.eventId,
            eventType: typeof req.body?.event_type === "string" ? req.body.event_type : "payment_succeeded",
            invoiceId: payment.invoiceId,
            hostedPageId: payment.hostedPageId,
            customerId: payment.customerId,
            amount: payment.amount,
            currency: payment.currency,
            occurredAt: payment.occurredAt instanceof Date ? payment.occurredAt.toISOString() : undefined,
          },
        } : {}),
        ...(refund ? {
          refund: {
            eventId: refund.eventId,
            invoiceId: refund.invoiceId,
            refundAmount: refund.refundAmount,
            currency: refund.currency,
          },
        } : {}),
      };
      try {
        const groupOutcome = await deps.settleGroupPayment(groupInput);
        if (groupOutcome.owned) {
          handled = true;
          groupOwned = true;
          obligations.group = groupOutcome.result ?? { status: "requires_review", reason: "binding_conflict", eventRecorded: false };
          const groupResult = groupOutcome.result;
          if (groupResult?.status === "requires_review") {
            const groupEventId = payment?.eventId ?? refund?.eventId;
            console.error("[Chargebee] group payment needs review", { eventId: groupEventId, reason: groupResult.reason });
            record({
              action: "billing.group_payment_review", outcome: "failure", resourceType: "group_plan_payment",
              resourceId: (payment?.invoiceId ?? refund?.invoiceId ?? "unknown").slice(0, 120),
              metadata: { eventId: groupEventId, reason: groupResult.reason },
            });
          }
        }
      } catch (error) {
        console.error("[Chargebee] group payment settlement error", error);
        return res.status(500).json({ error: "Group payment synchronization retry required" });
      }
    }

    // One Chargebee delivery may carry both a subscription transition and a
    // paid invoice. Process each durable obligation independently. Never let
    // the first matching parser short-circuit the other.
    if (subscription && deps.applySubscriptionEvent) {
      handled = true;
      try {
        obligations.subscription = await deps.applySubscriptionEvent(subscription);
      } catch (error) {
        console.error("[Chargebee] subscription entitlement error", error);
        return res.status(500).json({ error: "Subscription synchronization retry required" });
      }
      // PAY-event-log (owner, 22 Dec 2026): a subscription changing state leaves a trace in the activity log, not only
      // in the current state. If a customer disputes a cancellation, the moment it changed is the evidence, and until
      // this row existed the only thing we held was what the wallet says now. One row per event, applied, parked or
      // dropped, carrying the provider's event id and the outcome so a support read can follow the thread.
      const eventOutcome = obligations.subscription as { status?: string; reason?: string } | undefined;
      record({
        action: "billing.subscription_event",
        outcome: eventOutcome?.status === "applied" ? "success" : "failure",
        resourceType: "chargebee_subscription",
        resourceId: subscription.subscriptionId,
        metadata: {
          eventId: subscription.eventId,
          eventType: subscription.eventType,
          status: eventOutcome?.status ?? "unknown",
          reason: eventOutcome?.reason ?? null,
        },
      });
      // D-067: an event that was recorded and granted nothing because of its plan reaches a human.
      // A retired Pro/Max item price, or a wallet/intent still stored as Pro/Max (plan_retired), is
      // cancelled and refunded in Chargebee. Any other price skipwait.me cannot place (unsupported_plan,
      // e.g. a renamed item price on a kit subscription) is reviewed under its own neutral label,
      // never called Pro/Max, so nobody refunds a paying kit customer on a wrong label.
      const applied = obligations.subscription as { status?: string; reason?: string } | undefined;
      // A subscription landing is exactly when a parked invoice can become answerable, so the reconciler runs here as
      // well as on its hourly sweep: a park that predates the subscription is never left for the next tick alone.
      if (applied?.status === "applied") void deps.reconcileBillingReview?.().catch(() => undefined);
      const retired = isRetiredPlanItemPrice(subscription.itemPriceId) || applied?.reason === PLAN_RETIRED_CODE;
      const unsupported = !retired && applied?.status === "ignored" && applied.reason === "unsupported_plan";
      // A redelivery of an event already recorded (duplicate) was alerted on its first delivery.
      // GO-LIVE-1b ruling 4: a kit pass Chargebee sells but no checkout intent
      // or wallet can match is never left unactivated silently - the owner is
      // alerted at once (provider ids only), whatever else went right.
      const unlinked = !retired && applied?.status === "ignored" && (applied.reason === "unknown_subscription" || applied.reason === "checkout_intent_mismatch") && resolvePlanItemPrice(subscription.itemPriceId) !== undefined;
      if (applied?.status !== "duplicate" && unlinked) {
        console.error("[Chargebee] unlinked kit subscription needs review", { eventId: subscription.eventId, subscriptionId: subscription.subscriptionId, reason: applied.reason });
        record({ action: "billing.unlinked_subscription", outcome: "failure", resourceType: "chargebee_subscription", resourceId: subscription.subscriptionId, metadata: { eventId: subscription.eventId, eventType: subscription.eventType, reason: applied.reason ?? "unknown", itemPriceId: subscription.itemPriceId } });
        void deps.alertRetiredPlanEvent?.({ eventId: subscription.eventId, eventType: subscription.eventType, reason: "unlinked_subscription", subscriptionId: subscription.subscriptionId, itemPriceId: subscription.itemPriceId }).catch(() => undefined);
      }
      if (applied?.status !== "duplicate" && (retired || unsupported)) {
        const reason = retired ? PLAN_RETIRED_CODE : "unsupported_plan";
        console.error(`[Chargebee] ${retired ? "retired" : "unrecognised"} plan event needs review`, { eventId: subscription.eventId, subscriptionId: subscription.subscriptionId, reason });
        record({ action: retired ? "billing.retired_plan_event" : "billing.unsupported_plan_event", outcome: "failure", resourceType: "chargebee_subscription", resourceId: subscription.subscriptionId, metadata: { eventId: subscription.eventId, eventType: subscription.eventType, reason, itemPriceId: subscription.itemPriceId } });
      }
    }

    // D-079: a provider card confirmation validates the wallet for free credits.
    // Unmatched customers and declined or invalid sources alert the owner at
    // once; a processing error asks Chargebee to retry.
    if (cardEvent && deps.applyCardValidationEvent && freeCreditsRequireCardValidation()) {
      handled = true;
      try {
        obligations.cardValidation = await deps.applyCardValidationEvent(cardEvent);
      } catch (error) {
        console.error("[Chargebee] card-validation event error", error);
        return res.status(500).json({ error: "Card validation synchronization retry required" });
      }
      const appliedCard = obligations.cardValidation as { status?: string; reason?: string } | undefined;
      if (appliedCard?.status === "unmatched" || appliedCard?.status === "invalid_source") {
        console.error("[Chargebee] card-validation event needs review", { eventId: cardEvent.eventId, customerId: cardEvent.customerId, reason: appliedCard.reason });
        record({ action: "billing.card_validation_event", outcome: "failure", resourceType: "chargebee_payment_source", resourceId: cardEvent.paymentSourceId, metadata: { eventId: cardEvent.eventId, eventType: cardEvent.eventType, reason: appliedCard.reason ?? appliedCard.status } });
        void deps.alertCardValidationEvent?.({ eventId: cardEvent.eventId, eventType: cardEvent.eventType, customerId: cardEvent.customerId, paymentSourceId: cardEvent.paymentSourceId, reason: appliedCard.reason ?? appliedCard.status ?? "unknown" }).catch(() => undefined);
      }
    }

    // D-155: a paid event tied to a subscription is provider-verified paid
    // evidence for that wallet, independent of token-pack fulfillment. The
    // parser already enforced a positive integer INR/USD amount and event id;
    // the subscription id it returns comes from the settled invoice, never
    // from a bare or conflicting subscription object. This arm runs for
    // every paid event with such an id, including plan invoices whose
    // amounts are not pack multiples.
    if (payment?.subscriptionIdentityConflict) {
      console.error("[Chargebee] paid event subscription identity conflict", { eventId: payment.eventId, invoiceId: payment.invoiceId });
      record({ action: "billing.paid_evidence_identity_conflict", outcome: "failure", resourceType: "chargebee_invoice", resourceId: payment.invoiceId, metadata: { eventId: payment.eventId } });
    }
    if (!groupOwned && payment?.subscriptionId && deps.recordSubscriptionPaymentEvidence) {
      handled = true;
      try {
        obligations.paidEvidence = await deps.recordSubscriptionPaymentEvidence({ eventId: payment.eventId, subscriptionId: payment.subscriptionId, occurredAt: payment.occurredAt });
      } catch (error) {
        console.error("[Chargebee] paid-evidence error", error);
        return res.status(500).json({ error: "Paid evidence synchronization retry required" });
      }
    }

    // Chargebee's v2 events carry neither the hosted page nor the pass-through
    // checkout intent, so a paid invoice has to resolve its purchase intent
    // server-to-server before anything can bind it. Resolve for EVERY paid
    // invoice, not only pack multiples: a plan invoice is never a pack
    // multiple, and that was exactly the case that never reached the resolver.
    let paidRuntime: ReturnType<typeof resolveChargebeeRuntime> | undefined;
    if (!groupOwned && payment && (!payment.hostedPageId || !payment.passThruContent) && deps.resolveHostedPage) {
      try {
        paidRuntime = resolveChargebeeRuntime(req.hostname);
      } catch (error) {
        // A missing or half-configured provider credential is a retryable failure, not a silent
        // 200: answer as the webhook always has, so Chargebee redelivers instead of dropping money.
        console.error("[Chargebee] payment environment error", error);
        return res.status(500).json({ error: "Fulfillment retry required" });
      }
    }
    let resolvedHostedPage: { hostedPageId: string; passThruContent?: string } | undefined;
    if (payment && paidRuntime && deps.resolveHostedPage) {
      try {
        resolvedHostedPage = await deps.resolveHostedPage({ invoiceId: payment.invoiceId, amount: payment.amount, currency: payment.currency, site: paidRuntime.site, apiKey: paidRuntime.apiKey });
      } catch (error) {
        // A failed lookup is not proof that no purchase exists: fall through so
        // the pack arm can still try and the safety net still records it.
        console.error("[Chargebee] hosted page resolution error", error);
      }
    }
    const paidHostedPageId = payment?.hostedPageId ?? resolvedHostedPage?.hostedPageId;
    const paidCheckoutIntent = payment?.passThruContent ?? resolvedHostedPage?.passThruContent;

    // A paid invoice naming a subscription is a PLAN purchase. Bind it through
    // the subscription arm with the resolved ids, so a plan payment credits the
    // plan the same way a pack payment credits credits.
    // The status is the subscription's own, never a blind "active": a paid invoice can arrive for a
    // subscription already cancelled upstream (the 21 Dec Rs 229 case, paid 04:50 and cancelled 05:14).
    // Stamping active there would leave an account looking subscribed forever with nothing to correct it.
    // When the delivery carries no subscription object, the term is granted as active and left to the
    // reconciliation check to correct.
    type SubscriptionEventInput = Parameters<NonNullable<typeof deps.applySubscriptionEvent>>[0];
    const planStatus = subscription?.status ?? "active";
    let planApplied: { status?: string; reason?: string } | undefined;
    if (!groupOwned && payment?.subscriptionId && paidHostedPageId && paidCheckoutIntent && deps.applySubscriptionEvent) {
      handled = true;
      try {
        planApplied = (await deps.applySubscriptionEvent({
          eventId: `paid:${payment.eventId}`,
          eventType: "payment_succeeded",
          hostedPageId: paidHostedPageId,
          passThruContent: paidCheckoutIntent,
          subscriptionId: payment.subscriptionId,
          status: planStatus,
          currency: payment.currency as "INR" | "USD",
          currentTermStart: payment.occurredAt,
          // site is the billing ENVIRONMENT ("test" | "live"), not the Chargebee site name.
          ...(paidRuntime ? { site: paidRuntime.environment } : {}),
        } as unknown as SubscriptionEventInput)) as { status?: string; reason?: string } | undefined;
        obligations.subscription = planApplied;
        if (planApplied?.status === "applied") {
          record({ action: "billing.plan_payment_fulfilled", outcome: "success", resourceType: "chargebee_subscription", resourceId: payment.subscriptionId, metadata: { eventId: payment.eventId, invoiceId: payment.invoiceId, hostedPageId: paidHostedPageId, subscriptionStatus: planStatus } });
        } else if (planApplied?.status !== "duplicate") {
          console.error("[Chargebee] plan payment granted nothing", { eventId: payment.eventId, subscriptionId: payment.subscriptionId, reason: planApplied?.reason });
        }
      } catch (error) {
        console.error("[Chargebee] plan fulfillment error", error);
        return res.status(500).json({ error: "Fulfillment retry required" });
      }
    }

    // A paid event is also a credit obligation when its amount is a whole number
    // of packs OR it carries our checkout intent. The second arm matters: a paid
    // invoice with tax/coupon/rounding is not a pack multiple, and dropping it
    // here would be a silent loss of a real payment. fulfillPayment parks
    // amount mismatches for admin review.
    if (!groupOwned && payment && !planApplied && (tokenPackFromAmount(payment.amount, payment.currency) || paidCheckoutIntent)) {
      handled = true;
      try {
        obligations.payment = await deps.fulfillPayment({
          ...payment,
          hostedPageId: paidHostedPageId,
          passThruContent: paidCheckoutIntent,
        });
        const fulfilled = obligations.payment;
        if (isReviewResult(fulfilled)) {
          console.error("[Chargebee] paid invoice parked for review", { paymentId: fulfilled.paymentId, reason: fulfilled.reason });
          void deps.alertPaymentReview?.({ paymentId: fulfilled.paymentId, reason: fulfilled.reason, expectedAmount: fulfilled.expectedAmount, expectedCurrency: fulfilled.expectedCurrency, paidAmount: fulfilled.paidAmount, paidCurrency: fulfilled.paidCurrency }).catch(() => undefined);
        }
      } catch (error) {
        console.error("[Chargebee] fulfillment error", error);
        return res.status(500).json({ error: "Fulfillment retry required" });
      }
    }

    // #77 safety net: a paid invoice we cannot tie to any checkout or active
    // subscription must never disappear silently. Log it for review and alert
    // the administrator. Subscription renewals (handled above) are not
    // unmatched. A gifted subscription's invoice is (D-067: no plan can be
    // gifted any more, so nothing explains that payment).
    const subscriptionHandled = (Boolean(subscription && obligations.subscription && (obligations.subscription as { status?: string }).status !== "ignored")) || Boolean(planApplied);
    const paymentResult = obligations.payment as { status?: string; reason?: string } | undefined;
    const paymentUnmatched = payment && !subscriptionHandled && (
      (paymentResult?.status === "ignored" && ["unknown_checkout", "missing_hosted_page", "missing_checkout_intent"].includes(paymentResult.reason ?? ""))
      || (!paymentResult && !subscriptionHandled)
    );
    if (!groupOwned && payment && paymentUnmatched) {
      handled = true;
      const reason = paymentResult?.reason ?? "unpriced_amount";
      obligations.payment = { status: "requires_review", reason };
      console.error("[Chargebee] unmatched paid invoice needs review", { eventId: payment.eventId, invoiceId: payment.invoiceId, reason });
      record({ action: "billing.payment_unmatched", outcome: "failure", resourceType: "chargebee_invoice", resourceId: payment.invoiceId ?? payment.eventId, metadata: { eventId: payment.eventId, hostedPageId: payment.hostedPageId, reason, amount: payment.amount, currency: payment.currency } });
      // The queue row is the durable half and the alert is the immediate half: he asked for failures to reach him at
      // once, and a row nobody reads is slower than an email, so both fire.
      void deps.enqueueBillingReview?.({
        eventId: payment.eventId,
        eventType: "payment_succeeded",
        subscriptionId: payment.subscriptionId,
        reason: "unapplied_event",
        detail: `unmatched_invoice invoice=${(payment.invoiceId ?? "unknown").slice(0, 24)} amount=${payment.amount} ${payment.currency} reason=${reason}`.slice(0, 80),
      })?.catch(() => undefined);
      void deps.alertUnmatchedPayment?.({ eventId: payment.eventId, invoiceId: payment.invoiceId, hostedPageId: payment.hostedPageId, reason, paidAmount: payment.amount, paidCurrency: payment.currency });
    }

    const gift = parseGiftEvent(req.body);
    if (gift && deps.recordGiftEvent) {
      try {
        const receipt = await deps.recordGiftEvent({ ...gift });
        // Every gift event is a durable receipt and moves no credit. Lifecycle events
        // (scheduled/unclaimed/expired/cancelled/updated) end 202 exactly as before
        // gifts existed. D-067: a claimed gift used to credit the recipient with Pro or
        // Max. It is now parked as plan_retired by the receipt above, never fulfilled,
        // answered 2xx so Chargebee stops retrying, and alerted once, by the delivery that
        // parked it, so a human cancels and refunds it in the Chargebee dashboard. A
        // redelivery gets the same answer without a second email; a gift credited before
        // D-067 is history and asks for no refund.
        if (receipt.parked) {
          handled = true;
          obligations.gift = { status: "parked", reason: PLAN_RETIRED_CODE };
          console.error("[Chargebee] claimed gift for a retired plan needs review", { eventId: gift.eventId, giftId: gift.giftId });
          record({ action: "billing.retired_plan_event", outcome: "failure", resourceType: "gift", resourceId: gift.giftId, metadata: { eventId: gift.eventId, eventType: gift.eventType, reason: "gift_claimed", subscriptionId: gift.subscriptionId } });
        } else if (gift.eventType === "gift_claimed" && gift.subscriptionId && gift.receiverEmail) {
          handled = true;
          obligations.gift = receipt.fulfillmentStatus === "credited" ? { status: "duplicate" } : { status: "parked", reason: PLAN_RETIRED_CODE };
        }
      } catch (error) {
        console.error("[Chargebee] gift event error", error);
        return res.status(500).json({ error: "Gift synchronization retry required" });
      }
    }

    // A provider refund is a money-out obligation. A full refund of unspent
    // credits takes them back; everything else is parked and alerted. Failure
    // returns 500 so Chargebee retries; the handler is idempotent per refund.
    if (!groupOwned && refund && deps.applyPaymentRefund) {
      handled = true;
      try {
        const settled = await deps.applyPaymentRefund(refund);
        obligations.refund = settled;
        if (settled.status === "review" || settled.status === "unmatched") {
          const reason = settled.reason ?? "refund_unmatched";
          console.error("[Chargebee] refund needs review", { eventId: refund.eventId, invoiceId: refund.invoiceId, reason });
          record({ action: "billing.refund_needs_review", outcome: "failure", resourceType: "chargebee_invoice", resourceId: refund.invoiceId ?? refund.eventId, metadata: { eventId: refund.eventId, reason, paymentId: settled.paymentId ?? null } });
          void deps.alertPaymentRefund?.({ eventId: refund.eventId, invoiceId: refund.invoiceId, paymentId: settled.paymentId, reason, refundAmount: refund.refundAmount, currency: refund.currency });
        }
      } catch (error) {
        console.error("[Chargebee] refund handling error", error);
        return res.status(500).json({ error: "Refund synchronization retry required" });
      }
    }

    // A 2xx means every recognized obligation reached durable terminal state.
    // Unknown/unpriced events are terminally ignored; provider retries cannot
    // make them valid obligations.
    if (!handled) return res.status(202).json({ received: true, ignored: true });
    const values = Object.values(obligations);
    return res.status(200).json({ received: true, obligations, result: values.length === 1 ? values[0] : undefined });
  });
}
