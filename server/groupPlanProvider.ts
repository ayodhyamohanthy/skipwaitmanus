/**
 * GROUP-provider: immutable shared components, never candidate identities.
 * Only existing one-time charge items are supported. Recurring plans (including
 * one added seat) cannot yet establish D-413's independent claim-start terms.
 * No two-page fallback, price override, subscription or entitlement is created.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { providerComponentSchema, type ProviderComponent } from "../shared/groupPlanPayment";
import { groupPlanVersionLabelSchema } from "../shared/groupPlanPolicy";
import {
  groupPlanCurrencySchema, groupPlanEnvironmentSchema, groupPlanIdSchema,
  groupPlanMinorSchema, groupPlanSiteSchema,
} from "../shared/groupPlanStates";
import { ChargebeeApiError, chargebeeRequest, type ChargebeeSite } from "./chargebeeApi";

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
});
export type GroupCheckoutRequest = z.infer<typeof groupCheckoutRequestSchema>;
export type GroupCheckoutPage = {
  kind: "one_time";
  components: readonly ProviderComponent[];
  idempotencyKey: string;
};
export type GroupCheckoutPlan = { pages: [GroupCheckoutPage]; requiresSeparatePages: false; discountAmount: number };

type RefusalCode = "invalid_input" | "wrong_site" | "policy_unresolved" | "unsupported_composition"
  | "invalid_response" | "provider_error" | "provider_timeout" | "provider_unavailable";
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
  if (order.components.some(component => component.kind !== "one_time" || component.purpose !== "referrals")) {
    throw new GroupProviderRefusal("unsupported_composition", "Group plan terms starting independently on candidate claim are not supported. No checkout was opened.");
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
  return { pages: [{ kind: "one_time", components: order.components, idempotencyKey: intentKey(order) }],
    requiresSeparatePages: false, discountAmount: order.discountAmount };
}

/** Exact current checkout_one_time_for_items fields; no price override or recurring serializer. */
function pageForm(order: GroupCheckoutRequest): URLSearchParams {
  const form = new URLSearchParams();
  order.components.forEach((component, index) => {
    form.set(`item_prices[item_price_id][${index}]`, component.itemPriceId);
    form.set(`item_prices[quantity][${index}]`, String(component.quantity));
  });
  form.set("currency_code", order.currency);
  if (order.discountAmount > 0) {
    form.set("discounts[apply_on][0]", "invoice_amount");
    form.set("discounts[amount][0]", String(order.discountAmount));
  }
  form.set("customer[id]", order.customer.id);
  if (order.customer.email) form.set("customer[email]", order.customer.email);
  if (order.customer.firstName) form.set("customer[first_name]", order.customer.firstName);
  if (order.customer.lastName) form.set("customer[last_name]", order.customer.lastName);
  if (order.billingCountry === "IN") form.set("billing_address[country]", "IN");
  form.set("redirect_url", order.redirectUrl);
  form.set("cancel_url", order.cancelUrl);
  form.set("pass_thru_content", order.checkoutIntentId);
  return form;
}
/** Direct serialization has exactly the same support and input guards as HTTP. */
export function groupPageForm(input: GroupCheckoutRequest, configuredSite: string): URLSearchParams {
  return pageForm(validatedOrder(input, configuredSite));
}

export type GroupHostedPage = {
  kind: "one_time"; hostedPageId: string; checkoutUrl: string;
  site: string; environment: "test" | "live"; orderId: string;
  expectedProviderCustomerId: string; componentIds: string[]; idempotencyKey: string;
};

/**
 * One request only; no automatic retries. Same immutable intent replays within
 * Chargebee's 30-minute window. Caller must persist/reconcile uncertain intents
 * beyond that window, and verify actual customer/invoice evidence at settlement:
 * Chargebee may create a different customer if customer[id] was not found.
 */
export async function createGroupCheckoutPages(credentials: ChargebeeSite, input: GroupCheckoutRequest): Promise<GroupHostedPage[]> {
  const order = validatedOrder(input, credentials.site);
  if (credentials.environment !== order.environment || !credentials.apiKey?.trim()) {
    throw new GroupProviderRefusal("invalid_input", "Invalid Group checkout configuration or environment.");
  }
  const idempotencyKey = intentKey(order);
  const hostedPageSchema = z.object({ hosted_page: z.object({ id: identity(70), url: httpsUrl.refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === `https://${credentials.site}.chargebee.com`;
  }) }) });
  try {
    const body = await chargebeeRequest(credentials, {
      method: "POST", path: "/hosted_pages/checkout_one_time_for_items", form: pageForm(order),
      timeoutMs: 25_000, idempotencyKey,
    }, hostedPageSchema);
    return [{ kind: "one_time", hostedPageId: body.hosted_page.id, checkoutUrl: body.hosted_page.url,
      site: order.site, environment: order.environment, orderId: order.orderId,
      expectedProviderCustomerId: order.customer.id, componentIds: order.components.map(component => component.id), idempotencyKey }];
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
