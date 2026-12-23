import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import { canonicalPeople, users, groupPlanGroups, groupPlanOrders, groupPlanAllocations } from "../drizzle/schema";
import {
  groupPlanAllocationSchema, groupPlanOrderSchema, groupPlanIdSchema,
  groupPlanUserIdSchema, groupPlanSiteSchema, groupPlanEnvironmentSchema,
  type GroupPlanOrder, type GroupPlanAllocation, type GroupPlanError,
} from "../shared/groupPlan";

export class GroupPlanOrderError extends Error {
  constructor(readonly code: GroupPlanError, readonly status: 404 | 409 | 503) {
    super(code); this.name = "GroupPlanOrderError";
  }
}

/** Server session user and server billing configuration, never fields in a buyer body. */
export const groupPlanBuyerScopeSchema = z.strictObject({
  userId: groupPlanUserIdSchema, site: groupPlanSiteSchema, environment: groupPlanEnvironmentSchema,
});
export type GroupPlanBuyerScope = z.infer<typeof groupPlanBuyerScopeSchema>;
export type GroupPlanDb = MySql2Database;
export type GroupPlanTx = Parameters<Parameters<GroupPlanDb["transaction"]>[0]>[0];

export interface GroupPlanOrderTransaction {
  readonly groupId: string;
  readonly buyerCanonicalPersonId: number;
  findOrder(id: string): Promise<GroupPlanOrder>;
  findByKey(key: string): Promise<GroupPlanOrder | null>;
  hasPaidOrder(): Promise<boolean>;
  hasCommittedInitial(): Promise<boolean>;
  hasRecipientConflict(orderId: string, emails: readonly string[]): Promise<boolean>;
  insertOrder(order: GroupPlanOrder): Promise<void>;
  replaceDraft(order: GroupPlanOrder): Promise<void>;
  allocations(orderId: string): Promise<readonly GroupPlanAllocation[]>;
  allocation(orderId: string, allocationId: string): Promise<GroupPlanAllocation>;
  insertAllocations(orderId: string, allocations: readonly GroupPlanAllocation[]): Promise<void>;
}
export interface GroupPlanStore {
  /** Locks group, then order, then allocations. null creates/locks this buyer's one site/environment group. */
  withGroup<T>(scope: GroupPlanBuyerScope, groupId: string | null,
    run: (transaction: GroupPlanOrderTransaction) => Promise<T>): Promise<T>;
}

export function decodeGroupPlanOrder(row: typeof groupPlanOrders.$inferSelect): GroupPlanOrder {
  const order = groupPlanOrderSchema.parse({
    version: 1, id: row.id, groupId: row.groupId, buyerCanonicalPersonId: row.buyerCanonicalPersonId,
    site: row.site, environment: row.environment,
    kind: row.kind === "initial" ? { kind: "initial" } : { kind: "addition", groupId: row.groupId },
    state: row.state, recipients: row.normalizedRecipients, currency: row.currency, billingRoute: row.billingRoute,
    policyVersion: row.policyVersion, catalogVersion: row.catalogVersion, quoteFingerprint: row.quoteFingerprint,
    subtotal: Number(row.subtotal), discount: Number(row.discount), total: Number(row.total),
    idempotencyKey: row.idempotencyKey, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  });
  if (row.recipientCount !== order.recipients.length) throw new GroupPlanOrderError("requires_review", 409);
  return order;
}
export function decodeGroupPlanAllocation(row: typeof groupPlanAllocations.$inferSelect): GroupPlanAllocation {
  return groupPlanAllocationSchema.parse({
    version: 1, id: row.id, groupId: row.groupId, orderId: row.orderId, recipientIndex: row.recipientIndex,
    normalizedEmail: row.normalizedEmail, buyerCanonicalPersonId: row.buyerCanonicalPersonId,
    candidateId: row.candidateCanonicalPersonId, verifiedAliasId: row.verifiedAliasId, plan: row.plan, extras: row.extras,
    currency: row.currency, amountShare: { subtotal: Number(row.subtotal), discount: Number(row.discount), total: Number(row.total) },
    state: row.state, paymentComponentId: row.paymentComponentId,
    paidAt: row.paidAt?.toISOString() ?? null, claimedAt: row.claimedAt?.toISOString() ?? null,
    activatedAt: row.activatedAt?.toISOString() ?? null, refundedAt: row.refundedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  });
}

function orderValues(order: GroupPlanOrder): typeof groupPlanOrders.$inferInsert {
  return {
    id: order.id, groupId: order.groupId, buyerCanonicalPersonId: order.buyerCanonicalPersonId,
    kind: order.kind.kind, state: order.state, site: order.site, environment: order.environment,
    currency: order.currency, billingRoute: order.billingRoute, policyVersion: order.policyVersion,
    catalogVersion: order.catalogVersion, quoteFingerprint: order.quoteFingerprint, idempotencyKey: order.idempotencyKey,
    recipientCount: order.recipients.length, normalizedRecipients: order.recipients,
    subtotal: BigInt(order.subtotal), discount: BigInt(order.discount), total: BigInt(order.total),
    createdAt: new Date(order.createdAt), updatedAt: new Date(order.updatedAt),
  };
}
function allocationValues(allocation: GroupPlanAllocation): typeof groupPlanAllocations.$inferInsert {
  return {
    id: allocation.id, groupId: allocation.groupId, orderId: allocation.orderId,
    recipientIndex: allocation.recipientIndex, normalizedEmail: allocation.normalizedEmail,
    buyerCanonicalPersonId: allocation.buyerCanonicalPersonId, candidateCanonicalPersonId: null, verifiedAliasId: null,
    plan: allocation.plan, extras: allocation.extras, currency: allocation.currency,
    subtotal: BigInt(allocation.amountShare.subtotal), discount: BigInt(allocation.amountShare.discount),
    total: BigInt(allocation.amountShare.total), state: "awaiting_payment",
    createdAt: new Date(allocation.createdAt), updatedAt: new Date(allocation.updatedAt),
  };
}

function transactionFor(tx: GroupPlanTx, scope: GroupPlanBuyerScope, groupId: string, buyer: number): GroupPlanOrderTransaction {
  const ownership = and(eq(groupPlanOrders.groupId, groupId), eq(groupPlanOrders.buyerCanonicalPersonId, buyer),
    eq(groupPlanOrders.site, scope.site), eq(groupPlanOrders.environment, scope.environment));
  const allocationOwnership = and(eq(groupPlanAllocations.groupId, groupId), eq(groupPlanAllocations.buyerCanonicalPersonId, buyer));
  async function findOrder(id: string) {
    const [row] = await tx.select().from(groupPlanOrders).where(and(ownership, eq(groupPlanOrders.id, groupPlanIdSchema.parse(id)))).for("update");
    if (!row) throw new GroupPlanOrderError("not_found", 404);
    return decodeGroupPlanOrder(row);
  }
  function bound(order: GroupPlanOrder) {
    const parsed = groupPlanOrderSchema.parse(order);
    if (parsed.groupId !== groupId || parsed.buyerCanonicalPersonId !== buyer
      || parsed.site !== scope.site || parsed.environment !== scope.environment) throw new GroupPlanOrderError("not_found", 404);
    return parsed;
  }
  async function allocations(orderId: string) {
    await findOrder(orderId);
    const rows = await tx.select().from(groupPlanAllocations).where(and(allocationOwnership,
      eq(groupPlanAllocations.orderId, orderId))).orderBy(groupPlanAllocations.id).for("update");
    return rows.map(decodeGroupPlanAllocation).sort((left, right) => left.recipientIndex - right.recipientIndex);
  }
  return {
    groupId, buyerCanonicalPersonId: buyer, findOrder,
    async findByKey(key) {
      const [row] = await tx.select().from(groupPlanOrders).where(and(ownership, eq(groupPlanOrders.idempotencyKey, key))).for("update");
      return row ? decodeGroupPlanOrder(row) : null;
    },
    async hasPaidOrder() {
      const [row] = await tx.select({ id: groupPlanOrders.id }).from(groupPlanOrders).where(and(ownership,
        inArray(groupPlanOrders.state, ["paid", "activating", "complete"]))).limit(1).for("update");
      return row !== undefined;
    },
    async hasCommittedInitial() {
      const [row] = await tx.select({ id: groupPlanOrders.id }).from(groupPlanOrders).where(and(ownership,
        eq(groupPlanOrders.kind, "initial"), ne(groupPlanOrders.state, "draft"), ne(groupPlanOrders.state, "cancelled"))).limit(1).for("update");
      return row !== undefined;
    },
    async hasRecipientConflict(orderId, emails) {
      const [row] = await tx.select({ id: groupPlanAllocations.id }).from(groupPlanAllocations)
        .innerJoin(groupPlanOrders, eq(groupPlanOrders.id, groupPlanAllocations.orderId))
        .where(and(ownership, allocationOwnership, ne(groupPlanAllocations.orderId, orderId),
          inArray(groupPlanAllocations.normalizedEmail, [...emails]),
          ne(groupPlanAllocations.state, "cancelled"), ne(groupPlanAllocations.state, "refunded")))
        .limit(1).for("update");
      return row !== undefined;
    },
    async insertOrder(order) {
      const parsed = bound(order);
      if (parsed.state !== "draft" || parsed.quoteFingerprint !== null) throw new GroupPlanOrderError("invalid_transition", 409);
      await tx.insert(groupPlanOrders).values(orderValues(parsed));
    },
    async replaceDraft(order) {
      const parsed = bound(order), previous = await findOrder(parsed.id);
      if (previous.state !== "draft" || !["draft", "quoted", "cancelled"].includes(parsed.state)
        || previous.kind.kind !== parsed.kind.kind || previous.idempotencyKey !== parsed.idempotencyKey
        || previous.createdAt !== parsed.createdAt) throw new GroupPlanOrderError("invalid_transition", 409);
      const { id, groupId: ignoredGroup, buyerCanonicalPersonId, idempotencyKey, createdAt, ...values } = orderValues(parsed);
      const changes = parsed.state === "cancelled" ? { state: values.state, updatedAt: values.updatedAt } : values;
      await tx.update(groupPlanOrders).set(changes).where(and(ownership, eq(groupPlanOrders.id, parsed.id), eq(groupPlanOrders.state, "draft")));
    },
    allocations,
    async allocation(orderId, allocationId) {
      await findOrder(orderId);
      const [row] = await tx.select().from(groupPlanAllocations).where(and(allocationOwnership,
        eq(groupPlanAllocations.orderId, orderId), eq(groupPlanAllocations.id, groupPlanIdSchema.parse(allocationId)))).for("update");
      if (!row) throw new GroupPlanOrderError("not_found", 404);
      return decodeGroupPlanAllocation(row);
    },
    async insertAllocations(orderId, values) {
      const order = await findOrder(orderId);
      if (order.state !== "quoted" || values.length !== order.recipients.length) throw new GroupPlanOrderError("invalid_transition", 409);
      const rows = values.map((value, index) => {
        const allocation = groupPlanAllocationSchema.parse(value), recipient = order.recipients[index];
        if (!recipient || allocation.groupId !== groupId || allocation.orderId !== orderId
          || allocation.buyerCanonicalPersonId !== buyer || allocation.recipientIndex !== index
          || allocation.normalizedEmail !== recipient.email || allocation.plan !== recipient.plan
          || JSON.stringify(allocation.extras) !== JSON.stringify(recipient.extras) || allocation.currency !== order.currency
          || allocation.state !== "awaiting_payment" || allocation.candidateId !== null || allocation.verifiedAliasId !== null
          || allocation.paymentComponentId !== null || allocation.paidAt !== null || allocation.claimedAt !== null
          || allocation.activatedAt !== null || allocation.refundedAt !== null) throw new GroupPlanOrderError("invalid_transition", 409);
        return allocationValues(allocation);
      });
      for (const field of ["subtotal", "discount", "total"] as const) {
        if (values.reduce((sum, value) => sum + BigInt(value.amountShare[field]), BigInt(0)) !== BigInt(order[field])) {
          throw new GroupPlanOrderError("quote_changed", 409);
        }
      }
      await tx.insert(groupPlanAllocations).values(rows);
    },
  };
}

/** No implicit in-memory fallback: a failed transaction rolls back every draft/allocation mutation. */
export function createGroupPlanStore(db: GroupPlanDb): GroupPlanStore {
  return {
    async withGroup(scopeInput, groupIdInput, run) {
      const scope = groupPlanBuyerScopeSchema.parse(scopeInput);
      const requestedGroup = groupIdInput === null ? null : groupPlanIdSchema.parse(groupIdInput);
      return db.transaction(async tx => {
        const [actor] = await tx.select({ person: canonicalPeople.id }).from(users)
          .innerJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
          .where(and(eq(users.id, scope.userId), eq(users.suspended, false), eq(canonicalPeople.suspended, false))).limit(1);
        if (!actor) throw new GroupPlanOrderError("not_found", 404);
        if (requestedGroup === null) {
          const now = new Date();
          await tx.insert(groupPlanGroups).values({ id: randomUUID(), buyerCanonicalPersonId: actor.person,
            buyerUserId: scope.userId, site: scope.site, environment: scope.environment, createdAt: now, updatedAt: now })
            .onDuplicateKeyUpdate({ set: { id: sql`${groupPlanGroups.id}` } });
        }
        const [group] = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups).where(and(
          eq(groupPlanGroups.buyerCanonicalPersonId, actor.person), eq(groupPlanGroups.site, scope.site),
          eq(groupPlanGroups.environment, scope.environment), requestedGroup === null ? undefined : eq(groupPlanGroups.id, requestedGroup))).for("update");
        if (!group) throw new GroupPlanOrderError("not_found", 404);
        return run(transactionFor(tx, scope, group.id, actor.person));
      });
    },
  };
}
