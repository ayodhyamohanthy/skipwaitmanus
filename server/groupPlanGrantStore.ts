/**
 * GROUP-grants storage (§6.6, D-413): one MySQL transaction per allocation, behind the
 * pure planner in `server/groupPlanGrants.ts`. Lock order, shared by every group write:
 * group -> order -> allocations -> payment components -> candidate wallet -> grant
 * receipts -> level balances. Reads happen under those locks; the planner decides, this
 * module only applies the decision with compare-and-set writes so a lost race fails loudly.
 *
 * No route mounts this store yet (GROUP-api owns mounting). Recovery keeps working while
 * sales are off (D-042); the group switch gates creation, never an existing obligation.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  bandedReferralBalances, canonicalPeople, groupPlanAllocations, groupPlanGrantReceipts, groupPlanGroups,
  groupPlanOrders, groupPlanPaymentComponents, operationalActivityLogs, tokenBalances, tokenTransactions,
  users, verifiedLoginAliases,
} from "../drizzle/schema";
import { groupPlanIdSchema, type GroupPlanAllocation } from "../shared/groupPlan";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS, type PlanFamilyId, type ReferralLevel } from "../shared/planFamily";
import { writeLedgerRow } from "./creditLedger";
import { decodeGroupPlanAllocation, type GroupPlanDb } from "./groupPlanStore";
import {
  groupCycleIdentity, groupGrantLedgerKey, groupWithdrawalLedgerKey, netPurchasedSpentUnits,
  type GroupGrantAllocationFacts, type GroupGrantBalanceFacts, type GroupGrantComponentFacts,
  type GroupGrantEvent, type GroupGrantPlan, type GroupGrantReason, type GroupGrantReceiptFacts,
  type GroupGrantSiblingFacts, type GroupGrantWalletFacts, type GroupGrantWithdrawalPlan,
  type GroupPlanGrantStore, type GroupPlanGrantTransaction,
} from "./groupPlanGrants";

export class GroupPlanGrantError extends Error {
  constructor(readonly code: "not_found" | "conflict") {
    super(code === "not_found" ? "Group allocation not found" : "Group grant state changed; retry from a fresh read");
    this.name = "GroupPlanGrantError";
  }
}

const planOf = (value: string): PlanFamilyId => {
  const plan = PLAN_FAMILY_IDS.find(candidate => candidate === value);
  if (!plan) throw new GroupPlanGrantError("not_found");
  return plan;
};
/** Decoded shared contracts carry ISO strings; storage and the planner use Dates. */
const toDate = (value: string | Date | null): Date | null => value === null ? null : value instanceof Date ? value : new Date(value);
const extrasOf = (allocation: GroupPlanAllocation) => allocation.extras
  .filter(extra => REFERRAL_LEVELS.includes(extra.level))
  .map(extra => ({ level: extra.level as ReferralLevel, quantity: extra.quantity }));
const allocationFacts = (allocation: GroupPlanAllocation, site: string, environment: "test" | "live"): GroupGrantAllocationFacts => ({
  id: allocation.id, groupId: allocation.groupId, orderId: allocation.orderId, site, environment,
  state: allocation.state, plan: planOf(allocation.plan), currency: allocation.currency, extras: extrasOf(allocation),
  candidateCanonicalPersonId: allocation.candidateId, verifiedAliasId: allocation.verifiedAliasId,
  claimedAt: toDate(allocation.claimedAt), paidAt: toDate(allocation.paidAt),
  paymentComponentId: allocation.paymentComponentId,
});
const siblingFacts = (allocation: GroupPlanAllocation): GroupGrantSiblingFacts =>
  ({ state: allocation.state, extras: extrasOf(allocation) });
const balanceFacts = (row: typeof bandedReferralBalances.$inferSelect): GroupGrantBalanceFacts => ({
  level: row.level, includedRemaining: row.includedRemaining, includedCycleKey: row.includedCycleKey,
  includedExpiresAt: row.includedExpiresAt, purchasedRemaining: row.purchasedRemaining,
});
const walletFacts = (row: typeof tokenBalances.$inferSelect): GroupGrantWalletFacts => ({
  id: row.id, userId: row.userId, plan: row.plan, balance: row.balance,
  monthlyCreditsRemaining: row.monthlyCreditsRemaining, subscriptionId: row.subscriptionId,
  subscriptionStatus: row.subscriptionStatus, subscriptionCurrentTermStart: row.subscriptionCurrentTermStart,
  subscriptionCurrentTermEnd: row.subscriptionCurrentTermEnd,
});
const activationSequence = (state: GroupPlanAllocation["state"]): readonly GroupPlanAllocation["state"][] => {
  if (state === "paid") return ["claimed", "activating", "active"];
  if (state === "claimed") return ["activating", "active"];
  return state === "activating" ? ["active"] : [];
};

export function createGroupPlanGrantStore(db: GroupPlanDb): GroupPlanGrantStore {
  return {
    async withLockedAllocation<T>(allocationIdInput: string, run: (transaction: GroupPlanGrantTransaction) => Promise<T>): Promise<T> {
      const allocationId = groupPlanIdSchema.parse(allocationIdInput);
      return db.transaction(async tx => {
        // Immutable columns only; the real re-read happens under the locks.
        const [head] = await tx.select({ groupId: groupPlanAllocations.groupId, orderId: groupPlanAllocations.orderId })
          .from(groupPlanAllocations).where(eq(groupPlanAllocations.id, allocationId)).limit(1);
        if (!head) throw new GroupPlanGrantError("not_found");
        const [group] = await tx.select({ id: groupPlanGroups.id }).from(groupPlanGroups)
          .where(eq(groupPlanGroups.id, head.groupId)).for("update");
        if (!group) throw new GroupPlanGrantError("not_found");
        const [order] = await tx.select().from(groupPlanOrders)
          .where(and(eq(groupPlanOrders.id, head.orderId), eq(groupPlanOrders.groupId, head.groupId))).for("update");
        if (!order) throw new GroupPlanGrantError("not_found");
        const allocationRows = await tx.select().from(groupPlanAllocations)
          .where(eq(groupPlanAllocations.orderId, head.orderId)).orderBy(groupPlanAllocations.id).for("update");
        const row = allocationRows.find(candidate => candidate.id === allocationId);
        if (!row) throw new GroupPlanGrantError("not_found");
        const allocation = decodeGroupPlanAllocation(row);
        const componentRows = await tx.select().from(groupPlanPaymentComponents)
          .where(eq(groupPlanPaymentComponents.orderId, head.orderId)).orderBy(groupPlanPaymentComponents.id).for("update");

        let walletRow: typeof tokenBalances.$inferSelect | undefined;
        let accountAvailable = true;
        let candidateUserId: number | null = null;
        if (allocation.candidateId !== null && allocation.verifiedAliasId !== null) {
          const [alias] = await tx.select({ userId: verifiedLoginAliases.canonicalUserId }).from(verifiedLoginAliases)
            .where(eq(verifiedLoginAliases.id, allocation.verifiedAliasId)).for("update");
          if (alias) {
            const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
              .from(users).where(eq(users.id, alias.userId)).limit(1);
            const personId = account?.canonicalPersonId ?? null;
            const [person] = personId !== null
              ? await tx.select({ suspended: canonicalPeople.suspended }).from(canonicalPeople)
                .where(eq(canonicalPeople.id, personId)).limit(1)
              : [];
            accountAvailable = Boolean(account && account.canonicalPersonId === allocation.candidateId && !account.suspended && person && !person.suspended);
            if (accountAvailable) {
              candidateUserId = alias.userId;
              [walletRow] = await tx.select().from(tokenBalances)
                .where(and(eq(tokenBalances.userId, alias.userId), eq(tokenBalances.role, "job_seeker"))).for("update");
            }
          }
        }
        const receiptRows = await tx.select().from(groupPlanGrantReceipts)
          .where(eq(groupPlanGrantReceipts.allocationId, allocationId)).orderBy(groupPlanGrantReceipts.id).for("update");
        const receipts: GroupGrantReceiptFacts[] = [];
        for (const receipt of receiptRows) {
          let spentUnits = 0;
          if (receipt.grantKind === "purchased" && receipt.ledgerTransactionId !== null) {
            const ledgerRows = await tx.select({ tokenCount: tokenTransactions.tokenCount, kind: tokenTransactions.kind, reversesTransactionId: tokenTransactions.reversesTransactionId }).from(tokenTransactions)
              .where(eq(tokenTransactions.creditGrantId, receipt.ledgerTransactionId));
            spentUnits = netPurchasedSpentUnits(ledgerRows);
          }
          if (!REFERRAL_LEVELS.includes(receipt.level as ReferralLevel)) throw new GroupPlanGrantError("conflict");
          receipts.push({ id: Number(receipt.id), componentId: receipt.componentId, providerTermKey: receipt.providerTermKey,
            level: receipt.level as ReferralLevel, grantKind: receipt.grantKind, ledgerTransactionId: receipt.ledgerTransactionId,
            grantedUnits: Number(receipt.grantedUnits), remainingUnits: Number(receipt.remainingUnits),
            revokedUnits: Number(receipt.revokedUnits), spentUnits });
        }
        const balances = walletRow
          ? (await tx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, walletRow.userId))
            .orderBy(bandedReferralBalances.level).for("update")).map(balanceFacts)
          : [];
        const components: GroupGrantComponentFacts[] = componentRows.map(component => ({
          id: component.id, purpose: component.purpose, kind: component.kind, itemPriceId: component.itemPriceId,
          quantity: Number(component.quantity), currency: component.currency, state: component.state,
          providerInvoiceId: component.providerInvoiceId, providerSubscriptionId: component.providerSubscriptionId,
          termStart: component.termStart, termEnd: component.termEnd, paidAt: component.paidAt,
        }));
        const wallet = walletRow ? walletFacts(walletRow) : null;

        const requireWallet = () => {
          if (!wallet) throw new GroupPlanGrantError("conflict");
          return wallet;
        };
        const markActive = async (now: Date) => {
          let state = allocation.state;
          for (const next of activationSequence(state)) {
            const changed = await tx.update(groupPlanAllocations)
              .set(next === "active" ? { state: next, activatedAt: now, updatedAt: now } : { state: next, updatedAt: now })
              .where(and(eq(groupPlanAllocations.id, allocationId), eq(groupPlanAllocations.state, state)));
            if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanGrantError("conflict");
            state = next;
          }
        };
        const markReview = async (now: Date) => {
          if (allocation.state === "requires_review") return;
          const changed = await tx.update(groupPlanAllocations).set({ state: "requires_review", updatedAt: now })
            .where(and(eq(groupPlanAllocations.id, allocationId), eq(groupPlanAllocations.state, allocation.state)));
          if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanGrantError("conflict");
        };
        const updateBalance = async (level: ReferralLevel, previous: GroupGrantBalanceFacts | undefined, now: Date,
          patch: { includedRemaining?: number; includedCycleKey?: string | null; includedExpiresAt?: Date | null; purchasedRemaining?: number }) => {
          const owner = requireWallet();
          const remember = (next: GroupGrantBalanceFacts) => {
            const position = balances.findIndex(balance => balance.level === level);
            if (position >= 0) balances[position] = next; else balances.push(next);
          };
          if (!previous) {
            const inserted: GroupGrantBalanceFacts = { level, includedRemaining: patch.includedRemaining ?? 0,
              includedCycleKey: patch.includedCycleKey ?? null, includedExpiresAt: patch.includedExpiresAt ?? null,
              purchasedRemaining: patch.purchasedRemaining ?? 0 };
            await tx.insert(bandedReferralBalances).values({ userId: owner.userId, ...inserted });
            remember(inserted);
            return;
          }
          const cycleMatches = previous.includedCycleKey === null
            ? isNull(bandedReferralBalances.includedCycleKey)
            : eq(bandedReferralBalances.includedCycleKey, previous.includedCycleKey);
          const expiryMatches = previous.includedExpiresAt === null
            ? isNull(bandedReferralBalances.includedExpiresAt)
            : eq(bandedReferralBalances.includedExpiresAt, previous.includedExpiresAt);
          const changed = await tx.update(bandedReferralBalances).set({ ...patch, updatedAt: now })
            .where(and(eq(bandedReferralBalances.userId, owner.userId), eq(bandedReferralBalances.level, level),
              eq(bandedReferralBalances.includedRemaining, previous.includedRemaining),
              eq(bandedReferralBalances.purchasedRemaining, previous.purchasedRemaining),
              cycleMatches, expiryMatches));
          if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanGrantError("conflict");
          remember({ ...previous, ...patch, level });
        };
        const revokeReceipt = async (receipt: GroupGrantReceiptFacts, units: number, nextRemaining: number) => {
          const changed = await tx.update(groupPlanGrantReceipts)
            .set({ remainingUnits: BigInt(nextRemaining), revokedUnits: BigInt(receipt.revokedUnits + units) })
            .where(and(eq(groupPlanGrantReceipts.id, BigInt(receipt.id)),
              eq(groupPlanGrantReceipts.revokedUnits, BigInt(receipt.revokedUnits)),
              eq(groupPlanGrantReceipts.remainingUnits, BigInt(receipt.remainingUnits))));
          if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanGrantError("conflict");
        };

        const transaction: GroupPlanGrantTransaction = {
          allocation: allocationFacts(allocation, order.site, order.environment),
          components,
          // Other seats of this order; the planner adds the current allocation's own extras itself.
          siblings: allocationRows.filter(candidate => candidate.id !== allocationId)
            .map(candidate => siblingFacts(decodeGroupPlanAllocation(candidate))),
          accountAvailable,
          wallet,
          balances,
          receipts,
          async applyGrant(plan: Extract<GroupGrantPlan, { status: "grant" }>, now: Date) {
            const owner = requireWallet();
            const sameTerm = (owner.subscriptionId === plan.term.subscriptionId || owner.subscriptionId === null)
              && owner.subscriptionCurrentTermStart?.getTime() === plan.term.start.getTime()
              && owner.subscriptionCurrentTermEnd?.getTime() === plan.term.end.getTime()
              && owner.plan === planOf(allocation.plan);
            if (!sameTerm) {
              // GROUP-qa gap 1: the shared group subscription id is never stored on a candidate wallet
              // (tokenBalances.subscriptionId is unique); the seat term is bound by plan and term dates.
              const changed = await tx.update(tokenBalances).set({
                plan: planOf(allocation.plan),
                subscriptionId: null, subscriptionStatus: "active", subscriptionCurrency: plan.currency,
                subscriptionCurrentTermStart: plan.term.start, subscriptionCurrentTermEnd: plan.term.end, updatedAt: now,
              }).where(and(eq(tokenBalances.id, owner.id), eq(tokenBalances.userId, owner.userId),
                owner.subscriptionId === null ? isNull(tokenBalances.subscriptionId) : eq(tokenBalances.subscriptionId, owner.subscriptionId)));
              if (Number(changed[0]?.affectedRows) !== 1) throw new GroupPlanGrantError("conflict");
            }
            for (const line of plan.lines) {
              const previous = balances.find(balance => balance.level === line.level);
              if (line.kind === "included") {
                await updateBalance(line.level, previous, now, { includedRemaining: line.units,
                  includedCycleKey: line.cycleKey, includedExpiresAt: line.termEnd });
                const ledgerTransactionId = await writeLedgerRow(tx, { userId: owner.userId, role: "job_seeker",
                  tokenCount: line.units, kind: "plan_grant", source: `banded:included:${line.level}`,
                  sourceCycleKey: groupCycleIdentity(line.cycleKey), referenceType: "group_plan_term",
                  referenceId: `${allocationId}:${line.level}`.slice(0, 80),
                  idempotencyKey: groupGrantLedgerKey("included", allocationId, line.providerTermKey, line.level),
                  balanceAfter: owner.balance, monthlyCreditsAfter: owner.monthlyCreditsRemaining });
                await tx.insert(groupPlanGrantReceipts).values({ allocationId, componentId: line.componentId,
                  providerTermKey: line.providerTermKey, level: line.level, grantKind: "included",
                  ledgerTransactionId, grantedUnits: BigInt(line.units), remainingUnits: BigInt(line.units),
                  revokedUnits: BigInt(0), candidateProofAt: toDate(allocation.claimedAt) ?? now, createdAt: now });
              } else {
                await updateBalance(line.level, previous, now, { purchasedRemaining: (previous?.purchasedRemaining ?? 0) + line.units });
                const ledgerTransactionId = await writeLedgerRow(tx, { userId: owner.userId, role: "job_seeker",
                  tokenCount: line.units, kind: "purchase", source: `banded:purchased:${line.level}`,
                  sourceCycleKey: null, referenceType: "group_plan_allocation",
                  referenceId: `${allocationId}:${line.level}`.slice(0, 80),
                  idempotencyKey: groupGrantLedgerKey("purchased", allocationId, line.providerTermKey, line.level),
                  creditGrantId: null, balanceAfter: owner.balance, monthlyCreditsAfter: owner.monthlyCreditsRemaining });
                await tx.insert(groupPlanGrantReceipts).values({ allocationId, componentId: line.componentId,
                  providerTermKey: line.providerTermKey, level: line.level, grantKind: "purchased",
                  ledgerTransactionId, grantedUnits: BigInt(line.units), remainingUnits: BigInt(line.units),
                  revokedUnits: BigInt(0), candidateProofAt: toDate(allocation.claimedAt) ?? now, createdAt: now });
              }
            }
            await markActive(now);
          },
          async applyWithdrawal(plan: GroupGrantWithdrawalPlan, now: Date) {
            const owner = requireWallet();
            for (const line of plan.lines) {
              const previous = balances.find(balance => balance.level === line.level);
              const receipt = receipts.find(candidate => candidate.providerTermKey === line.providerTermKey
                && candidate.level === line.level && candidate.grantKind === line.kind);
              if (!receipt) throw new GroupPlanGrantError("conflict");
              if (line.kind === "included") {
                const remaining = Math.max(0, line.previousIncludedRemaining - line.units);
                await updateBalance(line.level, previous, now, { includedRemaining: remaining,
                  includedCycleKey: remaining === 0 ? null : line.cycleKey,
                  includedExpiresAt: remaining === 0 ? null : previous?.includedExpiresAt ?? null });
                await writeLedgerRow(tx, { userId: owner.userId, role: "job_seeker", tokenCount: -line.units,
                  kind: "plan_credit_expiry", source: `banded:included:${line.level}`,
                  sourceCycleKey: groupCycleIdentity(line.cycleKey), referenceType: "group_plan_refund",
                  referenceId: `${allocationId}:${line.level}`.slice(0, 80),
                  idempotencyKey: groupWithdrawalLedgerKey(allocationId, line.providerTermKey, line.level) });
                await revokeReceipt(receipt, line.units, Math.max(0, receipt.remainingUnits - line.units));
              } else {
                if (line.purchaseTransactionId === null) throw new GroupPlanGrantError("conflict");
                await updateBalance(line.level, previous, now, { purchasedRemaining: line.previousPurchased - line.units });
                await writeLedgerRow(tx, { userId: owner.userId, role: "job_seeker", tokenCount: -line.units,
                  kind: "withdrawal_refund", source: `banded:refund:${line.level}`, sourceCycleKey: null,
                  referenceType: "group_plan_refund", referenceId: `${allocationId}:${line.level}`.slice(0, 80),
                  idempotencyKey: groupWithdrawalLedgerKey(allocationId, line.providerTermKey, line.level),
                  creditGrantId: line.purchaseTransactionId });
                await revokeReceipt(receipt, line.units,
                  Math.max(0, receipt.grantedUnits - receipt.spentUnits - receipt.revokedUnits - line.units));
              }
            }
          },
          markActive,
          markReview: (_reason: GroupGrantReason, now: Date) => markReview(now),
          async recordEvent(event: GroupGrantEvent) {
            await tx.insert(operationalActivityLogs).values({
              actorUserId: candidateUserId, action: event.action, outcome: event.outcome,
              resourceType: "group_plan_allocation", resourceId: allocationId.slice(0, 120),
              metadata: JSON.stringify({ reason: event.reason ?? null }),
            });
          },
        };
        return run(transaction);
      });
    },
  };
}
