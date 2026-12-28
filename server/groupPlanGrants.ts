/**
 * GROUP-grants (§6.6, D-413): a paid, candidate-bound allocation grants its confirmed
 * provider term's included referrals and its purchased extras into the existing banded
 * ledger. Rules kept here, not only in copy:
 * - Payment alone grants nothing: the allocation must be paid, and the claim must have
 *   bound the canonical candidate through their own verified alias first.
 * - Only the confirmed provider term is granted. A term that has not started is deferred;
 *   an elapsed term is parked, never restarted, and no term is invented.
 * - An existing live personal or group subscription is never overwritten; the allocation
 *   is parked privately in review with no buyer-visible account-existence answer.
 * - Replay never refills a spent cycle: receipts and the cycle key make a repeat a no-op.
 * - Purchased units keep lot attribution: one purchase ledger row per allocation/term/level
 *   and receipts that point at the exact row.
 * - Withdrawal removes only unspent units; a spent shortfall is surfaced, never taken
 *   negative and never silently forgiven.
 */
import { createHash } from "node:crypto";
import { bandedIncludedReferralsForPlan } from "../shared/bandedGrants";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";
import { addMonthsUtc } from "../shared/creditCycles";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS, type PlanFamilyId, type ReferralLevel } from "../shared/planFamily";
import type { GroupPlanAllocationState } from "../shared/groupPlanStates";

const hex = (...parts: Array<string | number>) => createHash("sha256").update(parts.join("|")).digest("hex");
/** Same cycle identity as server/bandedSpend.ts, so reversal paths agree on the key. */
export const groupCycleIdentity = (cycleKey: string) => hex("banded-cycle", cycleKey).slice(0, 16);
export const groupGrantLedgerKey = (kind: "included" | "purchased", allocationId: string, providerTermKey: string, level: ReferralLevel) =>
  `${kind === "included" ? "gg" : "gp"}:${hex("group-grant", allocationId, providerTermKey, level).slice(0, 32)}`;
export const groupWithdrawalLedgerKey = (allocationId: string, providerTermKey: string, level: ReferralLevel) =>
  `gx:${hex("group-withdraw", allocationId, providerTermKey, level).slice(0, 32)}`;

/** Keep a provider-derived key inside the receipt column and stable across replays. */
function boundedKey(kind: "term" | "lot", parts: readonly string[]): string {
  const raw = `${kind === "term" ? "t" : "l"}:${parts.join(":")}`;
  return raw.length <= 200 ? raw : `h:${hex(kind, ...parts)}`;
}
export const groupProviderTermKey = (site: string, environment: string, subscriptionId: string, termStart: Date) =>
  boundedKey("term", [site, environment, subscriptionId, termStart.toISOString()]);
export const groupPurchaseLotKey = (site: string, environment: string, invoiceId: string, componentId: string) =>
  boundedKey("lot", [site, environment, invoiceId, componentId]);
/** Short cycle key that fits `bandedReferralBalances.includedCycleKey` (128). */
export const groupIncludedCycleKey = (site: string, environment: string, subscriptionId: string, termStart: Date, level: ReferralLevel) =>
  `group:${hex("group-cycle", site, environment, subscriptionId, termStart.toISOString()).slice(0, 24)}:${level}`;

export type GroupGrantTerm = { readonly start: Date; readonly end: Date; readonly subscriptionId: string };

/**
 * D-413 (4): each candidate seat starts its own full monthly term when the candidate claims it,
 * with no proration. One calendar month later in UTC, clamped to the target month's last day.
 */
export function groupSeatTermEnd(start: Date): Date {
  return addMonthsUtc(start, 1);
}
export type GroupGrantAllocationFacts = {
  readonly id: string;
  readonly groupId: string;
  readonly orderId: string;
  readonly site: string;
  readonly environment: "test" | "live";
  readonly state: GroupPlanAllocationState;
  readonly plan: PlanFamilyId;
  readonly currency: "INR" | "USD";
  readonly extras: readonly { readonly level: ReferralLevel; readonly quantity: number }[];
  readonly candidateCanonicalPersonId: number | null;
  readonly verifiedAliasId: number | null;
  readonly claimedAt: Date | null;
  readonly paidAt: Date | null;
  readonly paymentComponentId: string | null;
};
export type GroupGrantComponentFacts = {
  readonly id: string;
  readonly purpose: "plan" | "referrals";
  readonly kind: "recurring" | "one_time";
  readonly itemPriceId: string;
  readonly quantity: number;
  readonly currency: "INR" | "USD";
  readonly state: "pending" | "creating_checkout" | "pending_payment" | "paid" | "requires_review" | "cancelled" | "refunded";
  readonly providerInvoiceId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly termStart: Date | null;
  readonly termEnd: Date | null;
  readonly paidAt: Date | null;
};
export type GroupGrantWalletFacts = {
  readonly id: number;
  readonly userId: number;
  readonly plan: string;
  readonly balance: number;
  readonly monthlyCreditsRemaining: number;
  readonly subscriptionId: string | null;
  readonly subscriptionStatus: string | null;
  readonly subscriptionCurrentTermStart: Date | null;
  readonly subscriptionCurrentTermEnd: Date | null;
};
export type GroupGrantBalanceFacts = {
  readonly level: ReferralLevel;
  readonly includedRemaining: number;
  readonly includedCycleKey: string | null;
  readonly includedExpiresAt: Date | null;
  readonly purchasedRemaining: number;
};
export type GroupGrantReceiptFacts = {
  readonly id: number;
  readonly componentId: string;
  readonly providerTermKey: string;
  readonly level: ReferralLevel;
  readonly grantKind: "included" | "purchased";
  readonly ledgerTransactionId: number | null;
  readonly grantedUnits: number;
  readonly remainingUnits: number;
  readonly revokedUnits: number;
  /** Purchased receipts only: units already spent from this lot. */
  readonly spentUnits: number;
};
export type GroupGrantSiblingFacts = {
  readonly state: GroupPlanAllocationState;
  readonly extras: readonly { readonly level: ReferralLevel; readonly quantity: number }[];
};
export type GroupGrantFacts = {
  readonly allocation: GroupGrantAllocationFacts;
  readonly components: readonly GroupGrantComponentFacts[];
  readonly siblings: readonly GroupGrantSiblingFacts[];
  /** False for a suspended or inconsistent account: nothing is granted or written. */
  readonly accountAvailable: boolean;
  readonly wallet: GroupGrantWalletFacts | null;
  readonly balances: readonly GroupGrantBalanceFacts[];
  readonly receipts: readonly GroupGrantReceiptFacts[];
  readonly now: Date;
};

export type GroupGrantReason =
  | "candidate_unclaimed" | "payment_unverified" | "plan_term_missing" | "term_elapsed"
  | "existing_subscription" | "existing_included_cycle" | "component_underfunded"
  | "receipt_mismatch" | "wallet_missing" | "account_unavailable";
/** Conflicts a retry cannot fix; the allocation is parked in review without buyer disclosure. */
export const GROUP_GRANT_PARKED_REASONS: readonly GroupGrantReason[] = [
  "plan_term_missing", "term_elapsed", "existing_subscription", "existing_included_cycle",
  "component_underfunded", "receipt_mismatch", "wallet_missing", "account_unavailable",
];

type BalanceSnapshot = { readonly includedRemaining: number; readonly includedCycleKey: string | null; readonly includedExpiresAt: Date | null; readonly purchasedRemaining: number } | null;
export type GroupGrantLine =
  | {
    readonly kind: "included"; readonly componentId: string; readonly level: ReferralLevel; readonly units: number;
    readonly providerTermKey: string; readonly termStart: Date; readonly termEnd: Date;
    readonly cycleKey: string; readonly previous: BalanceSnapshot;
  }
  | {
    readonly kind: "purchased"; readonly componentId: string; readonly level: ReferralLevel; readonly units: number;
    readonly providerTermKey: string; readonly previous: BalanceSnapshot;
  };
export type GroupGrantPlan =
  | {
    readonly status: "grant"; readonly lines: readonly GroupGrantLine[];
    readonly term: GroupGrantTerm; readonly currency: "INR" | "USD";
  }
  | { readonly status: "duplicate" }
  | { readonly status: "deferred"; readonly reason: "term_not_started" | "term_overlap" }
  | { readonly status: "ignored"; readonly reason: "allocation_closed" | "stale_term" }
  | { readonly status: "requires_review"; readonly reason: GroupGrantReason };

const review = (reason: GroupGrantReason): GroupGrantPlan => ({ status: "requires_review", reason });
const snapshot = (balance: GroupGrantBalanceFacts | undefined): BalanceSnapshot => balance
  ? { includedRemaining: balance.includedRemaining, includedCycleKey: balance.includedCycleKey,
    includedExpiresAt: balance.includedExpiresAt, purchasedRemaining: balance.purchasedRemaining }
  : null;
const fundedStates: readonly GroupPlanAllocationState[] = ["paid", "claimed", "activating", "active", "requires_review"];

function planFromItemPrice(itemPriceId: string, currency: string): PlanFamilyId | null {
  return PLAN_FAMILY_IDS.find(plan => bandedPlanItemPriceId(plan, currency === "INR" ? "INR" : "USD") === itemPriceId) ?? null;
}
function levelFromItemPrice(itemPriceId: string, currency: string): ReferralLevel | null {
  return REFERRAL_LEVELS.find(level => bandedReferralItemPriceId(level, currency === "INR" ? "INR" : "USD") === itemPriceId) ?? null;
}

/** The paid recurring component that funds this allocation's plan term, if any. */
function planComponentFor(facts: GroupGrantFacts): GroupGrantComponentFacts | undefined {
  return facts.components.find(component => component.purpose === "plan" && component.kind === "recurring"
    && component.state === "paid" && component.paidAt !== null && component.providerSubscriptionId !== null
    && component.termStart !== null && component.termEnd !== null
    && planFromItemPrice(component.itemPriceId, component.currency) === facts.allocation.plan
    && component.currency === facts.allocation.currency);
}

/**
 * Grants only after: candidate proof, verified payment, a live confirmed term, no conflicting
 * live subscription/cycle, and exact receipt/lot agreement. Everything else is explicit.
 */
export function planGroupGrant(facts: GroupGrantFacts): GroupGrantPlan {
  const { allocation, now } = facts;
  if (allocation.candidateCanonicalPersonId === null || allocation.verifiedAliasId === null || allocation.claimedAt === null) {
    return review("candidate_unclaimed");
  }
  if (allocation.state === "refunded" || allocation.state === "cancelled") return { status: "ignored", reason: "allocation_closed" };
  if (!facts.accountAvailable) return review("account_unavailable");
  if (allocation.state === "requires_review") return review("payment_unverified");
  if (allocation.state === "awaiting_payment" || allocation.paidAt === null || allocation.paymentComponentId === null) {
    return review("payment_unverified");
  }
  const planComponent = planComponentFor(facts);
  if (!planComponent || planComponent.providerSubscriptionId === null || planComponent.termStart === null || planComponent.termEnd === null) {
    return review("plan_term_missing");
  }
  const bound = facts.components.find(component => component.id === allocation.paymentComponentId);
  if (!bound || bound.state !== "paid" || bound.paidAt === null) return review("payment_unverified");
  // D-413 (4): the seat's own full monthly term starts when the candidate claims it, not at payment.
  const claimedAt = allocation.claimedAt;
  const term: GroupGrantTerm = { start: claimedAt, end: groupSeatTermEnd(claimedAt), subscriptionId: planComponent.providerSubscriptionId };
  if (term.start.getTime() > now.getTime()) return { status: "deferred", reason: "term_not_started" };
  if (term.end.getTime() <= now.getTime()) return review("term_elapsed");

  const wallet = facts.wallet;
  if (!wallet) return review("wallet_missing");
  const walletLive = (wallet.subscriptionStatus === "active" || wallet.subscriptionStatus === "non_renewing")
    && wallet.subscriptionCurrentTermEnd !== null && wallet.subscriptionCurrentTermEnd.getTime() > now.getTime();
  const walletTermStart = wallet.subscriptionCurrentTermStart?.getTime() ?? null;
  const walletTermEnd = wallet.subscriptionCurrentTermEnd?.getTime() ?? null;
  // GROUP-qa gap 1: several seats share one provider subscription id, while tokenBalances.subscriptionId
  // is unique. A group seat binds its wallet by plan and term dates, never by the shared subscription id.
  const walletBoundToTerm = wallet.subscriptionId === term.subscriptionId
    || (wallet.subscriptionId === null && wallet.plan === allocation.plan
      && walletTermStart === term.start.getTime() && walletTermEnd === term.end.getTime());
  if (walletLive && !walletBoundToTerm) return review("existing_subscription");
  if (walletBoundToTerm && walletTermStart !== null && walletTermStart !== term.start.getTime()) {
    if (walletTermStart > term.start.getTime()) return { status: "ignored", reason: "stale_term" };
    if (walletLive) return { status: "deferred", reason: "term_overlap" };
  }

  const providerTermKey = groupProviderTermKey(allocation.site, allocation.environment, term.subscriptionId, term.start);
  const lines: GroupGrantLine[] = [];
  for (const included of bandedIncludedReferralsForPlan(allocation.plan)) {
    if (included.count <= 0) continue;
    const cycleKey = groupIncludedCycleKey(allocation.site, allocation.environment, term.subscriptionId, term.start, included.level);
    const balance = facts.balances.find(row => row.level === included.level);
    const receipt = facts.receipts.find(row => row.grantKind === "included" && row.providerTermKey === providerTermKey && row.level === included.level);
    if (receipt) {
      if (receipt.grantedUnits !== included.count || receipt.revokedUnits > 0) return review("receipt_mismatch");
      continue;
    }
    if (balance?.includedCycleKey === cycleKey) return review("receipt_mismatch");
    if (balance?.includedCycleKey && balance.includedExpiresAt && balance.includedExpiresAt.getTime() > now.getTime()) {
      return review("existing_included_cycle");
    }
    lines.push({ kind: "included", componentId: planComponent.id, level: included.level, units: included.count,
      providerTermKey, termStart: term.start, termEnd: term.end, cycleKey, previous: snapshot(balance) });
  }
  for (const extra of allocation.extras) {
    if (extra.quantity <= 0) continue;
    const matching = facts.components.filter(component => component.purpose === "referrals" && component.state === "paid"
      && component.paidAt !== null && levelFromItemPrice(component.itemPriceId, component.currency) === extra.level
      && component.currency === allocation.currency);
    if (matching.length === 0) return review("payment_unverified");
    const preferred = matching.find(component => component.id === allocation.paymentComponentId);
    const funding = preferred ?? [...matching].sort((left, right) => (left.paidAt!.getTime() - right.paidAt!.getTime()) || left.id.localeCompare(right.id))[0]!;
    const lotKey = groupPurchaseLotKey(allocation.site, allocation.environment, funding.providerInvoiceId ?? funding.id, funding.id);
    const receipt = facts.receipts.find(row => row.grantKind === "purchased" && row.providerTermKey === lotKey && row.level === extra.level);
    if (receipt) {
      if (receipt.grantedUnits !== extra.quantity || receipt.revokedUnits > 0) return review("receipt_mismatch");
      continue;
    }
    // Two seats may be funded by one component: both receipts point at it, and the
    // component must actually cover every live seat's selection.
    const liveSeats = [...facts.siblings.filter(sibling => fundedStates.includes(sibling.state)), { state: allocation.state, extras: allocation.extras }];
    const requested = liveSeats
      .flatMap(sibling => sibling.extras)
      .filter(selected => selected.level === extra.level)
      .reduce((sum, selected) => sum + selected.quantity, 0);
    if (requested > funding.quantity) return review("component_underfunded");
    const balance = facts.balances.find(row => row.level === extra.level);
    lines.push({ kind: "purchased", componentId: funding.id, level: extra.level, units: extra.quantity,
      providerTermKey: lotKey, previous: snapshot(balance) });
  }
  if (lines.length === 0) return { status: "duplicate" };
  return { status: "grant", lines, term, currency: planComponent.currency };
}

export type GroupGrantWithdrawalLine =
  | {
    readonly kind: "included"; readonly componentId: string; readonly level: ReferralLevel; readonly units: number;
    readonly providerTermKey: string; readonly cycleKey: string; readonly previousIncludedRemaining: number;
  }
  | {
    readonly kind: "purchased"; readonly componentId: string; readonly level: ReferralLevel; readonly units: number;
    readonly providerTermKey: string; readonly purchaseTransactionId: number | null; readonly previousPurchased: number;
  };
export type GroupGrantWithdrawalPlan = {
  readonly status: "withdraw" | "nothing";
  readonly lines: readonly GroupGrantWithdrawalLine[];
  /** Units already spent from a refunded lot; surfaced, never taken negative. */
  readonly shortfall: boolean;
};

/**
 * D-1358 (GROUP-purchased-spend-reversal): units spent from a purchased lot, net of the
 * withdrawal/expiry reversal rows that returned a unit (`reversesTransactionId` set). A
 * revocation row (negative, no reversal link) is not a spend and never reduces this figure.
 */
export type PurchasedSpendLedgerRow = { kind: string; tokenCount: number; reversesTransactionId?: number | null };
export function netPurchasedSpentUnits(rows: ReadonlyArray<PurchasedSpendLedgerRow>): number {
  const spent = rows.filter(row => row.kind === "credit_spend").reduce((sum, row) => sum + Math.abs(row.tokenCount), 0);
  const returned = rows.filter(row => row.reversesTransactionId != null && (row.kind === "withdrawal_refund" || row.kind === "expiry_refund"))
    .reduce((sum, row) => sum + Math.max(0, row.tokenCount), 0);
  return Math.max(0, spent - returned);
}

/**
 * Removes only unspent units of this allocation's grants. Included units belong to the
 * current term's cycle; a replaced cycle has nothing left. Purchased units subtract the
 * lot's own spends. Spent units stay spent (D-147) and are reported as a shortfall.
 */
export function planGroupGrantWithdrawal(facts: GroupGrantFacts): GroupGrantWithdrawalPlan {
  const planComponent = planComponentFor(facts);
  const currentCycle = (level: ReferralLevel) => planComponent && planComponent.providerSubscriptionId !== null
    && facts.allocation.claimedAt !== null
    ? groupIncludedCycleKey(facts.allocation.site, facts.allocation.environment, planComponent.providerSubscriptionId, facts.allocation.claimedAt, level)
    : null;
  const lines: GroupGrantWithdrawalLine[] = [];
  let shortfall = false;
  for (const receipt of facts.receipts) {
    const balance = facts.balances.find(row => row.level === receipt.level);
    if (receipt.grantKind === "included") {
      const cycleKey = currentCycle(receipt.level);
      if (!cycleKey || balance?.includedCycleKey !== cycleKey) continue;
      const units = Math.max(0, balance.includedRemaining);
      if (units === 0) continue;
      lines.push({ kind: "included", componentId: receipt.componentId, level: receipt.level, units,
        providerTermKey: receipt.providerTermKey, cycleKey, previousIncludedRemaining: balance.includedRemaining });
      continue;
    }
    const available = Math.min(Math.max(0, receipt.grantedUnits - receipt.spentUnits - receipt.revokedUnits), Math.max(0, balance?.purchasedRemaining ?? 0));
    if (receipt.spentUnits > 0) shortfall = true;
    if (available === 0) continue;
    lines.push({ kind: "purchased", componentId: receipt.componentId, level: receipt.level, units: available,
      providerTermKey: receipt.providerTermKey, purchaseTransactionId: receipt.ledgerTransactionId,
      previousPurchased: balance?.purchasedRemaining ?? 0 });
  }
  return { status: lines.length > 0 ? "withdraw" : "nothing", lines, shortfall };
}

export type GroupGrantEvent = {
  readonly action: "group.grant.applied" | "group.grant.duplicate" | "group.grant.deferred"
    | "group.grant.review" | "group.grant.withdrawn";
  readonly outcome: "success" | "denied" | "failure";
  readonly reason?: string;
};
export interface GroupPlanGrantTransaction {
  readonly allocation: GroupGrantAllocationFacts;
  readonly components: readonly GroupGrantComponentFacts[];
  readonly siblings: readonly GroupGrantSiblingFacts[];
  readonly accountAvailable: boolean;
  readonly wallet: GroupGrantWalletFacts | null;
  readonly balances: readonly GroupGrantBalanceFacts[];
  readonly receipts: readonly GroupGrantReceiptFacts[];
  applyGrant(plan: Extract<GroupGrantPlan, { status: "grant" }>, now: Date): Promise<void>;
  applyWithdrawal(plan: GroupGrantWithdrawalPlan, now: Date): Promise<void>;
  markActive(now: Date): Promise<void>;
  markReview(reason: GroupGrantReason, now: Date): Promise<void>;
  recordEvent(event: GroupGrantEvent): Promise<void>;
}
export interface GroupPlanGrantStore {
  /** Locks group, order, components, allocations, then the candidate wallet, receipts and levels. */
  withLockedAllocation<T>(allocationId: string, run: (transaction: GroupPlanGrantTransaction) => Promise<T>): Promise<T>;
}

export async function grantGroupAllocation(store: GroupPlanGrantStore, input: { allocationId: string; now: Date }): Promise<GroupGrantPlan> {
  return store.withLockedAllocation(input.allocationId, async transaction => {
    const facts: GroupGrantFacts = { allocation: transaction.allocation, components: transaction.components,
      siblings: transaction.siblings, accountAvailable: transaction.accountAvailable, wallet: transaction.wallet,
      balances: transaction.balances, receipts: transaction.receipts, now: input.now };
    const plan = planGroupGrant(facts);
    if (plan.status === "grant") {
      await transaction.applyGrant(plan, input.now);
      await transaction.recordEvent({ action: "group.grant.applied", outcome: "success" });
    } else if (plan.status === "duplicate") {
      if (transaction.allocation.state !== "active") await transaction.markActive(input.now);
      await transaction.recordEvent({ action: "group.grant.duplicate", outcome: "success" });
    } else if (plan.status === "requires_review") {
      if (GROUP_GRANT_PARKED_REASONS.includes(plan.reason) && transaction.allocation.state !== "requires_review") {
        await transaction.markReview(plan.reason, input.now);
      }
      await transaction.recordEvent({ action: "group.grant.review", outcome: "denied", reason: plan.reason });
    } else if (plan.status === "deferred") {
      await transaction.recordEvent({ action: "group.grant.deferred", outcome: "success", reason: plan.reason });
    }
    return plan;
  });
}

export async function withdrawGroupAllocation(store: GroupPlanGrantStore, input: { allocationId: string; now: Date }): Promise<GroupGrantWithdrawalPlan> {
  return store.withLockedAllocation(input.allocationId, async transaction => {
    const plan = planGroupGrantWithdrawal({ allocation: transaction.allocation, components: transaction.components,
      siblings: transaction.siblings, accountAvailable: transaction.accountAvailable, wallet: transaction.wallet,
      balances: transaction.balances, receipts: transaction.receipts, now: input.now });
    if (plan.status === "withdraw") await transaction.applyWithdrawal(plan, input.now);
    await transaction.recordEvent({ action: "group.grant.withdrawn", outcome: "success",
      reason: plan.shortfall ? "spent_shortfall" : undefined });
    return plan;
  });
}
