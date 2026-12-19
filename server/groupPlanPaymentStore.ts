/**
 * GROUP-payments storage (§6.5, D-413): one MySQL transaction per durably bound
 * group payment, behind the settlement planner in `server/groupPlanPayments.ts`.
 * Lock order, shared by every group write:
 * group -> order -> allocations (sorted by id) -> payment components (sorted by id).
 * Reads happen under those locks; the planner decides, this module applies the
 * decision with compare-and-set writes so a lost race fails loudly and rolls back.
 *
 * A payment is recognized only by a stored component binding (site, environment
 * and provider invoice or hosted page id), never by pass_thru_content. No route
 * mounts this store yet (GROUP-api owns mounting). Recovery keeps working while
 * sales are off (D-042); the group switch gates creation, never an obligation.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  groupPlanAllocations, groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents, groupPlanProviderEvents,
} from "../drizzle/schema";
import {
  GROUP_PLAN_COMPONENT_STATES, GROUP_PLAN_ORDER_STATES,
  canTransitionGroupPlanAllocation, canTransitionGroupPlanComponent, canTransitionGroupPlanOrder,
  groupPlanEnvironmentSchema, groupPlanIdSchema, groupPlanSiteSchema,
  type GroupPlanAllocation, type GroupPlanComponentState, type GroupPlanOrder, type GroupPlanOrderState,
} from "../shared/groupPlan";
import { decodeGroupPlanAllocation, decodeGroupPlanOrder, type GroupPlanDb } from "./groupPlanStore";

export class GroupPlanPaymentStoreError extends Error {
  constructor(readonly code: "conflict" | "not_found") {
    super(code === "not_found" ? "Group payment binding not found" : "Group payment state changed; retry from a fresh read");
    this.name = "GroupPlanPaymentStoreError";
  }
}

/** A durable stored binding: the invoice or hosted page id on a component row. */
export const groupPaymentBindingLocatorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("invoice"), providerInvoiceId: z.string().min(1).max(255) }),
  z.strictObject({ kind: z.literal("page"), providerPageId: z.string().min(1).max(255) }),
]).readonly();
export type GroupPaymentBindingLocator = z.infer<typeof groupPaymentBindingLocatorSchema>;

export const groupPaymentBindingKeySchema = z.strictObject({
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  binding: groupPaymentBindingLocatorSchema,
}).readonly();
export type GroupPaymentBindingKey = z.infer<typeof groupPaymentBindingKeySchema>;

export type GroupPaymentComponentFacts = {
  id: string;
  orderId: string;
  site: string;
  environment: "test" | "live";
  purpose: "plan" | "referrals";
  kind: "recurring" | "one_time";
  itemPriceId: string;
  quantity: number;
  amount: number;
  currency: "INR" | "USD";
  state: GroupPlanComponentState;
  idempotencyKey: string;
  providerCustomerId: string | null;
  providerPageId: string | null;
  providerInvoiceId: string | null;
  providerSubscriptionId: string | null;
  termStart: string | null;
  termEnd: string | null;
  paidAt: string | null;
};

export type GroupPaymentEventOutcome = "paid" | "partially_paid" | "refunded" | "cancelled" | "requires_review";

export type GroupPaymentProviderEventFacts = {
  eventId: string;
  refundId: string | null;
  componentId: string | null;
  outcome: GroupPaymentEventOutcome;
  amount: number;
  currency: "INR" | "USD";
  providerInvoiceId: string | null;
  providerTermKey: string | null;
  processedAt: string | null;
};

export type GroupPaymentProviderEventInput = Omit<GroupPaymentProviderEventFacts, "processedAt"> & {
  processedAt: string;
  createdAt: string;
};

export type GroupPaymentComponentPaidPatch = {
  providerInvoiceId: string;
  providerSubscriptionId: string | null;
  termStart: string | null;
  termEnd: string | null;
  paidAt: string;
  now: string;
};

export interface GroupPlanPaymentTransaction {
  readonly order: GroupPlanOrder;
  readonly allocations: readonly GroupPlanAllocation[];
  readonly components: readonly GroupPaymentComponentFacts[];
  readonly matchedComponentIds: readonly string[];
  findProviderEvent(eventId: string): Promise<GroupPaymentProviderEventFacts | null>;
  /** True when a refund event is already recorded for this component (a pre-paid refund must block settlement). */
  hasRecordedRefund(componentId: string): Promise<boolean>;
  applyComponentPaid(componentId: string, patch: GroupPaymentComponentPaidPatch): Promise<void>;
  applyComponentState(componentId: string, next: "requires_review", now: string): Promise<void>;
  applyOrderState(next: GroupPlanOrderState, now: string): Promise<void>;
  applyAllocationPaid(allocationId: string, input: { paymentComponentId: string; paidAt: string; now: string }): Promise<void>;
  recordProviderEvent(event: GroupPaymentProviderEventInput): Promise<void>;
}

export type GroupPlanPaymentStoreResult<T> = { matched: false } | { matched: true; value: T };

export interface GroupPlanPaymentStore {
  /** Cheap read-only check that a durable binding exists (no lock, no mutation). */
  hasBoundPayment(locator: GroupPaymentBindingKey): Promise<boolean>;
  /** Locks the bound order graph and runs `run` inside one transaction, or returns matched: false. */
  withBoundPayment<T>(
    locator: GroupPaymentBindingKey,
    run: (transaction: GroupPlanPaymentTransaction) => Promise<T>,
  ): Promise<GroupPlanPaymentStoreResult<T>>;
}

function componentFacts(row: typeof groupPlanPaymentComponents.$inferSelect): GroupPaymentComponentFacts {
  return {
    id: row.id, orderId: row.orderId, site: row.site, environment: row.environment, purpose: row.purpose, kind: row.kind,
    itemPriceId: row.itemPriceId, quantity: Number(row.quantity), amount: Number(row.amount), currency: row.currency,
    state: row.state, idempotencyKey: row.idempotencyKey, providerCustomerId: row.providerCustomerId,
    providerPageId: row.providerPageId, providerInvoiceId: row.providerInvoiceId,
    providerSubscriptionId: row.providerSubscriptionId,
    termStart: row.termStart?.toISOString() ?? null, termEnd: row.termEnd?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

/** Shortest allowed state-machine path; an impossible transition is a conflict. */
function transitionPath<T extends string>(
  from: T, to: T, states: readonly T[], allowed: (from: T, to: T) => boolean,
): readonly T[] {
  if (from === to) return [];
  const queue: Array<{ state: T; path: readonly T[] }> = [{ state: from, path: [] }];
  const seen = new Set<T>([from]);
  while (queue.length > 0) {
    const { state, path } = queue.shift()!;
    for (const next of states) {
      if (seen.has(next) || next === state || !allowed(state, next)) continue;
      const nextPath = [...path, next];
      if (next === to) return nextPath;
      seen.add(next);
      queue.push({ state: next, path: nextPath });
    }
  }
  throw new GroupPlanPaymentStoreError("conflict");
}

function bindingWhere(site: string, environment: "test" | "live", binding: GroupPaymentBindingLocator) {
  const scoped = [eq(groupPlanPaymentComponents.site, site), eq(groupPlanPaymentComponents.environment, environment)];
  return and(...scoped, binding.kind === "invoice"
    ? eq(groupPlanPaymentComponents.providerInvoiceId, binding.providerInvoiceId)
    : eq(groupPlanPaymentComponents.providerPageId, binding.providerPageId));
}

export function createGroupPlanPaymentStore(db: GroupPlanDb): GroupPlanPaymentStore {
  return {
    async hasBoundPayment(locatorInput) {
      const locator = groupPaymentBindingKeySchema.parse(locatorInput);
      const [row] = await db.select({ id: groupPlanPaymentComponents.id }).from(groupPlanPaymentComponents)
        .where(bindingWhere(locator.site, locator.environment, locator.binding)).limit(1);
      return row !== undefined;
    },

    async withBoundPayment<T>(locatorInput: GroupPaymentBindingKey,
      run: (transaction: GroupPlanPaymentTransaction) => Promise<T>): Promise<GroupPlanPaymentStoreResult<T>> {
      const locator = groupPaymentBindingKeySchema.parse(locatorInput);
      return db.transaction(async tx => {
        // Immutable binding read before any lock: which order does this binding belong to?
        const [bound] = await tx.select({ id: groupPlanPaymentComponents.id, orderId: groupPlanPaymentComponents.orderId })
          .from(groupPlanPaymentComponents)
          .where(bindingWhere(locator.site, locator.environment, locator.binding)).limit(1);
        if (!bound) return { matched: false as const };
        const [orderHead] = await tx.select({ id: groupPlanOrders.id, groupId: groupPlanOrders.groupId }).from(groupPlanOrders)
          .where(and(eq(groupPlanOrders.id, groupPlanIdSchema.parse(bound.orderId)),
            eq(groupPlanOrders.site, locator.site), eq(groupPlanOrders.environment, locator.environment))).limit(1);
        if (!orderHead) return { matched: false as const };

        // Same lock order as every group write: group -> order -> allocations -> components.
        const [group] = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups)
          .where(eq(groupPlanGroups.id, groupPlanIdSchema.parse(orderHead.groupId))).for("update");
        if (!group) throw new GroupPlanPaymentStoreError("not_found");
        const [orderRow] = await tx.select().from(groupPlanOrders)
          .where(and(eq(groupPlanOrders.id, orderHead.id), eq(groupPlanOrders.groupId, group.id))).for("update");
        if (!orderRow) throw new GroupPlanPaymentStoreError("not_found");
        const allocationRows = await tx.select().from(groupPlanAllocations)
          .where(eq(groupPlanAllocations.orderId, orderRow.id)).orderBy(groupPlanAllocations.id).for("update");
        const componentRows = await tx.select().from(groupPlanPaymentComponents)
          .where(eq(groupPlanPaymentComponents.orderId, orderRow.id)).orderBy(groupPlanPaymentComponents.id).for("update");

        // Re-check the durable binding under locks; other components of the order come along for coverage.
        const matchedComponentIds = componentRows.filter(candidate =>
          candidate.site === locator.site && candidate.environment === locator.environment
          && (locator.binding.kind === "invoice"
            ? candidate.providerInvoiceId === locator.binding.providerInvoiceId
            : candidate.providerPageId === locator.binding.providerPageId)).map(candidate => candidate.id);
        if (matchedComponentIds.length === 0) return { matched: false as const };

        const order = decodeGroupPlanOrder(orderRow);
        const allocations = allocationRows.map(decodeGroupPlanAllocation).sort((left, right) => left.recipientIndex - right.recipientIndex);
        const components = componentRows.map(componentFacts);
        const allocationStates = new Map(allocations.map(allocation => [allocation.id, allocation.state]));
        const componentStates = new Map(components.map(component => [component.id, component.state]));

        const transaction: GroupPlanPaymentTransaction = {
          order, allocations, components, matchedComponentIds,
          async findProviderEvent(eventId) {
            const [event] = await tx.select().from(groupPlanProviderEvents)
              .where(and(eq(groupPlanProviderEvents.site, locator.site), eq(groupPlanProviderEvents.environment, locator.environment),
                eq(groupPlanProviderEvents.eventId, eventId))).limit(1);
            return event ? {
              eventId: event.eventId, refundId: event.refundId, componentId: event.componentId, outcome: event.outcome,
              amount: Number(event.amount), currency: event.currency, providerInvoiceId: event.providerInvoiceId,
              providerTermKey: event.providerTermKey, processedAt: event.processedAt?.toISOString() ?? null,
            } : null;
          },
          async hasRecordedRefund(componentId) {
            const rows = await tx.select({ refundId: groupPlanProviderEvents.refundId }).from(groupPlanProviderEvents)
              .where(and(eq(groupPlanProviderEvents.site, locator.site), eq(groupPlanProviderEvents.environment, locator.environment),
                eq(groupPlanProviderEvents.componentId, componentId)));
            return rows.some(candidate => candidate.refundId !== null);
          },
          async applyComponentPaid(componentId, patch) {
            const current = components.find(component => component.id === componentId);
            const currentState = componentStates.get(componentId);
            if (!current || !currentState) throw new GroupPlanPaymentStoreError("not_found");
            if (currentState === "paid") throw new GroupPlanPaymentStoreError("conflict");
            const path = transitionPath(currentState, "paid", GROUP_PLAN_COMPONENT_STATES, canTransitionGroupPlanComponent);
            let state: GroupPlanComponentState = currentState;
            for (const next of path) {
              const values = next === "paid"
                ? {
                  state: next, providerInvoiceId: patch.providerInvoiceId,
                  providerSubscriptionId: patch.providerSubscriptionId,
                  termStart: patch.termStart === null ? null : new Date(patch.termStart),
                  termEnd: patch.termEnd === null ? null : new Date(patch.termEnd),
                  paidAt: new Date(patch.paidAt), updatedAt: new Date(patch.now),
                }
                : { state: next, updatedAt: new Date(patch.now) };
              const changed = await tx.update(groupPlanPaymentComponents).set(values)
                .where(and(eq(groupPlanPaymentComponents.id, componentId), eq(groupPlanPaymentComponents.state, state)));
              if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanPaymentStoreError("conflict");
              state = next;
            }
            componentStates.set(componentId, "paid");
            current.state = "paid";
            current.providerInvoiceId = patch.providerInvoiceId;
            current.providerSubscriptionId = patch.providerSubscriptionId;
            current.termStart = patch.termStart;
            current.termEnd = patch.termEnd;
            current.paidAt = patch.paidAt;
          },
          async applyComponentState(componentId, next, now) {
            const current = components.find(component => component.id === componentId);
            const currentState = componentStates.get(componentId);
            if (!current || !currentState) throw new GroupPlanPaymentStoreError("not_found");
            if (currentState === next) return;
            if (!canTransitionGroupPlanComponent(currentState, next)) throw new GroupPlanPaymentStoreError("conflict");
            const changed = await tx.update(groupPlanPaymentComponents).set({ state: next, updatedAt: new Date(now) })
              .where(and(eq(groupPlanPaymentComponents.id, componentId), eq(groupPlanPaymentComponents.state, currentState)));
            if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanPaymentStoreError("conflict");
            componentStates.set(componentId, next);
            current.state = next;
          },
          async applyOrderState(next, now) {
            const currentState = order.state;
            if (currentState === next) return;
            const path = transitionPath(currentState, next, GROUP_PLAN_ORDER_STATES, canTransitionGroupPlanOrder);
            let state = currentState;
            for (const step of path) {
              const changed = await tx.update(groupPlanOrders).set({ state: step, updatedAt: new Date(now) })
                .where(and(eq(groupPlanOrders.id, order.id), eq(groupPlanOrders.state, state)));
              if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanPaymentStoreError("conflict");
              state = step;
            }
          },
          async applyAllocationPaid(allocationId, input) {
            const currentState = allocationStates.get(allocationId);
            if (!currentState) throw new GroupPlanPaymentStoreError("not_found");
            if (currentState === "paid") throw new GroupPlanPaymentStoreError("conflict");
            if (!canTransitionGroupPlanAllocation(currentState, "paid")) throw new GroupPlanPaymentStoreError("conflict");
            const changed = await tx.update(groupPlanAllocations).set({
              state: "paid", paymentComponentId: groupPlanIdSchema.parse(input.paymentComponentId),
              paidAt: new Date(input.paidAt), updatedAt: new Date(input.now),
            }).where(and(eq(groupPlanAllocations.id, groupPlanIdSchema.parse(allocationId)),
              eq(groupPlanAllocations.state, currentState)));
            if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanPaymentStoreError("conflict");
            allocationStates.set(allocationId, "paid");
          },
          async recordProviderEvent(event) {
            await tx.insert(groupPlanProviderEvents).values({
              site: locator.site, environment: locator.environment, eventId: event.eventId,
              refundId: event.refundId, componentId: event.componentId === null ? null : groupPlanIdSchema.parse(event.componentId),
              outcome: event.outcome, amount: BigInt(event.amount), currency: event.currency,
              providerInvoiceId: event.providerInvoiceId, providerTermKey: event.providerTermKey,
              processedAt: new Date(event.processedAt), createdAt: new Date(event.createdAt),
            });
          },
        };
        return { matched: true as const, value: await run(transaction) };
      });
    },
  };
}
