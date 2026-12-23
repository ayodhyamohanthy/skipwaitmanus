/**
 * GROUP-checkout (packet §6.5, D-413, D-475, D-522): disabled route factory
 * and service. Buyer confirmation binds the exact quote, recipients and
 * durable order before any provider price read or hosted-page creation.
 *
 * Order of checks, with zero page-provider calls on every refusal:
 *  1. GROUP_PLAN_ENABLED (both declared flags parse) and strict buyer input;
 *  2. buyer-scoped group/order/allocations under the established lock order;
 *  3. current approved policy, catalog fingerprint, line prices, bands and
 *     application gate;
 *  4. one page per component (the migrated `(site, environment, providerPageId)`
 *     index can hold one row; a multi-component page is kept refused);
 *  5. atomic site/plan founding reservation (counter, then memberships);
 *  6. persist the immutable intent (order `creating_checkout` + components)
 *     before the provider price read;
 *  7. provider price verdict, then one hosted page per component;
 *  8. persist every page binding before returning any URL; response loss
 *     replays the same key inside the provider's replay window, and an old
 *     unbound key never silently opens another chargeable page.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  canonicalPeople, groupPlanAllocations, groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents, users,
} from "../drizzle/schema";
import {
  bandedPlanCatalogPrice, bandedReferralCatalogPrice, BANDED_CATALOG_CURRENCIES, type BandedCatalogPrice,
} from "../shared/bandedCatalog";
import {
  groupPlanQuoteConfirmationInputSchema, groupPlanQuoteSchema, serializeGroupPlanQuoteFingerprintInput,
  type GroupPlanQuote,
} from "../shared/groupPlanQuote";
import {
  groupPlanIdSchema, groupPlanInstantSchema, type GroupPlanAllocation,
  type GroupPlanOrder,
} from "../shared/groupPlan";
import { providerComponentSchema, type ProviderComponent } from "../shared/groupPlanPayment";
import type { GroupPlanOrderState } from "../shared/groupPlanStates";
import {
  BAND_LEVELS, PLAN_FAMILY_IDS, REFERRAL_LEVELS, planFamilyEntry, type PlanFamilyId,
} from "../shared/planFamily";
import {
  decodeGroupPlanAllocation, decodeGroupPlanOrder, groupPlanBuyerScopeSchema,
  type GroupPlanBuyerScope, type GroupPlanDb,
} from "./groupPlanStore";
import {
  GroupProviderRefusal, createGroupCheckoutPages, groupCheckoutRequestSchema, planGroupCheckout,
  retrieveGroupCheckoutPage,
  type GroupCheckoutPageProgress, type GroupCheckoutPlan, type GroupCheckoutRequest,
  type GroupHostedPage, type GroupHostedPageBinding,
} from "./groupPlanProvider";
import {
  GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_VERSION, GROUP_PLAN_CATALOG_WITNESS,
  GROUP_PLAN_POLICY_VERSION, groupPlanCatalogFingerprint,
} from "./groupPlanQuote";
import { readGroupPlanFlags } from "./groupPlanFlags";
import type { GroupPlanFounding, GroupPlanFoundingSeat } from "./groupPlanFounding";
import { retrieveItemPrice, type ProviderItemPrice } from "./chargebeeSubscriptionApi";
import type { ChargebeeSite } from "./chargebeeApi";

export const GROUP_PLAN_CHECKOUT_RESERVATION_TTL_MS = 6 * 60 * 60 * 1000;
export const GROUP_PLAN_CHECKOUT_REPLAY_WINDOW_MS = 25 * 60 * 1000;
export const GROUP_PLAN_CHECKOUT_BODY_LIMIT = 1024 * 1024;

export const GROUP_PLAN_CHECKOUT_REFUSAL_STATUS = {
  not_available: 404, not_found: 404, invalid_input: 400, account_unavailable: 403,
  quote_changed: 409, idempotency_conflict: 409, group_terms_unconfirmed: 409,
  founding_full: 409, checkout_key_used: 409, unsupported_composition: 409,
  requires_review: 409, invalid_transition: 409, provider_error: 502,
  provider_timeout: 503, provider_unavailable: 503,
} as const;
export type GroupPlanCheckoutRefusalCode = keyof typeof GROUP_PLAN_CHECKOUT_REFUSAL_STATUS;

export const GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE: Record<GroupPlanCheckoutRefusalCode, string> = {
  not_available: "Group Plan checkout is not available right now.",
  not_found: "That group order could not be found.",
  invalid_input: "Choose a valid group order checkout request.",
  account_unavailable: "This account cannot start a group checkout right now.",
  quote_changed: "The group order quote changed or expired. Review the latest quote before paying.",
  idempotency_conflict: "This checkout key was already used for a different group order request.",
  group_terms_unconfirmed: "Group Plan terms are not confirmed for this order yet. Nothing has been charged.",
  founding_full: "Founding places for this plan are taken. Nothing has been charged.",
  checkout_key_used: "This checkout was already started or expired. Start a new checkout; nothing has been charged.",
  unsupported_composition: "This group order composition cannot be checked out yet. Nothing has been charged.",
  requires_review: "The checkout was created but its binding could not be saved. Retry to recover the same checkout; nothing was charged twice.",
  invalid_transition: "This group order cannot start checkout in its current state.",
  provider_error: "The payment provider could not open the checkout. Retry to reconcile the same checkout.",
  provider_timeout: "The payment provider timed out. Retry to reconcile the same checkout before starting another.",
  provider_unavailable: "Payments are not available right now. Retry to reconcile the same checkout.",
};

const identity = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_.:-]+$/);
const text = z.string().min(1).max(150)
  .refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const httpsUrl = (max: number) => z.string().url().max(max).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.hash
    && !/[\s\u0000-\u001f\u007f]/.test(value);
});
const checkoutCustomerSchema = z.strictObject({
  id: identity(50),
  email: z.email().max(70).optional(),
  firstName: text.optional(),
  lastName: text.optional(),
}).readonly();
export type GroupPlanCheckoutCustomer = z.infer<typeof checkoutCustomerSchema>;

/** Buyer confirmation input; the quote snapshot is verified by its digest, never trusted for amounts. */
export const groupPlanCheckoutInputSchema = z.strictObject({
  checkoutIntentId: identity(200),
  quote: groupPlanQuoteSchema,
  confirmation: groupPlanQuoteConfirmationInputSchema,
  customer: checkoutCustomerSchema,
  redirectUrl: httpsUrl(250),
  cancelUrl: httpsUrl(250),
  billingCountry: z.enum(["IN", "INTL"]),
}).readonly();
export type GroupPlanCheckoutInput = z.infer<typeof groupPlanCheckoutInputSchema>;

export type GroupPlanCheckoutStoreErrorCode = "not_found" | "conflict" | "page_binding_conflict";
export class GroupPlanCheckoutStoreError extends Error {
  constructor(readonly code: GroupPlanCheckoutStoreErrorCode) {
    super(code);
    this.name = "GroupPlanCheckoutStoreError";
  }
}

export type GroupPlanCheckoutPageBinding = {
  readonly hostedPageId: string;
  readonly componentIds: readonly string[];
};
export type GroupPlanCheckoutOrderSnapshot = {
  readonly groupId: string;
  readonly buyerCanonicalPersonId: number;
  readonly order: GroupPlanOrder;
  readonly allocations: readonly GroupPlanAllocation[];
  readonly components: readonly ProviderComponent[];
};
export type GroupPlanCheckoutOrderTransaction = GroupPlanCheckoutOrderSnapshot & {
  setOrderState(expected: GroupPlanOrderState, next: GroupPlanOrderState, now: string): Promise<void>;
  insertComponents(components: readonly ProviderComponent[]): Promise<void>;
  bindPages(pages: readonly GroupPlanCheckoutPageBinding[], now: string): Promise<void>;
  discardIntent(componentIds: readonly string[], now: string): Promise<void>;
};
export type GroupPlanCheckoutStore = {
  /** Locks group -> order -> allocations -> components for this buyer, site and environment. */
  withOrder<T>(
    scope: GroupPlanBuyerScope,
    orderId: string,
    run: (transaction: GroupPlanCheckoutOrderTransaction) => Promise<T>,
  ): Promise<T>;
};

export type GroupPlanCheckoutPriceVerdict = "available" | "missing" | "unknown";
export type GroupPlanCheckoutProvider = {
  readonly site: string;
  readonly environment: "test" | "live";
  readonly plan: (input: GroupCheckoutRequest, configuredSite: string) => GroupCheckoutPlan;
  readonly verifyPrices: (input: GroupCheckoutRequest) => Promise<GroupPlanCheckoutPriceVerdict>;
  readonly createPages: (input: GroupCheckoutRequest) => Promise<GroupHostedPage[]>;
  readonly retrievePage: (lookup: GroupHostedPageBinding, now: Date) => Promise<GroupCheckoutPageProgress>;
};

export type GroupPlanCheckoutPageResult = {
  readonly hostedPageId: string;
  readonly checkoutUrl: string | null;
  readonly componentId: string;
  readonly state: "pending_payment" | "created" | "requested" | "succeeded" | "cancelled" | "acknowledged";
};
export type GroupPlanCheckoutSuccess = {
  readonly ok: true;
  readonly orderId: string;
  readonly checkoutIntentId: string;
  readonly checkoutUrl: string | null;
  readonly hostedPageId: string | null;
  readonly pageIdempotencyKey: string | null;
  readonly replayed: boolean;
  readonly pages: readonly GroupPlanCheckoutPageResult[];
};
export type GroupPlanCheckoutRefusal = {
  readonly ok: false;
  readonly code: GroupPlanCheckoutRefusalCode;
  readonly status: number;
  readonly error: string;
};
export type GroupPlanCheckoutResult = GroupPlanCheckoutSuccess | GroupPlanCheckoutRefusal;

export type GroupPlanCheckoutDeps = {
  readonly store: GroupPlanCheckoutStore;
  readonly provider: GroupPlanCheckoutProvider;
  readonly founding: GroupPlanFounding;
  readonly enabled?: () => boolean;
  readonly applicationApproved?: (input: {
    email: string; plan: PlanFamilyId; groupId: string; orderId: string;
  }) => Promise<boolean>;
  readonly now?: () => Date;
};
export type GroupPlanCheckoutService = {
  start(input: { scope: GroupPlanBuyerScope; orderId: string; input: unknown }): Promise<GroupPlanCheckoutResult>;
  recover(input: { scope: GroupPlanBuyerScope; orderId: string; input: unknown }): Promise<GroupPlanCheckoutResult>;
};

function refuse(code: GroupPlanCheckoutRefusalCode): GroupPlanCheckoutRefusal {
  return { ok: false, code, status: GROUP_PLAN_CHECKOUT_REFUSAL_STATUS[code], error: GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE[code] };
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
function deterministicUuid(key: string): string {
  const hex = sha256(key);
  const variant = "89ab"[Number.parseInt(hex[16]!, 16) & 3]!;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function samePrice(actual: GroupPlanQuote["fingerprintInput"]["lines"][number]["price"], expected: BandedCatalogPrice): boolean {
  if (actual.kind !== expected.kind || actual.currency !== expected.currency || actual.amount !== expected.amount
    || actual.itemPriceId !== expected.itemPriceId) return false;
  if (actual.kind === "banded_plan" && expected.kind === "banded_plan") {
    return actual.plan === expected.plan && actual.interval === expected.interval;
  }
  if (actual.kind === "banded_referral" && expected.kind === "banded_referral") {
    return actual.level === expected.level;
  }
  return false;
}

function comparableComponent(component: ProviderComponent): string {
  return JSON.stringify({
    id: component.id, orderId: component.orderId, site: component.site, environment: component.environment,
    purpose: component.purpose, kind: component.kind, itemPriceId: component.itemPriceId,
    quantity: component.quantity, amount: component.amount, currency: component.currency,
    state: component.state, idempotencyKey: component.idempotencyKey,
    providerCustomerId: component.providerCustomerId, providerPageId: component.providerPageId,
    providerInvoiceId: component.providerInvoiceId, providerSubscriptionId: component.providerSubscriptionId,
    termStart: component.termStart, termEnd: component.termEnd, paidAt: component.paidAt,
    createdAt: component.createdAt, updatedAt: component.updatedAt,
  });
}
function immutableComponent(component: ProviderComponent): string {
  return JSON.stringify({
    id: component.id, orderId: component.orderId, site: component.site, environment: component.environment,
    purpose: component.purpose, kind: component.kind, itemPriceId: component.itemPriceId,
    quantity: component.quantity, amount: component.amount, currency: component.currency,
    idempotencyKey: component.idempotencyKey, providerCustomerId: component.providerCustomerId,
  });
}
function sameComponentSet(left: readonly ProviderComponent[], right: readonly ProviderComponent[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort((x, y) => x.id.localeCompare(y.id));
  const b = [...right].sort((x, y) => x.id.localeCompare(y.id));
  return a.every((component, index) => immutableComponent(component) === immutableComponent(b[index]!));
}
type Prepared = {
  readonly input: GroupPlanCheckoutInput;
  readonly request: GroupCheckoutRequest;
  readonly components: readonly ProviderComponent[];
};
type LocalResult =
  | { readonly ok: true; readonly prepared: Prepared; readonly seats: readonly GroupPlanFoundingSeat[] }
  | { readonly ok: false; readonly refusal: GroupPlanCheckoutRefusal };

async function localCheck(
  input: GroupPlanCheckoutInput,
  snapshot: GroupPlanCheckoutOrderSnapshot,
  scope: GroupPlanBuyerScope,
  provider: GroupPlanCheckoutProvider,
  applicationApproved: GroupPlanCheckoutDeps["applicationApproved"],
  now: Date,
  existingComponents: readonly ProviderComponent[],
): Promise<LocalResult> {
  const { order, allocations, groupId, buyerCanonicalPersonId } = snapshot;
  if (order.site !== scope.site || order.environment !== scope.environment
    || order.buyerCanonicalPersonId !== buyerCanonicalPersonId || order.groupId !== groupId
    || allocations.some(allocation => allocation.groupId !== order.groupId || allocation.orderId !== order.id
      || allocation.buyerCanonicalPersonId !== order.buyerCanonicalPersonId)) {
    return { ok: false, refusal: refuse("not_found") };
  }
  if (order.state === "draft") return { ok: false, refusal: refuse("quote_changed") };
  if (order.state === "cancelled") return { ok: false, refusal: refuse("invalid_transition") };
  if (provider.site !== order.site || provider.environment !== order.environment) return { ok: false, refusal: refuse("invalid_input") };
  if (order.quoteFingerprint === null) return { ok: false, refusal: refuse("quote_changed") };

  const quote = input.quote.fingerprintInput;
  const calculated = sha256(serializeGroupPlanQuoteFingerprintInput(input.quote.fingerprintInput));
  if (calculated !== input.quote.fingerprint || input.quote.fingerprint !== input.confirmation.fingerprint
    || input.confirmation.fingerprint !== order.quoteFingerprint || input.confirmation.quoteId !== quote.quoteId) {
    return { ok: false, refusal: refuse("quote_changed") };
  }
  if (order.policyVersion !== GROUP_PLAN_POLICY_VERSION
    || quote.policy.policyVersion !== GROUP_PLAN_POLICY_VERSION
    || JSON.stringify(quote.policy) !== JSON.stringify(GROUP_PLAN_APPROVED_POLICY)) {
    return { ok: false, refusal: refuse("group_terms_unconfirmed") };
  }
  const catalogFingerprint = groupPlanCatalogFingerprint();
  if (order.catalogVersion !== GROUP_PLAN_CATALOG_VERSION
    || quote.catalog.version !== GROUP_PLAN_CATALOG_VERSION
    || quote.catalog.fingerprint !== GROUP_PLAN_CATALOG_WITNESS.fingerprint
    || quote.catalog.fingerprint !== catalogFingerprint
    || GROUP_PLAN_CATALOG_WITNESS.fingerprint !== catalogFingerprint) {
    return { ok: false, refusal: refuse("group_terms_unconfirmed") };
  }
  if (quote.intent.orderId !== order.id || quote.intent.kind !== order.kind.kind
    || (quote.intent.kind === "addition"
      && (quote.intent.groupId !== order.groupId || order.kind.kind !== "addition" || order.kind.groupId !== order.groupId))
    || quote.site !== order.site || quote.environment !== order.environment
    || quote.currency !== order.currency || quote.billingRoute !== order.billingRoute
    || JSON.stringify(quote.recipients) !== JSON.stringify(order.recipients)
    || quote.subtotal !== order.subtotal || quote.discount !== order.discount || quote.total !== order.total) {
    return { ok: false, refusal: refuse("quote_changed") };
  }
  if (existingComponents.length === 0
    && (now.getTime() < Date.parse(quote.issuedAt) || now.getTime() >= Date.parse(quote.expiresAt))) {
    return { ok: false, refusal: refuse("quote_changed") };
  }
  if ((input.billingCountry === "IN") !== (order.currency === "INR")) {
    return { ok: false, refusal: refuse("invalid_input") };
  }
  if (allocations.length !== quote.recipients.length) return { ok: false, refusal: refuse("quote_changed") };
  const sortedAllocations = [...allocations].sort((left, right) => left.recipientIndex - right.recipientIndex);
  for (let index = 0; index < sortedAllocations.length; index += 1) {
    const allocation = sortedAllocations[index]!;
    const recipient = quote.recipients[index];
    if (!recipient || allocation.recipientIndex !== index || allocation.normalizedEmail !== recipient.email
      || allocation.plan !== recipient.plan || JSON.stringify(allocation.extras) !== JSON.stringify(recipient.extras)
      || allocation.currency !== quote.currency) {
      return { ok: false, refusal: refuse("quote_changed") };
    }
    const lines = quote.lines.filter(line => line.email === recipient.email);
    const sums = lines.reduce((sum, line) => ({
      subtotal: sum.subtotal + line.subtotal, discount: sum.discount + line.discount, total: sum.total + line.total,
    }), { subtotal: 0, discount: 0, total: 0 });
    if (sums.subtotal !== allocation.amountShare.subtotal || sums.discount !== allocation.amountShare.discount
      || sums.total !== allocation.amountShare.total) {
      return { ok: false, refusal: refuse("quote_changed") };
    }
  }
  for (const recipient of quote.recipients) {
    for (const extra of recipient.extras) {
      if (!BAND_LEVELS[recipient.plan].includes(extra.level)) return { ok: false, refusal: refuse("quote_changed") };
    }
  }
  for (const line of quote.lines) {
    const expected = line.price.kind === "banded_plan"
      ? bandedPlanCatalogPrice(line.price.plan, quote.currency)
      : bandedReferralCatalogPrice(line.price.level, quote.currency);
    if (!samePrice(line.price, expected)) return { ok: false, refusal: refuse("group_terms_unconfirmed") };
  }
  for (const recipient of quote.recipients) {
    if (!planFamilyEntry(recipient.plan).byApplication) continue;
    if (!applicationApproved) return { ok: false, refusal: refuse("group_terms_unconfirmed") };
    let approved = false;
    try {
      approved = await applicationApproved({
        email: recipient.email, plan: recipient.plan, groupId: order.groupId, orderId: order.id,
      });
    } catch {
      approved = false;
    }
    if (!approved) return { ok: false, refusal: refuse("group_terms_unconfirmed") };
  }

  const grouped = new Map<string, {
    purpose: "plan" | "referrals"; kind: "recurring" | "one_time";
    itemPriceId: string; quantity: number; amount: number; discount: number;
  }>();
  for (const line of quote.lines) {
    const purpose = line.price.kind === "banded_plan" ? "plan" as const : "referrals" as const;
    const kind = purpose === "plan" ? "recurring" as const : "one_time" as const;
    const descriptor = `${purpose}|${kind}|${line.price.itemPriceId}|${quote.currency}`;
    const previous = grouped.get(descriptor);
    const quantity = (previous?.quantity ?? 0) + line.quantity;
    const amount = (previous?.amount ?? 0) + line.total;
    const discount = (previous?.discount ?? 0) + line.discount;
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 4_294_967_295
      || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(discount) || discount < 0) {
      return { ok: false, refusal: refuse("quote_changed") };
    }
    grouped.set(descriptor, { purpose, kind, itemPriceId: line.price.itemPriceId, quantity, amount, discount });
  }
  const timestamp = groupPlanInstantSchema.parse(now.toISOString());
  const requestFingerprint = sha256(JSON.stringify({
    version: 1,
    site: order.site, environment: order.environment, orderId: order.id,
    quoteId: quote.quoteId, quoteFingerprint: input.quote.fingerprint,
    confirmation: { quoteId: input.confirmation.quoteId, fingerprint: input.confirmation.fingerprint },
    policyVersion: order.policyVersion, catalogVersion: order.catalogVersion,
    currency: order.currency, discountAmount: order.discount,
    checkoutIntentId: input.checkoutIntentId, billingCountry: input.billingCountry,
    customer: input.customer, redirectUrl: input.redirectUrl, cancelUrl: input.cancelUrl,
    components: Array.from(grouped.entries()).map(([descriptor, component]) => ({ descriptor, ...component })),
  }));
  const components: ProviderComponent[] = Array.from(grouped.entries()).map(([descriptor, component]) => providerComponentSchema.parse({
    version: 1,
    id: deterministicUuid(`group-checkout-component|${order.id}|${order.quoteFingerprint}|${descriptor}`),
    orderId: order.id, site: order.site, environment: order.environment,
    purpose: component.purpose, kind: component.kind, itemPriceId: component.itemPriceId,
    quantity: component.quantity, amount: component.amount, currency: order.currency,
    state: "creating_checkout",
    idempotencyKey: sha256(JSON.stringify({ version: 1, requestFingerprint, descriptor })),
    providerCustomerId: input.customer.id,
    providerPageId: null, providerInvoiceId: null, providerSubscriptionId: null,
    termStart: null, termEnd: null, paidAt: null, createdAt: timestamp, updatedAt: timestamp,
  }));
  const sum = components.reduce((total, component) => total + BigInt(component.amount), BigInt(0));
  if (sum !== BigInt(order.total)) return { ok: false, refusal: refuse("quote_changed") };
  // GROUP-qa gap 2: each component's hosted page carries its own share of the approved discount.
  const componentDiscounts: Record<string, number> = {};
  let discountSum = 0;
  for (const [descriptor, component] of Array.from(grouped.entries())) {
    const id = deterministicUuid(`group-checkout-component|${order.id}|${order.quoteFingerprint}|${descriptor}`);
    componentDiscounts[id] = component.discount;
    discountSum += component.discount;
  }
  if (discountSum !== order.discount) return { ok: false, refusal: refuse("quote_changed") };
  const parsedRequest = groupCheckoutRequestSchema.safeParse({
    site: order.site, environment: order.environment, orderId: order.id, policyVersion: order.policyVersion,
    currency: order.currency, components, discountAmount: order.discount, componentDiscounts,
    checkoutIntentId: input.checkoutIntentId, redirectUrl: input.redirectUrl, cancelUrl: input.cancelUrl,
    billingCountry: input.billingCountry, customer: input.customer,
  });
  if (!parsedRequest.success) return { ok: false, refusal: refuse("invalid_input") };
  const seats: GroupPlanFoundingSeat[] = quote.recipients.map((recipient, recipientIndex) => ({
    recipientIndex, plan: recipient.plan,
  }));
  return { ok: true, prepared: { input, request: parsedRequest.data, components }, seats };
}

type PlannedPage = { readonly idempotencyKey: string; readonly componentId: string };
const pageKindSchema = z.enum(["one_time", "subscription"]);
/** A recurring plan component opens a subscription checkout; a one-time referrals component a one-time page. */
const expectedPageKind = (component: ProviderComponent): "one_time" | "subscription" =>
  component.kind === "recurring" ? "subscription" : "one_time";
const expectedPageType = (component: ProviderComponent): "checkout_one_time" | "checkout_new" =>
  component.kind === "recurring" ? "checkout_new" : "checkout_one_time";
const plannedComponentPageSchema = z.object({
  kind: pageKindSchema,
  components: z.array(providerComponentSchema).min(1).max(50),
  idempotencyKey: z.string().min(1).max(100),
}).readonly();
const plannedCheckoutSchema = z.object({
  pages: z.array(plannedComponentPageSchema).min(1).max(50),
  requiresSeparatePages: z.boolean(),
  discountAmount: z.number().int().nonnegative(),
}).readonly();
function planFor(
  request: GroupCheckoutRequest,
  provider: GroupPlanCheckoutProvider,
): { readonly ok: true; readonly pages: readonly PlannedPage[] } | { readonly ok: false; readonly refusal: GroupPlanCheckoutRefusal } {
  let raw: unknown;
  try {
    raw = provider.plan(request, provider.site);
  } catch (error) {
    if (error instanceof GroupProviderRefusal) {
      if (error.code === "unsupported_composition") return { ok: false, refusal: refuse("unsupported_composition") };
      if (error.code === "policy_unresolved") return { ok: false, refusal: refuse("group_terms_unconfirmed") };
      if (error.code === "invalid_input" || error.code === "wrong_site") return { ok: false, refusal: refuse("invalid_input") };
      if (error.code === "provider_timeout") return { ok: false, refusal: refuse("provider_timeout") };
      if (error.code === "provider_error") return { ok: false, refusal: refuse("provider_error") };
      return { ok: false, refusal: refuse("provider_unavailable") };
    }
    return { ok: false, refusal: refuse("provider_unavailable") };
  }
  const parsed = plannedCheckoutSchema.safeParse(raw);
  if (!parsed.success || parsed.data.discountAmount !== request.discountAmount) {
    return { ok: false, refusal: refuse("provider_unavailable") };
  }
  const byId = new Map(request.components.map(component => [component.id, component]));
  const seen = new Set<string>(), keys = new Set<string>();
  const pages: PlannedPage[] = [];
  for (const page of parsed.data.pages) {
    // The migrated page index stores one component per provider page.
    if (page.components.length !== 1) return { ok: false, refusal: refuse("unsupported_composition") };
    if (keys.has(page.idempotencyKey)) return { ok: false, refusal: refuse("provider_unavailable") };
    keys.add(page.idempotencyKey);
    const component = page.components[0]!;
    const expected = byId.get(component.id);
    if (!expected || seen.has(component.id) || comparableComponent(component) !== comparableComponent(expected)
      || page.kind !== expectedPageKind(expected)) {
      return { ok: false, refusal: refuse("provider_unavailable") };
    }
    seen.add(component.id);
    pages.push({ idempotencyKey: page.idempotencyKey, componentId: component.id });
  }
  if (seen.size !== byId.size || pages.length === 0) return { ok: false, refusal: refuse("provider_unavailable") };
  return { ok: true, pages };
}

const hostedPageSchema = z.strictObject({
  kind: pageKindSchema,
  hostedPageId: z.string().trim().min(1).max(255).refine(value => value === value.trim()),
  checkoutUrl: httpsUrl(2048),
  site: z.string().min(1).max(50),
  environment: z.enum(["test", "live"]),
  orderId: groupPlanIdSchema,
  expectedProviderCustomerId: z.string().trim().min(1).max(255),
  componentIds: z.array(groupPlanIdSchema).min(1).max(50),
  idempotencyKey: z.string().min(1).max(100),
}).readonly();
type CreatedPage = { readonly planned: PlannedPage; readonly hostedPageId: string; readonly checkoutUrl: string };
function validateCreatedPages(
  raw: unknown,
  request: GroupCheckoutRequest,
  planned: readonly PlannedPage[],
): { readonly ok: true; readonly pages: readonly CreatedPage[] } | { readonly ok: false } {
  const parsed = z.array(hostedPageSchema).min(1).max(50).safeParse(raw);
  if (!parsed.success || parsed.data.length !== planned.length) return { ok: false };
  const byKey = new Map(planned.map(page => [page.idempotencyKey, page]));
  const componentById = new Map(request.components.map(component => [component.id, component]));
  const seen = new Set<string>(), hostedIds = new Set<string>();
  const pages: CreatedPage[] = [];
  for (const page of parsed.data) {
    const expected = byKey.get(page.idempotencyKey);
    if (!expected || seen.has(page.idempotencyKey) || hostedIds.has(page.hostedPageId)) return { ok: false };
    const component = componentById.get(expected.componentId);
    if (!component || page.kind !== expectedPageKind(component)) return { ok: false };
    if (page.site !== request.site || page.environment !== request.environment || page.orderId !== request.orderId
      || page.expectedProviderCustomerId !== request.customer.id
      || page.componentIds.length !== 1 || page.componentIds[0] !== expected.componentId) return { ok: false };
    seen.add(page.idempotencyKey);
    hostedIds.add(page.hostedPageId);
    pages.push({ planned: expected, hostedPageId: page.hostedPageId, checkoutUrl: page.checkoutUrl });
  }
  if (seen.size !== planned.length) return { ok: false };
  return { ok: true, pages };
}

function mapProviderRefusal(error: unknown, phase: "create" | "retrieve"): GroupPlanCheckoutRefusal {
  if (error instanceof GroupProviderRefusal) {
    switch (error.code) {
      case "invalid_input":
      case "wrong_site":
        return refuse("invalid_input");
      case "policy_unresolved":
        return refuse("group_terms_unconfirmed");
      case "unsupported_composition":
        return refuse("unsupported_composition");
      case "provider_timeout":
        return refuse("provider_timeout");
      case "provider_error":
        return refuse("provider_error");
      case "provider_unavailable":
        return refuse("provider_unavailable");
      case "invalid_response":
      case "binding_mismatch":
        return refuse("requires_review");
      case "not_found":
        return phase === "retrieve" ? refuse("checkout_key_used") : refuse("provider_unavailable");
    }
  }
  return refuse("provider_unavailable");
}

function successFrom(
  orderId: string,
  checkoutIntentId: string,
  pages: readonly GroupPlanCheckoutPageResult[],
  replayed: boolean,
  pageIdempotencyKey: string | null,
): GroupPlanCheckoutSuccess {
  return {
    ok: true, orderId, checkoutIntentId,
    checkoutUrl: pages.find(page => page.checkoutUrl !== null)?.checkoutUrl ?? null,
    hostedPageId: pages[0]?.hostedPageId ?? null,
    pageIdempotencyKey, replayed, pages,
  };
}

export function createGroupPlanCheckout(deps: GroupPlanCheckoutDeps): GroupPlanCheckoutService {
  const nowOf = () => (deps.now ? deps.now() : new Date());
  const enabled = () => {
    try {
      if (deps.enabled) return deps.enabled();
      return readGroupPlanFlags().groupPlanEnabled;
    } catch {
      return false;
    }
  };

  async function priceVerdict(request: GroupCheckoutRequest):
  Promise<{ readonly ok: true } | { readonly ok: false; readonly refusal: GroupPlanCheckoutRefusal }> {
    try {
      const verdict = await deps.provider.verifyPrices(request);
      if (verdict === "available") return { ok: true };
      if (verdict === "missing") return { ok: false, refusal: refuse("quote_changed") };
      return { ok: false, refusal: refuse("provider_unavailable") };
    } catch {
      return { ok: false, refusal: refuse("provider_unavailable") };
    }
  }

  async function reserveFounding(
    orderId: string,
    prepared: Prepared,
    seats: readonly GroupPlanFoundingSeat[],
    buyerCanonicalPersonId: number,
    now: Date,
  ): Promise<{ readonly ok: true; readonly status: "reserved" | "existing" } | { readonly ok: false; readonly refusal: GroupPlanCheckoutRefusal }> {
    try {
      const result = await deps.founding.reserve({
        environment: prepared.request.environment, orderId,
        checkoutIntentId: prepared.request.checkoutIntentId, buyerCanonicalPersonId, seats,
        now, expiresAt: new Date(now.getTime() + GROUP_PLAN_CHECKOUT_RESERVATION_TTL_MS),
        replayNotBefore: new Date(now.getTime() - GROUP_PLAN_CHECKOUT_REPLAY_WINDOW_MS),
      });
      if (result.status === "reserved" || result.status === "existing") return { ok: true, status: result.status };
      if (result.status === "full") return { ok: false, refusal: refuse("founding_full") };
      return { ok: false, refusal: refuse("checkout_key_used") };
    } catch {
      return { ok: false, refusal: refuse("requires_review") };
    }
  }

  async function releaseFounding(
    orderId: string,
    prepared: Prepared,
    seats: readonly GroupPlanFoundingSeat[],
    now: Date,
  ): Promise<void> {
    try {
      await deps.founding.release({
        environment: prepared.request.environment, orderId,
        checkoutIntentId: prepared.request.checkoutIntentId, seats, now,
      });
    } catch {
      // The reservation expires on its own; recovery never blocks the response.
    }
  }

  async function discardIntent(
    scope: GroupPlanBuyerScope,
    orderId: string,
    prepared: Prepared,
    now: Date,
  ): Promise<boolean> {
    let discarded = false;
    try {
      await deps.store.withOrder(scope, orderId, async transaction => {
        if (transaction.order.state !== "creating_checkout") return;
        if (!sameComponentSet(transaction.components, prepared.components)) return;
        if (transaction.components.some(component => component.providerPageId !== null)) return;
        await transaction.discardIntent(prepared.components.map(component => component.id), groupPlanInstantSchema.parse(now.toISOString()));
        discarded = true;
      });
    } catch {
      // Leave the intent for recovery; no page was returned and no URL was opened.
    }
    return discarded;
  }

  async function retrieveBound(
    scope: GroupPlanBuyerScope,
    orderId: string,
    prepared: Prepared,
    components: readonly ProviderComponent[],
    now: Date,
  ): Promise<GroupPlanCheckoutResult> {
    const pages: GroupPlanCheckoutPageResult[] = [];
    for (const component of components) {
      const hostedPageId = component.providerPageId;
      if (hostedPageId === null) return refuse("requires_review");
      const binding: GroupHostedPageBinding = {
        site: prepared.request.site, environment: prepared.request.environment, orderId,
        checkoutIntentId: prepared.request.checkoutIntentId, hostedPageId,
      };
      let progress: GroupCheckoutPageProgress;
      try {
        progress = await deps.provider.retrievePage(binding, now);
      } catch (error) {
        return mapProviderRefusal(error, "retrieve");
      }
      if (!progress || progress.site !== binding.site || progress.environment !== binding.environment
        || progress.orderId !== binding.orderId || progress.hostedPageId !== binding.hostedPageId
        || progress.checkoutIntentId !== binding.checkoutIntentId || progress.pageType !== expectedPageType(component)) {
        return refuse("requires_review");
      }
      if (progress.canResume) {
        if (!progress.checkoutUrl) return refuse("requires_review");
        pages.push({ hostedPageId, checkoutUrl: progress.checkoutUrl, componentId: component.id, state: progress.state });
      } else if (progress.state === "succeeded" || progress.state === "acknowledged") {
        pages.push({ hostedPageId, checkoutUrl: null, componentId: component.id, state: progress.state });
      } else {
        return refuse("checkout_key_used");
      }
    }
    return successFrom(orderId, prepared.request.checkoutIntentId, pages, true, null);
  }

  async function createAndBind(
    scope: GroupPlanBuyerScope,
    orderId: string,
    prepared: Prepared,
    plannedPages: readonly PlannedPage[],
    replayed: boolean,
    now: Date,
  ): Promise<GroupPlanCheckoutResult> {
    let rawPages: unknown;
    try {
      rawPages = await deps.provider.createPages(prepared.request);
    } catch (error) {
      if (error instanceof GroupProviderRefusal) {
        const definite = ["invalid_input", "wrong_site", "policy_unresolved", "unsupported_composition"].includes(error.code);
        if (definite) {
          const discarded = await discardIntent(scope, orderId, prepared, now);
          if (discarded) {
            const seats = prepared.input.quote.fingerprintInput.recipients.map((recipient, recipientIndex) => ({
              recipientIndex, plan: recipient.plan,
            }));
            await releaseFounding(orderId, prepared, seats, now);
          }
        }
        return mapProviderRefusal(error, "create");
      }
      return refuse("provider_unavailable");
    }
    const validated = validateCreatedPages(rawPages, prepared.request, plannedPages);
    if (!validated.ok) return refuse("requires_review");
    try {
      await deps.store.withOrder(scope, orderId, async transaction => {
        if (transaction.order.state !== "creating_checkout"
          || transaction.components.length === 0 || !sameComponentSet(transaction.components, prepared.components)
          || transaction.components.some(component => component.providerPageId !== null)) {
          throw new GroupPlanCheckoutStoreError("conflict");
        }
        const instant = groupPlanInstantSchema.parse(now.toISOString());
        await transaction.bindPages(validated.pages.map(page => ({
          hostedPageId: page.hostedPageId, componentIds: [page.planned.componentId],
        })), instant);
        await transaction.setOrderState("creating_checkout", "pending_payment", instant);
      });
    } catch {
      return refuse("requires_review");
    }
    const pages: GroupPlanCheckoutPageResult[] = validated.pages.map(page => ({
      hostedPageId: page.hostedPageId, checkoutUrl: page.checkoutUrl,
      componentId: page.planned.componentId, state: "pending_payment",
    }));
    return successFrom(orderId, prepared.request.checkoutIntentId, pages, replayed,
      validated.pages.length === 1 ? validated.pages[0]!.planned.idempotencyKey : null);
  }

  async function run(
    scopeInput: unknown,
    orderIdInput: unknown,
    inputRaw: unknown,
    mode: "start" | "recover",
  ): Promise<GroupPlanCheckoutResult> {
    if (!enabled()) return refuse("not_available");
    const scopeParsed = groupPlanBuyerScopeSchema.safeParse(scopeInput);
    const orderIdParsed = groupPlanIdSchema.safeParse(orderIdInput);
    const inputParsed = groupPlanCheckoutInputSchema.safeParse(inputRaw);
    if (!scopeParsed.success || !orderIdParsed.success || !inputParsed.success) return refuse("invalid_input");
    const scope = scopeParsed.data;
    const orderId = orderIdParsed.data;
    const input = inputParsed.data;
    const now = nowOf();
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return refuse("invalid_input");

    type Flow =
      | { readonly kind: "refusal"; readonly refusal: GroupPlanCheckoutRefusal }
      | { readonly kind: "bound"; readonly prepared: Prepared; readonly components: readonly ProviderComponent[] }
      | { readonly kind: "fresh" | "replay"; readonly prepared: Prepared; readonly seats: readonly GroupPlanFoundingSeat[]; readonly buyerCanonicalPersonId: number };
    let flow: Flow;
    try {
      flow = await deps.store.withOrder(scope, orderId, async transaction => {
        const local = await localCheck(input, transaction, scope, deps.provider, deps.applicationApproved, now, transaction.components);
        if (!local.ok) return { kind: "refusal", refusal: local.refusal } as const;
        if (transaction.components.length > 0) {
          if (!sameComponentSet(transaction.components, local.prepared.components)) {
            return { kind: "refusal", refusal: refuse("idempotency_conflict") } as const;
          }
          const bound = transaction.components.filter(component => component.providerPageId !== null);
          if (bound.length > 0 && bound.length !== transaction.components.length) {
            return { kind: "refusal", refusal: refuse("requires_review") } as const;
          }
          if (bound.length === transaction.components.length) {
            return { kind: "bound", prepared: local.prepared, components: transaction.components } as const;
          }
          const elapsed = now.getTime() - Date.parse(transaction.components[0]!.createdAt);
          if (elapsed < 0 || elapsed > GROUP_PLAN_CHECKOUT_REPLAY_WINDOW_MS) {
            return { kind: "refusal", refusal: refuse("checkout_key_used") } as const;
          }
          return { kind: "replay", prepared: local.prepared, seats: local.seats, buyerCanonicalPersonId: transaction.buyerCanonicalPersonId } as const;
        }
        if (mode === "recover") return { kind: "refusal", refusal: refuse("not_found") } as const;
        if (transaction.order.state !== "quoted") {
          return {
            kind: "refusal",
            refusal: transaction.order.state === "draft" ? refuse("quote_changed") : refuse("invalid_transition"),
          } as const;
        }
        return {
          kind: "fresh", prepared: local.prepared, seats: local.seats,
          buyerCanonicalPersonId: transaction.buyerCanonicalPersonId,
        } as const;
      });
    } catch (error) {
      if (error instanceof GroupPlanCheckoutStoreError) {
        if (error.code === "not_found") return refuse("not_found");
        return refuse("requires_review");
      }
      return refuse("provider_unavailable");
    }
    if (flow.kind === "refusal") return flow.refusal;
    if (flow.kind === "bound") return retrieveBound(scope, orderId, flow.prepared, flow.components, now);

    const planned = planFor(flow.prepared.request, deps.provider);
    if (!planned.ok) return planned.refusal;

    if (flow.kind === "fresh") {
      const reserved = await reserveFounding(orderId, flow.prepared, flow.seats, flow.buyerCanonicalPersonId, now);
      if (!reserved.ok) return reserved.refusal;
      const createdReservation = reserved.status === "reserved";
      let persisted: { readonly ok: true } | { readonly ok: false; readonly refusal: GroupPlanCheckoutRefusal };
      try {
        persisted = await deps.store.withOrder(scope, orderId, async transaction => {
          const local = await localCheck(input, transaction, scope, deps.provider, deps.applicationApproved, now, transaction.components);
          if (!local.ok) return { ok: false, refusal: local.refusal };
          if (transaction.components.length > 0) return { ok: false, refusal: refuse("idempotency_conflict") };
          if (transaction.order.state !== "quoted") return { ok: false, refusal: refuse("invalid_transition") };
          if (!sameComponentSet(local.prepared.components, flow.prepared.components)) {
            return { ok: false, refusal: refuse("quote_changed") };
          }
          await transaction.insertComponents(local.prepared.components);
          await transaction.setOrderState("quoted", "creating_checkout", groupPlanInstantSchema.parse(now.toISOString()));
          return { ok: true } as const;
        });
      } catch (error) {
        persisted = {
          ok: false,
          refusal: refuse(error instanceof GroupPlanCheckoutStoreError && error.code === "conflict" ? "idempotency_conflict" : "requires_review"),
        };
      }
      if (!persisted.ok) {
        if (createdReservation) await releaseFounding(orderId, flow.prepared, flow.seats, now);
        return persisted.refusal;
      }
      const verdict = await priceVerdict(flow.prepared.request);
      if (!verdict.ok) {
        const discarded = await discardIntent(scope, orderId, flow.prepared, now);
        if (discarded) await releaseFounding(orderId, flow.prepared, flow.seats, now);
        return verdict.refusal;
      }
      return createAndBind(scope, orderId, flow.prepared, planned.pages, false, now);
    }

    const reserved = await reserveFounding(orderId, flow.prepared, flow.seats, flow.buyerCanonicalPersonId, now);
    if (!reserved.ok) return reserved.refusal;
    return createAndBind(scope, orderId, flow.prepared, planned.pages, true, now);
  }

  return {
    start: ({ scope, orderId, input }) => run(scope, orderId, input, "start"),
    recover: ({ scope, orderId, input }) => run(scope, orderId, input, "recover"),
  };
}

function decodeStoredComponent(row: typeof groupPlanPaymentComponents.$inferSelect): ProviderComponent {
  const quantity = Number(row.quantity), amount = Number(row.amount);
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(amount)) {
    throw new GroupPlanCheckoutStoreError("conflict");
  }
  return providerComponentSchema.parse({
    version: 1, id: row.id, orderId: row.orderId, site: row.site, environment: row.environment,
    purpose: row.purpose, kind: row.kind, itemPriceId: row.itemPriceId,
    quantity, amount, currency: row.currency, state: row.state, idempotencyKey: row.idempotencyKey,
    providerCustomerId: row.providerCustomerId, providerPageId: row.providerPageId,
    providerInvoiceId: row.providerInvoiceId, providerSubscriptionId: row.providerSubscriptionId,
    termStart: row.termStart?.toISOString() ?? null, termEnd: row.termEnd?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  });
}
function componentRow(component: ProviderComponent): typeof groupPlanPaymentComponents.$inferInsert {
  return {
    id: component.id, orderId: component.orderId, site: component.site, environment: component.environment,
    purpose: component.purpose, kind: component.kind, itemPriceId: component.itemPriceId,
    quantity: BigInt(component.quantity), amount: BigInt(component.amount), currency: component.currency,
    state: component.state, idempotencyKey: component.idempotencyKey,
    providerCustomerId: component.providerCustomerId, providerPageId: component.providerPageId,
    providerInvoiceId: component.providerInvoiceId, providerSubscriptionId: component.providerSubscriptionId,
    termStart: component.termStart === null ? null : new Date(component.termStart),
    termEnd: component.termEnd === null ? null : new Date(component.termEnd),
    paidAt: component.paidAt === null ? null : new Date(component.paidAt),
    createdAt: new Date(component.createdAt), updatedAt: new Date(component.updatedAt),
  };
}

function isDuplicateKey(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current === "object" && current !== null) {
      const code = (current as { code?: unknown }).code;
      if (code === "ER_DUP_ENTRY") return true;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

/** The real migrated Drizzle store: locks group, order, allocations, then components. */
export function createGroupPlanCheckoutStore(db: GroupPlanDb): GroupPlanCheckoutStore {
  return {
    async withOrder(scopeInput, orderIdInput, run) {
      const scope = groupPlanBuyerScopeSchema.parse(scopeInput);
      const orderId = groupPlanIdSchema.parse(orderIdInput);
      return db.transaction(async tx => {
        const [actor] = await tx.select({ person: canonicalPeople.id }).from(users)
          .innerJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
          .where(and(eq(users.id, scope.userId), eq(users.suspended, false), eq(canonicalPeople.suspended, false)))
          .limit(1);
        if (!actor) throw new GroupPlanCheckoutStoreError("not_found");
        const [head] = await tx.select({ groupId: groupPlanOrders.groupId }).from(groupPlanOrders)
          .where(eq(groupPlanOrders.id, orderId)).limit(1);
        if (!head) throw new GroupPlanCheckoutStoreError("not_found");
        const [group] = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups)
          .where(and(eq(groupPlanGroups.id, head.groupId),
            eq(groupPlanGroups.buyerCanonicalPersonId, actor.person),
            eq(groupPlanGroups.site, scope.site), eq(groupPlanGroups.environment, scope.environment)))
          .for("update");
        if (!group) throw new GroupPlanCheckoutStoreError("not_found");
        const [orderRow] = await tx.select().from(groupPlanOrders)
          .where(and(eq(groupPlanOrders.id, orderId), eq(groupPlanOrders.groupId, head.groupId),
            eq(groupPlanOrders.buyerCanonicalPersonId, actor.person),
            eq(groupPlanOrders.site, scope.site), eq(groupPlanOrders.environment, scope.environment)))
          .for("update");
        if (!orderRow) throw new GroupPlanCheckoutStoreError("not_found");
        const allocationRows = await tx.select().from(groupPlanAllocations)
          .where(and(eq(groupPlanAllocations.orderId, orderId), eq(groupPlanAllocations.groupId, head.groupId),
            eq(groupPlanAllocations.buyerCanonicalPersonId, actor.person)))
          .orderBy(groupPlanAllocations.id).for("update");
        const componentRows = await tx.select().from(groupPlanPaymentComponents)
          .where(eq(groupPlanPaymentComponents.orderId, orderId))
          .orderBy(groupPlanPaymentComponents.id).for("update");
        const order = decodeGroupPlanOrder(orderRow);
        const allocations = allocationRows.map(decodeGroupPlanAllocation)
          .sort((left, right) => left.recipientIndex - right.recipientIndex);
        const components = componentRows.map(decodeStoredComponent)
          .sort((left, right) => left.id.localeCompare(right.id));
        if (order.buyerCanonicalPersonId !== actor.person || order.groupId !== group.id
          || order.site !== scope.site || order.environment !== scope.environment) {
          throw new GroupPlanCheckoutStoreError("not_found");
        }
        return run({
          groupId: group.id, buyerCanonicalPersonId: actor.person, order, allocations, components,
          async setOrderState(expected, next, now) {
            const changed = await tx.update(groupPlanOrders)
              .set({ state: next, updatedAt: new Date(now) })
              .where(and(eq(groupPlanOrders.id, order.id), eq(groupPlanOrders.state, expected)));
            if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanCheckoutStoreError("conflict");
          },
          async insertComponents(values) {
            const rows = values.map(component => {
              if (component.orderId !== order.id || component.site !== order.site
                || component.environment !== order.environment || component.currency !== order.currency
                || component.state !== "creating_checkout" || component.providerPageId !== null
                || component.providerInvoiceId !== null || component.providerSubscriptionId !== null) {
                throw new GroupPlanCheckoutStoreError("conflict");
              }
              return componentRow(component);
            });
            if (rows.length === 0) throw new GroupPlanCheckoutStoreError("conflict");
            try {
              await tx.insert(groupPlanPaymentComponents).values(rows);
            } catch (error) {
              if (isDuplicateKey(error)) throw new GroupPlanCheckoutStoreError("conflict");
              throw error;
            }
          },
          async bindPages(pages, now) {
            const when = new Date(now);
            for (const page of pages) {
              if (page.componentIds.length !== 1) throw new GroupPlanCheckoutStoreError("conflict");
              const id = page.componentIds[0]!;
              try {
                const changed = await tx.update(groupPlanPaymentComponents)
                  .set({ providerPageId: page.hostedPageId, state: "pending_payment", updatedAt: when })
                  .where(and(eq(groupPlanPaymentComponents.id, id),
                    eq(groupPlanPaymentComponents.orderId, order.id),
                    isNull(groupPlanPaymentComponents.providerPageId),
                    inArray(groupPlanPaymentComponents.state, ["creating_checkout", "pending"])));
                if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanCheckoutStoreError("conflict");
              } catch (error) {
                if (error instanceof GroupPlanCheckoutStoreError) throw error;
                if (isDuplicateKey(error)) throw new GroupPlanCheckoutStoreError("page_binding_conflict");
                throw error;
              }
            }
          },
          async discardIntent(componentIds, now) {
            if (componentIds.length === 0) throw new GroupPlanCheckoutStoreError("conflict");
            const current = await tx.select().from(groupPlanPaymentComponents)
              .where(eq(groupPlanPaymentComponents.orderId, order.id)).for("update");
            if (current.length !== componentIds.length
              || current.some(row => !componentIds.includes(row.id) || row.providerPageId !== null)) {
              throw new GroupPlanCheckoutStoreError("conflict");
            }
            await tx.delete(groupPlanPaymentComponents)
              .where(and(eq(groupPlanPaymentComponents.orderId, order.id),
                inArray(groupPlanPaymentComponents.id, [...componentIds]),
                isNull(groupPlanPaymentComponents.providerPageId)));
            const changed = await tx.update(groupPlanOrders)
              .set({ state: "quoted", updatedAt: new Date(now) })
              .where(and(eq(groupPlanOrders.id, order.id), eq(groupPlanOrders.state, "creating_checkout")));
            if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanCheckoutStoreError("conflict");
          },
        });
      });
    },
  };
}

function priceMatchesProvider(found: ProviderItemPrice | null, expected: BandedCatalogPrice): boolean {
  if (!found || found.id !== expected.itemPriceId || found.status !== "active") return false;
  if (found.currency_code !== expected.currency || found.price !== expected.amount) return false;
  if (expected.kind === "banded_referral") return found.item_type === undefined || found.item_type === "charge";
  if (found.item_type !== undefined && found.item_type !== "plan") return false;
  return found.period_unit === "month" && found.period === 1;
}

/** The real Chargebee provider boundary; mounts no route itself. */
export function createGroupPlanCheckoutProvider(
  credentials: ChargebeeSite,
  options: { lookupItemPrice?: typeof retrieveItemPrice; probeTimeoutMs?: number } = {},
): GroupPlanCheckoutProvider {
  const lookup = options.lookupItemPrice ?? retrieveItemPrice;
  const expectedPrices = new Map<string, BandedCatalogPrice>();
  for (const currency of BANDED_CATALOG_CURRENCIES) {
    for (const plan of PLAN_FAMILY_IDS) {
      const price = bandedPlanCatalogPrice(plan, currency);
      expectedPrices.set(price.itemPriceId, price);
    }
    for (const level of REFERRAL_LEVELS) {
      const price = bandedReferralCatalogPrice(level, currency);
      expectedPrices.set(price.itemPriceId, price);
    }
  }
  // The TEST component contract is not proof of independent claim-start terms (§6.2).
  // Refuse new subscriptions on either configured site, never reads of already-bound pages.
  function planConfiguredCheckout(input: GroupCheckoutRequest, configuredSite: string): GroupCheckoutPlan {
    const plan = planGroupCheckout(input, configuredSite);
    if (plan.pages.some(page => page.kind === "subscription")) {
      throw new GroupProviderRefusal("unsupported_composition", GROUP_PLAN_CHECKOUT_REFUSAL_MESSAGE.unsupported_composition);
    }
    return plan;
  }
  return {
    site: credentials.site,
    environment: credentials.environment,
    plan: planConfiguredCheckout,
    async verifyPrices(input) {
      planConfiguredCheckout(input, credentials.site);
      const ids = Array.from(new Set(input.components.map(component => component.itemPriceId)));
      const checkOne = async (itemPriceId: string): Promise<GroupPlanCheckoutPriceVerdict> => {
        const expected = expectedPrices.get(itemPriceId);
        if (!expected) return "missing";
        try {
          const found = await lookup(credentials, itemPriceId);
          return priceMatchesProvider(found, expected) ? "available" : "missing";
        } catch {
          return "unknown";
        }
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<GroupPlanCheckoutPriceVerdict>(resolve => {
        timer = setTimeout(() => resolve("unknown"), options.probeTimeoutMs ?? 15_000);
      });
      try {
        const probe = Promise.all(ids.map(checkOne)).then((results): GroupPlanCheckoutPriceVerdict =>
          results.includes("unknown") ? "unknown" : results.includes("missing") ? "missing" : "available");
        return await Promise.race([probe, deadline]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    async createPages(input) {
      planConfiguredCheckout(input, credentials.site);
      return createGroupCheckoutPages(credentials, input);
    },
    retrievePage: (lookupBinding, now) => retrieveGroupCheckoutPage(credentials, lookupBinding, now),
  };
}
