/**
 * GROUP-provider: immutable shared components, never candidate identities.
 * GROUP-qa gap 2: the real adapter supports the real composition — one hosted page per
 * component: a recurring plan component opens a subscription checkout
 * (`hosted_pages/checkout_new_for_items`, one subscription per plan component) and a one-time
 * referrals component opens a one-time checkout (`hosted_pages/checkout_one_time_for_items`).
 * Each page carries only its own component; no price override, subscription or entitlement is
 * created here. The seat term starts at candidate claim (D-413 (4)), not at payment.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { providerComponentSchema, type ProviderComponent } from "../shared/groupPlanPayment";
import { groupPlanVersionLabelSchema } from "../shared/groupPlanPolicy";
import {
  groupPlanCurrencySchema, groupPlanEnvironmentSchema, groupPlanIdSchema,
  groupPlanMinorSchema, groupPlanSiteSchema,
} from "../shared/groupPlanStates";
import { ChargebeeApiError, chargebeeRequest, idPath, providerDate, type ChargebeeSite } from "./chargebeeApi";

const identity = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_.:-]+$/)
  .refine(value => value === value.trim());
const itemPriceIdSchema = identity(100);
// Preserve exact immutable bytes: the shared schema's trim must not repair an unsafe checkout input.
const checkoutComponentSchema = z.preprocess((value, context) => {
  if (value && typeof value === "object" && Object.values(value).some(field =>
    typeof field === "string" && (field !== field.trim() || /[\u0000-\u001f\u007f]/.test(field)))) {
    context.addIssue({ code: "custom", message: "Component strings must be canonical and control-free" });
    return z.NEVER;
  }
  return value;
}, providerComponentSchema);
const text = z.string().min(1).max(150)
  .refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const httpsUrl = z.string().url().max(250).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.hash
    && !/[\s\u0000-\u001f\u007f]/.test(value);
});
const customerSchema = z.strictObject({
  id: identity(50),
  email: z.string().email().max(70).optional(),
  firstName: text.optional(),
  lastName: text.optional(),
});

/** Server-owned checkout projection; parsing alone is not policy/catalog approval. */
export const groupCheckoutRequestSchema = z.strictObject({
  site: groupPlanSiteSchema.refine(site => site === site.trim()),
  environment: groupPlanEnvironmentSchema,
  orderId: groupPlanIdSchema,
  policyVersion: groupPlanVersionLabelSchema.refine(value => value === value.trim()).nullish(),
  currency: groupPlanCurrencySchema,
  components: z.array(checkoutComponentSchema).min(1).max(50),
  /** Approved invoice discount, applied once; component amounts are expected net receipts. */
  discountAmount: groupPlanMinorSchema,
  /** Per-component share of the approved discount (gross catalog price minus net component amount). */
  componentDiscounts: z.record(groupPlanIdSchema, groupPlanMinorSchema).optional(),
  checkoutIntentId: identity(200),
  redirectUrl: httpsUrl,
  cancelUrl: httpsUrl,
  billingCountry: z.enum(["IN", "INTL"]),
  customer: customerSchema,
}).superRefine((order, context) => {
  const ids = new Set<string>(), prices = new Set<string>(), keys = new Set<string>();
  let total = Number.isSafeInteger(order.discountAmount) ? BigInt(order.discountAmount) : BigInt(0);
  order.components.forEach((component, index) => {
    if (ids.has(component.id) || prices.has(component.itemPriceId) || keys.has(component.idempotencyKey)
      || component.orderId !== order.orderId || component.site !== order.site
      || component.environment !== order.environment || component.currency !== order.currency
      || component.providerCustomerId !== order.customer.id
      || !itemPriceIdSchema.safeParse(component.itemPriceId).success
      || !["pending", "creating_checkout"].includes(component.state)
      || [component.providerPageId, component.providerInvoiceId, component.providerSubscriptionId,
        component.termStart, component.termEnd, component.paidAt].some(value => value !== null)) {
      context.addIssue({ code: "custom", path: ["components", index], message: "Invalid component binding or checkout state" });
    }
    ids.add(component.id); prices.add(component.itemPriceId); keys.add(component.idempotencyKey);
    if (Number.isSafeInteger(component.amount)) total += BigInt(component.amount);
  });
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    context.addIssue({ code: "custom", path: ["components"], message: "Checkout total must be a safe minor-unit amount" });
  }
  if ((order.currency === "INR") !== (order.billingCountry === "IN")) {
    context.addIssue({ code: "custom", path: ["billingCountry"], message: "Billing route must match currency" });
  }
  if (order.componentDiscounts !== undefined) {
    const ids = new Set(order.components.map(component => component.id));
    const keys = Object.keys(order.componentDiscounts);
    const sum = keys.reduce((total, key) => total + BigInt(order.componentDiscounts![key] ?? 0), BigInt(0));
    if (keys.some(key => !ids.has(key)) || sum !== BigInt(order.discountAmount)) {
      context.addIssue({ code: "custom", path: ["componentDiscounts"], message: "Component discounts must match the order discount" });
    }
  }
});
export type GroupCheckoutRequest = z.infer<typeof groupCheckoutRequestSchema>;
export type GroupCheckoutPageKind = "one_time" | "subscription";
export type GroupCheckoutPage = {
  kind: GroupCheckoutPageKind;
  components: readonly ProviderComponent[];
  idempotencyKey: string;
};
export type GroupCheckoutPlan = { pages: GroupCheckoutPage[]; requiresSeparatePages: false; discountAmount: number };

type RefusalCode = "invalid_input" | "wrong_site" | "policy_unresolved" | "unsupported_composition"
  | "invalid_response" | "binding_mismatch" | "not_found" | "provider_error" | "provider_timeout" | "provider_unavailable";
/** No submitted values, provider messages, raw responses or causes escape this boundary. */
export class GroupProviderRefusal extends Error {
  constructor(readonly code: RefusalCode, message: string, readonly status?: number) {
    super(message);
    this.name = "GroupProviderRefusal";
  }
}

function validatedOrder(input: GroupCheckoutRequest, configuredSite: string): GroupCheckoutRequest {
  if (input && (input.policyVersion == null || (typeof input.policyVersion === "string" && !input.policyVersion.trim()))) {
    throw new GroupProviderRefusal("policy_unresolved", "An approved policy version is required before Group checkout.");
  }
  const parsed = groupCheckoutRequestSchema.safeParse(input);
  if (!parsed.success || !groupPlanSiteSchema.safeParse(configuredSite).success) {
    throw new GroupProviderRefusal("invalid_input", "Invalid Group checkout input or component binding.");
  }
  const order = parsed.data;
  if (order.site !== configuredSite) {
    throw new GroupProviderRefusal("wrong_site", "Group checkout belongs to a different configured site.");
  }
  // GROUP-qa gap 2: the real composition is a recurring plan component (one per plan item price)
  // and one-time referrals components (one per referral level item price). Anything else — a
  // one-time plan, a recurring referrals component, or a component whose purpose and kind
  // disagree — is refused before any provider call.
  if (order.components.some(component =>
    !((component.purpose === "plan" && component.kind === "recurring")
      || (component.purpose === "referrals" && component.kind === "one_time")))) {
    throw new GroupProviderRefusal("unsupported_composition", "This Group Plan component composition is not supported. No checkout was opened.");
  }
  return order;
}

/** Full immutable intent binding, bounded below Chargebee's 100-character limit. */
function intentKey(order: GroupCheckoutRequest): string {
  // State/timestamps are mutable recovery metadata, not part of the payment intent.
  const components = order.components.map(component => ({
    id: component.id, purpose: component.purpose, kind: component.kind,
    itemPriceId: component.itemPriceId, quantity: component.quantity, amount: component.amount,
    idempotencyKey: component.idempotencyKey,
  }));
  return `group-${createHash("sha256").update(JSON.stringify({ ...order, components })).digest("hex")}`;
}
export function groupIdempotencyKey(input: GroupCheckoutRequest, configuredSite: string): string {
  return intentKey(validatedOrder(input, configuredSite));
}
export function planGroupCheckout(input: GroupCheckoutRequest, configuredSite: string): GroupCheckoutPlan {
  const order = validatedOrder(input, configuredSite);
  // GROUP-qa gap 2: one hosted page per component (the migrated page index stores one component
  // per provider page). A recurring plan component opens a subscription checkout; a one-time
  // referrals component opens a one-time checkout.
  return {
    pages: order.components.map(component => ({
      kind: component.kind === "recurring" ? "subscription" as const : "one_time" as const,
      components: [component],
      idempotencyKey: intentKey({ ...order, components: [component] }),
    })),
    requiresSeparatePages: false, discountAmount: order.discountAmount,
  };
}

/** The approved discount share for one component; a single-component order carries it whole. */
function componentDiscount(order: GroupCheckoutRequest, component: ProviderComponent): number {
  return order.componentDiscounts?.[component.id] ?? (order.components.length === 1 ? order.discountAmount : 0);
}

function customerFields(form: URLSearchParams, order: GroupCheckoutRequest) {
  form.set("customer[id]", order.customer.id);
  if (order.customer.email) form.set("customer[email]", order.customer.email);
  if (order.customer.firstName) form.set("customer[first_name]", order.customer.firstName);
  if (order.customer.lastName) form.set("customer[last_name]", order.customer.lastName);
  if (order.billingCountry === "IN") form.set("billing_address[country]", "IN");
  form.set("redirect_url", order.redirectUrl);
  form.set("cancel_url", order.cancelUrl);
  form.set("pass_thru_content", order.checkoutIntentId);
}

/** Exact checkout_one_time_for_items fields for one one-time referrals component. */
function pageForm(order: GroupCheckoutRequest, component: ProviderComponent): URLSearchParams {
  const form = new URLSearchParams();
  form.set("item_prices[item_price_id][0]", component.itemPriceId);
  form.set("item_prices[quantity][0]", String(component.quantity));
  form.set("currency_code", order.currency);
  const discount = componentDiscount(order, component);
  if (discount > 0) {
    form.set("discounts[apply_on][0]", "invoice_amount");
    form.set("discounts[amount][0]", String(discount));
  }
  customerFields(form, order);
  return form;
}

/**
 * Exact checkout_new_for_items fields for one recurring plan component: the plan item price is
 * the first (and only) subscription item; the approved discount applies to the first invoice
 * only (duration_type one_time), never to renewals. Currency comes from the item price.
 */
function subscriptionPageForm(order: GroupCheckoutRequest, component: ProviderComponent): URLSearchParams {
  const form = new URLSearchParams();
  form.set("subscription_items[item_price_id][0]", component.itemPriceId);
  form.set("subscription_items[quantity][0]", String(component.quantity));
  const discount = componentDiscount(order, component);
  if (discount > 0) {
    form.set("discounts[apply_on][0]", "invoice_amount");
    form.set("discounts[amount][0]", String(discount));
    form.set("discounts[duration_type][0]", "one_time");
  }
  customerFields(form, order);
  return form;
}

/** Direct serialization has exactly the same support and input guards as HTTP. */
export function groupPageForm(input: GroupCheckoutRequest, configuredSite: string): URLSearchParams {
  const order = validatedOrder(input, configuredSite);
  const component = order.components[0]!;
  return component.kind === "recurring" ? subscriptionPageForm(order, component) : pageForm(order, component);
}

export type GroupHostedPage = {
  kind: GroupCheckoutPageKind; hostedPageId: string; checkoutUrl: string;
  site: string; environment: "test" | "live"; orderId: string;
  expectedProviderCustomerId: string; componentIds: string[]; idempotencyKey: string;
};

/**
 * One request per component only; no automatic retries. Same immutable intent replays within
 * Chargebee's 30-minute window. Caller must persist/reconcile uncertain intents beyond that
 * window, and verify actual customer/invoice evidence at settlement: Chargebee may create a
 * different customer if customer[id] was not found.
 */
export async function createGroupCheckoutPages(credentials: ChargebeeSite, input: GroupCheckoutRequest): Promise<GroupHostedPage[]> {
  const order = validatedOrder(input, credentials.site);
  if (credentials.environment !== order.environment || !credentials.apiKey?.trim()) {
    throw new GroupProviderRefusal("invalid_input", "Invalid Group checkout configuration or environment.");
  }
  const hostedPageSchema = z.object({ hosted_page: z.object({ id: identity(70), url: httpsUrl.refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === `https://${credentials.site}.chargebee.com`;
  }) }) });
  const pages: GroupHostedPage[] = [];
  for (const component of order.components) {
    const kind: GroupCheckoutPageKind = component.kind === "recurring" ? "subscription" : "one_time";
    const idempotencyKey = intentKey({ ...order, components: [component] });
    try {
      const body = await chargebeeRequest(credentials, {
        method: "POST",
        path: kind === "subscription" ? "/hosted_pages/checkout_new_for_items" : "/hosted_pages/checkout_one_time_for_items",
        form: kind === "subscription" ? subscriptionPageForm(order, component) : pageForm(order, component),
        timeoutMs: 25_000, idempotencyKey,
      }, hostedPageSchema);
      pages.push({ kind, hostedPageId: body.hosted_page.id, checkoutUrl: body.hosted_page.url,
        site: order.site, environment: order.environment, orderId: order.orderId,
        expectedProviderCustomerId: order.customer.id, componentIds: [component.id], idempotencyKey });
    } catch (error) {
      if (error instanceof ChargebeeApiError) {
        const code = error.status === 502 && error.apiErrorCode === "invalid_response" ? "invalid_response" : "provider_error";
        throw new GroupProviderRefusal(code, `Group checkout provider request failed (${error.status}).`, error.status);
      }
      if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) {
        throw new GroupProviderRefusal("provider_timeout", "Group checkout timed out; reconcile the existing intent before retrying.");
      }
      throw new GroupProviderRefusal("provider_unavailable", "Group checkout outcome is uncertain; reconcile the existing intent before retrying.");
    }
  }
  return pages;
}

/**
 * Read-only provider evidence for page-loss recovery and settlement review.
 * These reads open no checkout, reserve no funds and grant no term: the caller
 * must match the returned facts to its stored binding, buyer and amount.
 */
export const groupHostedPageBindingSchema = z.strictObject({
  site: groupPlanSiteSchema.refine(site => site === site.trim()),
  environment: groupPlanEnvironmentSchema,
  orderId: groupPlanIdSchema,
  checkoutIntentId: identity(200),
  hostedPageId: identity(70),
});
export type GroupHostedPageBinding = z.infer<typeof groupHostedPageBindingSchema>;

export type GroupHostedPageState = "created" | "requested" | "succeeded" | "cancelled" | "acknowledged";
export type GroupProviderInvoiceLineItem = Readonly<{
  lineItemId: string; entityId: string | null; entityType: string;
  quantity: number; amount: number; unitAmount: number | null;
  discountAmount: number | null; taxAmount: number | null; pricingModel: string | null;
  dateFrom: Date | null; dateTo: Date | null; subscriptionId: string | null;
}>;
export type GroupProviderInvoice = Readonly<{
  invoiceId: string; customerId: string; subscriptionId: string | null;
  status: "paid" | "posted" | "payment_due" | "not_paid" | "voided" | "pending";
  currency: "INR" | "USD"; total: number; amountPaid: number; amountDue: number;
  paidAt: Date | null; resourceVersion: number | null; paid: boolean;
  lineItems: readonly GroupProviderInvoiceLineItem[]; lineItemsNextOffset: string | null;
}>;
export type GroupProviderSubscriptionItem = Readonly<{
  itemPriceId: string; itemType: "plan" | "addon" | "charge";
  quantity: number | null; amount: number | null;
  currentTermStart: Date | null; currentTermEnd: Date | null;
}>;
export type GroupProviderSubscription = Readonly<{
  subscriptionId: string; customerId: string;
  status: "future" | "in_trial" | "active" | "non_renewing" | "paused" | "cancelled" | "transferred";
  currency: "INR" | "USD";
  currentTermStart: Date | null; currentTermEnd: Date | null; nextBillingAt: Date | null;
  resourceVersion: number | null; items: readonly GroupProviderSubscriptionItem[];
}>;
export type GroupProviderLinkedRefund = Readonly<{
  txnId: string; appliedAmount: number; appliedAt: Date;
  txnStatus: "in_progress" | "success" | "voided" | "failure" | "timeout" | "needs_attention" | "late_failure" | null;
  txnDate: Date | null; txnAmount: number | null; refundReasonCode: string | null;
}>;
export type GroupProviderPaymentSourceCard = Readonly<{
  last4: string | null; iin: string | null; brand: string | null;
  fundingType: "credit" | "debit" | "prepaid" | "not_known" | "not_applicable" | null;
  expiryMonth: number | null; expiryYear: number | null;
}>;
export type GroupProviderPaymentSourceMandate = Readonly<{
  mandateId: string; subscriptionId: string; createdAt: Date;
}>;
export type GroupProviderPaymentSource = Readonly<{
  paymentSourceId: string; customerId: string; type: string;
  status: "valid" | "expiring" | "expired" | "invalid" | "pending_verification";
  gateway: string; gatewayAccountId: string | null;
  createdAt: Date; updatedAt: Date | null; resourceVersion: number | null;
  card: GroupProviderPaymentSourceCard | null;
  mandates: readonly GroupProviderPaymentSourceMandate[];
}>;
export type GroupProviderCreditNote = Readonly<{
  creditNoteId: string; customerId: string; referenceInvoiceId: string | null;
  type: "adjustment" | "refundable" | "store";
  status: "adjusted" | "refunded" | "refund_due" | "voided";
  currency: "INR" | "USD"; total: number; date: Date | null;
  amountRefunded: number; amountAllocated: number; amountAvailable: number;
  refundedAt: Date | null; voidedAt: Date | null; resourceVersion: number | null;
  linkedRefunds: readonly GroupProviderLinkedRefund[];
}>;
export type GroupCheckoutPageProgress = Readonly<{
  site: string; environment: "test" | "live"; orderId: string; checkoutIntentId: string;
  hostedPageId: string; pageType: "checkout_one_time" | "checkout_new"; state: GroupHostedPageState;
  expiresAt: Date | null; checkoutUrl: string | null; canResume: boolean;
  providerCustomerId: string | null; invoice: GroupProviderInvoice | null;
}>;

const providerValue = (max: number) => z.string().min(1).max(max)
  .refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const providerResourceVersion = z.number().int().nonnegative().safe().nullish();
// Sources: https://apidocs.chargebee.com/docs/api/hosted_pages/hosted-page-object.md
// https://apidocs.chargebee.com/docs/api/invoices/invoice-object.md
// https://apidocs.chargebee.com/docs/api/subscriptions/subscription-object.md (checked 2026-12-16)
const hostedPageResponseSchema = z.object({
  hosted_page: z.object({
    id: providerValue(70), type: z.enum(["checkout_one_time", "checkout_new"]), state: z.enum(["created", "requested", "succeeded", "cancelled", "acknowledged"]),
    url: httpsUrl.nullish(), pass_thru_content: z.string().max(2048).nullish(), expires_at: providerDate.nullish(),
    content: z.object({
      customer: z.object({ id: providerValue(50) }).nullish(),
      invoice: z.object({ id: providerValue(50) }).nullish(),
      subscription: z.object({ id: providerValue(50) }).nullish(),
    }).nullish(),
  }),
});
const invoiceLineItemSchema = z.object({
  id: providerValue(100), entity_id: providerValue(100).nullish(), entity_type: providerValue(50),
  quantity: z.number().int().min(1).max(4_294_967_295), amount: groupPlanMinorSchema,
  unit_amount: groupPlanMinorSchema.nullish(), discount_amount: groupPlanMinorSchema.nullish(),
  tax_amount: groupPlanMinorSchema.nullish(), pricing_model: providerValue(50).nullish(),
  date_from: providerDate.nullish(), date_to: providerDate.nullish(), subscription_id: providerValue(50).nullish(),
});
const invoiceResponseSchema = z.object({
  invoice: z.object({
    id: providerValue(50), customer_id: providerValue(50), subscription_id: providerValue(50).nullish(),
    status: z.enum(["paid", "posted", "payment_due", "not_paid", "voided", "pending"]),
    currency_code: groupPlanCurrencySchema, total: groupPlanMinorSchema, amount_paid: groupPlanMinorSchema,
    amount_due: groupPlanMinorSchema, paid_at: providerDate.nullish(), resource_version: providerResourceVersion,
    line_items: z.array(invoiceLineItemSchema).min(1).max(500), line_items_next_offset: providerValue(1000).nullish(),
  }),
});
const subscriptionItemSchema = z.object({
  item_price_id: providerValue(100), item_type: z.enum(["plan", "addon", "charge"]),
  quantity: z.number().int().min(1).max(4_294_967_295).nullish(), amount: groupPlanMinorSchema.nullish(),
  current_term_start: providerDate.nullish(), current_term_end: providerDate.nullish(),
});
const subscriptionResponseSchema = z.object({
  subscription: z.object({
    id: providerValue(50), customer_id: providerValue(50),
    status: z.enum(["future", "in_trial", "active", "non_renewing", "paused", "cancelled", "transferred"]),
    currency_code: groupPlanCurrencySchema, current_term_start: providerDate.nullish(),
    current_term_end: providerDate.nullish(), next_billing_at: providerDate.nullish(),
    resource_version: providerResourceVersion, subscription_items: z.array(subscriptionItemSchema).min(1).max(100),
  }).superRefine((subscription, context) => {
    const start = subscription.current_term_start, end = subscription.current_term_end;
    if (start && end && end.getTime() <= start.getTime()) {
      context.addIssue({ code: "custom", path: ["current_term_end"], message: "Subscription term end must follow its start" });
    }
    if (subscription.subscription_items.filter(item => item.item_type === "plan").length !== 1) {
      context.addIssue({ code: "custom", path: ["subscription_items"], message: "A subscription must contain exactly one plan item" });
    }
  }),
});
// Sources: https://apidocs.chargebee.com/docs/api/credit_notes/credit-note-object.md
// https://apidocs.chargebee.com/docs/api/credit_notes/retrieve-a-credit-note.md (checked 2026-12-17)
const linkedRefundSchema = z.object({
  txn_id: providerValue(40), applied_amount: groupPlanMinorSchema, applied_at: providerDate,
  txn_status: z.enum(["in_progress", "success", "voided", "failure", "timeout", "needs_attention", "late_failure"]).nullish(),
  txn_date: providerDate.nullish(), txn_amount: groupPlanMinorSchema.nullish(),
  refund_reason_code: providerValue(100).nullish(),
});
const creditNoteResponseSchema = z.object({
  credit_note: z.object({
    id: providerValue(50), customer_id: providerValue(50), reference_invoice_id: providerValue(50).nullish(),
    type: z.enum(["adjustment", "refundable", "store"]),
    status: z.enum(["adjusted", "refunded", "refund_due", "voided"]),
    total: groupPlanMinorSchema, currency_code: groupPlanCurrencySchema, date: providerDate.nullish(),
    amount_refunded: groupPlanMinorSchema, amount_allocated: groupPlanMinorSchema,
    amount_available: groupPlanMinorSchema, refunded_at: providerDate.nullish(),
    voided_at: providerDate.nullish(), resource_version: providerResourceVersion,
    linked_refunds: z.array(linkedRefundSchema).max(100).nullish(),
  }),
});
// Sources: https://apidocs.chargebee.com/docs/api/payment_sources/payment-source-object.md
// https://apidocs.chargebee.com/docs/api/payment_sources/retrieve-a-payment-source.md
// https://github.com/chargebee/openapi (spec/chargebee_api_v2_pc_v2_spec.json: PaymentSource, card, mandates) (checked 2026-12-17)
const paymentSourceCardSchema = z.object({
  iin: z.string().regex(/^\d{6}$/).nullish(),
  last4: z.string().regex(/^\d{4}$/).nullish(),
  brand: providerValue(50).nullish(),
  expiry_month: z.number().int().min(1).max(12).nullish(),
  expiry_year: z.number().int().min(1).max(9999).nullish(),
  funding_type: z.enum(["credit", "debit", "prepaid", "not_known", "not_applicable"]).nullish(),
});
const paymentSourceMandateSchema = z.object({
  id: providerValue(250), subscription_id: providerValue(50), created_at: providerDate,
});
const paymentSourceResponseSchema = z.object({
  payment_source: z.object({
    id: providerValue(40), customer_id: providerValue(50), type: providerValue(50),
    status: z.enum(["valid", "expiring", "expired", "invalid", "pending_verification"]),
    gateway: providerValue(50), gateway_account_id: providerValue(50).nullish(),
    deleted: z.boolean(), created_at: providerDate, updated_at: providerDate.nullish(),
    resource_version: providerResourceVersion,
    card: paymentSourceCardSchema.nullish(),
    mandates: z.array(paymentSourceMandateSchema).max(100).nullish(),
  }),
});

function validatedReadCredentials(credentials: ChargebeeSite): ChargebeeSite {
  if (!credentials || !groupPlanSiteSchema.safeParse(credentials.site).success
    || !groupPlanEnvironmentSchema.safeParse(credentials.environment).success
    || typeof credentials.apiKey !== "string" || !credentials.apiKey.trim()) {
    throw new GroupProviderRefusal("invalid_input", "Invalid Group provider configuration or environment.");
  }
  return credentials;
}
function readFailure(error: unknown): GroupProviderRefusal {
  if (error instanceof GroupProviderRefusal) return error;
  if (error instanceof ChargebeeApiError) {
    if (error.status === 404) return new GroupProviderRefusal("not_found", "Group provider resource was not found.", 404);
    const code = error.status === 502 && error.apiErrorCode === "invalid_response" ? "invalid_response" : "provider_error";
    return new GroupProviderRefusal(code, `Group provider read failed (${error.status}).`, error.status);
  }
  if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) {
    return new GroupProviderRefusal("provider_timeout", "Group provider read timed out; reconcile the stored binding before retrying.");
  }
  return new GroupProviderRefusal("provider_unavailable", "Group provider outcome is uncertain; reconcile the existing intent before retrying.");
}
async function readProvider<T>(credentials: ChargebeeSite, path: string, schema: z.ZodType<T>): Promise<T> {
  try {
    return await chargebeeRequest(credentials, { method: "GET", path, timeoutMs: 8_000 }, schema);
  } catch (error) {
    throw readFailure(error);
  }
}
function projectInvoice(invoice: z.infer<typeof invoiceResponseSchema>["invoice"]): GroupProviderInvoice {
  return {
    invoiceId: invoice.id, customerId: invoice.customer_id, subscriptionId: invoice.subscription_id ?? null,
    status: invoice.status, currency: invoice.currency_code, total: invoice.total,
    amountPaid: invoice.amount_paid, amountDue: invoice.amount_due, paidAt: invoice.paid_at ?? null,
    resourceVersion: invoice.resource_version ?? null,
    // Status/amount facts only: never settlement proof until matched to the stored intent and buyer.
    paid: invoice.status === "paid" && invoice.amount_due === 0 && invoice.total > 0 && invoice.amount_paid >= invoice.total,
    lineItemsNextOffset: invoice.line_items_next_offset ?? null,
    lineItems: invoice.line_items.map(item => ({
      lineItemId: item.id, entityId: item.entity_id ?? null, entityType: item.entity_type,
      quantity: item.quantity, amount: item.amount, unitAmount: item.unit_amount ?? null,
      discountAmount: item.discount_amount ?? null, taxAmount: item.tax_amount ?? null,
      pricingModel: item.pricing_model ?? null, dateFrom: item.date_from ?? null,
      dateTo: item.date_to ?? null, subscriptionId: item.subscription_id ?? null,
    })),
  };
}

export async function retrieveGroupInvoice(
  credentials: ChargebeeSite, invoiceId: string, lineItemsOffset?: string,
): Promise<GroupProviderInvoice> {
  validatedReadCredentials(credentials);
  const id = providerValue(50).safeParse(invoiceId);
  if (!id.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group provider invoice reference.");
  const query = new URLSearchParams({ line_items_limit: "300" });
  if (lineItemsOffset !== undefined) {
    const offset = providerValue(1000).safeParse(lineItemsOffset);
    if (!offset.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group provider invoice line-items offset.");
    query.set("line_items_offset", offset.data);
  }
  const body = await readProvider(credentials, `/invoices/${idPath(id.data)}?${query.toString()}`, invoiceResponseSchema);
  if (body.invoice.id !== id.data) {
    throw new GroupProviderRefusal("invalid_response", "Provider invoice did not match the requested invoice.", 502);
  }
  return projectInvoice(body.invoice);
}

/**
 * Read-only refund evidence for a paid invoice: projects a credit note and
 * its linked payment refunds without granting, revoking or booking anything.
 * Status and amounts are provider facts only; the caller must match the note
 * to its stored invoice/component/buyer before changing an allocation or grant.
 */
export async function retrieveGroupCreditNote(
  credentials: ChargebeeSite, creditNoteId: string,
): Promise<GroupProviderCreditNote> {
  validatedReadCredentials(credentials);
  const id = providerValue(50).safeParse(creditNoteId);
  if (!id.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group provider credit note reference.");
  const body = await readProvider(credentials, `/credit_notes/${idPath(id.data)}`, creditNoteResponseSchema);
  const note = body.credit_note;
  if (note.id !== id.data) {
    throw new GroupProviderRefusal("invalid_response", "Provider credit note did not match the requested credit note.", 502);
  }
  return {
    creditNoteId: note.id, customerId: note.customer_id, referenceInvoiceId: note.reference_invoice_id ?? null,
    type: note.type, status: note.status, currency: note.currency_code, total: note.total,
    date: note.date ?? null, amountRefunded: note.amount_refunded, amountAllocated: note.amount_allocated,
    amountAvailable: note.amount_available, refundedAt: note.refunded_at ?? null,
    voidedAt: note.voided_at ?? null, resourceVersion: note.resource_version ?? null,
    linkedRefunds: (note.linked_refunds ?? []).map(refund => ({
      txnId: refund.txn_id, appliedAmount: refund.applied_amount, appliedAt: refund.applied_at,
      txnStatus: refund.txn_status ?? null, txnDate: refund.txn_date ?? null,
      txnAmount: refund.txn_amount ?? null, refundReasonCode: refund.refund_reason_code ?? null,
    })),
  };
}

/**
 * Read-only recurring consent and mandate evidence for a stored payment
 * source: projects the documented status, a card summary without cardholder
 * details and the subscription mandates bound to that source. It charges
 * nothing, creates no mandate and proves no allocation, grant or consent by
 * itself; the caller must match the source and each mandate subscription to
 * its stored buyer/order/component.
 */
export async function retrieveGroupPaymentSource(
  credentials: ChargebeeSite, paymentSourceId: string,
): Promise<GroupProviderPaymentSource> {
  validatedReadCredentials(credentials);
  const id = providerValue(40).safeParse(paymentSourceId);
  if (!id.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group provider payment source reference.");
  const body = await readProvider(credentials, `/payment_sources/${idPath(id.data)}`, paymentSourceResponseSchema);
  const source = body.payment_source;
  if (source.id !== id.data) {
    throw new GroupProviderRefusal("invalid_response", "Provider payment source did not match the requested payment source.", 502);
  }
  if (source.deleted) {
    throw new GroupProviderRefusal("not_found", "Group provider payment source was not found.", 404);
  }
  return {
    paymentSourceId: source.id, customerId: source.customer_id, type: source.type, status: source.status,
    gateway: source.gateway, gatewayAccountId: source.gateway_account_id ?? null,
    createdAt: source.created_at, updatedAt: source.updated_at ?? null,
    resourceVersion: source.resource_version ?? null,
    card: source.card ? {
      last4: source.card.last4 ?? null, iin: source.card.iin ?? null, brand: source.card.brand ?? null,
      fundingType: source.card.funding_type ?? null, expiryMonth: source.card.expiry_month ?? null,
      expiryYear: source.card.expiry_year ?? null,
    } : null,
    mandates: (source.mandates ?? []).map(mandate => ({
      mandateId: mandate.id, subscriptionId: mandate.subscription_id, createdAt: mandate.created_at,
    })),
  };
}

export async function retrieveGroupSubscription(credentials: ChargebeeSite, subscriptionId: string): Promise<GroupProviderSubscription> {
  validatedReadCredentials(credentials);
  const id = providerValue(50).safeParse(subscriptionId);
  if (!id.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group provider subscription reference.");
  const body = await readProvider(credentials, `/subscriptions/${idPath(id.data)}`, subscriptionResponseSchema);
  const subscription = body.subscription;
  if (subscription.id !== id.data) {
    throw new GroupProviderRefusal("invalid_response", "Provider subscription did not match the requested subscription.", 502);
  }
  return {
    subscriptionId: subscription.id, customerId: subscription.customer_id, status: subscription.status,
    currency: subscription.currency_code, currentTermStart: subscription.current_term_start ?? null,
    currentTermEnd: subscription.current_term_end ?? null, nextBillingAt: subscription.next_billing_at ?? null,
    resourceVersion: subscription.resource_version ?? null,
    items: subscription.subscription_items.map(item => ({
      itemPriceId: item.item_price_id, itemType: item.item_type, quantity: item.quantity ?? null,
      amount: item.amount ?? null, currentTermStart: item.current_term_start ?? null, currentTermEnd: item.current_term_end ?? null,
    })),
  };
}

/**
 * Recovers a stored hosted-page binding after a lost redirect or response and
 * reads a succeeded page's invoice from provider truth. A page whose stored
 * intent does not match is refused; a page URL is returned only on the
 * configured Chargebee origin and only while still usable.
 */
export async function retrieveGroupCheckoutPage(
  credentials: ChargebeeSite, lookup: GroupHostedPageBinding, now = new Date(),
): Promise<GroupCheckoutPageProgress> {
  validatedReadCredentials(credentials);
  const parsed = groupHostedPageBindingSchema.safeParse(lookup);
  if (!parsed.success) throw new GroupProviderRefusal("invalid_input", "Invalid Group checkout page binding.");
  const binding = parsed.data;
  if (binding.site !== credentials.site) {
    throw new GroupProviderRefusal("wrong_site", "Group checkout page belongs to a different configured site.");
  }
  if (binding.environment !== credentials.environment) {
    throw new GroupProviderRefusal("invalid_input", "Invalid Group checkout page environment.");
  }
  const body = await readProvider(credentials, `/hosted_pages/${idPath(binding.hostedPageId)}`, hostedPageResponseSchema);
  const page = body.hosted_page;
  if (page.id !== binding.hostedPageId) {
    throw new GroupProviderRefusal("invalid_response", "Provider hosted page did not match the stored page id.", 502);
  }
  if (page.pass_thru_content !== binding.checkoutIntentId) {
    throw new GroupProviderRefusal("binding_mismatch", "Provider hosted page is bound to a different checkout intent.");
  }
  let checkoutUrl: string | null = null;
  if (page.url != null) {
    if (new URL(page.url).origin !== `https://${credentials.site}.chargebee.com`) {
      throw new GroupProviderRefusal("invalid_response", "Provider hosted page URL is not on the configured billing site.", 502);
    }
    checkoutUrl = page.url;
  }
  const expiresAt = page.expires_at ?? null;
  let providerCustomerId = page.content?.customer?.id ?? null;
  let invoice: GroupProviderInvoice | null = null;
  const embeddedInvoiceId = page.content?.invoice?.id ?? null;
  if (page.state === "succeeded" && embeddedInvoiceId !== null) {
    invoice = await retrieveGroupInvoice(credentials, embeddedInvoiceId);
    providerCustomerId = invoice.customerId;
  }
  const canResume = (page.state === "created" || page.state === "requested")
    && checkoutUrl !== null && expiresAt !== null && expiresAt.getTime() > now.getTime();
  return {
    site: binding.site, environment: binding.environment, orderId: binding.orderId,
    hostedPageId: binding.hostedPageId, checkoutIntentId: binding.checkoutIntentId,
    pageType: page.type, state: page.state, expiresAt, checkoutUrl, canResume,
    providerCustomerId, invoice,
  };
}
