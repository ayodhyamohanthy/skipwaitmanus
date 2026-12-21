/**
 * GROUP-payments (§6.5, D-413, D-522): one typed settlement function for the
 * authenticated webhook, the hosted-page return and scheduled reconciliation.
 * Every caller supplies provider invoice truth; settlement matches it to the
 * stored immutable component binding (site, environment, customer, item,
 * quantity, amount, currency, paid invoice and confirmed term) and settles each
 * allocation once. A browser return or an active subscription alone never
 * proves payment. Mismatches park for review as durable provider-event receipts,
 * never grant, email or credit the buyer through legacy paths.
 *
 * Recognition uses a stored component binding only; untrusted pass_thru_content
 * is not a locator and strict contracts reject it. GROUP-checkout is an unmet
 * dependency (D-315): this is a draft branch with no mounted route.
 */
import { z } from "zod";
import { bandedPlanItemPriceId } from "../shared/bandedCatalog";
import {
  canTransitionGroupPlanComponent, canTransitionGroupPlanOrder,
  groupPlanCurrencySchema, groupPlanEnvironmentSchema, groupPlanInstantSchema, groupPlanMinorSchema,
  groupPlanSiteSchema, type GroupPlanAllocation, type GroupPlanOrderState,
} from "../shared/groupPlan";
import { groupProviderTermKey } from "./groupPlanGrants";
import type { GroupProviderInvoice, GroupProviderSubscription } from "./groupPlanProvider";
import {
  groupPaymentBindingLocatorSchema, type GroupPlanPaymentStore, type GroupPlanPaymentTransaction,
  type GroupPaymentComponentFacts, type GroupPaymentProviderEventInput,
} from "./groupPlanPaymentStore";

const providerRef = (max: number) => z.string().min(1).max(max);

export const groupPlanPaymentLineItemSchema = z.strictObject({
  lineItemId: providerRef(100),
  itemPriceId: providerRef(100).nullable(),
  entityType: providerRef(50),
  quantity: z.number().int().positive().max(4_294_967_295),
  amount: groupPlanMinorSchema,
  subscriptionId: providerRef(50).nullable(),
}).readonly();
export type GroupPlanPaymentLineItem = z.infer<typeof groupPlanPaymentLineItemSchema>;

export const groupPlanPaymentInvoiceSchema = z.strictObject({
  invoiceId: providerRef(50),
  customerId: providerRef(50),
  subscriptionId: providerRef(50).nullable(),
  status: z.enum(["paid", "posted", "payment_due", "not_paid", "voided", "pending"]),
  currency: groupPlanCurrencySchema,
  total: groupPlanMinorSchema,
  amountPaid: groupPlanMinorSchema,
  amountDue: groupPlanMinorSchema,
  paidAt: groupPlanInstantSchema.nullable(),
  lineItems: z.array(groupPlanPaymentLineItemSchema).min(1).max(500).readonly(),
}).readonly();
export type GroupPlanPaymentInvoiceEvidence = z.infer<typeof groupPlanPaymentInvoiceSchema>;

export const groupPlanPaymentSubscriptionSchema = z.strictObject({
  subscriptionId: providerRef(50),
  customerId: providerRef(50),
  status: z.enum(["future", "in_trial", "active", "non_renewing", "paused", "cancelled", "transferred"]),
  currency: groupPlanCurrencySchema,
  currentTermStart: groupPlanInstantSchema.nullable(),
  currentTermEnd: groupPlanInstantSchema.nullable(),
}).readonly();
export type GroupPlanPaymentSubscriptionEvidence = z.infer<typeof groupPlanPaymentSubscriptionSchema>;

export const groupPlanPaymentEventSchema = z.strictObject({
  eventId: providerRef(255),
  eventType: providerRef(100),
  occurredAt: groupPlanInstantSchema.nullable(),
}).readonly();
export type GroupPlanPaymentEventEvidence = z.infer<typeof groupPlanPaymentEventSchema>;

const settlementSourceSchema = z.enum(["webhook", "return", "reconcile"]);
const paymentRequestSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal("payment"),
  source: settlementSourceSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  binding: groupPaymentBindingLocatorSchema,
  invoice: groupPlanPaymentInvoiceSchema,
  subscription: groupPlanPaymentSubscriptionSchema.nullable().default(null),
  event: groupPlanPaymentEventSchema.nullable().default(null),
}).superRefine((request, context) => {
  if (request.source === "webhook" && request.event === null) {
    context.addIssue({ code: "custom", path: ["event"], message: "A webhook settlement requires its provider event identity" });
  }
  if (request.binding.kind === "invoice" && request.binding.providerInvoiceId !== request.invoice.invoiceId) {
    context.addIssue({ code: "custom", path: ["binding"], message: "The invoice binding must match the provider invoice" });
  }
}).readonly();
const refundRequestSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal("refund"),
  source: settlementSourceSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  invoiceId: providerRef(255),
  refundId: providerRef(255).nullable().default(null),
  amount: groupPlanMinorSchema.nullable().default(null),
  currency: groupPlanCurrencySchema.nullable().default(null),
  event: groupPlanPaymentEventSchema.nullable().default(null),
}).superRefine((request, context) => {
  if (request.source === "webhook" && request.event === null) {
    context.addIssue({ code: "custom", path: ["event"], message: "A webhook settlement requires its provider event identity" });
  }
}).readonly();

/** One strict request contract for webhook, return and reconcile. */
export const groupPlanPaymentSettlementRequestSchema = z.discriminatedUnion("kind", [
  paymentRequestSchema, refundRequestSchema,
]).readonly();
export type GroupPlanPaymentSettlementRequest = z.infer<typeof groupPlanPaymentSettlementRequestSchema>;

export type GroupPaymentReviewReason =
  | "payment_unverified" | "wrong_customer" | "wrong_currency" | "wrong_amount" | "wrong_item" | "wrong_quantity"
  | "term_missing" | "subscription_mismatch" | "component_not_payable" | "component_already_paid"
  | "binding_conflict" | "refund_before_paid" | "refund_after_paid";

export type GroupPaymentSettlementResult =
  | {
    readonly status: "settled" | "partially_paid";
    readonly orderId: string;
    readonly componentIds: readonly string[];
    readonly settledAllocationIds: readonly string[];
    readonly orderState: GroupPlanOrderState;
    readonly eventRecorded: boolean;
  }
  | {
    readonly status: "duplicate";
    readonly orderId: string;
    readonly componentIds: readonly string[];
    readonly orderState: GroupPlanOrderState;
    readonly eventRecorded: boolean;
  }
  | {
    readonly status: "requires_review";
    readonly reason: GroupPaymentReviewReason;
    readonly orderId?: string;
    readonly componentId?: string;
    readonly eventRecorded: boolean;
  }
  | { readonly status: "ignored"; readonly reason: "stale_invoice"; readonly orderId: string; readonly componentId: string }
  | { readonly status: "unmatched"; readonly reason: "unknown_binding" };

const invoicePaid = (invoice: GroupPlanPaymentInvoiceEvidence): boolean =>
  invoice.status === "paid" && invoice.total > 0 && invoice.amountDue === 0
  && invoice.amountPaid >= invoice.total && invoice.paidAt !== null;

const syntheticEventId = (source: string, invoiceId: string, componentId: string) =>
  `settle:${source}:${invoiceId}:${componentId}`.slice(0, 255);

function paymentEventInput(
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "payment" }>,
  component: GroupPaymentComponentFacts, outcome: GroupPaymentProviderEventInput["outcome"],
  eventId: string, termKey: string | null, now: string,
): GroupPaymentProviderEventInput {
  return {
    eventId, refundId: null, componentId: component.id, outcome, amount: request.invoice.total,
    currency: request.invoice.currency, providerInvoiceId: request.invoice.invoiceId,
    providerTermKey: termKey, processedAt: now, createdAt: now,
  };
}

async function recordPaymentEvent(
  transaction: GroupPlanPaymentTransaction,
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "payment" }>,
  component: GroupPaymentComponentFacts, outcome: GroupPaymentProviderEventInput["outcome"],
  now: string, termKey: string | null = null,
): Promise<boolean> {
  const eventId = request.event?.eventId ?? syntheticEventId(request.source, request.invoice.invoiceId, component.id);
  if (await transaction.findProviderEvent(eventId)) return false;
  await transaction.recordProviderEvent(paymentEventInput(request, component, outcome, eventId, termKey, now));
  return true;
}

async function recordRefundEvent(
  transaction: GroupPlanPaymentTransaction,
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "refund" }>,
  component: GroupPaymentComponentFacts, outcome: GroupPaymentProviderEventInput["outcome"], now: string,
): Promise<boolean> {
  const eventId = request.event?.eventId ?? syntheticEventId(request.source, request.invoiceId, component.id);
  if (await transaction.findProviderEvent(eventId)) return false;
  await transaction.recordProviderEvent({
    eventId, refundId: request.refundId ?? eventId, componentId: component.id, outcome,
    amount: request.amount ?? 0, currency: request.currency ?? component.currency,
    providerInvoiceId: request.invoiceId, providerTermKey: null, processedAt: now, createdAt: now,
  });
  return true;
}

/** Validates the stored component intent against provider invoice truth; first failure wins. */
function paymentValidationFailure(
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "payment" }>,
  component: GroupPaymentComponentFacts,
): GroupPaymentReviewReason | null {
  const invoice = request.invoice;
  if (component.providerInvoiceId !== null && component.providerInvoiceId !== invoice.invoiceId) return "component_already_paid";
  if (component.providerCustomerId === null || invoice.customerId !== component.providerCustomerId) return "wrong_customer";
  if (invoice.currency !== component.currency) return "wrong_currency";
  if (invoice.lineItems.length !== 1) return "wrong_item";
  const line = invoice.lineItems[0]!;
  if (line.itemPriceId === null || line.itemPriceId !== component.itemPriceId) return "wrong_item";
  if (line.quantity !== component.quantity) return "wrong_quantity";
  if (!invoicePaid(invoice)) return "payment_unverified";
  if (invoice.total !== component.amount) return "wrong_amount";
  if (component.kind === "recurring") {
    if (invoice.subscriptionId === null) return "term_missing";
    const subscription = request.subscription;
    if (subscription === null) return "term_missing";
    if (subscription.subscriptionId !== invoice.subscriptionId || subscription.customerId !== invoice.customerId
      || subscription.currency !== invoice.currency
      || (subscription.status !== "active" && subscription.status !== "non_renewing")) return "subscription_mismatch";
    if (subscription.currentTermStart === null || subscription.currentTermEnd === null
      || Date.parse(subscription.currentTermEnd) <= Date.parse(subscription.currentTermStart)) return "term_missing";
    if (component.providerSubscriptionId !== null && component.providerSubscriptionId !== invoice.subscriptionId) return "subscription_mismatch";
  } else if (invoice.subscriptionId !== null && request.subscription !== null) {
    const subscription = request.subscription;
    if (subscription.subscriptionId !== invoice.subscriptionId || subscription.customerId !== invoice.customerId
      || subscription.currency !== invoice.currency) return "subscription_mismatch";
  }
  return null;
}

type AcceptedTerm = { providerSubscriptionId: string | null; termStart: string | null; termEnd: string | null; providerTermKey: string | null };

function acceptedTerm(
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "payment" }>, component: GroupPaymentComponentFacts,
): AcceptedTerm {
  if (component.kind === "recurring") {
    const subscription = request.subscription!;
    const termStart = subscription.currentTermStart!;
    const termEnd = subscription.currentTermEnd!;
    return {
      providerSubscriptionId: subscription.subscriptionId, termStart, termEnd,
      providerTermKey: groupProviderTermKey(request.site, request.environment, subscription.subscriptionId, new Date(termStart)),
    };
  }
  return { providerSubscriptionId: request.invoice.subscriptionId, termStart: null, termEnd: null, providerTermKey: null };
}

/** Deterministic seat funding: matching plan components in id order (each covers quantity seats), else the first paid component. */
function allocationFunding(
  allocation: GroupPlanAllocation, paidComponents: readonly GroupPaymentComponentFacts[],
  seatUse: Map<string, number>, fallbackPaidAt: string,
): { componentId: string; paidAt: string } {
  const planItem = bandedPlanItemPriceId(allocation.plan, allocation.currency);
  const planMatches = paidComponents.filter(component => component.purpose === "plan" && component.kind === "recurring"
    && component.currency === allocation.currency && component.itemPriceId === planItem);
  const pool = planMatches.length > 0 ? planMatches : paidComponents;
  const chosen = pool.find(component => (seatUse.get(component.id) ?? 0) < component.quantity) ?? pool[0]!;
  seatUse.set(chosen.id, (seatUse.get(chosen.id) ?? 0) + 1);
  return { componentId: chosen.id, paidAt: chosen.paidAt ?? fallbackPaidAt };
}

async function planPayment(
  transaction: GroupPlanPaymentTransaction,
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "payment" }>,
  now: string,
): Promise<GroupPaymentSettlementResult> {
  const invoice = request.invoice;
  const matched = transaction.components.filter(component => transaction.matchedComponentIds.includes(component.id));
  if (matched.length !== 1) {
    return { status: "requires_review", reason: "binding_conflict", orderId: transaction.order.id, eventRecorded: false };
  }
  const component = matched[0]!;
  const orderId = transaction.order.id;
  const eventId = request.event?.eventId ?? null;
  if (eventId !== null && await transaction.findProviderEvent(eventId)) {
    return { status: "duplicate", orderId, componentIds: [component.id], orderState: transaction.order.state, eventRecorded: false };
  }
  if (component.state === "paid") {
    if (component.providerInvoiceId === invoice.invoiceId) {
      if (!invoicePaid(invoice)) {
        return { status: "ignored", reason: "stale_invoice", orderId, componentId: component.id };
      }
      const eventRecorded = await recordPaymentEvent(transaction, request, component, "paid", now);
      return { status: "duplicate", orderId, componentIds: [component.id], orderState: transaction.order.state, eventRecorded };
    }
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "requires_review", now);
    return { status: "requires_review", reason: "component_already_paid", orderId, componentId: component.id, eventRecorded };
  }
  if (component.state === "cancelled" || component.state === "refunded") {
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "requires_review", now);
    return { status: "requires_review", reason: "component_not_payable", orderId, componentId: component.id, eventRecorded };
  }
  if (["paid", "complete", "cancelled"].includes(transaction.order.state)) {
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "requires_review", now);
    return { status: "requires_review", reason: "component_not_payable", orderId, componentId: component.id, eventRecorded };
  }
  // A refund recorded before this payment parks the component permanently: a delayed paid event never re-settles it.
  if (await transaction.hasRecordedRefund(component.id)) {
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "requires_review", now);
    return { status: "requires_review", reason: "refund_before_paid", orderId, componentId: component.id, eventRecorded };
  }
  const failure = paymentValidationFailure(request, component);
  if (failure !== null) {
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "requires_review", now);
    if (component.state !== "requires_review" && canTransitionGroupPlanComponent(component.state, "requires_review")) {
      await transaction.applyComponentState(component.id, "requires_review", now);
    }
    if (transaction.order.state !== "requires_review" && canTransitionGroupPlanOrder(transaction.order.state, "requires_review")) {
      await transaction.applyOrderState("requires_review", now);
    }
    return { status: "requires_review", reason: failure, orderId, componentId: component.id, eventRecorded };
  }

  const term = acceptedTerm(request, component);
  await transaction.applyComponentPaid(component.id, {
    providerInvoiceId: invoice.invoiceId, providerSubscriptionId: term.providerSubscriptionId,
    termStart: term.termStart, termEnd: term.termEnd, paidAt: invoice.paidAt!, now,
  });
  const paidComponents = transaction.components
    .filter(candidate => candidate.id === component.id || candidate.state === "paid")
    .sort((left, right) => left.id.localeCompare(right.id));
  const allPaid = transaction.components.every(candidate => candidate.id === component.id || candidate.state === "paid");
  if (!allPaid) {
    const orderState = transaction.order.state === "requires_review" ? "requires_review" : "partially_paid";
    if (transaction.order.state !== "requires_review") await transaction.applyOrderState("partially_paid", now);
    const eventRecorded = await recordPaymentEvent(transaction, request, component, "partially_paid", now, term.providerTermKey);
    return { status: "partially_paid", orderId, componentIds: [component.id], settledAllocationIds: [], orderState, eventRecorded };
  }

  await transaction.applyOrderState("paid", now);
  const settledAllocationIds: string[] = [];
  const seatUse = new Map<string, number>();
  const ordered = [...transaction.allocations].sort((left, right) => left.recipientIndex - right.recipientIndex);
  for (const allocation of ordered) {
    if (allocation.state !== "awaiting_payment" && allocation.state !== "requires_review") continue;
    const funding = allocationFunding(allocation, paidComponents, seatUse, invoice.paidAt!);
    await transaction.applyAllocationPaid(allocation.id, { paymentComponentId: funding.componentId, paidAt: funding.paidAt, now });
    settledAllocationIds.push(allocation.id);
  }
  const eventRecorded = await recordPaymentEvent(transaction, request, component, "paid", now, term.providerTermKey);
  return { status: "settled", orderId, componentIds: [component.id], settledAllocationIds, orderState: "paid", eventRecorded };
}

async function planRefund(
  transaction: GroupPlanPaymentTransaction,
  request: Extract<GroupPlanPaymentSettlementRequest, { kind: "refund" }>,
  now: string,
): Promise<GroupPaymentSettlementResult> {
  const matched = transaction.components.filter(component => transaction.matchedComponentIds.includes(component.id));
  const orderId = transaction.order.id;
  if (matched.length !== 1) {
    return { status: "requires_review", reason: "binding_conflict", orderId, eventRecorded: false };
  }
  const component = matched[0]!;
  if (request.event !== null && await transaction.findProviderEvent(request.event.eventId)) {
    return { status: "duplicate", orderId, componentIds: [component.id], orderState: transaction.order.state, eventRecorded: false };
  }
  if (request.currency !== null && request.currency !== component.currency) {
    const eventRecorded = await recordRefundEvent(transaction, request, component, "requires_review", now);
    return { status: "requires_review", reason: "wrong_currency", orderId, componentId: component.id, eventRecorded };
  }
  if (component.state === "paid") {
    const eventRecorded = await recordRefundEvent(transaction, request, component, "refunded", now);
    return { status: "requires_review", reason: "refund_after_paid", orderId, componentId: component.id, eventRecorded };
  }
  const eventRecorded = await recordRefundEvent(transaction, request, component, "requires_review", now);
  if (component.state !== "requires_review" && component.state !== "cancelled" && component.state !== "refunded"
    && canTransitionGroupPlanComponent(component.state, "requires_review")) {
    await transaction.applyComponentState(component.id, "requires_review", now);
  }
  if (transaction.order.state !== "requires_review" && canTransitionGroupPlanOrder(transaction.order.state, "requires_review")) {
    await transaction.applyOrderState("requires_review", now);
  }
  return { status: "requires_review", reason: "refund_before_paid", orderId, componentId: component.id, eventRecorded };
}

/**
 * The one typed settlement function: parse the request, lock the order graph
 * only through a stored binding, and apply the payment or refund decision in
 * that transaction. Retryable storage failures propagate (caller answers 5xx).
 */
export async function settleGroupPlanPayment(
  store: GroupPlanPaymentStore, input: unknown, options: { now?: () => Date } = {},
): Promise<GroupPaymentSettlementResult> {
  const request = groupPlanPaymentSettlementRequestSchema.parse(input);
  const now = (options.now ? options.now() : new Date()).toISOString();
  const locator = {
    site: request.site,
    environment: request.environment,
    binding: request.kind === "payment"
      ? request.binding
      : { kind: "invoice" as const, providerInvoiceId: request.invoiceId },
  };
  const outcome = await store.withBoundPayment(locator, async transaction =>
    request.kind === "payment" ? planPayment(transaction, request, now) : planRefund(transaction, request, now));
  return outcome.matched ? outcome.value : { status: "unmatched", reason: "unknown_binding" };
}

/** Maps provider invoice truth (`retrieveGroupInvoice`) into strict settlement evidence. */
export function groupPaymentInvoiceEvidenceFromProvider(invoice: GroupProviderInvoice): GroupPlanPaymentInvoiceEvidence {
  return groupPlanPaymentInvoiceSchema.parse({
    invoiceId: invoice.invoiceId, customerId: invoice.customerId, subscriptionId: invoice.subscriptionId,
    status: invoice.status, currency: invoice.currency, total: invoice.total, amountPaid: invoice.amountPaid,
    amountDue: invoice.amountDue, paidAt: invoice.paidAt?.toISOString() ?? null,
    lineItems: invoice.lineItems.map(item => ({
      lineItemId: item.lineItemId, itemPriceId: item.entityId, entityType: item.entityType,
      quantity: item.quantity, amount: item.amount, subscriptionId: item.subscriptionId,
    })),
  });
}

/** Maps provider subscription truth (`retrieveGroupSubscription`) into term evidence; null when unreadable. */
export function groupPaymentSubscriptionEvidenceFromProvider(
  subscription: GroupProviderSubscription,
): GroupPlanPaymentSubscriptionEvidence | null {
  const parsed = groupPlanPaymentSubscriptionSchema.safeParse({
    subscriptionId: subscription.subscriptionId, customerId: subscription.customerId, status: subscription.status,
    currency: subscription.currency,
    currentTermStart: subscription.currentTermStart?.toISOString() ?? null,
    currentTermEnd: subscription.currentTermEnd?.toISOString() ?? null,
  });
  return parsed.success ? parsed.data : null;
}

export type GroupPaymentWebhookPayment = {
  readonly eventId: string;
  readonly eventType: string;
  readonly invoiceId?: string;
  readonly hostedPageId?: string;
  readonly customerId?: string;
  readonly amount?: number;
  readonly currency?: string;
  readonly occurredAt?: string;
};
export type GroupPaymentWebhookRefund = {
  readonly eventId: string;
  readonly invoiceId?: string;
  readonly refundAmount?: number;
  readonly currency?: string;
};
/** Facts from an already-authenticated Chargebee webhook; pass_thru_content is deliberately absent. */
export type GroupPaymentWebhookInput = {
  readonly site: string;
  readonly environment: "test" | "live";
  readonly payment?: GroupPaymentWebhookPayment;
  readonly refund?: GroupPaymentWebhookRefund;
};
export type GroupPaymentWebhookOutcome = { readonly owned: boolean; readonly result?: GroupPaymentSettlementResult };

export interface GroupPaymentWebhookSettlerDeps {
  readonly store: GroupPlanPaymentStore;
  /** Provider invoice truth for an invoice id (throws on provider failure so the webhook retries). */
  readonly readInvoice: (invoiceId: string) => Promise<GroupProviderInvoice | null>;
  /** Provider subscription truth for a recurring component's term. */
  readonly readSubscription?: (subscriptionId: string) => Promise<GroupProviderSubscription | null>;
  readonly now?: () => Date;
}

export function createGroupPaymentWebhookSettler(
  deps: GroupPaymentWebhookSettlerDeps,
): (input: GroupPaymentWebhookInput) => Promise<GroupPaymentWebhookOutcome> {
  const now = deps.now ?? (() => new Date());
  const key = (input: GroupPaymentWebhookInput, binding: { kind: "invoice"; providerInvoiceId: string } | { kind: "page"; providerPageId: string }) =>
    ({ site: input.site, environment: input.environment, binding });

  return async input => {
    if (input.refund) {
      if (!input.refund.invoiceId) return { owned: false };
      if (!await deps.store.hasBoundPayment(key(input, { kind: "invoice", providerInvoiceId: input.refund.invoiceId }))) {
        return { owned: false };
      }
      const currency = input.refund.currency === "INR" || input.refund.currency === "USD" ? input.refund.currency : null;
      const result = await settleGroupPlanPayment(deps.store, {
        version: 1, kind: "refund", source: "webhook", site: input.site, environment: input.environment,
        invoiceId: input.refund.invoiceId, refundId: null, amount: input.refund.refundAmount ?? null, currency,
        event: { eventId: input.refund.eventId, eventType: "payment_refunded", occurredAt: null },
      }, { now });
      return result.status === "unmatched" ? { owned: false } : { owned: true, result };
    }
    const payment = input.payment;
    if (!payment?.invoiceId) return { owned: false };
    let binding: { kind: "invoice"; providerInvoiceId: string } | { kind: "page"; providerPageId: string } | null = null;
    if (await deps.store.hasBoundPayment(key(input, { kind: "invoice", providerInvoiceId: payment.invoiceId }))) {
      binding = { kind: "invoice", providerInvoiceId: payment.invoiceId };
    } else if (payment.hostedPageId
      && await deps.store.hasBoundPayment(key(input, { kind: "page", providerPageId: payment.hostedPageId }))) {
      binding = { kind: "page", providerPageId: payment.hostedPageId };
    }
    if (!binding) return { owned: false };
    const providerInvoice = await deps.readInvoice(payment.invoiceId);
    if (!providerInvoice) throw new Error("Group provider invoice truth is missing for a durably bound payment");
    const invoice = groupPaymentInvoiceEvidenceFromProvider(providerInvoice);
    let subscription: GroupPlanPaymentSubscriptionEvidence | null = null;
    if (invoice.subscriptionId !== null && deps.readSubscription) {
      const providerSubscription = await deps.readSubscription(invoice.subscriptionId);
      if (providerSubscription) subscription = groupPaymentSubscriptionEvidenceFromProvider(providerSubscription);
    }
    const result = await settleGroupPlanPayment(deps.store, {
      version: 1, kind: "payment", source: "webhook", site: input.site, environment: input.environment,
      binding, invoice, subscription,
      event: { eventId: payment.eventId, eventType: payment.eventType, occurredAt: payment.occurredAt ?? null },
    }, { now });
    return result.status === "unmatched" ? { owned: false } : { owned: true, result };
  };
}
