/**
 * GROUP-recovery (§6.7, D-413, D-042): bounded recovery for paid Group allocations,
 * confirmed refunds and cancellation behind the existing settlement (§6.5) and grant
 * (§6.6) services. No new refund promise, automatic real-money refund or raw balance
 * edit: every money decision is the pure assessment in `server/groupPlanRefunds.ts`,
 * every wallet move is an existing ledger row keyed by its idempotency key, and every
 * effect commits under the shared group lock order
 * (group -> order -> allocations -> components -> candidate wallet -> receipts -> balances).
 *
 * New-creation switches off never disable existing money/outbox recovery (D-042):
 * nothing here reads GROUP_PLAN_ENABLED.
 */
import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { z } from "zod";
import {
  bandedReferralBalances, groupPlanAllocations, groupPlanEmailOutbox, groupPlanGrantReceipts, groupPlanGroups,
  groupPlanOrders, groupPlanPaymentComponents, groupPlanProviderEvents, operationalActivityLogs, tokenBalances,
  tokenTransactions, users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  canTransitionGroupPlanAllocation, canTransitionGroupPlanComponent, canTransitionGroupPlanOrder,
  groupPlanEnvironmentSchema, groupPlanIdSchema, groupPlanSiteSchema,
  type GroupPlanAllocation, type GroupPlanOrder,
} from "../shared/groupPlan";
import { REFERRAL_LEVELS, type ReferralLevel } from "../shared/planFamily";
import { writeLedgerRow } from "./creditLedger";
import {
  grantGroupAllocation, groupCycleIdentity, groupIncludedCycleKey, groupProviderTermKey, groupWithdrawalLedgerKey, netPurchasedSpentUnits,
  type GroupGrantBalanceFacts, type GroupGrantReceiptFacts, type GroupPlanGrantStore,
} from "./groupPlanGrants";
import {
  groupPaymentInvoiceEvidenceFromProvider, groupPaymentSubscriptionEvidenceFromProvider, settleGroupPlanPayment,
  type GroupPlanPaymentSettlementRequest, type GroupPlanPaymentSubscriptionEvidence,
} from "./groupPlanPayments";
import type { GroupPaymentComponentFacts, GroupPlanPaymentStore } from "./groupPlanPaymentStore";
import type { GroupActivationNotifier } from "./groupPlanNotifications";
import type { GroupProviderCreditNote, GroupProviderInvoice, GroupProviderSubscription } from "./groupPlanProvider";
import {
  assessGroupPlanRefund, groupPlanRefundEvidenceSchema,
  type GroupPlanRefundDecision, type GroupPlanRefundEvidence,
} from "./groupPlanRefunds";
import { decodeGroupPlanAllocation, type GroupPlanDb } from "./groupPlanStore";

export const GROUP_RECOVERY_BATCH_DEFAULT = 25;
export const GROUP_RECOVERY_BATCH_MAX = 100;
/** A component not written for this long is due for a bounded provider re-read (never hammer the provider). */
export const GROUP_RECOVERY_REREAD_AGE_MS = 15 * 60_000;

export const GROUP_REFUND_RECORDED_ACTION = "group.refund.recorded";
export const GROUP_REFUND_REVIEW_ACTION = "group.refund.review";
export const GROUP_RECOVERY_RETRY_ACTION = "group.recovery.retry";
export const GROUP_RECOVERY_ACK_ACTION = "group.review.acknowledged";
export const GROUP_CANCELLATION_ACTION = "group.cancel.included_ended";

export class GroupPlanRecoveryError extends Error {
  constructor(readonly code: "not_found" | "conflict") {
    super(code === "not_found" ? "Group recovery target not found" : "Group recovery state changed; retry from a fresh read");
    this.name = "GroupPlanRecoveryError";
  }
}

/** One bounded recovery request: re-read a stored credit note for one allocation's component. */
export const groupPlanRefundRecoveryRequestSchema = z.strictObject({
  version: z.literal(1),
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  allocationId: groupPlanIdSchema,
  componentId: groupPlanIdSchema,
  creditNoteId: z.string().min(1).max(255),
  refundId: z.string().min(1).max(255).nullable().default(null),
  source: z.enum(["webhook", "return", "reconcile"]),
}).readonly();
export type GroupPlanRefundRecoveryRequest = z.infer<typeof groupPlanRefundRecoveryRequestSchema>;

export type GroupRecoveryRefundOutcome = "succeeded" | "pending" | "failed";
export type GroupRecoveryRefundHistoryRow = {
  readonly refundId: string;
  readonly outcome: GroupRecoveryRefundOutcome | null;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  /** True only for a final decision (revoked/prevented/already revoked), never a parked review. */
  readonly final: boolean;
};

/** Stored, already-locked facts for one allocation; the evidence builder is pure over these. */
export type GroupPlanRecoverySnapshot = {
  readonly allocation: GroupPlanAllocation;
  readonly order: Pick<GroupPlanOrder, "id" | "groupId" | "state" | "site" | "environment" | "buyerCanonicalPersonId" | "total" | "subtotal" | "discount">;
  readonly components: readonly GroupPaymentComponentFacts[];
  readonly receipts: readonly GroupGrantReceiptFacts[];
  readonly balances: readonly GroupGrantBalanceFacts[];
  readonly refundHistory: readonly GroupRecoveryRefundHistoryRow[];
  readonly historyUnreadable: boolean;
};

function refundOutcomeOf(status: GroupProviderCreditNote["linkedRefunds"][number]["txnStatus"]): GroupRecoveryRefundOutcome {
  if (status === "success") return "succeeded";
  if (status === "failure" || status === "voided") return "failed";
  return "pending";
}

/**
 * Pure mapping of provider credit-note truth to the refund slice of the evidence.
 * Verified only when the note names this exact invoice and customer; every other
 * shape is untrusted or unreadable and can only reach review.
 */
export function creditNoteRefundFacts(input: {
  readonly creditNote: GroupProviderCreditNote | null;
  readonly site: string;
  readonly allocationId: string;
  readonly expected: Extract<GroupPlanRefundEvidence["expected"], { state: "bound" }> | null;
  readonly refundId: string | null;
}): {
  readonly refund: GroupPlanRefundEvidence["refund"];
  readonly previousScope: GroupPlanRefundEvidence["refund"]["scope"];
} {
  const scope = input.expected?.scope ?? null;
  const note = input.creditNote;
  if (!note || !scope) {
    return {
      refund: {
        trust: "untrusted", scope: null, refundId: input.refundId ?? (note ? `credit-note:${note.creditNoteId}` : "unreadable"),
        amountMinor: null, currency: null, outcome: "succeeded", recorded: false,
      },
      previousScope: null,
    };
  }
  const boundToInvoice = note.referenceInvoiceId === scope.invoiceId && note.customerId === scope.customerId;
  if (!boundToInvoice) {
    return {
      refund: {
        trust: "untrusted", scope: null, refundId: input.refundId ?? note.creditNoteId,
        amountMinor: note.amountRefunded > 0 ? note.amountRefunded : null, currency: note.currency, outcome: "succeeded", recorded: false,
      },
      previousScope: null,
    };
  }
  const linked = input.refundId === null
    ? (note.linkedRefunds.length === 1 ? note.linkedRefunds[0] ?? null : null)
    : note.linkedRefunds.find(refund => refund.txnId === input.refundId) ?? null;
  // A note with several linked refunds and no selector cannot name one refund: unreadable, never guessed.
  if (input.refundId === null && note.linkedRefunds.length > 1) {
    return {
      refund: {
        trust: "verified", scope, refundId: `unresolved:${note.creditNoteId}`.slice(0, 255),
        amountMinor: null, currency: note.currency, outcome: "succeeded", recorded: false,
      },
      previousScope: scope,
    };
  }
  if (!linked) {
    const outcome: GroupRecoveryRefundOutcome = note.status === "voided" ? "failed" : "pending";
    return {
      refund: {
        trust: "verified", scope, refundId: input.refundId ?? note.creditNoteId,
        amountMinor: note.amountRefunded > 0 ? note.amountRefunded : null, currency: note.currency,
        outcome, recorded: false,
      },
      previousScope: scope,
    };
  }
  // Provider facts: a succeeded refund needs both the refunded note and its successful linked transaction.
  const outcome: GroupRecoveryRefundOutcome = note.status === "refunded"
    ? refundOutcomeOf(linked.txnStatus)
    : note.status === "voided" ? "failed" : "pending";
  const amountMinor = note.amountRefunded > 0 ? note.amountRefunded : null;
  return {
    refund: {
      trust: "verified", scope, refundId: linked.txnId,
      amountMinor, currency: note.currency, outcome, recorded: false,
    },
    previousScope: scope,
  };
}

function safeSum(values: readonly number[]): number | null {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0 || total > Number.MAX_SAFE_INTEGER - value) return null;
    total += value;
  }
  return total;
}

/** Pure refund evidence for one allocation/component: stored facts plus provider credit-note truth. */
export function buildGroupPlanRefundEvidence(input: {
  readonly site: string;
  readonly allocationId: string;
  readonly componentId: string;
  readonly snapshot: GroupPlanRecoverySnapshot;
  readonly creditNote: GroupProviderCreditNote | null;
  readonly refundId: string | null;
}): GroupPlanRefundEvidence {
  const component = input.snapshot.components.find(candidate => candidate.id === input.componentId) ?? null;
  const siteMatches = component !== null && component.site === input.site
    && input.snapshot.order.site === input.site
    && component.orderId === input.snapshot.allocation.orderId;
  const bound = siteMatches && component !== null && component.providerInvoiceId !== null && component.providerCustomerId !== null
    ? {
      state: "bound" as const,
      scope: {
        site: input.site, customerId: component.providerCustomerId,
        invoiceId: component.providerInvoiceId, allocationId: input.allocationId,
      },
      paidTotalMinor: component.amount, currency: component.currency,
    }
    : null;
  const expected: GroupPlanRefundEvidence["expected"] = bound ?? {
    state: siteMatches ? "unmatched" : "ambiguous",
  };
  const mapped = creditNoteRefundFacts({
    creditNote: input.creditNote, site: input.site, allocationId: input.allocationId,
    expected: bound, refundId: input.refundId,
  });
  const scope = bound?.scope ?? {
    site: input.site, customerId: component?.providerCustomerId ?? "unbound",
    invoiceId: component?.providerInvoiceId ?? "unbound", allocationId: input.allocationId,
  };
  const currentRefundId = mapped.refund.refundId;
  const recorded = mapped.refund.trust === "verified" && input.snapshot.refundHistory.some(row => row.refundId === currentRefundId && row.final);
  const refund: GroupPlanRefundEvidence["refund"] = { ...mapped.refund, recorded };

  let previousSucceededRefundTotalMinor: number | null = null;
  if (input.snapshot.historyUnreadable) {
    previousSucceededRefundTotalMinor = null;
  } else {
    const others = input.snapshot.refundHistory
      .filter(row => row.refundId !== currentRefundId && row.outcome === "succeeded")
      .map(row => row.amountMinor);
    previousSucceededRefundTotalMinor = others.some(amount => amount === null) ? null : safeSum(others as number[]);
  }

  const resolution = component === null ? "ambiguous" as const
    : component.kind === "recurring" && component.purpose === "plan" ? "included_plan" as const : null;
  const componentReceipts = input.snapshot.receipts.filter(receipt => receipt.componentId === input.componentId);
  const purchased = componentReceipts.filter(receipt => receipt.grantKind === "purchased");
  let grant: GroupPlanRefundEvidence["grant"];
  if (resolution === "included_plan") {
    grant = { state: "included_plan" };
  } else if (purchased.length === 1 && purchased[0] !== undefined) {
    const receipt = purchased[0];
    const balance = input.snapshot.balances.find(row => row.level === receipt.level);
    const unspent = Math.max(0, receipt.grantedUnits - receipt.revokedUnits - receipt.spentUnits);
    grant = {
      state: "purchased_lot", scope, grantReference: receipt.providerTermKey, level: receipt.level,
      grantedUnits: receipt.grantedUnits, revokedUnits: receipt.revokedUnits, unspentUnits: unspent,
      balance: balance ? {
        scope, grantReference: receipt.providerTermKey, level: receipt.level,
        availableUnits: Math.max(0, balance.purchasedRemaining),
      } : null,
    };
  } else if (input.snapshot.receipts.length === 0 && input.snapshot.allocation.paidAt === null) {
    grant = { state: "not_granted", scope: bound?.scope ?? scope };
  } else if (input.snapshot.receipts.length === 0 && input.snapshot.allocation.state === "paid") {
    grant = { state: "not_granted", scope: bound?.scope ?? scope };
  } else {
    grant = { state: "ambiguous" };
  }
  return groupPlanRefundEvidenceSchema.parse({ expected, refund, previousSucceededRefundTotalMinor, grant });
}

export type GroupPlanRefundApplyResult =
  | { readonly status: "duplicate"; readonly decision: Extract<GroupPlanRefundDecision, { kind: "duplicate" }> }
  | { readonly status: "not_final"; readonly decision: Extract<GroupPlanRefundDecision, { kind: "not_final" }> }
  | { readonly status: "requires_review"; readonly reason: string }
  | { readonly status: "revoked"; readonly revokeUnits: number; readonly grantReference: string; readonly level: ReferralLevel }
  | { readonly status: "prevented"; readonly allocationId: string }
  | { readonly status: "already_revoked" };

export interface GroupPlanRefundTransaction {
  readonly snapshot: GroupPlanRecoverySnapshot;
  /** Revokes exactly the assessed unused purchased lot: receipt CAS, balance CAS and one ledger row. */
  applyRevocation(input: { grantReference: string; level: ReferralLevel; revokeUnits: number; now: Date }): Promise<void>;
  /** Full refund before grant/claim: prevents any later activation by closing the allocation as refunded. */
  preventActivation(input: { componentId: string; now: Date }): Promise<void>;
  /** Parks the allocation/component/order for durable admin review (never a money move). */
  markReview(input: { componentId: string; reason: string; now: Date }): Promise<void>;
  /** Writes the immutable refund decision receipt (idempotent by scope + refund id). */
  recordRefundDecision(input: {
    componentId: string; refundId: string; decision: string; outcome: GroupRecoveryRefundOutcome;
    amountMinor: number | null; currency: string | null; revokeUnits: number; grantReference: string | null;
    level: string | null; reason: string | null; creditNoteId: string; now: Date;
  }): Promise<void>;
  /** Durable provider event receipt; one row per site/refund id, never a duplicate. */
  recordProviderEvent(input: {
    eventId: string; refundId: string; componentId: string; outcome: "refunded" | "requires_review";
    amount: number; currency: "INR" | "USD"; providerInvoiceId: string | null; now: Date;
  }): Promise<void>;
  /** Ends only the applicable included term on cancellation; purchased and free balances stay. */
  endIncludedTerm(input: { planTerm: { providerSubscriptionId: string; termStart: Date }; now: Date }): Promise<number>;
}

export type GroupRecoveryDueComponent = {
  readonly componentId: string;
  readonly orderId: string;
  readonly site: string;
  readonly environment: "test" | "live";
  readonly providerInvoiceId: string;
  readonly providerSubscriptionId: string | null;
  readonly state: string;
};

export type GroupRecoveryDueAllocation = {
  readonly allocationId: string;
  readonly orderId: string;
  readonly site: string;
  readonly environment: "test" | "live";
  readonly state: string;
};

export type GroupPlanReviewItem = {
  readonly kind: "allocation" | "activation_email";
  readonly id: string;
  readonly allocationId: string | null;
  readonly orderId: string | null;
  readonly site: string | null;
  readonly environment: "test" | "live" | null;
  readonly state: string;
  readonly reason: string | null;
  readonly updatedAt: string;
};

export type GroupRecoveryActivityInput = {
  readonly actorUserId?: number | null;
  readonly action: string;
  readonly outcome: "success" | "failure" | "denied";
  readonly resourceType?: string | null;
  readonly resourceId?: string | null;
  readonly metadata?: Record<string, unknown>;
};

export type GroupBuyerRecoveryView = {
  readonly orderId: string;
  readonly state: string;
  readonly currency: "INR" | "USD";
  readonly total: number;
  readonly requiresReview: boolean;
  readonly components: readonly {
    readonly id: string; readonly purpose: string; readonly kind: string; readonly state: string;
    readonly hasInvoice: boolean; readonly hasSubscription: boolean;
  }[];
  readonly allocations: readonly {
    readonly id: string; readonly recipientIndex: number; readonly plan: string; readonly state: string;
  }[];
};

export type GroupComponentRecoveryResult =
  | { readonly status: "settled" | "partially_paid" | "duplicate" | "ignored" | "unmatched" | "requires_review" | "skipped" | "failed"; readonly reason?: string };

export interface GroupPlanRecoveryStore {
  /** Locks the allocation graph in the shared group lock order and runs the refund decision. */
  withLockedRefund<T>(allocationId: string, run: (transaction: GroupPlanRefundTransaction) => Promise<T>): Promise<T>;
  /** Bounded oldest-first components due for a provider re-read. */
  listDueComponents(input: { olderThan: Date; limit: number }): Promise<readonly GroupRecoveryDueComponent[]>;
  /** Bounded oldest-first claimed paid allocations whose grant obligation may still be pending/failed. */
  listDueAllocations(input: { limit: number }): Promise<readonly GroupRecoveryDueAllocation[]>;
  /** One stored component with its provider binding; null when absent. */
  readComponent(componentId: string): Promise<GroupPaymentComponentFacts | null>;
  /** Paid allocation ids whose plan component carries this provider subscription (cancellation recovery). */
  listSubscriptionAllocations(input: { site: string; environment: "test" | "live"; subscriptionId: string; limit: number }): Promise<readonly string[]>;
  /** The signed-in buyer's own order recovery view; null when unknown or not theirs (no cross-buyer read). */
  readBuyerRecoveryView(input: { orderId: string; userId: number }): Promise<GroupBuyerRecoveryView | null>;
  listReviewItems(limit: number): Promise<readonly GroupPlanReviewItem[]>;
  recordActivity(input: GroupRecoveryActivityInput): Promise<void>;
}

const balanceFacts = (row: typeof bandedReferralBalances.$inferSelect): GroupGrantBalanceFacts => ({
  level: row.level, includedRemaining: row.includedRemaining, includedCycleKey: row.includedCycleKey,
  includedExpiresAt: row.includedExpiresAt, purchasedRemaining: row.purchasedRemaining,
});

const componentFacts = (row: typeof groupPlanPaymentComponents.$inferSelect): GroupPaymentComponentFacts => ({
  id: row.id, orderId: row.orderId, site: row.site, environment: row.environment, purpose: row.purpose, kind: row.kind,
  itemPriceId: row.itemPriceId, quantity: Number(row.quantity), amount: Number(row.amount), currency: row.currency,
  state: row.state, idempotencyKey: row.idempotencyKey, providerCustomerId: row.providerCustomerId,
  providerPageId: row.providerPageId, providerInvoiceId: row.providerInvoiceId,
  providerSubscriptionId: row.providerSubscriptionId,
  termStart: row.termStart?.toISOString() ?? null, termEnd: row.termEnd?.toISOString() ?? null,
  paidAt: row.paidAt?.toISOString() ?? null,
});

/** A provider term must identify one funding component, never the first of several matches. */
function componentForProviderTerm(components: readonly GroupPaymentComponentFacts[], subscriptionId: string, start: Date) {
  const termStart = start.toISOString();
  const matches = components.filter(component => component.purpose === "plan" && component.kind === "recurring"
    && component.providerSubscriptionId === subscriptionId && component.termStart === termStart);
  return matches.length === 1 ? matches[0] : undefined;
}

const FINAL_REFUND_DECISIONS = new Set(["revoke_purchased", "prevent_activation", "already_revoked"]);
const refundHistorySchema = z.object({
  refundId: z.string().min(1).max(255),
  outcome: z.enum(["succeeded", "pending", "failed"]).nullable(),
  amountMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  currency: z.string().nullable(),
  decision: z.string().min(1).max(80),
});
function parseRefundHistory(raw: string | null): { rows: GroupRecoveryRefundHistoryRow[]; unreadable: boolean } {
  if (raw === null) return { rows: [], unreadable: true };
  try {
    const parsed = refundHistorySchema.parse(JSON.parse(raw));
    return {
      rows: [{
        refundId: parsed.refundId, outcome: parsed.outcome, amountMinor: parsed.amountMinor,
        currency: parsed.currency, final: FINAL_REFUND_DECISIONS.has(parsed.decision),
      }],
      unreadable: false,
    };
  } catch {
    return { rows: [], unreadable: true };
  }
}

export function createGroupPlanRecoveryStore(db: GroupPlanDb): GroupPlanRecoveryStore {
  return {
    async withLockedRefund<T>(allocationIdInput: string, run: (transaction: GroupPlanRefundTransaction) => Promise<T>): Promise<T> {
      const allocationId = groupPlanIdSchema.parse(allocationIdInput);
      return db.transaction(async tx => {
        const [head] = await tx.select({ groupId: groupPlanAllocations.groupId, orderId: groupPlanAllocations.orderId })
          .from(groupPlanAllocations).where(eq(groupPlanAllocations.id, allocationId)).limit(1);
        if (!head) throw new GroupPlanRecoveryError("not_found");
        const [group] = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups)
          .where(eq(groupPlanGroups.id, head.groupId)).for("update");
        if (!group) throw new GroupPlanRecoveryError("not_found");
        const [orderRow] = await tx.select().from(groupPlanOrders)
          .where(and(eq(groupPlanOrders.id, head.orderId), eq(groupPlanOrders.groupId, head.groupId))).for("update");
        if (!orderRow) throw new GroupPlanRecoveryError("not_found");
        const allocationRows = await tx.select().from(groupPlanAllocations)
          .where(eq(groupPlanAllocations.orderId, head.orderId)).orderBy(groupPlanAllocations.id).for("update");
        const allocationRow = allocationRows.find(candidate => candidate.id === allocationId);
        if (!allocationRow) throw new GroupPlanRecoveryError("not_found");
        const allocation = decodeGroupPlanAllocation(allocationRow);
        const componentRows = await tx.select().from(groupPlanPaymentComponents)
          .where(eq(groupPlanPaymentComponents.orderId, head.orderId)).orderBy(groupPlanPaymentComponents.id).for("update");
        const components = componentRows.map(componentFacts);

        // Candidate wallet + balances under the same lock order as GROUP-grants.
        let walletRow: typeof tokenBalances.$inferSelect | undefined;
        if (allocation.candidateId !== null && allocation.verifiedAliasId !== null) {
          const [alias] = await tx.select({ userId: verifiedLoginAliases.canonicalUserId }).from(verifiedLoginAliases)
            .where(eq(verifiedLoginAliases.id, allocation.verifiedAliasId)).for("update");
          if (alias) {
            const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users)
              .where(eq(users.id, alias.userId)).limit(1);
            if (account && account.canonicalPersonId === allocation.candidateId) {
              [walletRow] = await tx.select().from(tokenBalances)
                .where(and(eq(tokenBalances.userId, alias.userId), eq(tokenBalances.role, "job_seeker"))).for("update");
            }
          }
        }
        const receiptRows = await tx.select().from(groupPlanGrantReceipts)
          .where(eq(groupPlanGrantReceipts.allocationId, allocationId)).orderBy(groupPlanGrantReceipts.id).for("update");
        const receipts: Array<{ -readonly [K in keyof GroupGrantReceiptFacts]: GroupGrantReceiptFacts[K] }> = [];
        for (const receipt of receiptRows) {
          let spentUnits = 0;
          if (receipt.grantKind === "purchased" && receipt.ledgerTransactionId !== null) {
            const ledgerRows = await tx.select({ tokenCount: tokenTransactions.tokenCount, kind: tokenTransactions.kind, reversesTransactionId: tokenTransactions.reversesTransactionId }).from(tokenTransactions)
              .where(eq(tokenTransactions.creditGrantId, receipt.ledgerTransactionId));
            spentUnits = netPurchasedSpentUnits(ledgerRows);
          }
          if (!REFERRAL_LEVELS.includes(receipt.level as ReferralLevel)) throw new GroupPlanRecoveryError("conflict");
          receipts.push({
            id: Number(receipt.id), componentId: receipt.componentId, providerTermKey: receipt.providerTermKey,
            level: receipt.level as ReferralLevel, grantKind: receipt.grantKind, ledgerTransactionId: receipt.ledgerTransactionId,
            grantedUnits: Number(receipt.grantedUnits), remainingUnits: Number(receipt.remainingUnits),
            revokedUnits: Number(receipt.revokedUnits), spentUnits,
          });
        }
        const balances: Array<{ -readonly [K in keyof GroupGrantBalanceFacts]: GroupGrantBalanceFacts[K] }> = walletRow
          ? (await tx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, walletRow.userId))
            .orderBy(bandedReferralBalances.level).for("update")).map(row => ({ ...balanceFacts(row) }))
          : [];
        const historyRows = await tx.select({ metadata: operationalActivityLogs.metadata }).from(operationalActivityLogs)
          .where(and(eq(operationalActivityLogs.resourceType, "group_plan_allocation"),
            eq(operationalActivityLogs.resourceId, allocationId.slice(0, 120)),
            eq(operationalActivityLogs.action, GROUP_REFUND_RECORDED_ACTION))).limit(200);
        const refundHistory: GroupRecoveryRefundHistoryRow[] = [];
        let historyUnreadable = false;
        for (const row of historyRows) {
          const parsed = parseRefundHistory(row.metadata);
          if (parsed.unreadable) { historyUnreadable = true; continue; }
          refundHistory.push(...parsed.rows);
        }
        const snapshot: GroupPlanRecoverySnapshot = {
          allocation, order: {
            id: orderRow.id, groupId: orderRow.groupId, state: orderRow.state, site: orderRow.site,
            environment: orderRow.environment, buyerCanonicalPersonId: orderRow.buyerCanonicalPersonId,
            total: Number(orderRow.total), subtotal: Number(orderRow.subtotal), discount: Number(orderRow.discount),
          },
          components, receipts, balances, refundHistory, historyUnreadable,
        };

        const states = { allocation: allocation.state, components: new Map(components.map(component => [component.id, component.state])), order: orderRow.state };
        const changeComponent = async (componentId: string, next: "requires_review" | "refunded", now: Date) => {
          const current = states.components.get(componentId);
          if (!current || current === next) return;
          if (!canTransitionGroupPlanComponent(current, next)) return;
          const changed = await tx.update(groupPlanPaymentComponents).set({ state: next, updatedAt: now })
            .where(and(eq(groupPlanPaymentComponents.id, componentId), eq(groupPlanPaymentComponents.state, current)));
          if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
          states.components.set(componentId, next);
        };
        const changeOrder = async (next: "requires_review", now: Date) => {
          if (states.order === next || !canTransitionGroupPlanOrder(states.order, next)) return;
          const changed = await tx.update(groupPlanOrders).set({ state: next, updatedAt: now })
            .where(and(eq(groupPlanOrders.id, orderRow.id), eq(groupPlanOrders.state, states.order)));
          if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
          states.order = next;
        };
        const recordReceipt = async (input: Parameters<GroupPlanRefundTransaction["recordRefundDecision"]>[0]) => {
          await tx.insert(operationalActivityLogs).values({
            actorUserId: null, action: GROUP_REFUND_RECORDED_ACTION, outcome: "success",
            resourceType: "group_plan_allocation", resourceId: allocationId.slice(0, 120),
            metadata: JSON.stringify({
              refundId: input.refundId, decision: input.decision, outcome: input.outcome,
              amountMinor: input.amountMinor, currency: input.currency, revokeUnits: input.revokeUnits,
              grantReference: input.grantReference, level: input.level, reason: input.reason,
              componentId: input.componentId, creditNoteId: input.creditNoteId, recordedAt: input.now.toISOString(),
            }),
          });
        };

        const transaction: GroupPlanRefundTransaction = {
          snapshot,
          async applyRevocation({ grantReference, level, revokeUnits, now }) {
            if (!walletRow) throw new GroupPlanRecoveryError("conflict");
            const receipt = receipts.find(candidate => candidate.grantKind === "purchased"
              && candidate.providerTermKey === grantReference && candidate.level === level);
            if (!receipt) throw new GroupPlanRecoveryError("conflict");
            const nextRevoked = receipt.revokedUnits + revokeUnits;
            const nextRemaining = Math.max(0, receipt.grantedUnits - receipt.spentUnits - nextRevoked);
            const changedReceipt = await tx.update(groupPlanGrantReceipts)
              .set({ revokedUnits: BigInt(nextRevoked), remainingUnits: BigInt(nextRemaining) })
              .where(and(eq(groupPlanGrantReceipts.id, BigInt(receipt.id)),
                eq(groupPlanGrantReceipts.revokedUnits, BigInt(receipt.revokedUnits)),
                eq(groupPlanGrantReceipts.remainingUnits, BigInt(receipt.remainingUnits))));
            if (Number(changedReceipt[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
            const balance = balances.find(row => row.level === level);
            if (!balance || balance.purchasedRemaining < revokeUnits) throw new GroupPlanRecoveryError("conflict");
            const changedBalance = await tx.update(bandedReferralBalances)
              .set({ purchasedRemaining: balance.purchasedRemaining - revokeUnits, updatedAt: now })
              .where(and(eq(bandedReferralBalances.userId, walletRow.userId), eq(bandedReferralBalances.level, level),
                eq(bandedReferralBalances.purchasedRemaining, balance.purchasedRemaining),
                eq(bandedReferralBalances.includedRemaining, balance.includedRemaining)));
            if (Number(changedBalance[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
            await writeLedgerRow(tx, {
              userId: walletRow.userId, role: "job_seeker", tokenCount: -revokeUnits,
              kind: "withdrawal_refund", source: `banded:refund:${level}`, sourceCycleKey: null,
              referenceType: "group_plan_refund", referenceId: `${allocationId}:${level}`.slice(0, 80),
              idempotencyKey: groupWithdrawalLedgerKey(allocationId, grantReference, level),
              creditGrantId: receipt.ledgerTransactionId,
              balanceAfter: walletRow.balance, monthlyCreditsAfter: walletRow.monthlyCreditsRemaining,
            });
            balance.purchasedRemaining -= revokeUnits;
            receipt.revokedUnits = nextRevoked;
            receipt.remainingUnits = nextRemaining;
          },
          async preventActivation({ componentId, now }) {
            if (states.allocation !== "refunded" && canTransitionGroupPlanAllocation(states.allocation, "refunded")) {
              const changed = await tx.update(groupPlanAllocations)
                .set({ state: "refunded", refundedAt: now, updatedAt: now })
                .where(and(eq(groupPlanAllocations.id, allocationId), eq(groupPlanAllocations.state, states.allocation)));
              if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
              states.allocation = "refunded";
            }
            await changeComponent(componentId, "refunded", now);
          },
          async markReview({ componentId, reason, now }) {
            if (states.allocation !== "requires_review" && canTransitionGroupPlanAllocation(states.allocation, "requires_review")) {
              const changed = await tx.update(groupPlanAllocations).set({ state: "requires_review", updatedAt: now })
                .where(and(eq(groupPlanAllocations.id, allocationId), eq(groupPlanAllocations.state, states.allocation)));
              if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
              states.allocation = "requires_review";
            }
            await changeComponent(componentId, "requires_review", now);
            await changeOrder("requires_review", now);
            await tx.insert(operationalActivityLogs).values({
              actorUserId: null, action: GROUP_REFUND_REVIEW_ACTION, outcome: "denied",
              resourceType: "group_plan_allocation", resourceId: allocationId.slice(0, 120),
              metadata: JSON.stringify({ reason, componentId }),
            });
          },
          async recordRefundDecision(input) {
            await recordReceipt(input);
          },
          async recordProviderEvent(input) {
            const [existing] = await tx.select({ id: groupPlanProviderEvents.id }).from(groupPlanProviderEvents)
              .where(and(eq(groupPlanProviderEvents.site, orderRow.site),
                eq(groupPlanProviderEvents.environment, orderRow.environment),
                eq(groupPlanProviderEvents.refundId, input.refundId))).limit(1);
            if (existing) return;
            await tx.insert(groupPlanProviderEvents).values({
              site: orderRow.site, environment: orderRow.environment,
              eventId: input.eventId.slice(0, 255), refundId: input.refundId.slice(0, 255),
              componentId: input.componentId, outcome: input.outcome, amount: BigInt(input.amount),
              currency: input.currency, providerInvoiceId: input.providerInvoiceId,
              providerTermKey: null, processedAt: input.now, createdAt: input.now,
            });
          },
          async endIncludedTerm({ planTerm, now }) {
            const claimedAt = allocationRow.claimedAt;
            if (!walletRow || !claimedAt) return 0;
            const planComponent = componentForProviderTerm(components, planTerm.providerSubscriptionId, planTerm.termStart);
            if (!planComponent) return 0;
            // D-413: the provider term identifies funding; the seat's receipt and cycle start at claim.
            const seatTermKey = groupProviderTermKey(orderRow.site, orderRow.environment, planTerm.providerSubscriptionId, claimedAt);
            let ended = 0;
            for (const receipt of receipts) {
              if (receipt.grantKind !== "included" || receipt.componentId !== planComponent.id
                || receipt.providerTermKey !== seatTermKey || receipt.ledgerTransactionId === null) continue;
              const cycleKey = groupIncludedCycleKey(orderRow.site, orderRow.environment,
                planTerm.providerSubscriptionId, claimedAt, receipt.level);
              const balance = balances.find(row => row.level === receipt.level);
              if (!balance || balance.includedCycleKey !== cycleKey) continue;
              const units = balance.includedRemaining;
              if (units < 0 || units > receipt.remainingUnits) continue;
              const changedBalance = await tx.update(bandedReferralBalances)
                .set({ includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, updatedAt: now })
                .where(and(eq(bandedReferralBalances.userId, walletRow.userId), eq(bandedReferralBalances.level, receipt.level),
                  eq(bandedReferralBalances.includedRemaining, balance.includedRemaining),
                  eq(bandedReferralBalances.includedCycleKey, cycleKey)));
              if (Number(changedBalance[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
              // Even a spent cycle must close so a late debit reversal cannot restore it.
              balance.includedRemaining = 0;
              balance.includedCycleKey = null;
              balance.includedExpiresAt = null;
              if (units === 0) continue;
              await writeLedgerRow(tx, {
                userId: walletRow.userId, role: "job_seeker", tokenCount: -units,
                kind: "plan_credit_expiry", source: `banded:included:${receipt.level}`,
                sourceCycleKey: groupCycleIdentity(cycleKey), referenceType: "group_plan_cancellation",
                referenceId: `${allocationId}:${receipt.level}`.slice(0, 80),
                idempotencyKey: groupWithdrawalLedgerKey(allocationId, receipt.providerTermKey, receipt.level),
                balanceAfter: walletRow.balance, monthlyCreditsAfter: walletRow.monthlyCreditsRemaining,
              });
              const changedReceipt = await tx.update(groupPlanGrantReceipts)
                .set({ remainingUnits: BigInt(receipt.remainingUnits - units),
                  revokedUnits: BigInt(receipt.revokedUnits + units) })
                .where(and(eq(groupPlanGrantReceipts.id, BigInt(receipt.id)),
                  eq(groupPlanGrantReceipts.revokedUnits, BigInt(receipt.revokedUnits)),
                  eq(groupPlanGrantReceipts.remainingUnits, BigInt(receipt.remainingUnits))));
              if (Number(changedReceipt[0]?.affectedRows) !== 1) throw new GroupPlanRecoveryError("conflict");
              receipt.revokedUnits += units;
              receipt.remainingUnits -= units;
              ended += units;
            }
            if (ended > 0) {
              await tx.insert(operationalActivityLogs).values({
                actorUserId: null, action: GROUP_CANCELLATION_ACTION, outcome: "success",
                resourceType: "group_plan_allocation", resourceId: allocationId.slice(0, 120),
                metadata: JSON.stringify({ endedIncludedUnits: ended, subscriptionId: planTerm.providerSubscriptionId }),
              });
            }
            return ended;
          },
        };
        return run(transaction);
      });
    },

    async listDueComponents({ olderThan, limit }) {
      const rows = await db.select({
        componentId: groupPlanPaymentComponents.id, orderId: groupPlanPaymentComponents.orderId,
        site: groupPlanPaymentComponents.site, environment: groupPlanPaymentComponents.environment,
        providerInvoiceId: groupPlanPaymentComponents.providerInvoiceId,
        providerSubscriptionId: groupPlanPaymentComponents.providerSubscriptionId,
        state: groupPlanPaymentComponents.state,
      }).from(groupPlanPaymentComponents)
        .where(and(inArray(groupPlanPaymentComponents.state, ["pending_payment", "requires_review"]),
          isNotNull(groupPlanPaymentComponents.providerInvoiceId),
          lt(groupPlanPaymentComponents.updatedAt, olderThan)))
        .orderBy(asc(groupPlanPaymentComponents.updatedAt), asc(groupPlanPaymentComponents.id)).limit(limit);
      return rows.flatMap(row => row.providerInvoiceId === null ? [] : [{
        componentId: row.componentId, orderId: row.orderId, site: row.site, environment: row.environment,
        providerInvoiceId: row.providerInvoiceId, providerSubscriptionId: row.providerSubscriptionId, state: row.state,
      }]);
    },

    async listDueAllocations({ limit }) {
      const rows = await db.select({
        allocationId: groupPlanAllocations.id, orderId: groupPlanAllocations.orderId,
        site: groupPlanOrders.site, environment: groupPlanOrders.environment, state: groupPlanAllocations.state,
      }).from(groupPlanAllocations)
        .innerJoin(groupPlanOrders, eq(groupPlanOrders.id, groupPlanAllocations.orderId))
        .where(and(inArray(groupPlanAllocations.state, ["paid", "claimed", "activating"]),
          isNotNull(groupPlanAllocations.claimedAt)))
        .orderBy(asc(groupPlanAllocations.updatedAt), asc(groupPlanAllocations.id)).limit(limit);
      return rows;
    },

    async readComponent(componentIdInput) {
      const componentId = groupPlanIdSchema.parse(componentIdInput);
      const [row] = await db.select().from(groupPlanPaymentComponents)
        .where(eq(groupPlanPaymentComponents.id, componentId)).limit(1);
      return row ? componentFacts(row) : null;
    },

    async listSubscriptionAllocations({ site, environment, subscriptionId, limit }) {
      const rows = await db.select({ allocationId: groupPlanAllocations.id })
        .from(groupPlanAllocations)
        .innerJoin(groupPlanPaymentComponents, eq(groupPlanPaymentComponents.orderId, groupPlanAllocations.orderId))
        .where(and(eq(groupPlanPaymentComponents.site, site), eq(groupPlanPaymentComponents.environment, environment),
          eq(groupPlanPaymentComponents.providerSubscriptionId, subscriptionId),
          inArray(groupPlanAllocations.state, ["paid", "claimed", "activating", "active"])))
        .limit(limit);
      return Array.from(new Set(rows.map(row => row.allocationId)));
    },

    async readBuyerRecoveryView({ orderId: orderIdInput, userId }) {
      const orderId = groupPlanIdSchema.parse(orderIdInput);
      const [actor] = await db.select({ canonicalPersonId: users.canonicalPersonId })
        .from(users).where(and(eq(users.id, userId), eq(users.suspended, false))).limit(1);
      if (!actor || actor.canonicalPersonId === null) return null;
      const buyerPersonId = actor.canonicalPersonId;
      const [order] = await db.select().from(groupPlanOrders)
        .where(and(eq(groupPlanOrders.id, orderId), eq(groupPlanOrders.buyerCanonicalPersonId, buyerPersonId))).limit(1);
      if (!order) return null;
      const allocations = await db.select().from(groupPlanAllocations)
        .where(eq(groupPlanAllocations.orderId, orderId)).orderBy(asc(groupPlanAllocations.recipientIndex), asc(groupPlanAllocations.id));
      const components = await db.select().from(groupPlanPaymentComponents)
        .where(eq(groupPlanPaymentComponents.orderId, orderId)).orderBy(asc(groupPlanPaymentComponents.id));
      return {
        orderId: order.id, state: order.state, currency: order.currency, total: Number(order.total),
        requiresReview: order.state === "requires_review" || allocations.some(allocation => allocation.state === "requires_review"),
        components: components.map(component => ({
          id: component.id, purpose: component.purpose, kind: component.kind, state: component.state,
          hasInvoice: component.providerInvoiceId !== null, hasSubscription: component.providerSubscriptionId !== null,
        })),
        allocations: allocations.map(allocation => ({
          id: allocation.id, recipientIndex: allocation.recipientIndex, plan: allocation.plan, state: allocation.state,
        })),
      };
    },

    async listReviewItems(limit) {
      const allocations = await db.select({
        id: groupPlanAllocations.id, orderId: groupPlanAllocations.orderId,
        site: groupPlanOrders.site, environment: groupPlanOrders.environment,
        state: groupPlanAllocations.state, updatedAt: groupPlanAllocations.updatedAt,
      }).from(groupPlanAllocations)
        .innerJoin(groupPlanOrders, eq(groupPlanOrders.id, groupPlanAllocations.orderId))
        .where(eq(groupPlanAllocations.state, "requires_review"))
        .orderBy(asc(groupPlanAllocations.updatedAt), asc(groupPlanAllocations.id)).limit(limit);
      const emails = await db.select({
        id: groupPlanEmailOutbox.id, allocationId: groupPlanEmailOutbox.allocationId,
        state: groupPlanEmailOutbox.providerState, failureCode: groupPlanEmailOutbox.failureCode,
        updatedAt: groupPlanEmailOutbox.updatedAt,
      }).from(groupPlanEmailOutbox).where(eq(groupPlanEmailOutbox.providerState, "review"))
        .orderBy(asc(groupPlanEmailOutbox.updatedAt), asc(groupPlanEmailOutbox.id)).limit(limit);
      const allocationIds = Array.from(new Set(emails.map(row => row.allocationId)));
      const scopes = allocationIds.length === 0 ? [] : await db.select({
        id: groupPlanAllocations.id, orderId: groupPlanAllocations.orderId,
        site: groupPlanOrders.site, environment: groupPlanOrders.environment,
      }).from(groupPlanAllocations).innerJoin(groupPlanOrders, eq(groupPlanOrders.id, groupPlanAllocations.orderId))
        .where(inArray(groupPlanAllocations.id, allocationIds));
      const scopeOf = new Map(scopes.map(scope => [scope.id, scope]));
      const items: GroupPlanReviewItem[] = [
        ...allocations.map(row => ({
          kind: "allocation" as const, id: row.id, allocationId: row.id, orderId: row.orderId,
          site: row.site, environment: row.environment, state: row.state, reason: null,
          updatedAt: row.updatedAt.toISOString(),
        })),
        ...emails.map(row => {
          const scope = scopeOf.get(row.allocationId);
          return {
            kind: "activation_email" as const, id: String(row.id), allocationId: row.allocationId,
            orderId: scope?.orderId ?? null, site: scope?.site ?? null, environment: scope?.environment ?? null,
            state: row.state, reason: row.failureCode, updatedAt: row.updatedAt.toISOString(),
          } satisfies GroupPlanReviewItem;
        }),
      ];
      return items.sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.id.localeCompare(right.id)).slice(0, limit);
    },

    async recordActivity(input) {
      await db.insert(operationalActivityLogs).values({
        actorUserId: input.actorUserId ?? null, action: input.action.slice(0, 100), outcome: input.outcome,
        resourceType: input.resourceType?.slice(0, 80) ?? null, resourceId: input.resourceId?.slice(0, 120) ?? null,
        metadata: input.metadata === undefined ? null : JSON.stringify(input.metadata),
      });
    },
  };
}

function clampLimit(limit: number | undefined): number {
  const value = Number.isFinite(limit) ? Math.floor(limit as number) : GROUP_RECOVERY_BATCH_DEFAULT;
  return Math.min(GROUP_RECOVERY_BATCH_MAX, Math.max(1, value));
}

export type GroupPlanRecoveryServiceDeps = {
  readonly store: GroupPlanRecoveryStore;
  readonly readCreditNote: (site: string, environment: "test" | "live", creditNoteId: string) => Promise<GroupProviderCreditNote>;
  readonly paymentStore?: GroupPlanPaymentStore;
  readonly readInvoice?: (site: string, environment: "test" | "live", invoiceId: string) => Promise<GroupProviderInvoice | null>;
  readonly readSubscription?: (site: string, environment: "test" | "live", subscriptionId: string) => Promise<GroupProviderSubscription | null>;
  readonly grantStore?: GroupPlanGrantStore;
  readonly notifications?: GroupActivationNotifier;
  readonly now?: () => Date;
};

export type GroupPlanRefundRecoveryResult = {
  readonly allocationId: string;
  readonly componentId: string;
  readonly refundId: string | null;
  readonly applied: GroupPlanRefundApplyResult;
};

export type GroupPlanRecoveryBatchSummary = {
  readonly componentsChecked: number;
  readonly settled: number;
  readonly partiallyPaid: number;
  readonly requiresReview: number;
  readonly duplicate: number;
  readonly ignored: number;
  readonly unmatched: number;
  readonly failed: number;
  readonly allocationsRetried: number;
  readonly grantsApplied: number;
  readonly activationRuns: number;
  readonly skipped: number;
};

export interface GroupPlanRecoveryService {
  recoverRefund(input: unknown): Promise<GroupPlanRefundRecoveryResult>;
  /** Re-reads one bound component's provider invoice/term through §6.5 settlement (buyer recovery and batch). */
  recoverComponentPayment(componentId: string, source?: "return" | "reconcile"): Promise<GroupComponentRecoveryResult>;
  retryAllocation(allocationId: string): Promise<{ grant: string; notification: string | null }>;
  recoverCancelledSubscription(input: { site: string; environment: "test" | "live"; subscriptionId: string }): Promise<{ allocations: number; endedIncludedUnits: number }>;
  runBatch(input?: { limit?: number }): Promise<GroupPlanRecoveryBatchSummary>;
  acknowledgeReview(input: { allocationId: string; actorUserId: number; note: string | null }): Promise<void>;
}

/** Bounded recovery service. Provider reads happen before the lock; every effect commits once. */
export function createGroupPlanRecoveryService(deps: GroupPlanRecoveryServiceDeps): GroupPlanRecoveryService {
  const now = () => deps.now?.() ?? new Date();

  async function applyDecision(transaction: GroupPlanRefundTransaction, request: GroupPlanRefundRecoveryRequest,
    creditNote: GroupProviderCreditNote, decision: GroupPlanRefundDecision, at: Date): Promise<GroupPlanRefundApplyResult> {
    const evidenceRefund = buildGroupPlanRefundEvidence({
      site: request.site, allocationId: request.allocationId, componentId: request.componentId,
      snapshot: transaction.snapshot, creditNote, refundId: request.refundId,
    }).refund;
    const refundId = evidenceRefund.refundId;
    const baseReceipt = {
      componentId: request.componentId, refundId, outcome: evidenceRefund.outcome as GroupRecoveryRefundOutcome,
      amountMinor: evidenceRefund.amountMinor, currency: evidenceRefund.currency, creditNoteId: request.creditNoteId,
      now: at, revokeUnits: 0, grantReference: null as string | null, level: null as string | null, reason: null as string | null,
    };
    if (decision.kind === "duplicate") return { status: "duplicate", decision };
    if (decision.kind === "not_final") return { status: "not_final", decision };
    if (decision.kind === "requires_review") {
      await transaction.markReview({ componentId: request.componentId, reason: decision.reason, now: at });
      await transaction.recordRefundDecision({ ...baseReceipt, decision: "requires_review", reason: decision.reason });
      await transaction.recordProviderEvent({
        eventId: `group-refund:${refundId}`, refundId, componentId: request.componentId,
        outcome: "requires_review", amount: evidenceRefund.amountMinor ?? 0,
        currency: (evidenceRefund.currency ?? transaction.snapshot.components.find(c => c.id === request.componentId)?.currency ?? "INR"),
        providerInvoiceId: transaction.snapshot.components.find(c => c.id === request.componentId)?.providerInvoiceId ?? null,
        now: at,
      });
      return { status: "requires_review", reason: decision.reason };
    }
    if (decision.kind === "prevent_activation") {
      await transaction.preventActivation({ componentId: request.componentId, now: at });
      await transaction.recordRefundDecision({ ...baseReceipt, decision: "prevent_activation" });
      await transaction.recordProviderEvent({
        eventId: `group-refund:${refundId}`, refundId, componentId: request.componentId, outcome: "refunded",
        amount: evidenceRefund.amountMinor ?? 0,
        currency: (evidenceRefund.currency ?? transaction.snapshot.components.find(c => c.id === request.componentId)?.currency ?? "INR"),
        providerInvoiceId: transaction.snapshot.components.find(c => c.id === request.componentId)?.providerInvoiceId ?? null,
        now: at,
      });
      return { status: "prevented", allocationId: decision.allocationId };
    }
    if (decision.kind === "already_revoked") {
      await transaction.recordRefundDecision({ ...baseReceipt, decision: "already_revoked" });
      return { status: "already_revoked" };
    }
    await transaction.applyRevocation({
      grantReference: decision.grantReference, level: decision.level, revokeUnits: decision.revokeUnits, now: at,
    });
    await transaction.recordRefundDecision({
      ...baseReceipt, decision: "revoke_purchased", revokeUnits: decision.revokeUnits,
      grantReference: decision.grantReference, level: decision.level,
    });
    await transaction.recordProviderEvent({
      eventId: `group-refund:${refundId}`, refundId, componentId: request.componentId, outcome: "refunded",
      amount: evidenceRefund.amountMinor ?? 0,
      currency: (evidenceRefund.currency ?? transaction.snapshot.components.find(c => c.id === request.componentId)?.currency ?? "INR"),
      providerInvoiceId: transaction.snapshot.components.find(c => c.id === request.componentId)?.providerInvoiceId ?? null,
      now: at,
    });
    return { status: "revoked", revokeUnits: decision.revokeUnits, grantReference: decision.grantReference, level: decision.level };
  }

  async function recoverComponentPayment(
    componentIdInput: string, source: "return" | "reconcile" = "reconcile", at = now(),
  ): Promise<GroupComponentRecoveryResult> {
    if (!deps.paymentStore || !deps.readInvoice) return { status: "skipped", reason: "settlement_unavailable" };
    const componentId = groupPlanIdSchema.parse(componentIdInput);
    let component: GroupPaymentComponentFacts | null;
    try { component = await deps.store.readComponent(componentId); } catch { return { status: "failed", reason: "store_unavailable" }; }
    if (!component || component.providerInvoiceId === null) return { status: "skipped", reason: "no_provider_binding" };
    if (component.state === "paid" || component.state === "refunded" || component.state === "cancelled") {
      return { status: "skipped", reason: "not_payable" };
    }
    try {
      const invoice = await deps.readInvoice(component.site, component.environment, component.providerInvoiceId);
      if (!invoice) return { status: "skipped", reason: "provider_invoice_missing" };
      const evidence = groupPaymentInvoiceEvidenceFromProvider(invoice);
      let subscription: GroupPlanPaymentSubscriptionEvidence | null = null;
      if (invoice.subscriptionId !== null && deps.readSubscription) {
        const providerSubscription = await deps.readSubscription(component.site, component.environment, invoice.subscriptionId);
        if (providerSubscription) subscription = groupPaymentSubscriptionEvidenceFromProvider(providerSubscription);
      }
      const request: GroupPlanPaymentSettlementRequest = {
        version: 1, kind: "payment", source, site: component.site, environment: component.environment,
        binding: { kind: "invoice", providerInvoiceId: invoice.invoiceId },
        invoice: evidence, subscription, event: null,
      };
      const result = await settleGroupPlanPayment(deps.paymentStore, request, { now: () => at });
      if (result.status === "requires_review") return { status: "requires_review", reason: result.reason };
      if (result.status === "unmatched") return { status: "unmatched", reason: result.reason };
      if (result.status === "ignored") return { status: "ignored", reason: result.reason };
      return { status: result.status };
    } catch {
      return { status: "failed", reason: "settlement_error" };
    }
  }

  return {
    recoverComponentPayment(componentId, source = "reconcile") {
      return recoverComponentPayment(componentId, source);
    },

    async recoverRefund(input) {
      const request = groupPlanRefundRecoveryRequestSchema.parse(input);
      // Provider truth is read before the lock (a bounded read, never a provider call inside the transaction).
      const creditNote = await deps.readCreditNote(request.site, request.environment, request.creditNoteId);
      const at = now();
      return deps.store.withLockedRefund(request.allocationId, async transaction => {
        const evidence = buildGroupPlanRefundEvidence({
          site: request.site, allocationId: request.allocationId, componentId: request.componentId,
          snapshot: transaction.snapshot, creditNote, refundId: request.refundId,
        });
        const decision = assessGroupPlanRefund(evidence);
        const applied = await applyDecision(transaction, request, creditNote, decision, at);
        return { allocationId: request.allocationId, componentId: request.componentId, refundId: evidence.refund.refundId || null, applied };
      });
    },

    async retryAllocation(allocationId) {
      let grant = "skipped";
      if (deps.grantStore) {
        const plan = await grantGroupAllocation(deps.grantStore, { allocationId, now: now() });
        grant = plan.status === "requires_review" ? `review:${plan.reason}` : plan.status;
      }
      let notification: string | null = null;
      if (deps.notifications) {
        const enqueued = await deps.notifications.enqueuePaidActivation(allocationId);
        notification = enqueued.status;
        if (enqueued.status === "enqueued" || enqueued.status === "exists") {
          await deps.notifications.runDue({ limit: 5 });
        }
      }
      return { grant, notification };
    },

    async recoverCancelledSubscription({ site, environment, subscriptionId }) {
      if (!deps.readSubscription) return { allocations: 0, endedIncludedUnits: 0 };
      const subscription = await deps.readSubscription(site, environment, subscriptionId);
      const termStart = subscription?.currentTermStart;
      // A stopped renewal is not a terminal Group cancellation (D-1056).
      if (!subscription || subscription.status !== "cancelled" || subscription.subscriptionId !== subscriptionId
        || !subscription.customerId || !termStart || !Number.isFinite(termStart.getTime())) {
        return { allocations: 0, endedIncludedUnits: 0 };
      }
      const allocationIds = await deps.store.listSubscriptionAllocations({ site, environment, subscriptionId, limit: 100 });
      let endedIncludedUnits = 0;
      for (const allocationId of allocationIds) {
        endedIncludedUnits += await deps.store.withLockedRefund(allocationId, async transaction => {
          const { order, allocation, components } = transaction.snapshot;
          if (order.site !== site || order.environment !== environment || allocation.currency !== subscription.currency) return 0;
          const component = componentForProviderTerm(components, subscriptionId, termStart);
          if (!component || component.site !== site || component.environment !== environment || component.orderId !== order.id
            || component.providerCustomerId !== subscription.customerId || component.currency !== subscription.currency
            || component.state !== "paid" || !component.providerInvoiceId || !component.paidAt || !component.termEnd) return 0;
          return transaction.endIncludedTerm({ planTerm: { providerSubscriptionId: subscriptionId, termStart }, now: now() });
        });
      }
      return { allocations: allocationIds.length, endedIncludedUnits };
    },

    async runBatch(input = {}) {
      const limit = clampLimit(input.limit);
      const at = now();
      const summary = {
        componentsChecked: 0, settled: 0, partiallyPaid: 0, requiresReview: 0, duplicate: 0, ignored: 0,
        unmatched: 0, failed: 0, allocationsRetried: 0, grantsApplied: 0, activationRuns: 0, skipped: 0,
      };
      const dueComponents = await deps.store.listDueComponents({
        olderThan: new Date(at.getTime() - GROUP_RECOVERY_REREAD_AGE_MS), limit,
      });
      for (const component of dueComponents) {
        summary.componentsChecked += 1;
        const result = await recoverComponentPayment(component.componentId, "reconcile", at);
        if (result.status === "settled") summary.settled += 1;
        else if (result.status === "partially_paid") summary.partiallyPaid += 1;
        else if (result.status === "requires_review") summary.requiresReview += 1;
        else if (result.status === "duplicate") summary.duplicate += 1;
        else if (result.status === "ignored") summary.ignored += 1;
        else if (result.status === "unmatched") { summary.unmatched += 1; summary.skipped += 1; }
        else if (result.status === "failed") summary.failed += 1;
        else summary.skipped += 1;
      }
      if (deps.grantStore) {
        const dueAllocations = await deps.store.listDueAllocations({ limit });
        for (const allocation of dueAllocations) {
          summary.allocationsRetried += 1;
          try {
            const plan = await grantGroupAllocation(deps.grantStore, { allocationId: allocation.allocationId, now: at });
            if (plan.status === "grant") summary.grantsApplied += 1;
          } catch {
            summary.failed += 1;
          }
        }
      }
      if (deps.notifications) {
        try {
          // GROUP-qa gap 4: a paid allocation with no activation obligation yet is enqueued here too,
          // so a missed settlement enqueue is recovered by the reconcile batch.
          await deps.notifications.enqueueMissingPaid({ limit });
          await deps.notifications.runDue({ limit });
          summary.activationRuns += 1;
        } catch {
          summary.failed += 1;
        }
      }
      await deps.store.recordActivity({
        action: "group.recovery.batch", outcome: summary.failed > 0 ? "failure" : "success",
        resourceType: "group_recovery_batch",
        metadata: { ...summary, limit, ranAt: at.toISOString() },
      });
      return summary;
    },

    async acknowledgeReview({ allocationId, actorUserId, note }) {
      await deps.store.recordActivity({
        actorUserId, action: GROUP_RECOVERY_ACK_ACTION, outcome: "success",
        resourceType: "group_plan_allocation", resourceId: allocationId,
        metadata: { note: note === null ? null : note.slice(0, 500) },
      });
    },
  };
}
