import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  groupPlanOrderSchema, groupPlanAllocationSchema, groupPlanQuoteRequestSchema, groupPlanQuoteSchema,
  groupPlanQuoteConfirmationInputSchema, groupPlanFingerprintSchema, groupPlanIdSchema, groupPlanInstantSchema,
  serializeGroupPlanQuoteFingerprintInput,
  type GroupPlanOrder, type GroupPlanAllocation, type GroupPlanQuote, type GroupPlanQuoteRequest,
  type GroupPlanQuoteConfirmationInput,
} from "../shared/groupPlan";
import { readGroupPlanFlags } from "./groupPlanFlags";
import { GroupPlanOrderError, type GroupPlanBuyerScope, type GroupPlanOrderTransaction, type GroupPlanStore } from "./groupPlanStore";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const paidStates: readonly GroupPlanAllocation["state"][] = ["paid", "claimed", "activating", "active"];

/** Content witness for optimistic draft editing; not payment or checkout authority. */
export function groupPlanDraftFingerprint(order: Pick<GroupPlanOrder, "kind" | "recipients" | "currency">): string {
  return digest(JSON.stringify({ kind: order.kind, recipients: order.recipients, currency: order.currency }));
}
export type GroupPlanBuyerAllocation = Pick<GroupPlanAllocation, "id" | "recipientIndex" | "plan" | "extras" | "currency" | "amountShare" | "state"> & { readonly email: string };
export type GroupPlanBuyerOrder = Omit<GroupPlanOrder, "buyerCanonicalPersonId" | "idempotencyKey"> & {
  readonly draftFingerprint: string;
  readonly paidSeatCount: number;
  readonly allocations: readonly GroupPlanBuyerAllocation[];
};
export function groupPlanBuyerAllocation(allocation: GroupPlanAllocation): GroupPlanBuyerAllocation {
  return { id: allocation.id, recipientIndex: allocation.recipientIndex, email: allocation.normalizedEmail,
    plan: allocation.plan, extras: allocation.extras, currency: allocation.currency,
    amountShare: allocation.amountShare, state: allocation.state };
}
export function groupPlanBuyerOrder(order: GroupPlanOrder, allocations: readonly GroupPlanAllocation[]): GroupPlanBuyerOrder {
  const { buyerCanonicalPersonId, idempotencyKey, ...snapshot } = order;
  return { ...snapshot, draftFingerprint: groupPlanDraftFingerprint(order),
    paidSeatCount: allocations.filter(allocation => paidStates.includes(allocation.state)
      && allocation.paidAt !== null && allocation.paymentComponentId !== null).length,
    allocations: allocations.map(groupPlanBuyerAllocation) };
}

function sameSelection(order: GroupPlanOrder, request: GroupPlanQuoteRequest, groupId: string): boolean {
  return groupPlanDraftFingerprint(order) === groupPlanDraftFingerprint({
    kind: request.kind === "initial" ? { kind: "initial" } : { kind: "addition", groupId },
    recipients: request.recipients, currency: request.currency,
  });
}
function assertDraft(order: GroupPlanOrder, expected: string) {
  if (order.state !== "draft") throw new GroupPlanOrderError("invalid_transition", 409);
  if (groupPlanDraftFingerprint(order) !== groupPlanFingerprintSchema.parse(expected)) throw new GroupPlanOrderError("quote_changed", 409);
}
async function assertIntent(tx: GroupPlanOrderTransaction, kind: "initial" | "addition") {
  if (kind === "initial" ? await tx.hasCommittedInitial() : !await tx.hasPaidOrder()) {
    throw new GroupPlanOrderError("invalid_transition", 409);
  }
}

function quotedAllocations(order: GroupPlanOrder, quote: GroupPlanQuote, newId: () => string): readonly GroupPlanAllocation[] {
  const amounts = new Map<string, { subtotal: number; discount: number; total: number }>();
  for (const line of quote.fingerprintInput.lines) {
    const amount = amounts.get(line.email) ?? { subtotal: 0, discount: 0, total: 0 };
    amount.subtotal += line.subtotal; amount.discount += line.discount; amount.total += line.total;
    amounts.set(line.email, amount);
  }
  return order.recipients.map((recipient, recipientIndex) => groupPlanAllocationSchema.parse({
    version: 1, id: newId(), groupId: order.groupId, orderId: order.id, recipientIndex,
    normalizedEmail: recipient.email, buyerCanonicalPersonId: order.buyerCanonicalPersonId,
    candidateId: null, verifiedAliasId: null, plan: recipient.plan, extras: recipient.extras,
    currency: order.currency, amountShare: amounts.get(recipient.email), state: "awaiting_payment",
    paymentComponentId: null, paidAt: null, claimedAt: null, activatedAt: null, refundedAt: null,
    createdAt: order.updatedAt, updatedAt: order.updatedAt,
  }));
}

export interface GroupPlanOrderOptions {
  readonly enabled?: () => boolean;
  readonly now?: () => string;
  readonly newId?: () => string;
}

export interface GroupPlanOrderService {
  createDraft(scope: GroupPlanBuyerScope, clientRequestId: string, input: GroupPlanQuoteRequest): Promise<GroupPlanBuyerOrder>;
  updateDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string, expectedDraftFingerprint: string,
    input: GroupPlanQuoteRequest): Promise<GroupPlanBuyerOrder>;
  confirmDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string,
    input: { expectedDraftFingerprint: string; confirmation: GroupPlanQuoteConfirmationInput }, quote: GroupPlanQuote): Promise<GroupPlanBuyerOrder>;
  readOrder(scope: GroupPlanBuyerScope, groupId: string, orderId: string): Promise<GroupPlanBuyerOrder>;
  cancelDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string): Promise<GroupPlanBuyerOrder>;
  readAllocation(scope: GroupPlanBuyerScope, groupId: string, orderId: string, allocationId: string): Promise<GroupPlanBuyerAllocation>;
}

/** Unmounted service. GROUP-api supplies a resolved session and server billing scope, not a buyer identity body. */
export function createGroupPlanOrders(store: GroupPlanStore, options: GroupPlanOrderOptions = {}): GroupPlanOrderService {
  const enabled = options.enabled ?? (() => readGroupPlanFlags().groupPlanEnabled);
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? randomUUID;
  const requireEnabled = () => { if (!enabled()) throw new GroupPlanOrderError("not_available", 404); };

  async function createDraft(scope: GroupPlanBuyerScope, clientRequestId: string, input: GroupPlanQuoteRequest): Promise<GroupPlanBuyerOrder> {
    requireEnabled();
    const request = groupPlanQuoteRequestSchema.parse(input);
    const key = digest(groupPlanIdSchema.parse(clientRequestId));
    return store.withGroup(scope, request.kind === "initial" ? null : request.groupId, async tx => {
      const existing = await tx.findByKey(key);
      if (existing) {
        if (!sameSelection(existing, request, tx.groupId)) throw new GroupPlanOrderError("idempotency_conflict", 409);
        return groupPlanBuyerOrder(existing, await tx.allocations(existing.id));
      }
      await assertIntent(tx, request.kind);
      const instant = groupPlanInstantSchema.parse(now());
      const order = groupPlanOrderSchema.parse({
        version: 1, id: newId(), groupId: tx.groupId, buyerCanonicalPersonId: tx.buyerCanonicalPersonId,
        site: scope.site, environment: scope.environment,
        kind: request.kind === "initial" ? { kind: "initial" } : { kind: "addition", groupId: tx.groupId },
        state: "draft", recipients: request.recipients, currency: request.currency, billingRoute: "chargebee_hosted",
        policyVersion: "unconfirmed", catalogVersion: "unconfirmed", quoteFingerprint: null,
        subtotal: 0, discount: 0, total: 0, idempotencyKey: key, createdAt: instant, updatedAt: instant,
      });
      await tx.insertOrder(order);
      return groupPlanBuyerOrder(order, []);
    });
  }

  async function updateDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string,
    expectedDraftFingerprint: string, input: GroupPlanQuoteRequest): Promise<GroupPlanBuyerOrder> {
    requireEnabled();
    const request = groupPlanQuoteRequestSchema.parse(input);
    return store.withGroup(scope, groupId, async tx => {
      const previous = await tx.findOrder(orderId);
      assertDraft(previous, expectedDraftFingerprint);
      if (request.kind !== previous.kind.kind || (request.kind === "addition" && request.groupId !== tx.groupId)) {
        throw new GroupPlanOrderError("not_found", 404);
      }
      const order = groupPlanOrderSchema.parse({ ...previous, recipients: request.recipients,
        currency: request.currency, updatedAt: groupPlanInstantSchema.parse(now()) });
      await tx.replaceDraft(order);
      return groupPlanBuyerOrder(order, []);
    });
  }

  /** quote is the fresh server-authorized GROUP-quote result, never accepted from an HTTP body. */
  async function confirmDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string,
    input: { expectedDraftFingerprint: string; confirmation: GroupPlanQuoteConfirmationInput },
    serverQuote: GroupPlanQuote): Promise<GroupPlanBuyerOrder> {
    requireEnabled();
    const confirmation = groupPlanQuoteConfirmationInputSchema.parse(input.confirmation);
    const quote = groupPlanQuoteSchema.parse(serverQuote), snapshot = quote.fingerprintInput;
    const calculated = digest(serializeGroupPlanQuoteFingerprintInput(snapshot));
    if (calculated !== quote.fingerprint || confirmation.fingerprint !== calculated || confirmation.quoteId !== snapshot.quoteId) {
      throw new GroupPlanOrderError("quote_changed", 409);
    }
    return store.withGroup(scope, groupId, async tx => {
      const previous = await tx.findOrder(orderId);
      if (snapshot.intent.orderId !== previous.id || snapshot.site !== scope.site || snapshot.environment !== scope.environment
        || snapshot.intent.kind !== previous.kind.kind
        || (snapshot.intent.kind === "addition" && snapshot.intent.groupId !== tx.groupId)
        || snapshot.currency !== previous.currency
        || JSON.stringify(snapshot.recipients) !== JSON.stringify(previous.recipients)) throw new GroupPlanOrderError("quote_changed", 409);
      if (previous.state !== "draft") {
        if (previous.quoteFingerprint !== calculated) throw new GroupPlanOrderError("idempotency_conflict", 409);
        return groupPlanBuyerOrder(previous, await tx.allocations(previous.id));
      }
      assertDraft(previous, input.expectedDraftFingerprint);
      const instant = groupPlanInstantSchema.parse(now());
      if (instant < snapshot.issuedAt || instant >= snapshot.expiresAt) throw new GroupPlanOrderError("quote_changed", 409);
      await assertIntent(tx, previous.kind.kind);
      if (await tx.hasRecipientConflict(previous.id, previous.recipients.map(recipient => recipient.email))) {
        throw new GroupPlanOrderError("invalid_transition", 409);
      }
      const order = groupPlanOrderSchema.parse({ ...previous, state: "quoted", quoteFingerprint: calculated,
        policyVersion: snapshot.policy.policyVersion, catalogVersion: snapshot.catalog.version,
        subtotal: snapshot.subtotal, discount: snapshot.discount, total: snapshot.total, updatedAt: instant });
      const allocations = quotedAllocations(order, quote, newId);
      await tx.replaceDraft(order);
      await tx.insertAllocations(order.id, allocations);
      return groupPlanBuyerOrder(order, allocations);
    });
  }

  /**
   * GROUP-draft-cancel (owner, 20 Dec): a buyer who walks away from a draft has no way to clear it, so the draft
   * sits in the money check for ever. A draft has no quote, no allocation and no money, so cancelling one is a
   * state change and nothing else. Cancelling is idempotent; any state past draft refuses, because a quoted order
   * may already hold allocations.
   */
  async function cancelDraft(scope: GroupPlanBuyerScope, groupId: string, orderId: string): Promise<GroupPlanBuyerOrder> {
    requireEnabled();
    return store.withGroup(scope, groupId, async tx => {
      const previous = await tx.findOrder(orderId);
      if (previous.state === "cancelled") return groupPlanBuyerOrder(previous, []);
      if (previous.state !== "draft") throw new GroupPlanOrderError("invalid_transition", 409);
      const order = groupPlanOrderSchema.parse({ ...previous, state: "cancelled", updatedAt: groupPlanInstantSchema.parse(now()) });
      await tx.replaceDraft(order);
      return groupPlanBuyerOrder(order, []);
    });
  }

  // Recovery reads remain available while new Group creation is off; GROUP-api still authenticates and scopes every route.
  async function readOrder(scope: GroupPlanBuyerScope, groupId: string, orderId: string) {
    return store.withGroup(scope, groupId, async tx => groupPlanBuyerOrder(await tx.findOrder(orderId), await tx.allocations(orderId)));
  }
  async function readAllocation(scope: GroupPlanBuyerScope, groupId: string, orderId: string, allocationId: string) {
    return store.withGroup(scope, groupId, async tx => groupPlanBuyerAllocation(await tx.allocation(orderId, allocationId)));
  }
  return { createDraft, updateDraft, confirmDraft, readOrder, readAllocation, cancelDraft };
}
