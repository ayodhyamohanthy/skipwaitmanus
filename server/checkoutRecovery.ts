// AGENT-ACT-checkout-recovery (D-443, D-475, D-178): the owner-scoped provider-page
// recovery both the person's return routes and the agent's checkout confirmation call.
//
// The logic is the same recovery the browser already runs on return
// (/api/chargebee/credit-recovery and /api/chargebee/subscription-recovery): prove
// ownership from a row that names the signed-in user, re-read the provider's hosted
// page, and apply the existing activation/crediting path once (event id
// hosted_page:<id>); a mismatch parks the row for human review and alerts, never
// credits. This module never invents a price, an amount or a second grant path.
import type { TokenRole, VerifiedChargebeeHostedPage } from "./chargebee";
import { retrieveChargebeeHostedPage } from "./chargebee";
import { resolveBillingEnvironment, resolveChargebeeRuntime, resolveChargebeeRuntimeForEnvironment } from "./chargebeeEnvironment";
import { retrieveCheckoutSubscription, subscriptionEventFromCheckoutPage, type RetrievedCheckoutSubscription } from "./chargebeeSubscriptionApi";
import type { RetiredPlanAlertInput } from "./errorAlerting";

type RecoverySite = "test" | "live";

/** What a hosted page says was paid, kept with a payment that recovery holds (only the fields it actually carries). */
function paidEvidence(page: VerifiedChargebeeHostedPage): { invoiceId?: string; paidAmount?: number; paidCurrency?: string } {
  return { invoiceId: page.invoiceId, paidAmount: Number.isInteger(page.amount) ? page.amount : undefined, paidCurrency: page.currency || undefined };
}

/** The provider's site is not configured: the routes answer 503, never a guessed site. */
export class CheckoutRecoveryNotConfiguredError extends Error {
  constructor(message = "Chargebee is not configured") {
    super(message);
    this.name = "CheckoutRecoveryNotConfiguredError";
  }
}

export type PaymentRecoveryRow = {
  id: number;
  status: "pending" | "credited" | "requires_review" | "rejected" | "refunded" | "cancelled";
  hostedPageId: string | null;
  checkoutIntentId: string | null;
  tokenCount: number;
  amount: number;
  currency: string;
  reconciliationReason: string | null;
};

export type SubscriptionCheckoutIntentRecoveryRow = {
  hostedPageId: string;
  checkoutIntentId: string;
  userId: number;
  role: "job_seeker" | "referrer";
  plan: string;
  itemPriceId: string;
  currency: string;
  status: string;
  failureReason?: string | null;
  site?: RecoverySite | null;
};

/** The parts of the Chargebee route deps the credit (token-pack) recovery reads. */
export type CreditRecoveryDeps = {
  getPaymentRecovery?: (userId: number, role: TokenRole, hostedPageId: string) => Promise<PaymentRecoveryRow | undefined>;
  getCreditSummary?: (userId: number, role: TokenRole) => Promise<unknown>;
  retrieveHostedPage?: typeof retrieveChargebeeHostedPage;
  markPaymentForReview?: (paymentId: number, reason: "provider_page_mismatch" | "provider_page_incomplete" | "reconciliation_rejected", evidence?: { invoiceId?: string; paidAmount?: number; paidCurrency?: string }) => Promise<unknown>;
  alertPaymentReview?: (input: { paymentId: number; reason: string; expectedAmount: number; expectedCurrency: string; paidAmount: number; paidCurrency: string }) => Promise<unknown>;
  fulfillPayment: (input: { eventId: string; hostedPageId?: string; invoiceId?: string; passThruContent?: string; amount: number; currency: string; site?: RecoverySite }) => Promise<unknown>;
};

/** The parts of the Chargebee route deps the subscription (plan/pass) recovery reads. */
export type SubscriptionRecoveryDeps = {
  getSubscriptionCheckoutIntent?: (hostedPageId: string) => Promise<SubscriptionCheckoutIntentRecoveryRow | undefined>;
  markSubscriptionCheckoutIntentCancelled?: (hostedPageId: string, failureReason: string) => Promise<void>;
  markSubscriptionCheckoutIntentReview?: (hostedPageId: string, reviewReason: string) => Promise<void>;
  retrieveCheckout?: (hostedPageId: string) => Promise<RetrievedCheckoutSubscription | null>;
  applySubscriptionEvent?: (input: NonNullable<ReturnType<typeof subscriptionEventFromCheckoutPage>>) => Promise<unknown>;
  alertRetiredPlanEvent?: (input: RetiredPlanAlertInput) => Promise<unknown>;
  getCreditSummary?: (userId: number, role: TokenRole) => Promise<unknown>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;
};

export type CheckoutRecoveryDeps = CreditRecoveryDeps & SubscriptionRecoveryDeps;

export type CreditRecoveryOutcome =
  | { status: "credited"; tokenCount: number; summary?: unknown }
  | { status: "pending"; summary?: unknown }
  | { status: "cancelled"; summary?: unknown }
  | { status: "requires_review"; summary?: unknown }
  | { status: "not_found" };

export type SubscriptionRecoveryOutcome =
  | { status: "activated"; summary?: unknown }
  | { status: "pending"; summary?: unknown }
  | { status: "cancelled"; summary?: unknown }
  | { status: "requires_review"; summary?: unknown }
  | { status: "not_found" };

type RecoveryInput = { userId: number; role: TokenRole; hostedPageId: string; hostname?: string; site?: RecoverySite | null };

/**
 * Credit (token-pack / extra-referral) recovery for one owner: the body of
 * POST /api/chargebee/credit-recovery after identity and input validation.
 * `hostname` resolves the configured site as the browser route does; `site`
 * names the site that issued the page when the caller holds it (an intent row).
 */
export async function recoverCreditCheckout(deps: CreditRecoveryDeps, input: RecoveryInput): Promise<CreditRecoveryOutcome> {
  const payment = await deps.getPaymentRecovery?.(input.userId, input.role, input.hostedPageId);
  if (!payment) return { status: "not_found" };
  const summary = async () => (deps.getCreditSummary ? await deps.getCreditSummary(input.userId, input.role) : undefined);
  if (payment.status === "credited") return { status: "credited", tokenCount: payment.tokenCount, summary: await summary() };
  if (payment.status === "cancelled") return { status: "cancelled", summary: await summary() };
  if (payment.status === "requires_review") return { status: "requires_review", summary: await summary() };

  let hostedPage: VerifiedChargebeeHostedPage | undefined;
  if (deps.retrieveHostedPage) {
    hostedPage = await deps.retrieveHostedPage(input.hostedPageId);
  } else {
    let runtime: ReturnType<typeof resolveChargebeeRuntime>;
    try {
      runtime = input.site ? resolveChargebeeRuntimeForEnvironment(input.site) : resolveChargebeeRuntime(input.hostname);
    } catch (error) {
      // Only a missing site/API key is "not configured"; any other resolution failure keeps its own error.
      if (error instanceof Error && /Chargebee API key(?:\/site)? is not configured/.test(error.message)) throw new CheckoutRecoveryNotConfiguredError();
      throw error;
    }
    hostedPage = await retrieveChargebeeHostedPage(input.hostedPageId, { site: runtime.site, apiKey: runtime.apiKey });
  }
  if (!hostedPage) return { status: "pending", summary: await summary() };
  // Recovery is a convenience read, never an alternate trust path: only an
  // explicitly succeeded page with a paid source-of-truth invoice can credit.
  if (!hostedPage.paid) return { status: "pending", summary: await summary() };
  if (!hostedPage.passThruContent || !Number.isInteger(hostedPage.amount) || !hostedPage.currency) {
    await deps.markPaymentForReview?.(payment.id, "provider_page_incomplete", paidEvidence(hostedPage));
    return { status: "requires_review", summary: await summary() };
  }
  if (hostedPage.passThruContent !== payment.checkoutIntentId || hostedPage.amount !== payment.amount || hostedPage.currency !== payment.currency) {
    await deps.markPaymentForReview?.(payment.id, "provider_page_mismatch", paidEvidence(hostedPage));
    void deps.alertPaymentReview?.({ paymentId: payment.id, reason: "provider_page_mismatch", expectedAmount: payment.amount, expectedCurrency: payment.currency, paidAmount: hostedPage.amount as number, paidCurrency: hostedPage.currency as string }).catch(() => undefined);
    return { status: "requires_review", summary: await summary() };
  }
  const result = await deps.fulfillPayment({ eventId: `hosted_page:${hostedPage.hostedPageId}`, hostedPageId: hostedPage.hostedPageId, invoiceId: hostedPage.invoiceId, passThruContent: hostedPage.passThruContent, amount: hostedPage.amount, currency: hostedPage.currency, ...(input.site ? { site: input.site } : {}) });
  if ((result as { status?: string }).status === "credited" || (result as { status?: string }).status === "duplicate") return { status: "credited", tokenCount: payment.tokenCount, summary: await summary() };
  await deps.markPaymentForReview?.(payment.id, "reconciliation_rejected", paidEvidence(hostedPage));
  return { status: "requires_review", summary: await summary() };
}

/**
 * Subscription (plan / pass) recovery for one owner: the body of
 * POST /api/chargebee/subscription-recovery after identity, throttle and
 * input validation. The caller keeps its own per-user throttle.
 */
export async function recoverSubscriptionCheckout(deps: SubscriptionRecoveryDeps, input: RecoveryInput): Promise<SubscriptionRecoveryOutcome> {
  const { userId, role, hostedPageId } = input;
  const intent = await deps.getSubscriptionCheckoutIntent?.(hostedPageId);
  if (!intent || intent.userId !== userId || intent.role !== role) return { status: "not_found" };
  const summary = async () => (deps.getCreditSummary ? await deps.getCreditSummary(userId, role) : undefined);
  if (intent.status === "activated") return { status: "activated", summary: await summary() };
  if (intent.status === "cancelled") return { status: "cancelled", summary: await summary() };
  // Parked for human review (mismatch, refused or a non-access subscription status): say so,
  // never "cancelled", and never alert again - the park already alerted once.
  if (intent.failureReason) return { status: "requires_review", summary: await summary() };

  let page: RetrievedCheckoutSubscription | null;
  if (deps.retrieveCheckout) {
    page = await deps.retrieveCheckout(hostedPageId);
  } else {
    // RECOVERY-site-from-intent (28 Dec 2026): ask the site that issued this page, not the process current pair.
    let runtime: ReturnType<typeof resolveChargebeeRuntimeForEnvironment>;
    try {
      runtime = resolveChargebeeRuntimeForEnvironment(intent.site ?? resolveBillingEnvironment());
    } catch {
      throw new CheckoutRecoveryNotConfiguredError();
    }
    page = await retrieveCheckoutSubscription(runtime, hostedPageId);
  }
  if (!page) return { status: "pending", summary: await summary() };
  if (page.state === "cancelled" || page.state === "expired") {
    await deps.markSubscriptionCheckoutIntentCancelled?.(hostedPageId, "checkout_expired");
    return { status: "cancelled", summary: await summary() };
  }
  if (page.state !== "succeeded") return { status: "pending", summary: await summary() };
  const event = subscriptionEventFromCheckoutPage(page);
  if (!event) return { status: "pending", summary: await summary() };
  // Recovery never grants a checkout that disagrees with its own intent: a
  // different intent id, term (item price) or currency is a human review,
  // and the owner hears about it.
  if (page.passThruContent !== intent.checkoutIntentId || (event.itemPriceId && event.itemPriceId !== intent.itemPriceId) || (event.currency && event.currency !== intent.currency)) {
    await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_mismatch");
    void deps.recordActivity?.({ action: "billing.subscription_recovery_mismatch", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: "provider_page_mismatch", itemPriceId: event.itemPriceId } }).catch(() => undefined);
    void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
    return { status: "requires_review", summary: await summary() };
  }
  // QA review (#359 finding 2): only a subscription whose status keeps access
  // (active / non_renewing) may be told "Your pass is active". A cancelled,
  // paused or future subscription at read time is human review, not a grant.
  if (event.status !== "active" && event.status !== "non_renewing") {
    await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_status");
    void deps.recordActivity?.({ action: "billing.subscription_recovery_refused", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: `subscription_status_${event.status}`, itemPriceId: event.itemPriceId } }).catch(() => undefined);
    void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
    return { status: "requires_review", summary: await summary() };
  }
  const result = (await deps.applySubscriptionEvent?.(event)) as { status?: string; reason?: string } | undefined;
  if (result?.status === "applied" || result?.status === "duplicate") return { status: "activated", summary: await summary() };
  await deps.markSubscriptionCheckoutIntentReview?.(hostedPageId, "review_refused");
  void deps.recordActivity?.({ action: "billing.subscription_recovery_refused", outcome: "failure", resourceType: "chargebee_subscription", resourceId: event.subscriptionId, metadata: { hostedPageId, reason: result?.reason ?? result?.status ?? "unknown", itemPriceId: event.itemPriceId } }).catch(() => undefined);
  void deps.alertRetiredPlanEvent?.({ eventId: event.eventId, eventType: "subscription_recovery", reason: "unlinked_subscription", subscriptionId: event.subscriptionId, itemPriceId: event.itemPriceId }).catch(() => undefined);
  return { status: "requires_review", summary: await summary() };
}
