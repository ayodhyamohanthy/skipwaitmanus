import { sendTransactionalEmail } from "./emailDelivery";
import { FOUNDER_SUPER_ADMIN_EMAIL, administratorCopyRecipients } from "./_core/adminIdentity";
// Scheduled job "daily-money-check" (D-065, the payments bar under D-058).
//
// Once a day this reads the money tables and emails the owner anything that
// does not reconcile: every wallet against its ledger rows (the same bucket
// rules as the admin audit, but all wallets, not the 200 latest), one
// purchase credit per credited payment, payments parked for review, refunds
// no payment explains, checkouts still pending after a day, any wallet still
// marked with a retired Pro/Max plan and an active term (D-067: each one is a
// missed normalization to Free), asks still allocated to a referrer more
// than a day past their shelf life (a stuck ask-expiry sweep,
// P0-allocated-ask-stuck), a D-034/D-047 delivery spend still sitting on an ask
// that waits for coverage (its flip to visible was lost), and one spend
// reversed by two ledger rows (the reversal unique index broken), the Razorpay
// employer unlock-credit slice (a requires_review capture or refund, a pending
// order older than a day, refund totals that disagree with the fulfillment, and
// employer credit debt, D-64300000000), the employer unlock-credit spend slice (each
// employer account's credits less creditDebt against credited packs, applied refunds,
// profile unlocks and sponsored roles, plus an unlock or sponsorship recorded at a cost
// other than its fixed price, D-9000000000000001), the agent paid-spend slice (a grant whose
// lifetime paid counter differs from its spend rows or exceeds its own cap, and an
// executed agent spend with no referral request behind it, D-30000000000), the agent checkout-proposal slice
// (a proposal left creating past a day whose replay then answers 409 forever, an awaiting proposal
// with no banded checkout intent, a proposal whose quote disagrees with its intent, and a failed proposal
// whose banded intent is fulfilled or requires_review, MONEY-check-agent-checkout-proposals), the supply-reward
// slice (each grant against its unlock and spend ledger rows, its state, the joiner decision that
// unlocked it and the 3-a-month cap, every supply-reward spend against an unlocked grant of the
// spending person, and the D-457 (3)(c) 10% monthly share, MONEY-check-supply-reward), the invite-reward
// slice (each personal referral reward and legacy company coverage reward against the invite_reward_pending
// rows it promises, every granted pending row against its action-gated invite_reward_granted row, and
// every action-gated grant row against its granted pending row, MONEY-check-invite-rewards), and any
// Chargebee webhook refused for its secret in the last day (D-212) - reported as a
// finding only when Chargebee's own delivery log shows a failed delivery in the same
// window, so an internet scanner probing the webhook path cannot raise it. It never
// writes to a wallet, payment, ledger or ask
// row; the only writes are the job's own run record (the runner) and one
// operational-activity row when an alert email goes out. The email carries
// ids, amounts, currencies and reasons — never names, emails, or request content.
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, like, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { PENDING_MAX_AGE_MS } from "./chargebeePendingReconcile";
import { agentCheckoutProposals, agentReferralSpends, askCosts, bandedCheckoutIntents, bandedFoundingCounters, bandedFoundingMemberships, bandedReferralBalances, companyCoverageRewards, employerAccounts, employerPaymentFulfillments, employerPaymentRefunds, giftSubscriptionFulfillments, groupPlanAllocations, groupPlanEmailOutbox, groupPlanGrantReceipts, groupPlanOrders, groupPlanPaymentComponents, operationalActivityLogs, opportunitySponsorshipPurchases, paymentFulfillments, personalReferralRewards, profileUnlocks, referralAvailabilitySlots, referralRequests, referralTransitionEvents, seekerAgentGrants, subscriptionEvents, supplyRewardGrants, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { PLAN_FAMILY } from "../shared/planFamily";
import { ASK_TTL_MS, COVERAGE_WAIT_MS, getAskShelfLifeEndsAtMs, referredDueAtMs, referredExtensionOperationKey } from "../shared/referral";
import { COMPANY_COVERAGE_REWARD_TOKENS, PERSONAL_REFERRAL_REWARD_TOKENS, EMPLOYER_UNLOCK_CREDIT_COST, SPONSOR_TIERS, UNLOCK_CREDIT_PACKS, getDb, getFullCreditLedgerAudit, recordOperationalActivity } from "./db";
import { DEMO_TEST_BILLING_EMAIL, DEMO_TEST_MARKER } from "./demoTestBilling";
import { currentChargebeeSite, type ChargebeeSite } from "./chargebeeApi";
import { listFailedWebhookDeliveries, listRecentPayments, type ProviderPayment } from "./chargebeeAccountApi";
import { PAID_EVIDENCE_ACTION } from "./paymentRefundEvents";
import { ABANDONED_CHECKOUT_REASON } from "./abandonedCheckouts";
import { ASK_DELIVERY_KEY_PREFIX } from "./coverageDelivery";
import { HELD_ASK_HISTORY_SINCE } from "./heldAsk";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";
import { WEBHOOK_UNAUTHORIZED_ACTION } from "./webhookAuthAlarm";
import { webhookRefusalVerdict } from "./webhookRefusalVerdict";
import { netPurchasedSpentUnits } from "./groupPlanGrants";
import { cycleIdentity } from "./bandedGrants";
import { SUPPLY_REWARD_RULES, supplyRewardMonthKey } from "../shared/supplyReward";
import { readMonthlySupplyRewardShare } from "./supplyReward";

/** A checkout still pending after this is stale enough to list (D-065: "checkouts older than a day"). */
export const STALE_CHECKOUT_AGE_MS = 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** The hourly ask-expiry sweep has had a full day to close an ask past its shelf life; later than this it is stuck. */
export const ALLOCATED_ASK_GRACE_MS = 24 * 60 * 60_000;
export const MONEY_CHECK_BATCH = 200;
/**
 * D-065-C: a ledger spend is stored as `${referenceId}#${n}`, one row per bucket drawn, and the
 * refund path (refundLedgerSpendTx) reads at most this many rows per effect. The delivery lookup
 * uses the same bound, so a spend it can see and a spend the refund path can reverse are the same set.
 */
export const DELIVERY_SPEND_REFERENCE_BOUND = 32; // a checked limit shared with the refund path, not proof every spend fits it; an ask drawn from more buckets needs it raised in both places
/** Each check lists at most this many examples; the counts stay complete. */
export const FINDINGS_PREVIEW_LIMIT = 50;
/** The most finding lines one email carries; the subject keeps the full count. */
export const FINDINGS_EMAIL_LINE_LIMIT = 60;
const MONEY_CHECK_RECIPIENT = FOUNDER_SUPER_ADMIN_EMAIL;

/**
 * D-100.provider-recon: compare Chargebee's recent payments with our receipts once a day.
 * On since PROVIDER-recon-release closed the H1 gaps (same site as banded checkout,
 * banded plan and extra-referral invoices, counted unknown kinds); rollback is this
 * constant back to false.
 */
export const PROVIDER_RECON_ENABLED = true;
/** The receipt page this check reads; a full page is reported as truncated, never as complete. */
export const RECEIPT_RECON_BATCH = 500;
/** Chargebee payment-transaction statuses that mean money moved. */
const MONEY_MOVED_PAYMENT_STATUSES = new Set(["success"]);
/** Receipt statuses that mean we recorded a payment (a refunded one still had a payment). */
const MONEY_RECORDED_RECEIPT_STATUSES = new Set(["paid", "refunded", "partially_refunded"]);
export type ProviderReceiptRow = { providerInvoiceId: string; amount: number; currency: string; status: string; paidAt: Date | null };
/** One payment transaction: the invoices it paid, with the amount applied to each (F2). */
export type ProviderPaymentForRecon = { id: string; amount: number; currency: string; status: string; date: Date; subscriptionId?: string; applications: readonly { invoiceId: string; amount: number }[] };
/** F3: provider payments are compared between 48h and 1h ago; receipts are read over a wider 72h. */
export const PROVIDER_RECON_LOOKBACK_MS = 48 * 60 * 60 * 1000;
export const PROVIDER_RECON_EDGE_MS = 60 * 60 * 1000;
export const RECEIPT_RECON_LOOKBACK_MS = 72 * 60 * 60 * 1000;
/** G2: the reverse check (receipt -> provider) is narrowed to [now - 47h, now - 2h] so edge skew between payment and receipt never causes false alarms. */
export const RECEIPT_REVERSE_LOOKBACK_MS = 47 * 60 * 60 * 1000;
export const RECEIPT_REVERSE_EDGE_MS = 2 * 60 * 60 * 1000;

type ProviderReceiptRead = {
  receipts: ProviderReceiptRow[];
  packInvoiceIds: string[];
  /** Banded checkout invoices (extra referrals and plan invoices) read for the configured site. */
  bandedInvoiceIds?: string[];
  unusableInvoiceIds: string[];
  /** Fulfilled banded checkout intents (and pack rows) stamped with another site than the one this check reads. */
  siteMismatches?: { id: number; kind: "pack" | "plan" | "referral"; site: "test" | "live"; checkoutIntentId: string; paid?: boolean }[];
  /** MONEY-check-billing-site-stamp (D-1307): Chargebee pack rows grouped by their billing-site stamp. */
  packSiteStamps?: { test: number; live: number; unknown: number };
  /** Fulfilled banded plan intents with no successful provider payment for the subscription. */
  bandedPlanWithoutPayment?: { checkoutIntentId: string; subscriptionId: string; amount: number; currency: string; fulfilledAt: Date }[];
  bandedPlanRows?: number;
  bandedReferralRows?: number;
  unverifiableBanded?: number;
  unverifiablePacks: number;
  employerRows: number;
  giftRows: number;
  subscriptionPaidEvents: number;
};

export type WalletAuditResult = { checkedWallets: number; skippedSandboxWallets?: number; mismatches: Array<Record<string, unknown>>; integrity: Array<Record<string, unknown>> };
export type CreditedPaymentRow = { id: number; userId: number; role: string; tokenCount: number };
export type PaymentCreditCount = { paymentId: number; creditRows: number; creditedTokens: number };
export type ParkedPaymentRow = { id: number; amount: number; currency: string; reconciliationReason: string | null; createdAt: Date };
export type UnmatchedRefundRow = { logId: number; resourceId: string | null; createdAt: Date };
export type StaleCheckoutRow = { id: number; amount: number; currency: string; createdAt: Date };
/** A pending ask holding an allocated availability slot, with its window fields and its latest claim and slot release. */
export type AllocatedAskRow = { id: number; createdAt: Date; coverageVisibleAt: Date | null; waitingForCoverage: boolean; latestClaimAt: Date | null; latestReleaseAt: Date | null };
/** SQL pre-filter cutoffs: each window's end plus the grace, computed from the job's clock. */
export type AllocatedAskCutoffs = { visibleBefore: Date; waitingBefore: Date };
export type LegacyPlanWalletRow = { id: number; role: string; plan: string; termEnd: Date | null };
/** A D-034/D-047 delivery spend (ask-delivery:<id>) whose ask still waits for coverage. */
export type AskSpentWhileWaitingRow = { transactionId: number; requestId: number };
export type AskCostMismatchRow = { requestId: number; storedCost: number; spent: number };
/** One spend that two or more ledger rows reverse; the unique index should make this impossible. */
export type DoublyReversedSpendRow = { reversesTransactionId: number; reversalRows: number; ledgerRowIds: number[] };
/** D-038-A: a withdrawal or expiry refund whose ask had already been picked up by a claim. */
export type RefundAfterPickupRow = { transactionId: number; requestId: number; kind: string; createdAt: Date | null };
/** D-038-B: an approved ask still holding a referrer more than a day past its Referred deadline. */
export type ReferredDeadlineStuckRow = { id: number; referrerId: number; dueAt: Date };
/** QA-demo-test-billing-parts (D-393 (4)): a TEST-marked ledger row with its account email. */
export type DemoTestLedgerRow = { id: number; userId: number; kind: string; referenceId: string | null; email: string | null };

export type DailyMoneyCheckDeps = {
  auditWallets: () => Promise<WalletAuditResult>;
  listCreditedPayments: (afterId: number, limit: number) => Promise<CreditedPaymentRow[]>;
  countPaymentCreditRows: (paymentIds: number[]) => Promise<PaymentCreditCount[]>;
  listParkedPayments: (limit: number) => Promise<ParkedPaymentRow[]>;
  listUnmatchedRefunds: (limit: number) => Promise<UnmatchedRefundRow[]>;
  listStaleCheckouts: (olderThan: Date, limit: number, newerThan?: Date) => Promise<StaleCheckoutRow[]>;
  listAllocatedAsks: (cutoffs: AllocatedAskCutoffs, afterId: number, limit: number) => Promise<AllocatedAskRow[]>;
  listLegacyPlanWallets: (now: Date, limit: number) => Promise<LegacyPlanWalletRow[]>;
  listAskDeliverySpendsWhileWaiting: (limit: number) => Promise<AskSpentWhileWaitingRow[]>;
  listDoublyReversedSpends: (limit: number) => Promise<DoublyReversedSpendRow[]>;
  listAskCostMismatches: (limit: number) => Promise<AskCostMismatchRow[]>;
  summarizeStaleCheckouts: (olderThan: Date, newerThan?: Date) => Promise<StaleCheckoutSummary>;
  listRefundsAfterPickup: (limit: number) => Promise<RefundAfterPickupRow[]>;
  listReferredPastDeadline: (nowMs: number, limit: number) => Promise<ReferredDeadlineStuckRow[]>;
  /** D-212: Chargebee webhook deliveries refused for a bad or missing secret since `since` (optional so older callers stay valid). */
  countWebhookUnauthorizedSince?: (since: Date) => Promise<number>;
  /** D-212 follow-up: Chargebee's own failed webhook deliveries since the given time; null when the provider cannot be read (optional so older callers stay valid). */
  countProviderFailedWebhookDeliveries?: (since: Date) => Promise<number | null>;
  /** D-100.provider-recon: Chargebee's payment transactions in [since, until], read only (optional so older callers stay valid). */
  listProviderPaymentsSince?: (since: Date, until: Date, site?: ChargebeeSite) => Promise<ProviderPayment[]>;
  /** The Chargebee site the banded checkout charges (process BILLING_ENV); read once per run. */
  providerSite?: () => ChargebeeSite;
  /** Legacy injectable receipt source; older callers retain their comparison contract. */
  listReceiptsPaidSince?: (since: Date) => Promise<ProviderReceiptRow[]>;
  /** Persisted pack and banded receipts plus explicit coverage gaps; the default source (H1). */
  readProviderReceiptsSince?: (since: Date, providerPayments: readonly ProviderPaymentForRecon[], site?: "test" | "live") => Promise<ProviderReceiptRead>;
  sendEmail: (input: { subject: string; text: string }) => Promise<boolean>;
  recordActivity: typeof recordOperationalActivity;
  /** BANDED-grants: compare per-level balances, lot grants, debits/reversals/revocations, founding counts and intents. */
  listBandedFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** GROUP-recovery (D-413, §6.7): reconcile Group Plan orders, allocations, components, grant receipts, founding counts and review obligations. */
  listGroupPlanFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-agent-paid-spend (D-30000000000): reconcile agent grants' lifetime paid counters, caps and executed spends. */
  listAgentPaidSpendFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-agent-checkout-proposals: reconcile agent checkout proposals against their banded checkout intents. */
  listAgentCheckoutProposalFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-employer-unlock-payments (D-64300000000): reconcile the Razorpay employer unlock-credit slice. */
  listEmployerUnlockFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-employer-credit-spend (D-9000000000000001): reconcile each employer account's credits against credited packs, applied refunds, unlocks and sponsorships. */
  listEmployerCreditSpendFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-supply-reward (D-457, D-473): reconcile supply-reward grants, their ledger rows, unlocks, cap, spends and the 10% share. */
  listSupplyRewardFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** MONEY-check-invite-rewards: reconcile personal referral rewards and legacy company coverage rewards against their invite_reward_pending rows and action-gated grants. */
  listInviteRewardFindings?: (nowMs: number, limit: number) => Promise<string[]>;
  /** D-393 (4): ledger rows carrying the TEST marker, so a TEST row on a non-demo account is an incident. */
  listDemoTestLedgerRows?: (limit: number) => Promise<DemoTestLedgerRow[]>;
};

async function listCreditedPayments(afterId: number, limit: number): Promise<CreditedPaymentRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  return db.select({ id: paymentFulfillments.id, userId: paymentFulfillments.userId, role: paymentFulfillments.role, tokenCount: paymentFulfillments.tokenCount })
    .from(paymentFulfillments)
    .where(and(eq(paymentFulfillments.status, "credited"), gt(paymentFulfillments.id, afterId)))
    .orderBy(asc(paymentFulfillments.id)).limit(limit);
}

async function countPaymentCreditRows(paymentIds: number[]): Promise<PaymentCreditCount[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  if (paymentIds.length === 0) return [];
  const rows = await db.select({ referenceId: tokenTransactions.referenceId, creditRows: count(), creditedTokens: sql<string>`COALESCE(SUM(${tokenTransactions.tokenCount}), 0)` })
    .from(tokenTransactions)
    .where(and(eq(tokenTransactions.referenceType, "payment_fulfillment"), eq(tokenTransactions.kind, "purchase"), inArray(tokenTransactions.referenceId, paymentIds.map(String))))
    .groupBy(tokenTransactions.referenceId);
  return rows.map(row => ({ paymentId: Number(row.referenceId), creditRows: Number(row.creditRows), creditedTokens: Number(row.creditedTokens) }));
}

export async function listParkedPayments(limit: number): Promise<ParkedPaymentRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  // MONEY-check-remaining-page-scans: page every requires_review payment by id, keeping the newest
  // `limit` findings so a payment parked after 50 older rows is still reported.
  const found: ParkedPaymentRow[] = [];
  if (limit <= 0) return found;
  let afterId = 0;
  for (;;) {
    const rows = await db.select({ id: paymentFulfillments.id, amount: paymentFulfillments.amount, currency: paymentFulfillments.currency, reconciliationReason: paymentFulfillments.reconciliationReason, createdAt: paymentFulfillments.createdAt })
      .from(paymentFulfillments).where(and(eq(paymentFulfillments.status, "requires_review"), gt(paymentFulfillments.id, afterId)))
      .orderBy(asc(paymentFulfillments.id)).limit(MONEY_CHECK_BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      found.push(row);
      if (found.length > limit) found.shift();
    }
    const last = rows[rows.length - 1];
    if (!last || rows.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterId) throw new Error(`parked_payments: the payment page after #${afterId} did not move past it (last #${last.id})`);
    afterId = last.id;
  }
  return found;
}

export async function listUnmatchedRefunds(limit: number): Promise<UnmatchedRefundRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  // A refund the webhook could not match to a payment never reaches Admin >
  // Payments requiring review, so it only exists as this log row; metadata
  // paymentId null is the unmatched marker (server/chargebeeRoutes.ts).
  // Matched refunds parked for review are written as payment_fulfillment rows
  // (resourceId = payment id, no metadata.paymentId) and already appear as
  // parked payments, so they are never unmatched refunds (D-803). Page through
  // every row by id so a new unmatched refund after the first 500 is still seen.
  const unmatched: UnmatchedRefundRow[] = [];
  let afterId = 0;
  for (;;) {
    const rows = await db.select({ id: operationalActivityLogs.id, resourceType: operationalActivityLogs.resourceType, resourceId: operationalActivityLogs.resourceId, metadata: operationalActivityLogs.metadata, createdAt: operationalActivityLogs.createdAt })
      .from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, "billing.refund_needs_review"), gt(operationalActivityLogs.id, afterId)))
      .orderBy(asc(operationalActivityLogs.id)).limit(MONEY_CHECK_BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      if (row.resourceType === "payment_fulfillment") continue;
      let paymentId: unknown;
      try { paymentId = row.metadata ? (JSON.parse(row.metadata) as { paymentId?: unknown }).paymentId : null; } catch { paymentId = null; }
      const positivePaymentId = typeof paymentId === "number" && Number.isFinite(paymentId) && paymentId > 0;
      if (!positivePaymentId) unmatched.push({ logId: row.id, resourceId: row.resourceId ?? null, createdAt: row.createdAt });
      if (unmatched.length >= limit) return unmatched;
    }
    afterId = rows[rows.length - 1]!.id;
    if (rows.length < MONEY_CHECK_BATCH) break;
  }
  return unmatched;
}

export type StaleCheckoutSummary = { total: number; users: number; oldest: Date | null; newest: Date | null };

/** One line for every abandoned pending checkout: how many, how many accounts, and the date range. */
async function summarizeStaleCheckouts(olderThan: Date, newerThan?: Date): Promise<StaleCheckoutSummary> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const [row] = await db.select({ total: count(), users: sql<number>`COUNT(DISTINCT ${paymentFulfillments.userId})`, oldest: sql<Date | null>`MIN(${paymentFulfillments.createdAt})`, newest: sql<Date | null>`MAX(${paymentFulfillments.createdAt})` })
    .from(paymentFulfillments).where(and(eq(paymentFulfillments.status, "pending"), lt(paymentFulfillments.createdAt, olderThan), ...(newerThan ? [gte(paymentFulfillments.createdAt, newerThan)] : []), or(isNull(paymentFulfillments.reconciliationReason), ne(paymentFulfillments.reconciliationReason, ABANDONED_CHECKOUT_REASON))));
  return { total: Number(row?.total ?? 0), users: Number(row?.users ?? 0), oldest: row?.oldest ? new Date(row.oldest) : null, newest: row?.newest ? new Date(row.newest) : null };
}

/** The oldest few in-window checkouts by id. `newerThan` keeps the sample inside the same 1-7 day window the
 * summary counts, so an aged-out row (its own line, unverified at the provider) is never named here. */
export async function listStaleCheckouts(olderThan: Date, limit: number, newerThan?: Date): Promise<StaleCheckoutRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  return db.select({ id: paymentFulfillments.id, amount: paymentFulfillments.amount, currency: paymentFulfillments.currency, createdAt: paymentFulfillments.createdAt })
    .from(paymentFulfillments).where(and(eq(paymentFulfillments.status, "pending"), lt(paymentFulfillments.createdAt, olderThan), ...(newerThan ? [gte(paymentFulfillments.createdAt, newerThan)] : []), or(isNull(paymentFulfillments.reconciliationReason), ne(paymentFulfillments.reconciliationReason, ABANDONED_CHECKOUT_REASON))))
    .orderBy(asc(paymentFulfillments.id)).limit(limit);
}

/**
 * Pending asks with an allocated slot whose window (getAskShelfLifeEndsAtMs: 7 days from first visibility,
 * creation without it, 90 days from creation while waiting) ended before the cutoffs, by id, one bounded
 * page after `afterId`. Claim events and slot releases come from two plain reads, so the job decides "never
 * claimed" in JS (release times are read too, for D-038's later "no claim since the latest release" rule): both
 * are written from the app clock by transitionReferralRequestTx and releaseAvailabilitySlotsTx, and neither is
 * compared with DB NOW().
 */
export async function listAllocatedPendingAsks(cutoffs: AllocatedAskCutoffs, afterId: number, limit: number): Promise<AllocatedAskRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const asks = await db.select({ id: referralRequests.id, createdAt: referralRequests.createdAt, coverageVisibleAt: referralRequests.coverageVisibleAt, waitingForCoverage: referralRequests.waitingForCoverage })
    .from(referralRequests)
    .innerJoin(referralAvailabilitySlots, and(eq(referralAvailabilitySlots.referralRequestId, referralRequests.id), eq(referralAvailabilitySlots.status, "allocated")))
    .where(and(
      eq(referralRequests.status, "pending"), gt(referralRequests.id, afterId),
      or(
        and(eq(referralRequests.waitingForCoverage, true), lt(referralRequests.createdAt, cutoffs.waitingBefore)),
        and(eq(referralRequests.waitingForCoverage, false), or(
          and(isNotNull(referralRequests.coverageVisibleAt), lt(referralRequests.coverageVisibleAt, cutoffs.visibleBefore)),
          and(isNull(referralRequests.coverageVisibleAt), lt(referralRequests.createdAt, cutoffs.visibleBefore)),
        )),
      ),
    ))
    .orderBy(asc(referralRequests.id)).limit(limit);
  if (asks.length === 0) return [];
  const ids = asks.map(ask => ask.id);
  const claims = await db.select({ requestId: referralTransitionEvents.referralRequestId, at: referralTransitionEvents.createdAt })
    .from(referralTransitionEvents).where(and(inArray(referralTransitionEvents.referralRequestId, ids), eq(referralTransitionEvents.action, "claim")));
  const releases = await db.select({ requestId: referralAvailabilitySlots.referralRequestId, at: referralAvailabilitySlots.releasedAt })
    .from(referralAvailabilitySlots).where(and(inArray(referralAvailabilitySlots.referralRequestId, ids), eq(referralAvailabilitySlots.status, "released")));
  const latestOf = (rows: ReadonlyArray<{ requestId: number; at: Date | null }>) => {
    const latest = new Map<number, Date>();
    for (const row of rows) {
      const seen = latest.get(row.requestId);
      if (row.at && (!seen || row.at.getTime() > seen.getTime())) latest.set(row.requestId, row.at);
    }
    return latest;
  };
  const latestClaim = latestOf(claims);
  const latestRelease = latestOf(releases);
  return asks.map(ask => ({ ...ask, latestClaimAt: latestClaim.get(ask.id) ?? null, latestReleaseAt: latestRelease.get(ask.id) ?? null }));
}

/**
 * P0-allocated-ask-stuck: still allocated, never claimed, and its shelf life ended more
 * than ALLOCATED_ASK_GRACE_MS before `nowMs` (the app clock). The hourly sweep should have closed it with its
 * credit back. A claimed ask keeps its credit spent and never expires (D-021), so it is never a finding.
 */
export function isAllocatedAskPastWindow(ask: AllocatedAskRow, nowMs: number): boolean {
  // An assigned ask created before claims became recorded events keeps today's rules (it never expires), so the
  // sweep never closes it by design: flagging it would repeat the same line in every daily email (heldAsk.ts).
  if (!ask.waitingForCoverage && ask.createdAt.getTime() < HELD_ASK_HISTORY_SINCE.getTime()) return false;
  // Today's release rule (packet 4.1, heldForReferrerTx) is "no claim ever": an ask claimed once keeps its credit
  // spent and is never released, so it is never a finding. D-038 slice A moves the release rule and this check to
  // "no claim since the latest release" together (D-076 (1)); latestReleaseAt is kept for that.
  if (ask.latestClaimAt !== null) return false;
  const endsAt = getAskShelfLifeEndsAtMs(ask);
  return endsAt !== null && nowMs - endsAt > ALLOCATED_ASK_GRACE_MS;
}

/**
 * D-067: a wallet still marked pro or max reads as Free and is rolled to Free by the next read or the hourly
 * plan-credit-cycles job. One that still holds an active term was missed. The term end is compared with the
 * app clock (never MySQL NOW()); the plan values stay in the enum as storage-only.
 */
export async function listLegacyPlanWallets(now: Date, limit: number): Promise<LegacyPlanWalletRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  // MONEY-check-remaining-page-scans: page every active pro/max wallet by id, keeping the newest
  // `limit` findings so a missed normalization after 50 older rows is still reported.
  const found: LegacyPlanWalletRow[] = [];
  if (limit <= 0) return found;
  let afterId = 0;
  for (;;) {
    const rows = await db.select({ id: tokenBalances.id, role: tokenBalances.role, plan: tokenBalances.plan, termEnd: tokenBalances.subscriptionCurrentTermEnd })
      .from(tokenBalances).where(and(inArray(tokenBalances.plan, ["pro", "max"]), gt(tokenBalances.subscriptionCurrentTermEnd, now), gt(tokenBalances.id, afterId)))
      .orderBy(asc(tokenBalances.id)).limit(MONEY_CHECK_BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      found.push(row);
      if (found.length > limit) found.shift();
    }
    const last = rows[rows.length - 1];
    if (!last || rows.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterId) throw new Error(`legacy_plan_wallets: the wallet page after #${afterId} did not move past it (last #${last.id})`);
    afterId = last.id;
  }
  return found;
}

/**
 * D-034/D-047: a waiting ask spends nothing, and its first-visibility spend (ask-delivery:<id>)
 * plus the flip to visible share one transaction. So a delivery spend whose ask still waits for
 * coverage is a lost flip. Pages the waiting asks — the only asks that can hold the fault — and
 * looks up their delivery spends; a legacy create charge uses another key and is never a finding.
 */
export async function listAskDeliverySpendsWhileWaiting(limit: number): Promise<AskSpentWhileWaitingRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const found: AskSpentWhileWaitingRow[] = [];
  const seen = new Set<number>();
  let afterId = 0;
  for (;;) {
    const waiting = await db.select({ id: referralRequests.id }).from(referralRequests)
      .where(and(eq(referralRequests.waitingForCoverage, true), gt(referralRequests.id, afterId)))
      .orderBy(asc(referralRequests.id)).limit(MONEY_CHECK_BATCH);
    if (waiting.length === 0) break;
    const ids = waiting.map(row => row.id);
    const waitingIds = new Set(ids);
    // D-065-C: a ledger spend is written as `${referenceId}#${n}` (spendCreditsTx, one row per
    // bucket drawn), so the delivery spend is "<id>#1" and its key "ask-delivery:<id>#1". The old
    // lookup asked for the bare id, a shape production never writes, so this finding could never
    // fire. Same 32-row bound the refund path uses (refundLedgerSpendTx).
    const referenceKeys = ids.flatMap(id => Array.from({ length: DELIVERY_SPEND_REFERENCE_BOUND }, (_, n) => `${id}#${n + 1}`));
    // A delivery drawn from a promo bucket is kind "promo_spend" (spendCreditsTx), so both kinds count;
    // one finding per ask, even when the spend drew from several buckets.
    const spends = await db.select({ id: tokenTransactions.id, referenceId: tokenTransactions.referenceId, idempotencyKey: tokenTransactions.idempotencyKey })
      .from(tokenTransactions)
      .where(and(inArray(tokenTransactions.kind, ["credit_spend", "promo_spend"]), inArray(tokenTransactions.referenceId, referenceKeys)));
    for (const spend of spends) {
      if (found.length >= limit) return found;
      if (!(spend.idempotencyKey ?? "").startsWith(`${ASK_DELIVERY_KEY_PREFIX}:`)) continue;
      // The ask id is the part before the bucket suffix; anything else is not a delivery spend.
      const requestId = Number((spend.referenceId ?? "").split("#")[0]);
      if (!Number.isInteger(requestId) || !waitingIds.has(requestId) || seen.has(requestId)) continue;
      seen.add(requestId);
      found.push({ transactionId: spend.id, requestId });
    }
    const last = waiting[waiting.length - 1];
    if (!last || waiting.length < MONEY_CHECK_BATCH) break;
    afterId = last.id;
  }
  return found;
}

/**
 * D-065-C/D-132: a ledger spend is stored as `${referenceId}#${n}`, one row per bucket drawn.
 * The refund path (refundLedgerSpendTx, server/db.ts) reads at most this many rows per ask, so the
 * ask-cost scan reads the same set. A spend drawn from more buckets needs this raised in both places.
 */
const ASK_COST_SPEND_REFERENCE_BOUND = 32;

/**
 * D-132 audit item 6: an ask priced at creation (askCosts, written only while ASK_LEVEL_COST is on) must have
 * spent exactly that many credits once it has spent anything. Reads each stored cost and the ask's spend rows
 * (credit_spend and promo_spend; one row per bucket drawn) and lists any ask whose spend total differs. A waiting
 * or held ask has no spend rows yet and is never a finding; an ask with no stored cost is not checked.
 */
export async function listAskCostMismatches(limit: number): Promise<AskCostMismatchRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const found: AskCostMismatchRow[] = [];
  let afterId = 0;
  for (;;) {
    const costs = await db.select({ id: askCosts.id, requestId: askCosts.referralRequestId, creditCost: askCosts.creditCost }).from(askCosts)
      .where(gt(askCosts.id, afterId)).orderBy(asc(askCosts.id)).limit(MONEY_CHECK_BATCH);
    if (costs.length === 0) break;
    const referenceKeys = costs.flatMap(row => Array.from({ length: ASK_COST_SPEND_REFERENCE_BOUND }, (_, n) => `${row.requestId}#${n + 1}`));
    const spends = await db.select({ referenceId: tokenTransactions.referenceId, tokenCount: tokenTransactions.tokenCount, kind: tokenTransactions.kind })
      .from(tokenTransactions)
      .where(and(eq(tokenTransactions.referenceType, "referral_request"), inArray(tokenTransactions.kind, ["credit_spend", "promo_spend"]), inArray(tokenTransactions.referenceId, referenceKeys)));
    const spentBy = new Map<number, number>();
    for (const spend of spends) {
      const requestId = Number(String(spend.referenceId ?? "").split("#")[0]);
      if (Number.isInteger(requestId)) spentBy.set(requestId, (spentBy.get(requestId) ?? 0) + Math.abs(Number(spend.tokenCount)));
    }
    for (const row of costs) {
      if (found.length >= limit) return found;
      const spent = spentBy.get(row.requestId);
      if (spent !== undefined && spent !== row.creditCost) found.push({ requestId: row.requestId, storedCost: row.creditCost, spent });
    }
    const last = costs[costs.length - 1];
    if (!last || costs.length < MONEY_CHECK_BATCH) break;
    afterId = last.id;
  }
  return found;
}

/**
 * One reversal row per spend is the ledger's contract (unique index
 * token_transactions_reversal_unique; MySQL allows many NULLs, not two ids). This proves it holds:
 * pages the distinct reversal targets by id and lists any target with more than one row.
 */
export async function listDoublyReversedSpends(limit: number): Promise<DoublyReversedSpendRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const found: DoublyReversedSpendRow[] = [];
  let afterId = 0;
  for (;;) {
    const groups = await db.select({ reversesTransactionId: tokenTransactions.reversesTransactionId, reversalRows: count() })
      .from(tokenTransactions)
      .where(and(isNotNull(tokenTransactions.reversesTransactionId), gt(tokenTransactions.reversesTransactionId, afterId)))
      .groupBy(tokenTransactions.reversesTransactionId)
      .orderBy(asc(tokenTransactions.reversesTransactionId)).limit(MONEY_CHECK_BATCH);
    const doubled = groups.filter(group => Number(group.reversalRows) > 1);
    if (doubled.length > 0) {
      const targets = doubled.map(group => group.reversesTransactionId).filter((id): id is number => id !== null);
      const rows = await db.select({ id: tokenTransactions.id, reversesTransactionId: tokenTransactions.reversesTransactionId })
        .from(tokenTransactions).where(inArray(tokenTransactions.reversesTransactionId, targets)).orderBy(asc(tokenTransactions.id));
      for (const group of doubled) {
        if (found.length >= limit) return found;
        if (group.reversesTransactionId === null) continue;
        found.push({ reversesTransactionId: group.reversesTransactionId, reversalRows: Number(group.reversalRows), ledgerRowIds: rows.filter(row => row.reversesTransactionId === group.reversesTransactionId).map(row => row.id) });
      }
    }
    const last = groups[groups.length - 1];
    if (!last) break;
    const next = last.reversesTransactionId;
    if (groups.length < MONEY_CHECK_BATCH || next === null || next <= afterId) break;
    afterId = next;
  }
  return found;
}

/** The events that pick an ask up or release it (D-038); a decline or pass never releases (D-147). */
const PICKUP_OR_RELEASE_ACTIONS = ["claim", "claim_lapse", "referred_lapse", "step_back"] as const;
type RefundCandidate = { id: number; kind: string; referenceId: string | null; createdAt: Date | null };
type PickupEvent = { id: number; action: string; createdAt: Date | null };
type PickupEventRow = PickupEvent & { referralRequestId: number };
type MoneyCheckDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** The ask id a refund row names: the positive integer before the first `#` (`501#refund#1`, or a bare `501`). */
function refundRequestIdOf(referenceId: string | null): number | null {
  const head = String(referenceId ?? "").split("#")[0];
  if (!/^[1-9][0-9]*$/.test(head)) return null;
  const id = Number(head);
  return Number.isSafeInteger(id) ? id : null;
}

/**
 * D-038-A: a refund whose ask had already been picked up. Once a referrer claimed the ask the
 * credit stays spent (D-034, D-076 (1)), so a withdrawal_refund or expiry_refund row whose ask's
 * greatest pickup-or-release event at or before the refund was a claim is a money leak, not a refund.
 * Read-only (MONEY-check-pickup-scan, D-1145): every refund row is read, newest id first, in keyset
 * pages of MONEY_CHECK_BATCH, with one bounded, paged event read per page, until `limit` findings or
 * the end of the ledger. A page that does not move below the last one, or any failed read, throws:
 * an incomplete scan never reads as a clean one.
 */
export async function listRefundsAfterPickup(limit: number): Promise<RefundAfterPickupRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const found: RefundAfterPickupRow[] = [];
  if (limit <= 0) return found;
  const seen = new Set<number>();
  let beforeId: number | null = null;
  for (;;) {
    const refunds: RefundCandidate[] = await db.select({ id: tokenTransactions.id, kind: tokenTransactions.kind, referenceId: tokenTransactions.referenceId, createdAt: tokenTransactions.createdAt })
      .from(tokenTransactions)
      .where(and(eq(tokenTransactions.referenceType, "referral_request"), inArray(tokenTransactions.kind, ["withdrawal_refund", "expiry_refund"]), beforeId === null ? undefined : lt(tokenTransactions.id, beforeId)))
      .orderBy(desc(tokenTransactions.id)).limit(MONEY_CHECK_BATCH);
    const page = refunds.flatMap(refund => {
      if (seen.has(refund.id)) return [];
      seen.add(refund.id);
      const requestId = refundRequestIdOf(refund.referenceId);
      return requestId === null ? [] : [{ refund, requestId }];
    });
    const events = await listPickupEventsFor(db, page.map(item => item.requestId), page.map(item => item.refund.createdAt));
    for (const { refund, requestId } of page) {
      let latest: PickupEvent | null = null;
      for (const event of events.get(requestId) ?? []) {
        if (refund.createdAt && (!event.createdAt || event.createdAt.getTime() > refund.createdAt.getTime())) continue;
        if (latest === null || event.id > latest.id) latest = event;
      }
      if (latest?.action !== "claim") continue;
      found.push({ transactionId: refund.id, requestId, kind: refund.kind, createdAt: refund.createdAt ?? null });
      if (found.length >= limit) return found;
    }
    const last = refunds[refunds.length - 1];
    if (!last || refunds.length < MONEY_CHECK_BATCH) return found;
    if (beforeId !== null && last.id >= beforeId) throw new Error(`refund_after_pickup: the refund page after #${beforeId} did not move below it (last #${last.id})`);
    beforeId = last.id;
  }
}

/**
 * The pickup-or-release events of a page's asks, by ask, read in id-ordered pages of MONEY_CHECK_BATCH.
 * No event after the page's newest refund can count, so the read stops there unless a refund has no time.
 */
async function listPickupEventsFor(db: MoneyCheckDb, requestIds: number[], refundTimes: Array<Date | null>): Promise<Map<number, PickupEvent[]>> {
  const byRequest = new Map<number, PickupEvent[]>();
  const asks = Array.from(new Set(requestIds));
  if (asks.length === 0) return byRequest;
  const cutoff = refundTimes.every((time): time is Date => time instanceof Date) ? new Date(Math.max(...refundTimes.map(time => time.getTime()))) : null;
  let afterId: number | null = null;
  for (;;) {
    const rows: PickupEventRow[] = await db.select({ id: referralTransitionEvents.id, referralRequestId: referralTransitionEvents.referralRequestId, action: referralTransitionEvents.action, createdAt: referralTransitionEvents.createdAt })
      .from(referralTransitionEvents)
      .where(and(inArray(referralTransitionEvents.referralRequestId, asks), inArray(referralTransitionEvents.action, [...PICKUP_OR_RELEASE_ACTIONS]), cutoff ? lte(referralTransitionEvents.createdAt, cutoff) : undefined, afterId === null ? undefined : gt(referralTransitionEvents.id, afterId)))
      .orderBy(asc(referralTransitionEvents.id)).limit(MONEY_CHECK_BATCH);
    for (const row of rows) {
      const list = byRequest.get(row.referralRequestId) ?? [];
      list.push({ id: Number(row.id), action: row.action, createdAt: row.createdAt ?? null });
      byRequest.set(row.referralRequestId, list);
    }
    const last = rows[rows.length - 1];
    if (!last || rows.length < MONEY_CHECK_BATCH) return byRequest;
    if (afterId !== null && last.id <= afterId) throw new Error(`refund_after_pickup: the event page after #${afterId} did not move past it (last #${last.id})`);
    afterId = last.id;
  }
}

/**
 * D-038-B: an approved ask more than a day past its Referred deadline. The `referral-timers` job should
 * have reopened it to colleagues with the credit released; if it is still approved, that release is
 * overdue and the referrer still holds the seeker's name and files. Read-only, bounded.
 */
export async function listReferredPastDeadline(nowMs: number, limit: number): Promise<ReferredDeadlineStuckRow[]> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  // D-1255: page through every approved ask by id, so a stuck ask past the first MONEY_CHECK_BATCH rows is still seen.
  const asks: Array<{ id: number; referrerId: number | null }> = [];
  let afterId = 0;
  for (;;) {
    const page = await db.select({ id: referralRequests.id, referrerId: referralRequests.referrerId }).from(referralRequests)
      .where(and(eq(referralRequests.status, "approved"), isNotNull(referralRequests.referrerId), gt(referralRequests.id, afterId)))
      .orderBy(asc(referralRequests.id)).limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    asks.push(...page);
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    afterId = last.id;
  }
  const found: ReferredDeadlineStuckRow[] = [];
  for (const ask of asks) {
    if (!ask.referrerId) continue;
    const events = await db.select({ id: referralTransitionEvents.id, action: referralTransitionEvents.action, operationKey: referralTransitionEvents.operationKey, createdAt: referralTransitionEvents.createdAt, resultingStatus: referralTransitionEvents.resultingStatus })
      .from(referralTransitionEvents)
      .where(and(eq(referralTransitionEvents.referralRequestId, ask.id), inArray(referralTransitionEvents.action, ["approve", "review", "referred_lapse", "step_back", "referred_extension"])));
    let latestAcceptance: { id: number; action: string; createdAt: Date | string; resultingStatus: string | null } | null = null;
    for (const event of events) {
      if (event.action === "referred_extension") continue;
      if (latestAcceptance === null || Number(event.id) > latestAcceptance.id) latestAcceptance = { id: Number(event.id), action: event.action, createdAt: event.createdAt, resultingStatus: event.resultingStatus ?? null };
    }
    if (latestAcceptance === null || latestAcceptance.resultingStatus !== "approved") continue;
    // D-038-reconcile B-1: only the latest acceptance's own extension moves its deadline.
    const acceptance = latestAcceptance;
    const extended = events.some(event => event.action === "referred_extension" && event.operationKey === referredExtensionOperationKey(acceptance.id));
    const acceptedAtMs = latestAcceptance.createdAt instanceof Date ? latestAcceptance.createdAt.getTime() : Date.parse(String(latestAcceptance.createdAt));
    if (!Number.isFinite(acceptedAtMs)) continue;
    const dueAt = referredDueAtMs(acceptedAtMs, extended);
    if (nowMs - dueAt > ALLOCATED_ASK_GRACE_MS) found.push({ id: ask.id, referrerId: ask.referrerId, dueAt: new Date(dueAt) });
    if (found.length >= limit) break;
  }
  return found;
}

/**
 * D-212 (REL-webhook-auth-alarm): how many Chargebee webhook deliveries were refused for their secret since
 * `since`, from the rows `recordWebhookUnauthorized` writes. Read-only; a count, never the rows.
 */
export async function countWebhookUnauthorizedSince(since: Date): Promise<number> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const [row] = await db.select({ total: count() }).from(operationalActivityLogs)
    .where(and(eq(operationalActivityLogs.action, WEBHOOK_UNAUTHORIZED_ACTION), gte(operationalActivityLogs.createdAt, since)));
  return Number(row?.total ?? 0);
}

const PACK_PAID_ACTIONS = [PAID_EVIDENCE_ACTION, "billing.payment_amount_mismatch"];
/** MONEY-check-test-stamped: reconciliation reasons that mean money may have been captured
 *  and withheld from credit. A row carrying one of these is never quiet, whatever its site stamp says. */
const PACK_HELD_REASONS: readonly string[] = ["checkout_amount_mismatch", "provider_page_mismatch", "provider_page_incomplete", "reconciliation_rejected", "refund_not_full_before_credit", "refund_of_uncredited_payment"];
const packPaidEvidenceSchema = z.object({
  paidAmount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  paidCurrency: z.string().regex(/^[a-zA-Z]{3}$/).transform(value => value.toUpperCase()),
  invoiceId: z.string().min(1).max(255).nullish(),
});

function parsePackPaidEvidence(metadata: string | null) {
  try { return packPaidEvidenceSchema.safeParse(JSON.parse(metadata ?? "")); }
  catch { return packPaidEvidenceSchema.safeParse(null); }
}

/**
 * H1: billingInvoices has no writer. Read the pack rows and evidence the actual
 * fulfillment/recovery paths persist, plus the banded plan and extra-referral
 * checkout intents, which carry the billing site their checkout charged. A
 * credited pack's amount was checked; a held/mismatched pack needs its own
 * paid-evidence amount instead; extra referrals use their intent's paid total;
 * plans match the provider transaction's subscription id against the intent's
 * expected price. Pack rows have no site stamp; banded rows on another site are
 * findings. Each read has an overflow sentinel: never compare a partial set.
 */
async function listReceiptsPaidSince(since: Date, providerPayments: readonly ProviderPaymentForRecon[], site?: "test" | "live"): Promise<ProviderReceiptRead> {
  const db = await getDb(); if (!db) throw new JobRunStoreUnavailableError();
  const configuredSite = site ?? currentChargebeeSite().environment;
  const invoiceIds = Array.from(new Set(providerPayments.filter(row => row.status === "success").flatMap(row => row.applications.map(link => link.invoiceId))));
  const subscriptionIds = Array.from(new Set(providerPayments.filter(row => row.status === "success" && row.subscriptionId).map(row => row.subscriptionId!)));
  const assertComplete = (size: number, what = "pack receipt/evidence") => {
    if (size > RECEIPT_RECON_BATCH) throw new Error(`provider_recon_truncated: ${what} read exceeds ${RECEIPT_RECON_BATCH} rows; the comparison is incomplete`);
  };
  assertComplete(invoiceIds.length);
  const recentEvidence = await db.select({ resourceId: operationalActivityLogs.resourceId }).from(operationalActivityLogs)
    .where(and(inArray(operationalActivityLogs.action, PACK_PAID_ACTIONS), eq(operationalActivityLogs.resourceType, "payment_fulfillment"), gte(operationalActivityLogs.createdAt, since)))
    .orderBy(asc(operationalActivityLogs.id)).limit(RECEIPT_RECON_BATCH + 1);
  assertComplete(recentEvidence.length);
  const recentPaymentIds = recentEvidence.flatMap(row => row.resourceId && /^[1-9]\d*$/.test(row.resourceId) && Number.isSafeInteger(Number(row.resourceId)) ? [Number(row.resourceId)] : []);
  // MONEY-check-billing-site-stamp (D-1307): count every Chargebee pack row by its billing-site stamp, so the
  // coverage line reports stamped test/live rows and the unknown (unstamped) count honestly.
  const stampRows = await db.select({ billingSite: paymentFulfillments.billingSite, total: count() })
    .from(paymentFulfillments).where(eq(paymentFulfillments.provider, "chargebee")).groupBy(paymentFulfillments.billingSite);
  const packSiteStamps = { test: 0, live: 0, unknown: 0 };
  for (const row of stampRows) {
    const total = Number(row.total ?? 0);
    if (row.billingSite === "test") packSiteStamps.test += total;
    else if (row.billingSite === "live") packSiteStamps.live += total;
    else packSiteStamps.unknown += total;
  }
  const payments = await db.select({ id: paymentFulfillments.id, providerInvoiceId: paymentFulfillments.providerInvoiceId, checkoutIntentId: paymentFulfillments.checkoutIntentId, amount: paymentFulfillments.amount, currency: paymentFulfillments.currency, billingSite: paymentFulfillments.billingSite, status: paymentFulfillments.status, creditedAt: paymentFulfillments.creditedAt, reconciliationReason: paymentFulfillments.reconciliationReason })
    .from(paymentFulfillments).where(and(eq(paymentFulfillments.provider, "chargebee"), or(
      gte(paymentFulfillments.creditedAt, since),
      ...(invoiceIds.length ? [inArray(paymentFulfillments.providerInvoiceId, invoiceIds)] : []),
      ...(recentPaymentIds.length ? [inArray(paymentFulfillments.id, recentPaymentIds)] : []),
      // MONEY-check-test-stamped: a TEST-stamped row is only quiet when this check can prove it
      // never moved money, and it cannot prove that about a row it never reads. So the rows the owner is complaining
      // about - test-stamped, created in this window, never credited - have to be read to be classified. They are
      // site mismatches, never receipts: the branch below continues before any receipt is built.
      ...(configuredSite === "live" ? [and(eq(paymentFulfillments.billingSite, "test"), gte(paymentFulfillments.createdAt, since))] : []),
    ))).orderBy(asc(paymentFulfillments.id)).limit(RECEIPT_RECON_BATCH + 1);
  assertComplete(payments.length);
  // Include older evidence for a pack credited by an administrator only recently.
  const evidence = payments.length ? await db.select({ id: operationalActivityLogs.id, resourceId: operationalActivityLogs.resourceId, metadata: operationalActivityLogs.metadata, createdAt: operationalActivityLogs.createdAt })
    .from(operationalActivityLogs).where(and(inArray(operationalActivityLogs.action, PACK_PAID_ACTIONS), eq(operationalActivityLogs.resourceType, "payment_fulfillment"), inArray(operationalActivityLogs.resourceId, payments.map(row => String(row.id)))))
    .orderBy(asc(operationalActivityLogs.id)).limit(RECEIPT_RECON_BATCH + 1) : [];
  assertComplete(evidence.length);
  const evidenceByPayment = new Map<string, typeof evidence[number]>();
  for (const row of evidence) {
    if (row.resourceId === null) continue;
    const previous = evidenceByPayment.get(row.resourceId);
    if (!previous || row.id > previous.id) evidenceByPayment.set(row.resourceId, row);
  }
  const receipts = new Map<string, ProviderReceiptRow>();
  const packInvoiceIds = new Set<string>();
  const unusableInvoiceIds = new Set<string>();
  const siteMismatches: NonNullable<ProviderReceiptRead["siteMismatches"]> = [];
  let unverifiablePacks = 0;
  for (const payment of payments) {
    // MONEY-check-billing-site-stamp (D-1307): a pack row stamped with the other site is never compared
    // across sites or counted as a receipt here; it is a site-mismatch finding. An unstamped row is
    // compared as today and reported as unknown in the coverage line.
    if (payment.billingSite && payment.billingSite !== configuredSite) {
      // MONEY-check-test-stamped: a test-stamped row is quiet only when this check can prove nothing moved. A credit,
      // our own paid evidence, a provider invoice this check sees paid, or a held reconciliation reason each keep it a
      // finding; an abandoned demo checkout carries none of them and becomes a coverage line.
      // MONEY-check-test-stamped: a credited row moved money; so did a row whose invoice this check sees paid on the
      // provider account, one with our own paid-evidence record, and one held with a reason that means money may have
      // been captured. Anything else is provably uncharged and is a coverage line, not a finding.
      const paidOnProvider = payment.providerInvoiceId !== null && invoiceIds.includes(payment.providerInvoiceId);
      const paid = payment.creditedAt !== null || evidenceByPayment.has(String(payment.id)) || paidOnProvider || PACK_HELD_REASONS.includes(payment.reconciliationReason ?? "");
      siteMismatches.push({ id: payment.id, kind: "pack", site: payment.billingSite, checkoutIntentId: payment.checkoutIntentId ?? "", paid });
      continue;
    }
    if (payment.providerInvoiceId) packInvoiceIds.add(payment.providerInvoiceId);
    const record = evidenceByPayment.get(String(payment.id));
    const paid = record ? parsePackPaidEvidence(record.metadata) : packPaidEvidenceSchema.safeParse({ paidAmount: payment.amount, paidCurrency: payment.currency });
    const invoiceId = (paid.success ? paid.data.invoiceId : null) ?? payment.providerInvoiceId;
    const paidAt = record?.createdAt ?? payment.creditedAt;
    // Pending/rejected rows alone are checkout intents, not paid receipts. A known
    // provider invoice without paid evidence still reaches the missing-receipt check.
    if (!record && payment.creditedAt === null) { unverifiablePacks += 1; continue; }
    const heldWithoutEvidence = !record && PACK_HELD_REASONS.includes(payment.reconciliationReason ?? "");
    if (!paid.success || !invoiceId || paidAt === null || heldWithoutEvidence || (payment.providerInvoiceId && paid.data.invoiceId && payment.providerInvoiceId !== paid.data.invoiceId)) {
      unverifiablePacks += 1;
      if (invoiceId) unusableInvoiceIds.add(invoiceId);
      if (payment.providerInvoiceId) unusableInvoiceIds.add(payment.providerInvoiceId);
      continue;
    }
    packInvoiceIds.add(invoiceId);
    if (paidAt < since) continue;
    const receipt: ProviderReceiptRow = { providerInvoiceId: invoiceId, amount: paid.data.paidAmount, currency: paid.data.paidCurrency, status: payment.status === "refunded" ? "refunded" : "paid", paidAt };
    const previous = receipts.get(invoiceId);
    if (previous && (previous.amount !== receipt.amount || previous.currency !== receipt.currency)) throw new Error("provider_recon_ambiguous: pack records disagree about a paid invoice; the comparison is incomplete");
    if (!previous || (previous.paidAt && paidAt < previous.paidAt)) receipts.set(invoiceId, receipt);
  }

  // H1: banded plan and extra-referral checkout intents carry the billing site
  // their checkout charged. Rows stamped with another site are a finding, never
  // silently compared across sites; rows on the configured site are receipts.
  const bandedReferralConditions = [eq(bandedCheckoutIntents.kind, "referral"), eq(bandedCheckoutIntents.status, "fulfilled")];
  const referralWindow = [gte(bandedCheckoutIntents.fulfilledAt, since)];
  if (invoiceIds.length) referralWindow.push(inArray(bandedCheckoutIntents.invoiceId, invoiceIds));
  bandedReferralConditions.push(or(...referralWindow)!);
  const bandedReferrals = await db.select().from(bandedCheckoutIntents).where(and(...bandedReferralConditions)).orderBy(asc(bandedCheckoutIntents.id)).limit(RECEIPT_RECON_BATCH + 1);
  assertComplete(bandedReferrals.length, "banded extra-referral receipt");
  const bandedPlanConditions = [eq(bandedCheckoutIntents.kind, "plan"), eq(bandedCheckoutIntents.status, "fulfilled")];
  const planWindow = [gte(bandedCheckoutIntents.fulfilledAt, since)];
  if (subscriptionIds.length) planWindow.push(inArray(bandedCheckoutIntents.subscriptionId, subscriptionIds));
  bandedPlanConditions.push(or(...planWindow)!);
  const bandedPlans = await db.select().from(bandedCheckoutIntents).where(and(...bandedPlanConditions)).orderBy(asc(bandedCheckoutIntents.id)).limit(RECEIPT_RECON_BATCH + 1);
  assertComplete(bandedPlans.length, "banded plan receipt");

  const bandedInvoiceIds = new Set<string>();
  const bandedPlanWithoutPayment: NonNullable<ProviderReceiptRead["bandedPlanWithoutPayment"]> = [];
  let bandedPlanRows = 0;
  let bandedReferralRows = 0;
  let unverifiableBanded = 0;
  const addBandedReceipt = (receipt: ProviderReceiptRow) => {
    const previous = receipts.get(receipt.providerInvoiceId);
    if (previous && (previous.amount !== receipt.amount || previous.currency !== receipt.currency)) throw new Error("provider_recon_ambiguous: pack and banded records disagree about a paid invoice; the comparison is incomplete");
    if (!previous || (previous.paidAt && receipt.paidAt && receipt.paidAt < previous.paidAt)) receipts.set(receipt.providerInvoiceId, receipt);
  };
  for (const row of bandedReferrals) {
    bandedReferralRows += 1;
    if (row.site !== configuredSite) { siteMismatches.push({ id: row.id, kind: row.kind, site: row.site, checkoutIntentId: row.checkoutIntentId }); continue; }
    if (!row.invoiceId || !row.fulfilledAt) {
      unverifiableBanded += 1;
      if (row.invoiceId) unusableInvoiceIds.add(row.invoiceId);
      continue;
    }
    bandedInvoiceIds.add(row.invoiceId);
    addBandedReceipt({ providerInvoiceId: row.invoiceId, amount: row.expectedTotal, currency: row.currency, status: "paid", paidAt: row.fulfilledAt });
  }
  for (const row of bandedPlans) {
    bandedPlanRows += 1;
    if (row.site !== configuredSite) { siteMismatches.push({ id: row.id, kind: row.kind, site: row.site, checkoutIntentId: row.checkoutIntentId }); continue; }
    if (!row.subscriptionId || !row.fulfilledAt) { unverifiableBanded += 1; continue; }
    // A plan invoice has no invoice receipt row: the provider transaction names
    // its subscription, and the checkout intent names the expected plan price.
    const matched = providerPayments.filter(payment => payment.status === "success" && payment.subscriptionId === row.subscriptionId);
    if (matched.length === 0) {
      bandedPlanWithoutPayment.push({ checkoutIntentId: row.checkoutIntentId, subscriptionId: row.subscriptionId, amount: row.expectedTotal, currency: row.currency, fulfilledAt: row.fulfilledAt });
      continue;
    }
    for (const payment of matched) for (const link of payment.applications) {
      bandedInvoiceIds.add(link.invoiceId);
      addBandedReceipt({ providerInvoiceId: link.invoiceId, amount: row.expectedTotal, currency: row.currency, status: "paid", paidAt: payment.date });
    }
  }
  assertComplete(receipts.size, "combined receipt");

  const [employers, gifts, subscriptions] = await Promise.all([
    db.select({ total: count() }).from(employerPaymentFulfillments).where(gte(employerPaymentFulfillments.creditedAt, since)),
    db.select({ total: count() }).from(giftSubscriptionFulfillments).where(or(gte(giftSubscriptionFulfillments.updatedAt, since), gte(giftSubscriptionFulfillments.creditedAt, since))),
    db.select({ total: count() }).from(subscriptionEvents).where(and(eq(subscriptionEvents.provider, "chargebee_paid"), eq(subscriptionEvents.eventType, "paid_evidence"), gte(subscriptionEvents.createdAt, since))),
  ]);
  return { receipts: Array.from(receipts.values()).filter(row => !unusableInvoiceIds.has(row.providerInvoiceId)), packInvoiceIds: Array.from(packInvoiceIds), bandedInvoiceIds: Array.from(bandedInvoiceIds), unusableInvoiceIds: Array.from(unusableInvoiceIds), siteMismatches, packSiteStamps, bandedPlanWithoutPayment, bandedPlanRows, bandedReferralRows, unverifiableBanded, unverifiablePacks, employerRows: Number(employers[0]?.total ?? 0), giftRows: Number(gifts[0]?.total ?? 0), subscriptionPaidEvents: Number(subscriptions[0]?.total ?? 0) };
}

/** Unknown product kinds cannot be inferred from transaction invoice ids. Count
 * and skip them; never turn unsupported coverage into a missing-payment alarm. */
function scopedProviderPayments(payments: ProviderPaymentForRecon[], read: ProviderReceiptRead, nowMs: number) {
  const known = new Set([...read.packInvoiceIds, ...(read.bandedInvoiceIds ?? [])]);
  const unusable = new Set(read.unusableInvoiceIds);
  const unknownInvoices = new Set<string>();
  const unusableInvoices = new Set<string>();
  let skippedPayments = 0;
  const included = payments.flatMap(payment => {
    if (payment.status !== "success" || payment.date.getTime() < nowMs - PROVIDER_RECON_LOOKBACK_MS || payment.date.getTime() > nowMs - PROVIDER_RECON_EDGE_MS) return [];
    const applications = payment.applications.filter(link => {
      if (known.has(link.invoiceId) && !unusable.has(link.invoiceId)) return true;
      if (unusable.has(link.invoiceId)) unusableInvoices.add(link.invoiceId);
      else unknownInvoices.add(link.invoiceId);
      return false;
    });
    if (applications.length !== payment.applications.length) skippedPayments += 1;
    return payment.applications.length === 0 || applications.length > 0 ? [{ ...payment, applications }] : [];
  });
  return { payments: included, skippedPayments, skippedInvoices: unknownInvoices.size + unusableInvoices.size, unknownInvoices: unknownInvoices.size, unusableInvoices: unusableInvoices.size };
}

/**
 * D-100.provider-recon: the comparison itself, pure and provider-agnostic so it is tested
 * without a live Chargebee. Each direction is a separate finding: a provider payment we
 * never recorded, a receipt with no provider payment behind it, and an amount or currency
 * that differs. Statuses that moved no money are ignored both ways.
 */
export function compareProviderPayments(input: { providerPayments: ProviderPaymentForRecon[]; receipts: ProviderReceiptRow[]; limit: number; nowMs: number }): string[] {
  const findings: string[] = [];
  const windowEnd = input.nowMs - PROVIDER_RECON_EDGE_MS;
  const windowStart = input.nowMs - PROVIDER_RECON_LOOKBACK_MS;
  const reverseReceiptStart = input.nowMs - RECEIPT_REVERSE_LOOKBACK_MS;
  const reverseReceiptEnd = input.nowMs - RECEIPT_REVERSE_EDGE_MS;
  const receiptByInvoice = new Map<string, ProviderReceiptRow>();
  const recordedReceipts = input.receipts.filter(receipt => MONEY_RECORDED_RECEIPT_STATUSES.has(receipt.status));
  for (const receipt of recordedReceipts) if (!receiptByInvoice.has(receipt.providerInvoiceId)) receiptByInvoice.set(receipt.providerInvoiceId, receipt);
  // F2: one transaction can pay several invoices and one invoice can be paid by
  // several transactions, so the provider side is summed per invoice before it is
  // compared with the single receipt we recorded for that invoice.
  const appliedByInvoice = new Map<string, { amount: number; currency: string; paymentIds: string[] }>();
  for (const payment of input.providerPayments) {
    if (!MONEY_MOVED_PAYMENT_STATUSES.has(payment.status)) continue;
    const occurredAt = payment.date.getTime();
    if (occurredAt < windowStart || occurredAt > windowEnd) continue;
    if (payment.applications.length === 0) {
      if (findings.length >= input.limit) continue;
      findings.push(`provider_payment_unlinked: Chargebee payment ${payment.id} (${payment.amount} ${payment.currency}) has no invoice id, so it cannot be matched`);
      continue;
    }
    for (const link of payment.applications) {
      const entry = appliedByInvoice.get(link.invoiceId) ?? { amount: 0, currency: payment.currency, paymentIds: [] };
      entry.amount += link.amount;
      if (!entry.paymentIds.includes(payment.id)) entry.paymentIds.push(payment.id);
      appliedByInvoice.set(link.invoiceId, entry);
    }
  }
  for (const [invoiceId, applied] of Array.from(appliedByInvoice)) {
    if (findings.length >= input.limit) break;
    const receipt = receiptByInvoice.get(invoiceId);
    if (!receipt) {
      const [first] = applied.paymentIds;
      findings.push(`provider_payment_unrecorded: Chargebee payment ${first} (${applied.amount} ${applied.currency}, invoice ${invoiceId}) has no receipt recorded by us`);
      continue;
    }
    if (receipt.amount !== applied.amount || receipt.currency !== applied.currency) {
      const named = applied.paymentIds.length === 1 ? `Chargebee payment ${applied.paymentIds[0]} says` : `Chargebee payments ${applied.paymentIds.join(", ")} say`;
      findings.push(`provider_amount_mismatch: invoice ${invoiceId} is recorded as ${receipt.amount} ${receipt.currency}, ${named} ${applied.amount} ${applied.currency}`);
    }
  }
  for (const receipt of recordedReceipts) {
    if (findings.length >= input.limit) break;
    if (appliedByInvoice.has(receipt.providerInvoiceId)) continue;
    // G2: only receipts whose own stamp falls within [now-47h, now-2h] are compared
    // in the reverse direction; edge margins prevent false alarms when a payment
    // occurred just outside the provider window or in flight.
    if (receipt.paidAt !== null && (receipt.paidAt.getTime() < reverseReceiptStart || receipt.paidAt.getTime() > reverseReceiptEnd)) continue;
    findings.push(`receipt_without_provider_payment: invoice ${receipt.providerInvoiceId} (${receipt.amount} ${receipt.currency}) is recorded as paid, but Chargebee lists no successful payment for it in the window`);
  }
  if (input.receipts.length >= RECEIPT_RECON_BATCH) findings.unshift(`provider_recon_truncated: the receipt read stopped at ${RECEIPT_RECON_BATCH} rows, so some receipts in the window were not compared`);
  return findings.slice(0, input.limit);
}

async function sendMoneyCheckEmail(input: { subject: string; text: string }): Promise<boolean> {
  try {
    const delivery = await sendTransactionalEmail({ to: MONEY_CHECK_RECIPIENT, subject: input.subject, text: input.text });
    // Copies (D-400 adds the administrator seat SKIPWAIT_ADMIN_EMAIL names, and the copy follows a handover);
    // best effort, the primary decides success.
    for (const copy of ["ayodhya@mail.instinct.com", ...administratorCopyRecipients()]) {
      try { await sendTransactionalEmail({ to: copy, subject: input.subject, text: input.text }); } catch { /* copy is best effort */ }
    }
    if (!delivery.sent) throw new Error(delivery.reason === "not_configured" ? "Money check email delivery is not configured" : "Money check email delivery failed");
    return true;
  } catch (error) {
    console.warn("[DailyMoneyCheck] Unable to send the owner email", error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * BANDED-grants (D-367): verify per-level balances against ledger lots,
 * duplicate grants, paid unfulfilled intents, and founding counter integrity.
 */
export async function listBandedMoneyCheckFindings(nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const findings: string[] = [];

  // 1. Invalid founding counts and cap checks
  const counters = await db.select().from(bandedFoundingCounters);
  for (const counter of counters) {
    const entry = PLAN_FAMILY.find(p => p.id === counter.planId);
    if (!entry) continue;
    if (counter.issuedCount + counter.reservedCount > entry.foundingCap) {
      findings.push(`banded_founding_cap_exceeded: ${counter.site}/${counter.planId} has ${counter.issuedCount} issued + ${counter.reservedCount} reserved exceeding cap ${entry.foundingCap}`);
    }
    const issuedMemberships = await db
      .select({ id: bandedFoundingMemberships.id })
      .from(bandedFoundingMemberships)
      .where(and(
        eq(bandedFoundingMemberships.site, counter.site),
        eq(bandedFoundingMemberships.planId, counter.planId),
        eq(bandedFoundingMemberships.status, "issued")
      ));
    if (issuedMemberships.length !== counter.issuedCount) {
      findings.push(`banded_founding_issued_count_mismatch: ${counter.site}/${counter.planId} counter has ${counter.issuedCount} issued but memberships table has ${issuedMemberships.length}`);
    }
  }

  // 2. Paid unfulfilled banded intents (e.g. pending for > 24 hours with invoiceId or subscriptionId)
  // MONEY-check-banded-group-review-scans: page every matching intent by id and keep the newest
  // `limit` findings, so a paid intent written after 50 older ones is still reported.
  const staleBandedCutoff = new Date(nowMs - DAY_MS);
  const unfulfilledIntents: Array<{ id: number; checkoutIntentId: string; site: string; status: string; invoiceId: string | null }> = [];
  let afterIntentId = 0;
  for (;;) {
    const page = await db
      .select({ id: bandedCheckoutIntents.id, checkoutIntentId: bandedCheckoutIntents.checkoutIntentId, site: bandedCheckoutIntents.site, status: bandedCheckoutIntents.status, invoiceId: bandedCheckoutIntents.invoiceId })
      .from(bandedCheckoutIntents)
      .where(and(
        inArray(bandedCheckoutIntents.status, ["creating", "pending"]),
        isNotNull(bandedCheckoutIntents.invoiceId),
        lt(bandedCheckoutIntents.createdAt, staleBandedCutoff),
        gt(bandedCheckoutIntents.id, afterIntentId)
      ))
      .orderBy(asc(bandedCheckoutIntents.id))
      .limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    for (const intent of page) {
      unfulfilledIntents.push(intent);
      if (unfulfilledIntents.length > limit) unfulfilledIntents.shift();
    }
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterIntentId) throw new Error(`banded_unfulfilled_intents: the intent page after #${afterIntentId} did not move past it (last #${last.id})`);
    afterIntentId = last.id;
  }
  for (const intent of unfulfilledIntents) {
    findings.push(`banded_paid_unfulfilled_intent: intent #${intent.id} (${intent.site}/${intent.checkoutIntentId}, invoice ${intent.invoiceId}) is ${intent.status} despite invoice bound over a day ago`);
  }

  // 3. Duplicate invoice/term grants — page through every row by id (D-1255): a duplicate may sit past the first page.
  const purchaseCounts = new Map<string, number>();
  let afterPurchaseId = 0;
  for (;;) {
    const page = await db
      .select({
        id: tokenTransactions.id,
        referenceId: tokenTransactions.referenceId,
      })
      .from(tokenTransactions)
      .where(and(
        eq(tokenTransactions.referenceType, "chargebee_invoice"),
        eq(tokenTransactions.kind, "purchase"),
        gt(tokenTransactions.id, afterPurchaseId)
      ))
      .orderBy(asc(tokenTransactions.id))
      .limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    for (const p of page) {
      if (p.referenceId) {
        purchaseCounts.set(p.referenceId, (purchaseCounts.get(p.referenceId) ?? 0) + 1);
      }
    }
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    afterPurchaseId = last.id;
  }
  for (const [refId, cnt] of Array.from(purchaseCounts.entries())) {
    if (cnt > 1) {
      findings.push(`banded_duplicate_grant: invoice ${refId} has ${cnt} purchase ledger rows`);
    }
  }

  const termCounts = new Map<string, number>();
  let afterTermId = 0;
  for (;;) {
    const page = await db
      .select({
        id: tokenTransactions.id,
        idempotencyKey: tokenTransactions.idempotencyKey,
      })
      .from(tokenTransactions)
      .where(and(
        eq(tokenTransactions.referenceType, "subscription_term"),
        eq(tokenTransactions.kind, "plan_grant"),
        gt(tokenTransactions.id, afterTermId)
      ))
      .orderBy(asc(tokenTransactions.id))
      .limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    for (const t of page) {
      if (t.idempotencyKey) {
        termCounts.set(t.idempotencyKey, (termCounts.get(t.idempotencyKey) ?? 0) + 1);
      }
    }
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    afterTermId = last.id;
  }
  for (const [key, cnt] of Array.from(termCounts.entries())) {
    if (cnt > 1) {
      findings.push(`banded_duplicate_grant: subscription term ${key} has ${cnt} plan_grant ledger rows`);
    }
  }

  // 4. Per-level balance reconciliation against ledger lots — every page by id (D-1255).
  // MONEY-check-banded-snapshot: the balance pages and each balance's ledger rows are read on one
  // committed state, the same repeatable-read read-only snapshot the employer and supply slices use.
  // The purchase writer updates the balance row and its ledger row in one transaction
  // (server/bandedGrants.ts:294-316), so a purchase committing between these reads would otherwise
  // report drift that is not there. The transaction reads only; the comparison and its findings stay
  // below, so a transaction failure reaches the existing failure path instead of a clean empty read.
  const reconciliations = await db.transaction(async tx => {
    const balances: Array<typeof bandedReferralBalances.$inferSelect> = [];
    let afterBalanceId = 0;
    for (;;) {
      const page = await tx.select().from(bandedReferralBalances)
        .where(gt(bandedReferralBalances.id, afterBalanceId))
        .orderBy(asc(bandedReferralBalances.id)).limit(MONEY_CHECK_BATCH);
      if (page.length === 0) break;
      balances.push(...page);
      const last = page[page.length - 1];
      if (!last || page.length < MONEY_CHECK_BATCH) break;
      afterBalanceId = last.id;
    }

    const rows: Array<{
      userId: number;
      level: string;
      purchasedRemaining: number;
      expectedPurchased: number;
      includedRemaining: number;
      expectedIncluded: number;
    }> = [];
    for (const balance of balances) {
      const purchases = await tx
        .select({ id: tokenTransactions.id, tokenCount: tokenTransactions.tokenCount })
        .from(tokenTransactions)
        .where(and(
          eq(tokenTransactions.userId, balance.userId),
          eq(tokenTransactions.role, "job_seeker"),
          eq(tokenTransactions.kind, "purchase"),
          eq(tokenTransactions.source, `banded:purchased:${balance.level}`)
        ));
      const totalGranted = purchases.reduce((sum, p) => sum + p.tokenCount, 0);

      const purchaseIds = purchases.map(p => p.id);
      let totalSpent = 0;
      let totalRefunded = 0;
      if (purchaseIds.length > 0) {
        // MONEY-check-supply-reward: a supply-reward spend's creditGrantId is a supplyRewardGrants id that
        // can equal a purchase row's id; it never draws from a purchased lot.
        const debits = (await tx
          .select({ id: tokenTransactions.id, tokenCount: tokenTransactions.tokenCount, source: tokenTransactions.source })
          .from(tokenTransactions)
          .where(and(
            eq(tokenTransactions.userId, balance.userId),
            eq(tokenTransactions.role, "job_seeker"),
            eq(tokenTransactions.kind, "credit_spend"),
            inArray(tokenTransactions.creditGrantId, purchaseIds)
          ))).filter(row => !isSupplyRewardSource(row.source));
        const debitIds = debits.map(d => d.id);
        let reversedDebits = 0;
        if (debitIds.length > 0) {
          const reversals = await tx
            .select({ count: count() })
            .from(tokenTransactions)
            .where(and(
              eq(tokenTransactions.userId, balance.userId),
              inArray(tokenTransactions.reversesTransactionId, debitIds)
            ));
          reversedDebits = reversals[0]?.count ?? 0;
        }
        totalSpent = debits.length - reversedDebits;

        // D-1326: a seeker withdrawal or ask expiry return writes a reversal row (reversesTransactionId set,
        // kind withdrawal_refund / expiry_refund) that reversedDebits already nets above; counting it again
        // here subtracts the credit twice. Only genuine revocations (provider refunds, group-plan withdrawals:
        // no reversal link) take units out of the purchased balance.
        const refunds = (await tx
          .select({ tokenCount: tokenTransactions.tokenCount, source: tokenTransactions.source })
          .from(tokenTransactions)
          .where(and(
            eq(tokenTransactions.userId, balance.userId),
            eq(tokenTransactions.kind, "withdrawal_refund"),
            isNull(tokenTransactions.reversesTransactionId),
            inArray(tokenTransactions.creditGrantId, purchaseIds)
          ))).filter(row => !isSupplyRewardSource(row.source));
        totalRefunded = refunds.reduce((sum, r) => sum + Math.abs(r.tokenCount), 0);
      }

      const expectedPurchased = Math.max(0, totalGranted - totalSpent - totalRefunded);

      // D-1385: the plan's included monthly referrals carry their own ledger rows under the balance's
      // cycle hash (plan_grant, credit_spend, reversals and plan_credit_expiry); compare them too.
      let expectedIncluded = 0;
      if (balance.includedCycleKey) {
        const includedRows = await tx
          .select({ tokenCount: tokenTransactions.tokenCount })
          .from(tokenTransactions)
          .where(and(
            eq(tokenTransactions.userId, balance.userId),
            eq(tokenTransactions.role, "job_seeker"),
            eq(tokenTransactions.source, `banded:included:${balance.level}`),
            eq(tokenTransactions.sourceCycleKey, cycleIdentity(balance.includedCycleKey)),
            inArray(tokenTransactions.kind, ["plan_grant", "credit_spend", "withdrawal_refund", "expiry_refund", "plan_credit_expiry"])
          ));
        expectedIncluded = includedRows.reduce((sum, row) => sum + row.tokenCount, 0);
      }

      rows.push({
        userId: balance.userId,
        level: balance.level,
        purchasedRemaining: balance.purchasedRemaining,
        expectedPurchased,
        includedRemaining: Number(balance.includedRemaining),
        expectedIncluded,
      });
    }
    return rows;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  for (const row of reconciliations) {
    if (row.purchasedRemaining !== row.expectedPurchased) {
      findings.push(`banded_purchased_balance_mismatch: user #${row.userId} level ${row.level} has balance ${row.purchasedRemaining} but ledger expects ${row.expectedPurchased}`);
    }
    if (row.includedRemaining !== row.expectedIncluded) {
      findings.push(`banded_included_balance_mismatch: user #${row.userId} level ${row.level} has included balance ${row.includedRemaining} but ledger expects ${row.expectedIncluded}`);
    }
  }

  return findings.slice(0, limit);
}

/**
 * GROUP-recovery (D-413, §6.7, D-042): read-only reconciliation of Group Plan money.
 * Order totals against payment components and allocation shares, seat counts, paid-order
 * completeness, purchased grant receipts against their ledger spends and revocation rows,
 * founding reserved counts, and durable review obligations older than a day. Never writes.
 */
export async function listGroupPlanMoneyCheckFindings(nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const findings: string[] = [];
  // D-1255: page every order by id, so orders past the old fixed cap are still reconciled.
  const orders: Array<typeof groupPlanOrders.$inferSelect> = [];
  let afterOrderId = "";
  for (;;) {
    const page = await db.select().from(groupPlanOrders)
      .where(gt(groupPlanOrders.id, afterOrderId))
      .orderBy(asc(groupPlanOrders.id)).limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    orders.push(...page);
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    afterOrderId = last.id;
  }
  for (const order of orders) {
    const allocations = await db.select().from(groupPlanAllocations)
      .where(eq(groupPlanAllocations.orderId, order.id)).orderBy(asc(groupPlanAllocations.id));
    const components = await db.select().from(groupPlanPaymentComponents)
      .where(eq(groupPlanPaymentComponents.orderId, order.id)).orderBy(asc(groupPlanPaymentComponents.id));
    if (components.length > 0) {
      const componentTotal = components.reduce((sum, component) => sum + component.amount, BigInt(0));
      if (componentTotal !== order.total) {
        findings.push(`group_plan_component_total_mismatch: order ${order.id} total is ${order.total} but its ${components.length} payment component(s) sum to ${componentTotal}`);
      }
    }
    // A draft has no allocations by construction: insertAllocations only accepts an order in state
    // "quoted" (server/groupPlanStore.ts). Comparing them flagged every abandoned draft forever - the
    // 20 Dec money check reported the QA draft order 8ac4c281 this way - so a draft is not compared
    // here. Everything from "quoted" onward still must have one allocation per recipient.
    if (order.state !== "draft" && allocations.length !== order.recipientCount) {
      findings.push(`group_plan_seat_count_mismatch: order ${order.id} has recipientCount ${order.recipientCount} but ${allocations.length} allocation row(s)`);
    }
    if (order.normalizedRecipients.length !== order.recipientCount) {
      findings.push(`group_plan_seat_count_mismatch: order ${order.id} has recipientCount ${order.recipientCount} but ${order.normalizedRecipients.length} normalized recipient(s)`);
    }
    const indexes = allocations.map(allocation => allocation.recipientIndex).sort((left, right) => left - right);
    if (indexes.some((value, index) => value !== index)) {
      findings.push(`group_plan_seat_index_mismatch: order ${order.id} allocation recipient indexes are ${indexes.join(",")}`);
    }
    if (allocations.length > 0) {
      let subtotal = BigInt(0), discount = BigInt(0), total = BigInt(0);
      for (const allocation of allocations) {
        subtotal += allocation.subtotal; discount += allocation.discount; total += allocation.total;
      }
      if (subtotal !== order.subtotal || discount !== order.discount || total !== order.total) {
        findings.push(`group_plan_allocation_share_mismatch: order ${order.id} totals (${order.subtotal}/${order.discount}/${order.total}) differ from allocation shares (${subtotal}/${discount}/${total})`);
      }
    }
    if (["paid", "activating", "complete"].includes(order.state)) {
      for (const allocation of allocations) {
        if (["awaiting_payment", "requires_review", "cancelled"].includes(allocation.state)) {
          findings.push(`group_plan_paid_order_unpaid_allocation: order ${order.id} is ${order.state} but allocation ${allocation.id} is ${allocation.state}`);
        }
      }
      for (const component of components) {
        if (["pending", "creating_checkout", "pending_payment", "cancelled"].includes(component.state)) {
          findings.push(`group_plan_paid_order_unpaid_component: order ${order.id} is ${order.state} but component ${component.id} is ${component.state}`);
        }
      }
    }
  }
  const receipts: Array<typeof groupPlanGrantReceipts.$inferSelect> = [];
  let afterReceiptId = BigInt(0);
  for (;;) {
    const page = await db.select().from(groupPlanGrantReceipts)
      .where(gt(groupPlanGrantReceipts.id, afterReceiptId))
      .orderBy(asc(groupPlanGrantReceipts.id)).limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    receipts.push(...page);
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    afterReceiptId = last.id;
  }
  for (const receipt of receipts) {
    const granted = Number(receipt.grantedUnits), revoked = Number(receipt.revokedUnits), remaining = Number(receipt.remainingUnits);
    if (revoked + remaining > granted) {
      findings.push(`group_plan_grant_receipt_mismatch: receipt #${receipt.id} has ${revoked} revoked + ${remaining} remaining above ${granted} granted`);
      continue;
    }
    if (receipt.grantKind === "purchased" && receipt.ledgerTransactionId !== null) {
      // D-1358: a spend returned by a withdrawal/expiry is netted out, so a restored unit
      // does not read as spent and a healthy spend matches the receipt's remainingUnits.
      // MONEY-check-supply-reward: supply-reward rows name a supplyRewardGrants id that can equal this ledger id.
      const ledgerRows = (await db.select({ tokenCount: tokenTransactions.tokenCount, kind: tokenTransactions.kind, reversesTransactionId: tokenTransactions.reversesTransactionId, source: tokenTransactions.source }).from(tokenTransactions)
        .where(eq(tokenTransactions.creditGrantId, receipt.ledgerTransactionId))).filter(row => !isSupplyRewardSource(row.source));
      const spent = netPurchasedSpentUnits(ledgerRows);
      const expectedRemaining = Math.max(0, granted - revoked - spent);
      if (remaining !== expectedRemaining) {
        findings.push(`group_plan_grant_receipt_mismatch: purchased receipt #${receipt.id} has ${remaining} remaining but ${granted} granted - ${revoked} revoked - ${spent} spent = ${expectedRemaining}`);
      }
    }
    if (revoked > 0) {
      const reversals = await db.select({ id: tokenTransactions.id }).from(tokenTransactions)
        .where(and(
          inArray(tokenTransactions.referenceType, ["group_plan_refund", "group_plan_cancellation"]),
          eq(tokenTransactions.referenceId, `${receipt.allocationId}:${receipt.level}`),
          inArray(tokenTransactions.kind, ["withdrawal_refund", "plan_credit_expiry"]),
        )).limit(1);
      if (reversals.length === 0) {
        findings.push(`group_plan_revocation_ledger_missing: receipt #${receipt.id} (allocation ${receipt.allocationId}, level ${receipt.level}) is revoked ${revoked} with no ledger reversal row`);
      }
    }
  }
  const counters = await db.select().from(bandedFoundingCounters);
  for (const counter of counters) {
    const reserved = await db.select({ id: bandedFoundingMemberships.id }).from(bandedFoundingMemberships)
      .where(and(eq(bandedFoundingMemberships.site, counter.site), eq(bandedFoundingMemberships.planId, counter.planId),
        eq(bandedFoundingMemberships.status, "reserved")));
    if (reserved.length !== counter.reservedCount) {
      findings.push(`group_plan_founding_reserved_count_mismatch: ${counter.site}/${counter.planId} counter has ${counter.reservedCount} reserved but memberships table has ${reserved.length}`);
    }
  }
  // MONEY-check-banded-group-review-scans: page every requires_review allocation by id and keep the
  // newest `limit` by (updatedAt, id), so a stuck allocation past 50 older rows is still reported.
  const reviewCutoff = new Date(nowMs - DAY_MS);
  const reviewAllocations: Array<{ id: string; orderId: string; updatedAt: Date }> = [];
  let afterAllocationId = "";
  for (;;) {
    const page = await db.select({
      id: groupPlanAllocations.id, orderId: groupPlanAllocations.orderId, updatedAt: groupPlanAllocations.updatedAt,
    }).from(groupPlanAllocations)
      .where(and(eq(groupPlanAllocations.state, "requires_review"), lt(groupPlanAllocations.updatedAt, reviewCutoff), gt(groupPlanAllocations.id, afterAllocationId)))
      .orderBy(asc(groupPlanAllocations.id)).limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    reviewAllocations.push(...page);
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterAllocationId) throw new Error(`group_plan_review_allocations: the allocation page after ${afterAllocationId} did not move past it (last ${last.id})`);
    afterAllocationId = last.id;
  }
  reviewAllocations.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const allocation of limit > 0 ? reviewAllocations.slice(-limit) : []) {
    findings.push(`group_plan_review_required: allocation ${allocation.id} (order ${allocation.orderId}) has been in requires_review since ${allocation.updatedAt.toISOString()}`);
  }
  // MONEY-check-banded-group-review-scans: page every review-state activation email by id and keep the
  // newest `limit` by (updatedAt, id), so a held email past 50 older rows is still reported.
  const reviewEmails: Array<{ id: bigint; allocationId: string; failureCode: string | null; updatedAt: Date }> = [];
  let afterEmailId = BigInt(0);
  for (;;) {
    const page = await db.select({
      id: groupPlanEmailOutbox.id, allocationId: groupPlanEmailOutbox.allocationId,
      failureCode: groupPlanEmailOutbox.failureCode, updatedAt: groupPlanEmailOutbox.updatedAt,
    }).from(groupPlanEmailOutbox)
      .where(and(eq(groupPlanEmailOutbox.providerState, "review"), gt(groupPlanEmailOutbox.id, afterEmailId)))
      .orderBy(asc(groupPlanEmailOutbox.id)).limit(MONEY_CHECK_BATCH);
    if (page.length === 0) break;
    reviewEmails.push(...page);
    const last = page[page.length - 1];
    if (!last || page.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterEmailId) throw new Error(`group_plan_email_review: the outbox page after ${afterEmailId} did not move past it (last ${last.id})`);
    afterEmailId = last.id;
  }
  reviewEmails.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const email of limit > 0 ? reviewEmails.slice(-limit) : []) {
    findings.push(`group_plan_email_review: activation email outbox #${email.id} (allocation ${email.allocationId}) is in review (${email.failureCode ?? "no reason"}) since ${email.updatedAt.toISOString()}`);
  }
  return findings.slice(0, limit);
}

/**
 * MONEY-check-agent-paid-spend (D-30000000000, D-065): read-only reconciliation of the live agent
 * paid-spend slice (AGENT_PAYMENT_GRANTS_ENABLED). Only server/agentPaymentGrants.ts moves a grant's
 * lifetime paidReferralsSpent: +1 when a one-unit spend is admitted, +1 when a deferred units-0 spend
 * completes at first visibility (it becomes an executed one-unit row), -1 when a one-unit admitted send
 * fails. So the counter always equals the grant's executed spends plus its admitted one-unit spends,
 * and anything else is drift. Reports that drift, a counter above the grant's own maxReferralsPerGrant
 * while paid spending is on (turning spending off keeps the lifetime count and legally sets the cap to 0),
 * and an executed spend with no referral request behind it (a charge with nothing to show for it).
 * Revoked and expired grants are reconciled too: their historical spends still count. Each page of
 * grants and its spends is read in one repeatable-read snapshot, because an admission moves the counter
 * and inserts its spend row in one transaction and two separate reads could straddle it. Keeps the
 * newest `limit` findings. Never writes; ids, counts and reason codes only.
 */
export async function listAgentPaidSpendFindings(_nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];
  type SpendKey = { grantId: number; createdAt: Date; id: number };
  type SpendRow = SpendKey & { units: number; status: string; requestId: number | null; updatedAt: Date };
  const keyAfter = (row: SpendKey, cursor: SpendKey) => row.grantId !== cursor.grantId ? row.grantId > cursor.grantId
    : row.createdAt.getTime() !== cursor.createdAt.getTime() ? row.createdAt.getTime() > cursor.createdAt.getTime() : row.id > cursor.id;
  let afterGrantId = 0;
  for (;;) {
    const { grants, spends } = await db.transaction(async tx => {
      const grants = await tx.select({
        id: seekerAgentGrants.id, paidReferralsSpent: seekerAgentGrants.paidReferralsSpent,
        maxReferralsPerGrant: seekerAgentGrants.maxReferralsPerGrant,
        allowPaidBalanceSpend: seekerAgentGrants.allowPaidBalanceSpend, updatedAt: seekerAgentGrants.updatedAt,
      }).from(seekerAgentGrants).where(gt(seekerAgentGrants.id, afterGrantId))
        .orderBy(asc(seekerAgentGrants.id)).limit(MONEY_CHECK_BATCH);
      const spends: SpendRow[] = [];
      const grantIds = grants.map(grant => grant.id);
      let cursor: SpendKey | null = null;
      while (grantIds.length > 0) {
        const after: SpendKey | null = cursor;
        const page: SpendRow[] = await tx.select({
          id: agentReferralSpends.id, grantId: agentReferralSpends.grantId, units: agentReferralSpends.units,
          status: agentReferralSpends.status, requestId: agentReferralSpends.requestId,
          createdAt: agentReferralSpends.createdAt, updatedAt: agentReferralSpends.updatedAt,
        }).from(agentReferralSpends)
          .where(and(inArray(agentReferralSpends.grantId, grantIds), after ? or(
            gt(agentReferralSpends.grantId, after.grantId),
            and(eq(agentReferralSpends.grantId, after.grantId), gt(agentReferralSpends.createdAt, after.createdAt)),
            and(eq(agentReferralSpends.grantId, after.grantId), eq(agentReferralSpends.createdAt, after.createdAt), gt(agentReferralSpends.id, after.id)),
          ) : undefined))
          .orderBy(asc(agentReferralSpends.grantId), asc(agentReferralSpends.createdAt), asc(agentReferralSpends.id))
          .limit(MONEY_CHECK_BATCH);
        if (page.length === 0) break;
        spends.push(...page);
        const last = page[page.length - 1];
        if (!last || page.length < MONEY_CHECK_BATCH) break;
        if (after && !keyAfter(last, after)) throw new Error(`agent_paid_spends: the spend page after #${after.id} (grant #${after.grantId}) did not move past it (last #${last.id})`);
        cursor = { grantId: last.grantId, createdAt: last.createdAt, id: last.id };
      }
      return { grants, spends };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    if (grants.length === 0) break;
    const counted = new Map<number, number>();
    for (const spend of spends) {
      if (spend.status === "executed" || (spend.status === "admitted" && spend.units === 1)) counted.set(spend.grantId, (counted.get(spend.grantId) ?? 0) + 1);
    }
    for (const grant of grants) {
      const at = grant.updatedAt.getTime();
      const rows = counted.get(grant.id) ?? 0;
      if (grant.paidReferralsSpent !== rows) {
        items.push({ at, text: `agent_spend_counter_mismatch: grant #${grant.id} has paidReferralsSpent ${grant.paidReferralsSpent} but its spend rows count ${rows} (executed, plus admitted with 1 unit)` });
      }
      if (grant.allowPaidBalanceSpend && grant.paidReferralsSpent > grant.maxReferralsPerGrant) {
        items.push({ at, text: `agent_grant_over_cap: grant #${grant.id} has paidReferralsSpent ${grant.paidReferralsSpent} above its maxReferralsPerGrant ${grant.maxReferralsPerGrant}` });
      }
    }
    const executed = spends.filter(spend => spend.status === "executed");
    const requestIds = Array.from(new Set(executed.flatMap(spend => spend.requestId === null ? [] : [spend.requestId])));
    const existing = new Set<number>();
    for (let start = 0; start < requestIds.length; start += MONEY_CHECK_BATCH) {
      const rows = await db.select({ id: referralRequests.id }).from(referralRequests)
        .where(inArray(referralRequests.id, requestIds.slice(start, start + MONEY_CHECK_BATCH)));
      for (const row of rows) existing.add(row.id);
    }
    for (const spend of executed) {
      const at = spend.updatedAt.getTime();
      if (spend.requestId === null) {
        items.push({ at, text: `agent_spend_executed_without_request: spend #${spend.id} (grant #${spend.grantId}) is executed with no request id` });
      } else if (!existing.has(spend.requestId)) {
        items.push({ at, text: `agent_spend_executed_without_request: spend #${spend.id} (grant #${spend.grantId}) is executed for request #${spend.requestId}, which has no referral request row` });
      }
    }
    const last = grants[grants.length - 1];
    if (!last || grants.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterGrantId) throw new Error(`agent_paid_spend_grants: the grant page after #${afterGrantId} did not move past it (last #${last.id})`);
    afterGrantId = last.id;
  }
  items.sort((a, b) => a.at - b.at);
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/**
 * MONEY-check-agent-checkout-proposals (D-065): read-only reconciliation of the live agent checkout-proposal
 * slice (AGENT_PAYMENT_GRANTS_ENABLED). A proposal is committed `creating` before the hosted page exists and is
 * then updated to `awaiting_human_checkout`; a process death between the two leaves it `creating` forever, and
 * replay answers 409 checkout_in_progress for its key. The proposal and its banded checkout intent store two
 * copies of the same quote keyed by `(site, checkoutIntentId)`, with nothing comparing them. Reports a proposal
 * still `creating` a day after its last update, an `awaiting_human_checkout` proposal with no banded intent, a
 * proposal whose quote fields disagree with its intent, and a `failed` proposal whose intent is `fulfilled` or
 * `requires_review` (a payment exists though failure was recorded). Pages every proposal by id and reads the
 * matching intents in MONEY_CHECK_BATCH batches, keeping the newest `limit` findings. Never writes; ids, counts,
 * currencies and reason codes only.
 */
export async function listAgentCheckoutProposalFindings(nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];
  const staleCutoffMs = nowMs - STALE_CHECKOUT_AGE_MS;
  const intentKey = (site: string, checkoutIntentId: string) => `${site}\u0000${checkoutIntentId}`;
  type IntentRow = {
    id: number; site: string; checkoutIntentId: string; kind: string; planId: string | null;
    billingRoute: string; currency: string; expectedTotal: number; status: string;
  };
  let afterProposalId = 0;
  for (;;) {
    const proposals = await db.select({
      id: agentCheckoutProposals.id,
      site: agentCheckoutProposals.site,
      kind: agentCheckoutProposals.kind,
      planId: agentCheckoutProposals.planId,
      billingRoute: agentCheckoutProposals.billingRoute,
      currency: agentCheckoutProposals.currency,
      expectedTotal: agentCheckoutProposals.expectedTotal,
      checkoutIntentId: agentCheckoutProposals.checkoutIntentId,
      status: agentCheckoutProposals.status,
      updatedAt: agentCheckoutProposals.updatedAt,
    }).from(agentCheckoutProposals)
      .where(gt(agentCheckoutProposals.id, afterProposalId))
      .orderBy(asc(agentCheckoutProposals.id))
      .limit(MONEY_CHECK_BATCH);
    if (proposals.length === 0) break;

    // Read the matching intents by (site, checkoutIntentId) in MONEY_CHECK_BATCH batches.
    const intents = new Map<string, IntentRow>();
    for (let start = 0; start < proposals.length; start += MONEY_CHECK_BATCH) {
      const batch = proposals.slice(start, start + MONEY_CHECK_BATCH);
      const checkoutIntentIds = Array.from(new Set(batch.map(proposal => proposal.checkoutIntentId)));
      if (checkoutIntentIds.length === 0) continue;
      const rows: IntentRow[] = await db.select({
        id: bandedCheckoutIntents.id,
        site: bandedCheckoutIntents.site,
        checkoutIntentId: bandedCheckoutIntents.checkoutIntentId,
        kind: bandedCheckoutIntents.kind,
        planId: bandedCheckoutIntents.planId,
        billingRoute: bandedCheckoutIntents.billingRoute,
        currency: bandedCheckoutIntents.currency,
        expectedTotal: bandedCheckoutIntents.expectedTotal,
        status: bandedCheckoutIntents.status,
      }).from(bandedCheckoutIntents)
        .where(inArray(bandedCheckoutIntents.checkoutIntentId, checkoutIntentIds));
      for (const row of rows) intents.set(intentKey(row.site, row.checkoutIntentId), row);
    }

    for (const proposal of proposals) {
      const at = proposal.updatedAt.getTime();
      const intent = intents.get(intentKey(proposal.site, proposal.checkoutIntentId));
      if (proposal.status === "creating" && at <= staleCutoffMs) {
        items.push({
          at,
          text: `agent_checkout_proposal_stuck_creating: proposal #${proposal.id} (${proposal.site}/${proposal.checkoutIntentId}, ${proposal.currency} ${proposal.expectedTotal}) is still creating with updatedAt ${proposal.updatedAt.toISOString()}; replay answers 409 checkout_in_progress and its approval stays pending`,
        });
      }
      if (!intent) {
        if (proposal.status === "awaiting_human_checkout") {
          items.push({
            at,
            text: `agent_checkout_proposal_intent_missing: proposal #${proposal.id} (${proposal.site}/${proposal.checkoutIntentId}, ${proposal.currency} ${proposal.expectedTotal}) is awaiting_human_checkout but has no banded checkout intent row`,
          });
        }
        continue;
      }
      const quoteFields = [
        ["kind", proposal.kind, intent.kind],
        ["planId", proposal.planId, intent.planId],
        ["billingRoute", proposal.billingRoute, intent.billingRoute],
        ["currency", proposal.currency, intent.currency],
        ["expectedTotal", proposal.expectedTotal, intent.expectedTotal],
      ] as const;
      const diffs = quoteFields.filter(([, proposalValue, intentValue]) => proposalValue !== intentValue)
        .map(([field, proposalValue, intentValue]) => `${field} proposal ${String(proposalValue)} vs intent ${String(intentValue)}`);
      if (diffs.length > 0) {
        items.push({
          at,
          text: `agent_checkout_proposal_quote_mismatch: proposal #${proposal.id} (${proposal.site}/${proposal.checkoutIntentId}) disagrees with banded checkout intent #${intent.id}: ${diffs.join("; ")}`,
        });
      }
      if (proposal.status === "failed" && (intent.status === "fulfilled" || intent.status === "requires_review")) {
        items.push({
          at,
          text: `agent_checkout_proposal_failed_but_intent_settled: proposal #${proposal.id} (${proposal.site}/${proposal.checkoutIntentId}, ${proposal.currency} ${proposal.expectedTotal}) is failed but its banded checkout intent #${intent.id} is ${intent.status}`,
        });
      }
    }

    const last = proposals[proposals.length - 1];
    if (!last || proposals.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterProposalId) throw new Error(`agent_checkout_proposals: the proposal page after #${afterProposalId} did not move past it (last #${last.id})`);
    afterProposalId = last.id;
  }
  items.sort((a, b) => a.at - b.at);
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/**
 * MONEY-check-employer-unlock-payments (D-64300000000, D-065): read-only reconciliation of the
 * live Razorpay employer unlock-credit slice. Reports a capture or refund parked in
 * requires_review, a creating/pending order older than a day, refund totals that disagree with
 * the applied refund rows (or an applied refund with no linked fulfillment or a mismatched
 * payment id), and employer credit debt. Never writes and never calls the provider.
 */
export async function listEmployerUnlockPaymentFindings(nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];

  const paginate = async <T extends { id: number }>(read: (afterId: number) => Promise<T[]>, what: string): Promise<T[]> => {
    const rows: T[] = [];
    let afterId = 0;
    for (;;) {
      const page = await read(afterId);
      if (page.length === 0) break;
      rows.push(...page);
      const last = page[page.length - 1];
      if (!last) break;
      if (page.length < MONEY_CHECK_BATCH) break;
      if (last.id <= afterId) throw new Error(`${what}: the page after #${afterId} did not move past it (last #${last.id})`);
      afterId = last.id;
    }
    return rows;
  };

  const fulfillments = await paginate(
    afterId => db.select().from(employerPaymentFulfillments).where(gt(employerPaymentFulfillments.id, afterId)).orderBy(asc(employerPaymentFulfillments.id)).limit(MONEY_CHECK_BATCH),
    "employer_fulfillments",
  );
  const refunds = await paginate(
    afterId => db.select().from(employerPaymentRefunds).where(gt(employerPaymentRefunds.id, afterId)).orderBy(asc(employerPaymentRefunds.id)).limit(MONEY_CHECK_BATCH),
    "employer_refunds",
  );
  const accounts = await paginate(
    afterId => db.select().from(employerAccounts).where(gt(employerAccounts.id, afterId)).orderBy(asc(employerAccounts.id)).limit(MONEY_CHECK_BATCH),
    "employer_accounts",
  );

  const byId = new Map<number, typeof employerPaymentFulfillments.$inferSelect>();
  for (const row of fulfillments) byId.set(row.id, row);

  const staleCutoff = nowMs - STALE_CHECKOUT_AGE_MS;
  for (const row of fulfillments) {
    const updatedAt = row.updatedAt instanceof Date ? row.updatedAt : null;
    const createdAt = row.createdAt instanceof Date ? row.createdAt : null;
    if (row.status === "requires_review" && updatedAt) {
      items.push({ at: updatedAt.getTime(), text: `employer_payment_requires_review: fulfillment #${row.id} (${row.pack}, ${row.amount} ${row.currency}) is parked for review (${row.lastError ?? "no reason recorded"}, since ${updatedAt.toISOString()})` });
    }
    if ((row.status === "creating" || row.status === "provider_create_in_progress" || row.status === "pending") && createdAt && createdAt.getTime() < staleCutoff) {
      items.push({ at: createdAt.getTime(), text: `employer_payment_stale_pending: order #${row.id} (${row.pack}, ${row.amount} ${row.currency}) is still ${row.status} after a day (created ${createdAt.toISOString()}); no capture is recorded, so payment status at the provider is unverified` });
    }
  }

  const appliedByFulfillment = new Map<number, Array<typeof employerPaymentRefunds.$inferSelect>>();
  for (const row of refunds) {
    const createdAt = row.createdAt instanceof Date ? row.createdAt : null;
    const at = createdAt ? createdAt.getTime() : 0;
    if (row.status === "requires_review") {
      if (createdAt) items.push({ at, text: `employer_refund_requires_review: refund #${row.id} (${row.providerRefundId}, payment ${row.providerPaymentId}, ${row.amount} ${row.currency}) is parked for review (${row.reason ?? "no reason recorded"}, since ${createdAt.toISOString()})` });
      continue;
    }
    if (row.status !== "applied") continue;
    if (row.fulfillmentId == null) {
      items.push({ at, text: `employer_refund_accounting_mismatch: applied refund #${row.id} (${row.providerRefundId}) has no linked fulfillment` });
      continue;
    }
    const linked = byId.get(row.fulfillmentId);
    if (!linked) {
      items.push({ at, text: `employer_refund_accounting_mismatch: applied refund #${row.id} (${row.providerRefundId}) is linked to fulfillment #${row.fulfillmentId}, which does not exist` });
      continue;
    }
    if ((linked.providerPaymentId ?? null) !== row.providerPaymentId) {
      items.push({ at, text: `employer_refund_accounting_mismatch: applied refund #${row.id} (${row.providerRefundId}) is linked to fulfillment #${linked.id} whose providerPaymentId ${linked.providerPaymentId ?? "none"} differs from its payment ${row.providerPaymentId}` });
    }
    const bucket = appliedByFulfillment.get(linked.id) ?? [];
    bucket.push(row);
    appliedByFulfillment.set(linked.id, bucket);
  }

  for (const fulfillment of fulfillments) {
    if (typeof fulfillment.refundedAmount !== "number" || typeof fulfillment.refundedCredits !== "number") continue;
    const applied = appliedByFulfillment.get(fulfillment.id) ?? [];
    const appliedAmount = applied.reduce((sum, row) => sum + row.amount, 0);
    const appliedCredits = applied.reduce((sum, row) => sum + row.creditsReversed, 0);
    const at = fulfillment.updatedAt instanceof Date ? fulfillment.updatedAt.getTime() : 0;
    if (fulfillment.refundedAmount !== appliedAmount) {
      items.push({ at, text: `employer_refund_accounting_mismatch: fulfillment #${fulfillment.id} records refundedAmount ${fulfillment.refundedAmount} ${fulfillment.currency} but its ${applied.length} applied refund row(s) sum to ${appliedAmount} ${fulfillment.currency}` });
    }
    if (fulfillment.refundedCredits !== appliedCredits) {
      items.push({ at, text: `employer_refund_accounting_mismatch: fulfillment #${fulfillment.id} records refundedCredits ${fulfillment.refundedCredits} but its ${applied.length} applied refund row(s) reversed ${appliedCredits}` });
    }
  }

  for (const row of accounts) {
    if (typeof row.creditDebt === "number" && row.creditDebt > 0) {
      const at = row.updatedAt instanceof Date ? row.updatedAt.getTime() : 0;
      items.push({ at, text: `employer_credit_debt: employer account #${row.id} (user #${row.userId}) holds ${row.creditDebt} credit(s) of debt` });
    }
  }

  items.sort((a, b) => a.at - b.at);
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/**
 * MONEY-check-employer-credit-spend (D-9000000000000001, D-065): read-only reconciliation of
 * the live employer unlock-credit spend slice. Each employer account keeps
 * `credits - creditDebt = credited pack credits - applied refund creditsReversed - profile
 * unlock spend - sponsorship spend`, the arithmetic the four writers (fulfillUnlockCreditPurchase,
 * applyEmployerUnlockRefund, spendEmployerUnlockCredit and sponsorCompanyOpportunity) maintain.
 * Reports a balance that disagrees with that arithmetic, a profile unlock whose creditsSpent is
 * not EMPLOYER_UNLOCK_CREDIT_COST, and a sponsorship whose creditsSpent is not its tier cost.
 * Never writes and never calls the provider.
 */
export async function listEmployerCreditSpendFindings(_nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];

  const paginate = async <T extends { id: number }>(read: (afterId: number) => Promise<T[]>, what: string): Promise<T[]> => {
    const rows: T[] = [];
    let afterId = 0;
    for (;;) {
      const page = await read(afterId);
      if (page.length === 0) break;
      rows.push(...page);
      const last = page[page.length - 1];
      if (!last) break;
      if (page.length < MONEY_CHECK_BATCH) break;
      if (last.id <= afterId) throw new Error(`${what}: the page after #${afterId} did not move past it (last #${last.id})`);
      afterId = last.id;
    }
    return rows;
  };

  // Each writer changes the balance and its source row atomically. Read all
  // pages on one snapshot so a concurrent commit cannot look like balance drift.
  const { fulfillments, refunds, accounts, unlocks, sponsorships } = await db.transaction(async tx => {
    const fulfillments = await paginate(
      afterId => tx.select().from(employerPaymentFulfillments).where(gt(employerPaymentFulfillments.id, afterId)).orderBy(asc(employerPaymentFulfillments.id)).limit(MONEY_CHECK_BATCH),
      "employer_credit_fulfillments",
    );
    const refunds = await paginate(
      afterId => tx.select().from(employerPaymentRefunds).where(gt(employerPaymentRefunds.id, afterId)).orderBy(asc(employerPaymentRefunds.id)).limit(MONEY_CHECK_BATCH),
      "employer_credit_refunds",
    );
    const accounts = await paginate(
      afterId => tx.select().from(employerAccounts).where(gt(employerAccounts.id, afterId)).orderBy(asc(employerAccounts.id)).limit(MONEY_CHECK_BATCH),
      "employer_credit_accounts",
    );
    const unlocks = await paginate(
      afterId => tx.select().from(profileUnlocks).where(gt(profileUnlocks.id, afterId)).orderBy(asc(profileUnlocks.id)).limit(MONEY_CHECK_BATCH),
      "employer_credit_unlocks",
    );
    const sponsorships = await paginate(
      afterId => tx.select().from(opportunitySponsorshipPurchases).where(gt(opportunitySponsorshipPurchases.id, afterId)).orderBy(asc(opportunitySponsorshipPurchases.id)).limit(MONEY_CHECK_BATCH),
      "employer_credit_sponsorships",
    );
    return { fulfillments, refunds, accounts, unlocks, sponsorships };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  type Tally = { count: number; credits: number };
  const add = (map: Map<number, Tally>, userId: number, credits: number) => {
    const tally = map.get(userId) ?? { count: 0, credits: 0 };
    tally.count += 1;
    tally.credits += credits;
    map.set(userId, tally);
  };

  const fulfillmentUserId = new Map<number, number>();
  const creditedByUser = new Map<number, Tally>();
  for (const row of fulfillments) {
    fulfillmentUserId.set(row.id, row.userId);
    if (row.status !== "credited") continue;
    add(creditedByUser, row.userId, UNLOCK_CREDIT_PACKS[row.pack].credits);
  }

  const refundedByUser = new Map<number, Tally>();
  for (const row of refunds) {
    if (row.status !== "applied" || row.fulfillmentId == null) continue;
    const userId = fulfillmentUserId.get(row.fulfillmentId);
    if (userId === undefined) continue;
    add(refundedByUser, userId, row.creditsReversed);
  }

  const unlockedByUser = new Map<number, Tally>();
  for (const row of unlocks) add(unlockedByUser, row.employerUserId, row.creditsSpent);

  const sponsoredByUser = new Map<number, Tally>();
  for (const row of sponsorships) add(sponsoredByUser, row.chargedUserId, row.creditsSpent);

  const accountByUser = new Map<number, typeof employerAccounts.$inferSelect>();
  for (const row of accounts) {
    accountByUser.set(row.userId, row);
    const credited = creditedByUser.get(row.userId) ?? { count: 0, credits: 0 };
    const refunded = refundedByUser.get(row.userId) ?? { count: 0, credits: 0 };
    const unlocked = unlockedByUser.get(row.userId) ?? { count: 0, credits: 0 };
    const sponsored = sponsoredByUser.get(row.userId) ?? { count: 0, credits: 0 };
    const stored = row.credits - row.creditDebt;
    const expected = credited.credits - refunded.credits - unlocked.credits - sponsored.credits;
    if (stored === expected) continue;
    const at = row.updatedAt instanceof Date ? row.updatedAt.getTime() : 0;
    items.push({ at, text: `employer_credit_balance_mismatch: employer account #${row.id} (user #${row.userId}) holds ${row.credits} credit(s) and ${row.creditDebt} credit(s) of debt (net ${stored}) but its ledger expects ${expected} (${credited.count} credited fulfillment(s) adding ${credited.credits}, ${refunded.count} applied refund(s) reversing ${refunded.credits}, ${unlocked.count} unlock(s) spending ${unlocked.credits}, ${sponsored.count} sponsorship(s) spending ${sponsored.credits})` });
  }

  for (const row of unlocks) {
    if (row.creditsSpent === EMPLOYER_UNLOCK_CREDIT_COST) continue;
    const account = accountByUser.get(row.employerUserId);
    const at = row.unlockedAt instanceof Date ? row.unlockedAt.getTime() : 0;
    items.push({ at, text: `employer_unlock_cost_mismatch: unlock #${row.id} (employer user #${row.employerUserId}${account ? `, employer account #${account.id}` : ""}) recorded creditsSpent ${row.creditsSpent}, expected ${EMPLOYER_UNLOCK_CREDIT_COST}` });
  }

  for (const row of sponsorships) {
    const expectedCost = SPONSOR_TIERS[row.tier].cost;
    if (row.creditsSpent === expectedCost) continue;
    const at = row.createdAt instanceof Date ? row.createdAt.getTime() : 0;
    items.push({ at, text: `employer_sponsorship_cost_mismatch: sponsorship purchase #${row.id} (tier ${row.tier}) recorded creditsSpent ${row.creditsSpent}, expected ${expectedCost}` });
  }

  items.sort((a, b) => a.at - b.at);
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/**
 * MONEY-check-supply-reward: every supply-reward ledger row's source starts with this. The unlock
 * audit row is exactly `banded:supply_reward` (server/supplyReward.ts), spends and their 0-unit
 * reversals are `banded:supply_reward:<band>` (server/bandedSpend.ts, refundLedgerSpendTx). Their
 * creditGrantId is a supplyRewardGrants id, so plan-grant and purchase-lot lookups that match on
 * creditGrantId alone must skip these rows: the tables auto-increment independently.
 */
export const SUPPLY_REWARD_SOURCE = "banded:supply_reward";
export function isSupplyRewardSource(source: string | null | undefined): boolean {
  return typeof source === "string" && source.startsWith(SUPPLY_REWARD_SOURCE);
}
/** D-473 (c): only the invited employee's first real decision unlocks a grant; a claim never does. */
const SUPPLY_REWARD_UNLOCK_ACTIONS: ReadonlySet<string> = new Set(["approve", "review", "pass"]);

/**
 * MONEY-check-supply-reward (D-457, D-473, D-065): read-only reconciliation of the live supply
 * reward. A grant that was unlocked (status `unlocked`, or `expired`, which only an unlocked grant
 * becomes) carries exactly one `invite_reward_granted` row (`supply-unlock:<grantId>`, granting
 * unitsGranted to the inviter user), was unlocked by a decision of the joiner, and counts toward its
 * inviter's 3-a-month cap; an `unlocked` grant keeps unitsRemaining = unitsGranted - its spend rows
 * (a 0-unit reversal restores nothing, D-457 (3)), an `expired` one holds 0 and never spent more than
 * it granted. A `pending_first_decision` or `capped` grant holds nothing, spent nothing and has no
 * unlock row. Every supply-reward spend names a grant that was unlocked for the spending person, and
 * the D-457 (3)(c) 10% monthly share is read for this month and the last. An unlocked grant past
 * expiresAt with units left is not reported: no sweep expires grants (expireSupplyRewardGrantsTx runs
 * only when the inviter reads their summary), and the quote and spend paths check expiresAt inline.
 * Never writes and never calls a provider.
 */
export async function listSupplyRewardFindings(nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];

  const paginate = async <T extends { id: number }>(read: (afterId: number) => Promise<T[]>, what: string): Promise<T[]> => {
    const rows: T[] = [];
    let afterId = 0;
    for (;;) {
      const page = await read(afterId);
      if (page.length === 0) break;
      rows.push(...page);
      const last = page[page.length - 1];
      if (!last) break;
      if (page.length < MONEY_CHECK_BATCH) break;
      if (last.id <= afterId) throw new Error(`${what}: the page after #${afterId} did not move past it (last #${last.id})`);
      afterId = last.id;
    }
    return rows;
  };
  const inChunks = async <T>(ids: number[], read: (chunk: number[]) => Promise<T[]>): Promise<T[]> => {
    const rows: T[] = [];
    for (let start = 0; start < ids.length; start += MONEY_CHECK_BATCH) rows.push(...await read(ids.slice(start, start + MONEY_CHECK_BATCH)));
    return rows;
  };

  const now = new Date(nowMs);
  const currentMonth = supplyRewardMonthKey(now);
  const previousMonth = supplyRewardMonthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const wasUnlocked = (status: string) => status === "unlocked" || status === "expired";

  // The unlock, spend and expiry writers change a grant and its ledger row atomically. Read
  // every page on one snapshot so a concurrent commit cannot look like drift.
  const { grants, ledger, events, people, shares } = await db.transaction(async tx => {
    const grants = await paginate(
      afterId => tx.select().from(supplyRewardGrants).where(gt(supplyRewardGrants.id, afterId)).orderBy(asc(supplyRewardGrants.id)).limit(MONEY_CHECK_BATCH),
      "supply_reward_grants",
    );
    // LIKE reads `_` as any one character, so this is a superset; the exact prefix is checked below.
    const ledger = (await paginate(
      afterId => tx.select({
        id: tokenTransactions.id, userId: tokenTransactions.userId, tokenCount: tokenTransactions.tokenCount, kind: tokenTransactions.kind,
        source: tokenTransactions.source, idempotencyKey: tokenTransactions.idempotencyKey, creditGrantId: tokenTransactions.creditGrantId,
        createdAt: tokenTransactions.createdAt,
      }).from(tokenTransactions)
        .where(and(gt(tokenTransactions.id, afterId), like(tokenTransactions.source, sql.param(`${SUPPLY_REWARD_SOURCE}%`))))
        .orderBy(asc(tokenTransactions.id)).limit(MONEY_CHECK_BATCH),
      "supply_reward_ledger",
    )).filter(row => isSupplyRewardSource(row.source));
    const eventIds = Array.from(new Set(grants.flatMap(grant => (wasUnlocked(grant.status) && grant.unlockTransitionEventId != null ? [grant.unlockTransitionEventId] : []))));
    const events = await inChunks(eventIds, chunk => tx.select({ id: referralTransitionEvents.id, action: referralTransitionEvents.action, actorUserId: referralTransitionEvents.actorUserId })
      .from(referralTransitionEvents).where(inArray(referralTransitionEvents.id, chunk)));
    const userIds = Array.from(new Set([
      ...ledger.filter(row => row.kind === "credit_spend").map(row => row.userId),
      ...events.map(event => event.actorUserId),
    ]));
    const people = await inChunks(userIds, chunk => tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(inArray(users.id, chunk)));
    const shares = [
      { monthKey: previousMonth, share: await readMonthlySupplyRewardShare(tx, previousMonth) },
      { monthKey: currentMonth, share: await readMonthlySupplyRewardShare(tx, currentMonth) },
    ];
    return { grants, ledger, events, people, shares };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  const atOf = (value: Date | null | undefined) => (value instanceof Date ? value.getTime() : 0);
  const unlockRowsByKey = new Map<string, typeof ledger>();
  const spendsByGrant = new Map<number, number>();
  const spends: typeof ledger = [];
  for (const row of ledger) {
    if (row.kind === "invite_reward_granted" && row.source === SUPPLY_REWARD_SOURCE && row.idempotencyKey) {
      unlockRowsByKey.set(row.idempotencyKey, [...(unlockRowsByKey.get(row.idempotencyKey) ?? []), row]);
    } else if (row.kind === "credit_spend" && row.source?.startsWith(`${SUPPLY_REWARD_SOURCE}:`)) {
      spends.push(row);
      if (row.creditGrantId != null) spendsByGrant.set(row.creditGrantId, (spendsByGrant.get(row.creditGrantId) ?? 0) + 1);
    }
  }
  const eventById = new Map(events.map(event => [event.id, event]));
  const personByUser = new Map(people.map(person => [person.id, person.canonicalPersonId ?? null]));
  const grantById = new Map(grants.map(grant => [grant.id, grant]));
  const cap = SUPPLY_REWARD_RULES.monthlyCompaniesCap;
  const byInviterMonth = new Map<string, typeof grants>();

  for (const grant of grants) {
    const at = atOf(grant.updatedAt);
    const label = `grant #${grant.id} (inviter person #${grant.inviterCanonicalPersonId}, status ${grant.status})`;
    const key = `supply-unlock:${grant.id}`;
    const unlocks = unlockRowsByKey.get(key) ?? [];
    const spent = spendsByGrant.get(grant.id) ?? 0;
    if (!wasUnlocked(grant.status)) {
      if (grant.unitsRemaining !== 0) items.push({ at, text: `supply_reward_grant_state_mismatch: ${label} holds ${grant.unitsRemaining} unit(s), expected 0` });
      if (spent > 0) items.push({ at, text: `supply_reward_grant_state_mismatch: ${label} has ${spent} spend row(s), expected none` });
      if (unlocks.length > 0) items.push({ at, text: `supply_reward_grant_state_mismatch: ${label} has ${unlocks.length} unlock ledger row(s), expected none` });
      continue;
    }

    const unlock = unlocks.length === 1 ? unlocks[0] : undefined;
    if (!unlock) {
      items.push({ at, text: `supply_reward_grant_ledger_mismatch: ${label} has ${unlocks.length} unlock ledger row(s) for ${key}, expected exactly 1` });
    } else {
      if (unlock.tokenCount !== grant.unitsGranted) items.push({ at, text: `supply_reward_grant_ledger_mismatch: ${label} unlock ledger row #${unlock.id} grants ${unlock.tokenCount} unit(s), expected ${grant.unitsGranted}` });
      if (unlock.userId !== grant.inviterUserId) items.push({ at, text: `supply_reward_grant_ledger_mismatch: ${label} unlock ledger row #${unlock.id} is on user #${unlock.userId}, expected inviter user #${grant.inviterUserId}` });
    }
    if (grant.status === "unlocked") {
      const expected = grant.unitsGranted - spent;
      if (grant.unitsRemaining !== expected) items.push({ at, text: `supply_reward_grant_ledger_mismatch: ${label} has ${grant.unitsRemaining} unit(s) remaining but ${grant.unitsGranted} granted - ${spent} spend row(s) = ${expected}` });
    } else {
      if (spent > grant.unitsGranted) items.push({ at, text: `supply_reward_grant_ledger_mismatch: ${label} has ${spent} spend row(s) above ${grant.unitsGranted} granted` });
      if (grant.unitsRemaining !== 0) items.push({ at, text: `supply_reward_grant_state_mismatch: ${label} holds ${grant.unitsRemaining} unit(s), expected 0` });
    }
    const missing = [
      grant.grantedMonthKey == null ? "grantedMonthKey" : null,
      grant.unlockedAt == null ? "unlockedAt" : null,
      grant.expiresAt == null ? "expiresAt" : null,
      grant.unlockTransitionEventId == null ? "unlockTransitionEventId" : null,
    ].filter((field): field is string => field !== null);
    if (missing.length > 0) items.push({ at, text: `supply_reward_grant_state_mismatch: ${label} is missing ${missing.join(", ")}` });

    if (grant.unlockTransitionEventId != null) {
      const event = eventById.get(grant.unlockTransitionEventId);
      if (!event) {
        items.push({ at, text: `supply_reward_unlock_unbacked: ${label} names transition event #${grant.unlockTransitionEventId}, which does not exist` });
      } else if (!SUPPLY_REWARD_UNLOCK_ACTIONS.has(event.action)) {
        items.push({ at, text: `supply_reward_unlock_unbacked: ${label} names transition event #${event.id}, action ${event.action}, not a decision (approve, review or pass)` });
      } else if (event.actorUserId !== grant.joinerUserId) {
        // The joiner may decide from another login of the same person; only another person is unbacked.
        const actorPerson = personByUser.get(event.actorUserId) ?? null;
        if (actorPerson !== grant.joinerCanonicalPersonId) {
          items.push({ at, text: `supply_reward_unlock_unbacked: ${label} names transition event #${event.id} taken by user #${event.actorUserId} (${actorPerson === null ? "no person" : `person #${actorPerson}`}), not the joiner (user #${grant.joinerUserId}, person #${grant.joinerCanonicalPersonId})` });
        }
      }
    }

    if (grant.grantedMonthKey != null) {
      const monthKey = `${grant.inviterCanonicalPersonId}|${grant.grantedMonthKey}`;
      byInviterMonth.set(monthKey, [...(byInviterMonth.get(monthKey) ?? []), grant]);
    }
  }

  for (const group of Array.from(byInviterMonth.values())) {
    const first = group[0];
    if (!first || group.length <= cap) continue;
    const at = Math.max(...group.map(grant => atOf(grant.updatedAt)));
    items.push({ at, text: `supply_reward_monthly_cap_exceeded: inviter person #${first.inviterCanonicalPersonId} unlocked ${group.length} grant(s) in ${first.grantedMonthKey} (${group.map(grant => `#${grant.id}`).join(", ")}), above the cap of ${cap}` });
  }

  for (const spend of spends) {
    const at = atOf(spend.createdAt);
    const head = `supply_reward_spend_unbacked: spend row #${spend.id} (user #${spend.userId}, source ${spend.source})`;
    if (spend.creditGrantId == null) { items.push({ at, text: `${head} names no grant` }); continue; }
    const grant = grantById.get(spend.creditGrantId);
    if (!grant) { items.push({ at, text: `${head} names grant #${spend.creditGrantId}, which does not exist` }); continue; }
    if (!wasUnlocked(grant.status)) { items.push({ at, text: `${head} names grant #${grant.id}, which was never unlocked (status ${grant.status})` }); continue; }
    const person = personByUser.get(spend.userId) ?? null;
    if (person !== grant.inviterCanonicalPersonId) {
      items.push({ at, text: `${head} names grant #${grant.id} of inviter person #${grant.inviterCanonicalPersonId}, but the spending user ${person === null ? "has no person" : `is person #${person}`}` });
    }
  }

  for (const { monthKey, share } of shares) {
    if (!share.exceedsTenPercent) continue;
    items.push({ at: nowMs, text: `supply_reward_share_over_10pct: ${monthKey} had ${share.supplyRewardSends} supply-reward send(s) against ${share.paidExtraSends} paid extra-referral send(s), above 10%; D-457 (3)(c) sends the supply reward switch back for review` });
  }

  items.sort((a, b) => a.at - b.at);
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/**
 * MONEY-check-invite-rewards (D-065): read-only reconciliation of the live action-gated invite
 * rewards. A personal referral reward promises one `invite_reward_pending` row for its inviter and
 * one for its joiner (both job seeker wallets); a legacy company coverage reward promises one for
 * its inviter (the joiner referrer side is off under D-055, and pending rows written before D-055
 * are left untouched, never reported). Every pending row with `rewardStatus: "granted"` must carry
 * exactly one `invite_reward_granted` ledger row (`source: "action_gated_reward"`,
 * `referenceType: "pending_reward"`, `referenceId: String(pendingId)`, `idempotencyKey:
 * "reward-<pendingId>"`), and every such grant row must name a granted pending row with the same
 * user, role and token count. Supply-reward `invite_reward_granted` rows (source
 * `banded:supply_reward`) belong to MONEY-check-supply-reward and are never read here. Never
 * writes and never calls a provider.
 */
export async function listInviteRewardFindings(_nowMs: number, limit: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const items: Array<{ at: number; text: string }> = [];

  const paginate = async <T extends { id: number }>(read: (afterId: number) => Promise<T[]>, what: string): Promise<T[]> => {
    const rows: T[] = [];
    let afterId = 0;
    for (;;) {
      const page = await read(afterId);
      if (page.length === 0) break;
      rows.push(...page);
      const last = page[page.length - 1];
      if (!last) break;
      if (page.length < MONEY_CHECK_BATCH) break;
      if (last.id <= afterId) throw new Error(`${what}: the page after #${afterId} did not move past it (last #${last.id})`);
      afterId = last.id;
    }
    return rows;
  };

  const ledgerColumns = {
    id: tokenTransactions.id, userId: tokenTransactions.userId, role: tokenTransactions.role, tokenCount: tokenTransactions.tokenCount,
    kind: tokenTransactions.kind, source: tokenTransactions.source, referenceType: tokenTransactions.referenceType,
    referenceId: tokenTransactions.referenceId, idempotencyKey: tokenTransactions.idempotencyKey, rewardStatus: tokenTransactions.rewardStatus,
    qualifiedAt: tokenTransactions.qualifiedAt, createdAt: tokenTransactions.createdAt,
  };

  // The reward writes and the grant transition change their rows atomically. Read every page on
  // one repeatable-read, read-only snapshot so a concurrent commit cannot look like drift.
  const { pending, grants, personalRewards, coverageRewards } = await db.transaction(async tx => {
    const pending = await paginate(
      afterId => tx.select(ledgerColumns).from(tokenTransactions)
        .where(and(gt(tokenTransactions.id, afterId), eq(tokenTransactions.kind, "invite_reward_pending")))
        .orderBy(asc(tokenTransactions.id)).limit(MONEY_CHECK_BATCH),
      "invite_reward_pending",
    );
    const grants = await paginate(
      afterId => tx.select(ledgerColumns).from(tokenTransactions)
        .where(and(gt(tokenTransactions.id, afterId), eq(tokenTransactions.kind, "invite_reward_granted"), eq(tokenTransactions.source, "action_gated_reward")))
        .orderBy(asc(tokenTransactions.id)).limit(MONEY_CHECK_BATCH),
      "invite_reward_grants",
    );
    const personalRewards = await paginate(
      afterId => tx.select().from(personalReferralRewards).where(gt(personalReferralRewards.id, afterId)).orderBy(asc(personalReferralRewards.id)).limit(MONEY_CHECK_BATCH),
      "personal_referral_rewards",
    );
    const coverageRewards = await paginate(
      afterId => tx.select().from(companyCoverageRewards).where(gt(companyCoverageRewards.id, afterId)).orderBy(asc(companyCoverageRewards.id)).limit(MONEY_CHECK_BATCH),
      "company_coverage_rewards",
    );
    return { pending, grants, personalRewards, coverageRewards };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  const atOf = (value: Date | null | undefined) => (value instanceof Date ? value.getTime() : 0);
  const pendingById = new Map(pending.map(row => [row.id, row]));
  const grantsByPending = new Map<number, typeof grants>();
  for (const grant of grants) {
    const ref = grant.referenceId ?? "";
    if (!/^\d+$/.test(ref)) continue;
    const id = Number(ref);
    grantsByPending.set(id, [...(grantsByPending.get(id) ?? []), grant]);
  }
  const pendingKey = (userId: number, role: string, tokenCount: number) => `${userId}|${role}|${tokenCount}`;
  // One ledger row backs one promise, including when an inviter earns rewards from both tables.
  const pendingByKey = new Map<string, { rows: typeof pending; used: number }>();
  for (const row of pending) {
    const key = pendingKey(row.userId, row.role, row.tokenCount);
    const group = pendingByKey.get(key);
    if (group) group.rows.push(row);
    else pendingByKey.set(key, { rows: [row], used: 0 });
  }
  const matchedPendingIds = new Set<number>();
  const consumePending = (userId: number, role: string, tokenCount: number) => {
    const group = pendingByKey.get(pendingKey(userId, role, tokenCount));
    if (!group || group.used >= group.rows.length) return false;
    matchedPendingIds.add(group.rows[group.used]!.id);
    group.used += 1;
    return true;
  };
  // D-055 stopped promising the coverage joiner's referrer reward; historical rows stay optional.
  const legacyReferrerKeys = new Set(coverageRewards.map(reward => pendingKey(reward.joinerUserId, "referrer", reward.tokenCount)));

  const duplicated = new Set<number>();
  for (const grant of grants) {
    const at = atOf(grant.createdAt);
    const head = `invite_reward_grant_unbacked: grant ledger row #${grant.id} (user #${grant.userId}, ${grant.role}, ${grant.tokenCount} credit(s))`;
    if (grant.referenceType !== "pending_reward") {
      items.push({ at, text: `${head} referenceType ${grant.referenceType ?? "null"} is not pending_reward` });
      continue;
    }
    const ref = grant.referenceId ?? "";
    if (!/^\d+$/.test(ref)) {
      items.push({ at, text: `${head} referenceId ${grant.referenceId ?? "null"} is not a pending invite reward id` });
      continue;
    }
    const pendingId = Number(ref);
    const row = pendingById.get(pendingId);
    if (!row) {
      items.push({ at, text: `${head} names pending row #${pendingId}, which does not exist` });
      continue;
    }
    if (row.userId !== grant.userId || row.role !== grant.role || row.tokenCount !== grant.tokenCount) {
      items.push({ at, text: `${head} disagrees with pending row #${pendingId}: user #${row.userId}, role ${row.role}, ${row.tokenCount} credit(s)` });
      continue;
    }
    if (row.rewardStatus !== "granted") {
      items.push({ at, text: `${head} names pending row #${pendingId}, which is not marked granted (${row.rewardStatus ?? "null"})` });
      continue;
    }
    if (grant.idempotencyKey !== `reward-${pendingId}`) {
      items.push({ at, text: `${head} has idempotencyKey ${grant.idempotencyKey ?? "null"}, expected reward-${pendingId}` });
    }
    const same = grantsByPending.get(pendingId) ?? [];
    if (same.length > 1 && !duplicated.has(pendingId)) {
      duplicated.add(pendingId);
      items.push({ at: Math.max(...same.map(entry => atOf(entry.createdAt))), text: `invite_reward_grant_unbacked: pending row #${pendingId} has ${same.length} action-gated grant ledger rows, expected 1` });
    }
  }

  for (const row of pending) {
    if (row.rewardStatus !== "granted") continue;
    const valid = (grantsByPending.get(row.id) ?? []).filter(grant =>
      grant.referenceType === "pending_reward"
      && grant.userId === row.userId && grant.role === row.role && grant.tokenCount === row.tokenCount
      && grant.idempotencyKey === `reward-${row.id}`,
    );
    if (valid.length === 1) continue;
    const at = atOf(row.qualifiedAt ?? row.createdAt);
    items.push({ at, text: `invite_reward_pending_granted_unbacked: pending row #${row.id} (user #${row.userId}, ${row.role}, ${row.tokenCount} credit(s)) is marked granted but has ${valid.length} unique invite_reward_granted row(s) (source action_gated_reward, referenceType pending_reward, referenceId ${row.id}, idempotencyKey reward-${row.id}), expected 1` });
  }

  for (const reward of personalRewards) {
    const at = atOf(reward.createdAt);
    if (reward.tokenCount !== PERSONAL_REFERRAL_REWARD_TOKENS) {
      items.push({ at, text: `invite_reward_reward_unbacked: personal referral reward #${reward.id} (inviter user #${reward.inviterUserId}, joiner user #${reward.joinerUserId}) has tokenCount ${reward.tokenCount}, expected ${PERSONAL_REFERRAL_REWARD_TOKENS}` });
    }
    if (!consumePending(reward.inviterUserId, "job_seeker", reward.tokenCount)) {
      items.push({ at, text: `invite_reward_reward_unbacked: personal referral reward #${reward.id} (inviter user #${reward.inviterUserId}) has no matching invite_reward_pending row (role job_seeker, ${reward.tokenCount} credit(s))` });
    }
    if (!consumePending(reward.joinerUserId, "job_seeker", reward.tokenCount)) {
      items.push({ at, text: `invite_reward_reward_unbacked: personal referral reward #${reward.id} (joiner user #${reward.joinerUserId}) has no matching invite_reward_pending row (role job_seeker, ${reward.tokenCount} credit(s))` });
    }
  }
  for (const reward of coverageRewards) {
    const at = atOf(reward.createdAt);
    if (reward.tokenCount !== COMPANY_COVERAGE_REWARD_TOKENS) {
      items.push({ at, text: `invite_reward_reward_unbacked: company coverage reward #${reward.id} (inviter user #${reward.inviterUserId}, joiner user #${reward.joinerUserId}) has tokenCount ${reward.tokenCount}, expected ${COMPANY_COVERAGE_REWARD_TOKENS}` });
    }
    if (!consumePending(reward.inviterUserId, "job_seeker", reward.tokenCount)) {
      items.push({ at, text: `invite_reward_reward_unbacked: company coverage reward #${reward.id} (inviter user #${reward.inviterUserId}) has no matching invite_reward_pending row (role job_seeker, ${reward.tokenCount} credit(s))` });
    }
  }
  for (const row of pending) {
    const matched = matchedPendingIds.has(row.id)
      || legacyReferrerKeys.has(pendingKey(row.userId, row.role, row.tokenCount));
    if (!matched) {
      items.push({ at: atOf(row.createdAt), text: `invite_reward_reward_unbacked: pending row #${row.id} (user #${row.userId}, ${row.role}, ${row.tokenCount} credit(s)) matches no reward row` });
    }
  }

  items.sort((a, b) => a.at - b.at || a.text.localeCompare(b.text));
  return (limit > 0 ? items.slice(-limit) : []).map(item => item.text);
}

/** D-393 (4): every ledger row whose reference carries the `demo-test:` marker, with its account email. */
export async function listDemoTestLedgerRows(limit: number): Promise<DemoTestLedgerRow[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  // MONEY-check-remaining-page-scans: page every TEST-marked row by id and skip the demo seeker's
  // expected rows inside the read, so expected QA rows never consume the finding cap.
  const found: DemoTestLedgerRow[] = [];
  if (limit <= 0) return found;
  let afterId = 0;
  for (;;) {
    const rows = await db.select({ id: tokenTransactions.id, userId: tokenTransactions.userId, kind: tokenTransactions.kind, referenceId: tokenTransactions.referenceId, email: users.email })
      .from(tokenTransactions)
      .leftJoin(users, eq(users.id, tokenTransactions.userId))
      .where(and(like(tokenTransactions.referenceId, sql.param(`${DEMO_TEST_MARKER}:%`)), gt(tokenTransactions.id, afterId)))
      .orderBy(asc(tokenTransactions.id))
      .limit(MONEY_CHECK_BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      const email = (row.email ?? "").trim().toLowerCase();
      if (email === DEMO_TEST_BILLING_EMAIL) continue;
      found.push(row);
      if (found.length >= limit) return found;
    }
    const last = rows[rows.length - 1];
    if (!last || rows.length < MONEY_CHECK_BATCH) break;
    if (last.id <= afterId) throw new Error(`demo_test_ledger: the ledger page after #${afterId} did not move past it (last #${last.id})`);
    afterId = last.id;
  }
  return found;
}

export const defaultMoneyCheckDeps: DailyMoneyCheckDeps = {
  auditWallets: getFullCreditLedgerAudit,
  listCreditedPayments,
  countPaymentCreditRows,
  listParkedPayments,
  listUnmatchedRefunds,
  listStaleCheckouts,
  listAllocatedAsks: listAllocatedPendingAsks,
  listLegacyPlanWallets,
  listAskDeliverySpendsWhileWaiting,
  listDoublyReversedSpends,
  listAskCostMismatches,
  summarizeStaleCheckouts,
  listRefundsAfterPickup,
  listReferredPastDeadline,
  countWebhookUnauthorizedSince,
  listBandedFindings: listBandedMoneyCheckFindings,
  listGroupPlanFindings: listGroupPlanMoneyCheckFindings,
  listAgentPaidSpendFindings,
  listAgentCheckoutProposalFindings,
  listEmployerUnlockFindings: listEmployerUnlockPaymentFindings,
  listEmployerCreditSpendFindings,
  listSupplyRewardFindings,
  listInviteRewardFindings,
  listDemoTestLedgerRows,
  providerSite: currentChargebeeSite,
  listProviderPaymentsSince: (since: Date, until: Date, site?: ChargebeeSite) => listRecentPayments(site ?? currentChargebeeSite(), { since, until }),
  countProviderFailedWebhookDeliveries: (since: Date) => listFailedWebhookDeliveries(currentChargebeeSite(), { since, until: new Date() }).then(rows => rows.length),
  readProviderReceiptsSince: listReceiptsPaidSince,
  sendEmail: sendMoneyCheckEmail,
  recordActivity: recordOperationalActivity,
};

export function createDailyMoneyCheck(deps: DailyMoneyCheckDeps = defaultMoneyCheckDeps, options: { providerReconEnabled?: boolean } = {}) {
  const providerReconEnabled = options.providerReconEnabled ?? PROVIDER_RECON_ENABLED;
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const findings: string[] = [];
    // D-707: coverage lines say what the provider comparison could see, not what is wrong. A
    // clean coverage line rides in `notes` and never emails on its own; a real gap stays a finding.
    const coverage: string[] = [];

    const audit = await deps.auditWallets();
    for (const mismatch of audit.mismatches) findings.push(`wallet mismatch: ${JSON.stringify(mismatch)}`);
    for (const item of audit.integrity) findings.push(`wallet integrity: ${JSON.stringify(item)}`);

    // QA-demo-test-billing-parts (D-393 (4)): the fixed demo seeker's TEST-site money is expected and
    // stays out of real findings; a TEST-marked ledger row on any other account is an incident.
    const demoTestRows = deps.listDemoTestLedgerRows ? await deps.listDemoTestLedgerRows(FINDINGS_PREVIEW_LIMIT) : [];
    for (const row of demoTestRows) {
      const email = (row.email ?? "").trim().toLowerCase();
      if (email === DEMO_TEST_BILLING_EMAIL) continue;
      findings.push(`demo_test_ledger_on_non_demo_account: ledger row #${row.id} (user #${row.userId}, ${row.kind}) carries a TEST marker on a non-demo account`);
    }

    // One purchase credit per payment: a credited payment holds exactly one
    // purchase ledger row for its token count (unique idempotency keys refuse
    // a second; a missing or short row means the buyer paid for credits they
    // do not have).
    let afterId = 0;
    let checkedPayments = 0;
    for (;;) {
      const payments = await deps.listCreditedPayments(afterId, MONEY_CHECK_BATCH);
      if (payments.length === 0) break;
      const counts = new Map((await deps.countPaymentCreditRows(payments.map(row => row.id))).map(row => [row.paymentId, row]));
      for (const payment of payments) {
        const credit = counts.get(payment.id);
        if (!credit || credit.creditRows !== 1 || credit.creditedTokens !== payment.tokenCount) {
          findings.push(`payment credit mismatch: payment #${payment.id} expects one purchase row for ${payment.tokenCount} credits, found ${credit?.creditRows ?? 0} row(s) totaling ${credit?.creditedTokens ?? 0}`);
        }
      }
      checkedPayments += payments.length;
      afterId = payments[payments.length - 1]!.id;
      if (payments.length < MONEY_CHECK_BATCH) break;
    }

    const parked = await deps.listParkedPayments(FINDINGS_PREVIEW_LIMIT);
    for (const payment of parked) findings.push(`parked payment: #${payment.id} ${payment.amount} ${payment.currency} (${payment.reconciliationReason ?? "no reason recorded"}, since ${payment.createdAt.toISOString()})`);

    const refunds = await deps.listUnmatchedRefunds(FINDINGS_PREVIEW_LIMIT);
    for (const refund of refunds) findings.push(`unmatched refund: log #${refund.logId} (${refund.resourceId ?? "no invoice id"}, ${refund.createdAt.toISOString()})`);

    // One summary line, not one line per checkout: abandoned checkout pages are common, no money moved, and a long list
    // buried the real findings. The oldest few ids are named so someone can look them up.
    const staleCutoff = new Date(nowMs - STALE_CHECKOUT_AGE_MS);
    // Rows older than the reconcile window (PENDING_MAX_AGE_MS) are no longer rechecked against Chargebee: they get their own
    // line, worded as unverified, never as "never paid" (nobody has asked the provider).
    const agedOutCutoff = new Date(nowMs - PENDING_MAX_AGE_MS);
    const staleSummary = await deps.summarizeStaleCheckouts(staleCutoff, agedOutCutoff);
    if (staleSummary.total > 0) {
      const sample = await deps.listStaleCheckouts(staleCutoff, 3, agedOutCutoff);
      findings.push(`stale checkouts: ${staleSummary.total} unpaid checkout page(s) from ${staleSummary.users} account(s) still pending after a day, oldest ${staleSummary.oldest?.toISOString() ?? "unknown"}, newest ${staleSummary.newest?.toISOString() ?? "unknown"}; none credited, no money moved (oldest ids: ${sample.map(row => `#${row.id}`).join(", ")})`);
    }

    const agedOut = await deps.summarizeStaleCheckouts(agedOutCutoff);
    if (agedOut.total > 0) {
      findings.push(`aged-out checkouts: ${agedOut.total} checkout page(s) from ${agedOut.users} account(s) are older than ${PENDING_MAX_AGE_MS / DAY_MS} days, aged out of reconciliation (no longer rechecked); payment status at the provider is unverified, oldest ${agedOut.oldest?.toISOString() ?? "unknown"}, newest ${agedOut.newest?.toISOString() ?? "unknown"}; none credited by us`);
    }

    // P0-allocated-ask-stuck: paged by id until a short batch, so claimed asks (which keep their slot and
    // never expire) can never fill a page and hide a stuck one; at most FINDINGS_PREVIEW_LIMIT are listed.
    const cutoffs: AllocatedAskCutoffs = { visibleBefore: new Date(nowMs - ASK_TTL_MS - ALLOCATED_ASK_GRACE_MS), waitingBefore: new Date(nowMs - COVERAGE_WAIT_MS - ALLOCATED_ASK_GRACE_MS) };
    const stuckAsks = new Set<number>();
    let askAfterId = 0;
    while (stuckAsks.size < FINDINGS_PREVIEW_LIMIT) {
      const asks = await deps.listAllocatedAsks(cutoffs, askAfterId, MONEY_CHECK_BATCH);
      for (const ask of asks) {
        if (stuckAsks.size >= FINDINGS_PREVIEW_LIMIT || stuckAsks.has(ask.id) || !isAllocatedAskPastWindow(ask, nowMs)) continue;
        stuckAsks.add(ask.id);
        findings.push(`allocated_ask_past_window: ask #${ask.id} is still allocated and was never claimed, more than a day past its shelf life (the ask-expiry sweep has not closed it)`);
      }
      const last = asks[asks.length - 1];
      if (!last || asks.length < MONEY_CHECK_BATCH) break;
      askAfterId = last.id;
    }

    const legacy = await deps.listLegacyPlanWallets(new Date(nowMs), FINDINGS_PREVIEW_LIMIT);
    for (const wallet of legacy) findings.push(`legacy plan wallet: wallet #${wallet.id} (${wallet.role}, ${wallet.plan}) still holds an active term until ${wallet.termEnd?.toISOString() ?? "an unknown date"}`);

    // D-065-B (D-034/D-047): the delivery spend and the flip to visible are one transaction, so a spend still
    // sitting on a waiting ask means the flip was lost. D-065-B: one reversal row per spend is the unique
    // index's promise, so a second row reversing the same spend is a fault.
    const waitingSpends = await deps.listAskDeliverySpendsWhileWaiting(FINDINGS_PREVIEW_LIMIT);
    for (const row of waitingSpends) findings.push(`ask_spent_while_waiting: ask #${row.requestId} still waits for coverage, but ledger row #${row.transactionId} spent a credit for it`);

    // D-132 audit item 6: credits spent must equal the cost stored when the ask was created.
    const costMismatches = await deps.listAskCostMismatches(FINDINGS_PREVIEW_LIMIT);
    for (const row of costMismatches) findings.push(`ask_cost_mismatch: ask #${row.requestId} was priced at ${row.storedCost} credits when it was created, but ${row.spent} were spent`);

    const doubleReversals = await deps.listDoublyReversedSpends(FINDINGS_PREVIEW_LIMIT);
    for (const row of doubleReversals) findings.push(`spend_reversed_twice: transaction #${row.reversesTransactionId} is reversed by ${row.reversalRows} rows (ledger rows ${row.ledgerRowIds.map(id => `#${id}`).join(", ")})`);

    // D-038-A: once a referrer claimed the ask the credit stays spent, so a refund after a pickup is a leak.
    const refundsAfterPickup = await deps.listRefundsAfterPickup(FINDINGS_PREVIEW_LIMIT);
    for (const row of refundsAfterPickup) findings.push(`refund_after_pickup: ledger row #${row.transactionId} returned a credit for ask #${row.requestId} (${row.kind}) although the ask's latest pickup was a claim`);

    // D-038-B: an accepted ask nobody marked Referred should have reopened a day ago, with the credit released.
    const referredStuck = await deps.listReferredPastDeadline(nowMs, FINDINGS_PREVIEW_LIMIT);
    for (const row of referredStuck) findings.push(`referred_deadline_stuck: ask #${row.id} is still approved more than a day past its Referred deadline (${row.dueAt.toISOString()}); the referral-timers job has not reopened it`);

    // D-212: a webhook refused for its secret means refund, card-validation and renewal events may be refused too.
    // SCANNER-NOISE (owner, 28 Dec 2026): anyone can POST to the webhook path, so a 401 on our side is not by
    // itself evidence that Chargebee was refused - on 27 Dec the one refusal in the window was a generic client
    // that had probed the same path with GET a moment earlier, while Chargebee had sent nothing for six days. A
    // refusal is a finding only when Chargebee's own delivery log also shows a failed delivery in the window; the
    // raw count stays in the coverage lines so it is still visible. An alarm that fires on internet scanners is an
    // alarm that gets skimmed, and the secret-drift rule this exists for dies with it. When the provider cannot be
    // read the refusal stays a finding, worded as unverified, because a silent drift is worse than one alarm that
    // says it could not check.
    const refusedWebhooks = deps.countWebhookUnauthorizedSince ? await deps.countWebhookUnauthorizedSince(new Date(nowMs - DAY_MS)) : 0;
    if (refusedWebhooks > 0) {
      let providerFailedDeliveries: number | null = null;
      if (deps.countProviderFailedWebhookDeliveries) {
        try {
          providerFailedDeliveries = await deps.countProviderFailedWebhookDeliveries(new Date(nowMs - DAY_MS));
        } catch {
          providerFailedDeliveries = null;
        }
      }
      const verdict = webhookRefusalVerdict(refusedWebhooks, providerFailedDeliveries);
      if (verdict.kind === "coverage") {
        coverage.push(`webhook_unauthorized_24h_raw: ${refusedWebhooks} request${refusedWebhooks === 1 ? "" : "s"} to the Chargebee webhook ${refusedWebhooks === 1 ? "was" : "were"} refused for a bad or missing secret in the last 24 hours; Chargebee's own delivery log shows no failed delivery in the window, so these were not Chargebee events (an internet scanner probes this path); counted, not a finding`);
      } else if (verdict.kind === "finding" && verdict.providerFailedDeliveries === null) {
        findings.push(`webhook_unauthorized_24h: ${refusedWebhooks} request${refusedWebhooks === 1 ? "" : "s"} to the Chargebee webhook ${refusedWebhooks === 1 ? "was" : "were"} refused for a bad or missing secret in the last 24 hours, and Chargebee's own delivery log could not be read to confirm whether a real delivery failed; treat it as possible secret drift until the provider can be read (compare the Chargebee webhook settings with CHARGEBEE_WEBHOOK_SECRET)`);
      } else if (verdict.kind === "finding") {
        const failed = verdict.providerFailedDeliveries;
        findings.push(`webhook_unauthorized_24h: Chargebee's own delivery log shows ${failed} failed webhook ${failed === 1 ? "delivery" : "deliveries"} in the last 24 hours, and our endpoint refused ${refusedWebhooks} request${refusedWebhooks === 1 ? "" : "s"} for a bad or missing secret; if the webhook secret drifted, refund, card-validation and renewal events are being refused too (compare the Chargebee webhook settings with CHARGEBEE_WEBHOOK_SECRET)`);
      }
    }

    // BANDED-grants (D-367): verify per-level balances against ledger lots, duplicate grants, paid unfulfilled intents, and founding counter integrity.
    if (deps.listBandedFindings) {
      const banded = await deps.listBandedFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...banded);
    }

    // GROUP-recovery (D-413, §6.7): reconcile paid totals, allocation shares, grants/debits/revocations, seat and founding counts.
    if (deps.listGroupPlanFindings) {
      const group = await deps.listGroupPlanFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...group);
    }

    // MONEY-check-agent-paid-spend (D-30000000000): reconcile each agent grant's lifetime paid counter with its
    // spend rows and its cap, and every executed agent spend with the referral request it paid for.
    if (deps.listAgentPaidSpendFindings) {
      const agent = await deps.listAgentPaidSpendFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...agent);
    }

    // MONEY-check-agent-checkout-proposals: reconcile each agent checkout proposal with its banded checkout intent.
    if (deps.listAgentCheckoutProposalFindings) {
      const agentCheckoutProposals = await deps.listAgentCheckoutProposalFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...agentCheckoutProposals);
    }

    // MONEY-check-employer-unlock-payments (D-64300000000): reconcile the Razorpay employer unlock-credit slice.
    if (deps.listEmployerUnlockFindings) {
      const employer = await deps.listEmployerUnlockFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...employer);
    }

    // MONEY-check-employer-credit-spend (D-9000000000000001): reconcile each employer account's credits
    // against credited packs, applied refunds, profile unlocks and sponsorships, and their fixed costs.
    if (deps.listEmployerCreditSpendFindings) {
      const employerCredits = await deps.listEmployerCreditSpendFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...employerCredits);
    }

    // MONEY-check-supply-reward (D-457, D-473): reconcile supply-reward grants against their ledger
    // rows, unlock decisions and monthly cap, every supply-reward spend, and the 10% monthly share.
    if (deps.listSupplyRewardFindings) {
      const supplyReward = await deps.listSupplyRewardFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...supplyReward);
    }

    // MONEY-check-invite-rewards: reconcile personal referral rewards and legacy company coverage
    // rewards against their invite_reward_pending rows and action-gated invite_reward_granted rows.
    if (deps.listInviteRewardFindings) {
      const inviteRewards = await deps.listInviteRewardFindings(nowMs, FINDINGS_PREVIEW_LIMIT);
      findings.push(...inviteRewards);
    }

    // D-100.provider-recon: read Chargebee's recent payments and compare them with our
    // receipts. Nothing is written; an unreachable provider is a visible finding, never a
    // silent pass, because a missed comparison is exactly what this check exists to catch.
    if (providerReconEnabled && deps.listProviderPaymentsSince && (deps.readProviderReceiptsSince || deps.listReceiptsPaidSince)) {
      // F3: exclude the last hour (a payment's webhook may still be in flight) and
      // read receipts over a wider window than the payments, so a receipt stamped
      // a moment before its payment is still found.
      const providerSince = new Date(nowMs - PROVIDER_RECON_LOOKBACK_MS);
      const providerUntil = new Date(nowMs - PROVIDER_RECON_EDGE_MS);
      const receiptSince = new Date(nowMs - RECEIPT_RECON_LOOKBACK_MS);
      try {
        const providerSite = deps.providerSite ? deps.providerSite() : undefined;
        const providerPayments = await deps.listProviderPaymentsSince(providerSince, providerUntil, providerSite);
        if (deps.readProviderReceiptsSince) {
          const read = await deps.readProviderReceiptsSince(receiptSince, providerPayments, providerSite?.environment);
          const scoped = scopedProviderPayments(providerPayments, read, nowMs);
          const siteLabel = providerSite ? `reading Chargebee ${providerSite.environment} site ${providerSite.site}; ` : "";
          const allSiteMismatches = read.siteMismatches ?? [];
          // MONEY-check-test-stamped: a TEST-stamped pack row sitting in the LIVE window is the
          // normal residue of a demo checkout on the reviewer account, and it reappeared every morning until it aged
          // out - an alarm nobody can act on. A row this check can prove never moved money becomes a coverage line.
          // Everything else stays a finding, including every banded row: those windows only return fulfilled rows, so
          // a banded row is never provably uncharged and no banded row is quieted here.
          const testStampedSkips = allSiteMismatches.filter(mismatch => mismatch.kind === "pack" && mismatch.site === "test" && mismatch.paid !== true);
          const siteMismatchCount = allSiteMismatches.length - testStampedSkips.length;
          const packStamps = read.packSiteStamps ?? { test: 0, live: 0, unknown: 0 };
          const coverageLine = `provider_recon_coverage: ${siteLabel}comparing Chargebee legacy packs, banded plans and extra-referral invoices; skipped ${scoped.skippedPayments} provider payment(s) covering ${scoped.skippedInvoices} invoice(s) (${scoped.unknownInvoices} unknown-kind invoice(s), ${scoped.unusableInvoices} unusable evidence invoice(s)); ${read.unverifiablePacks} pack row(s) lack usable paid evidence; ${read.bandedPlanRows ?? 0} banded plan row(s) and ${read.bandedReferralRows ?? 0} extra-referral row(s) read; ${read.unverifiableBanded ?? 0} banded row(s) lack usable paid evidence; ${siteMismatchCount} site mismatch(es). Outside invoice-level coverage in the receipt window: ${read.employerRows} employer credited row(s), ${read.giftRows} gift row(s) updated, ${read.subscriptionPaidEvents} subscription paid event(s). Banded records carry the checkout site. Pack records: ${packStamps.test} stamped test, ${packStamps.live} stamped live, ${packStamps.unknown} without a billing-site stamp; site isolation is ${packStamps.unknown > 0 ? "unverified" : "verified"}`;
          const coverageGaps = scoped.skippedPayments + scoped.unknownInvoices + scoped.unusableInvoices + read.unverifiablePacks + (read.unverifiableBanded ?? 0) + siteMismatchCount;
          // D-707: a clean coverage line is informational and never counted; a real gap is a finding the owner must see.
          (coverageGaps > 0 ? findings : coverage).push(coverageLine);
          if (testStampedSkips.length > 0) {
            coverage.push(`provider_recon_test_stamped_skipped: ${testStampedSkips.length} test-stamped pack row${testStampedSkips.length === 1 ? "" : "s"} skipped, not compared against the ${providerSite?.environment ?? "configured"} site${providerSite ? ` ${providerSite.site}` : ""}; no credit, no paid evidence and no provider invoice this check sees paid, so nothing moved`);
          }
          for (const mismatch of allSiteMismatches) {
            if (mismatch.kind === "pack" && mismatch.site === "test" && mismatch.paid !== true) continue;
            const subject = mismatch.kind === "pack"
              ? `pack payment #${mismatch.id}${mismatch.checkoutIntentId ? ` (${mismatch.checkoutIntentId})` : ""}`
              : `banded ${mismatch.kind} checkout intent #${mismatch.id} (${mismatch.checkoutIntentId})`;
            const paidClause = mismatch.kind === "pack" && mismatch.site === "test" ? " and it records a payment or a credit, so a test checkout may have moved money on the live account" : "";
            findings.push(`provider_recon_site_mismatch: ${subject} is stamped ${mismatch.site}, but this check reads the ${providerSite?.environment ?? "configured"} site${providerSite ? ` ${providerSite.site}` : ""}; it was not compared${paidClause}`);
          }
          const reverseReceiptStart = nowMs - RECEIPT_REVERSE_LOOKBACK_MS;
          const reverseReceiptEnd = nowMs - RECEIPT_REVERSE_EDGE_MS;
          for (const plan of read.bandedPlanWithoutPayment ?? []) {
            const at = plan.fulfilledAt.getTime();
            if (at < reverseReceiptStart || at > reverseReceiptEnd) continue;
            findings.push(`receipt_without_provider_payment: banded plan subscription ${plan.subscriptionId} (${plan.amount} ${plan.currency}) is recorded as fulfilled, but Chargebee lists no successful payment for it in the window`);
          }
          findings.push(...compareProviderPayments({ providerPayments: scoped.payments, receipts: read.receipts, limit: FINDINGS_PREVIEW_LIMIT, nowMs }));
        } else if (deps.listReceiptsPaidSince) {
          const receipts = await deps.listReceiptsPaidSince(receiptSince);
          findings.push(...compareProviderPayments({ providerPayments, receipts, limit: FINDINGS_PREVIEW_LIMIT, nowMs }));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message.replace(/[\r\n\t]+/g, " ").slice(0, 200) : "provider or database read failed";
        findings.push(`provider_recon_unavailable: Chargebee's recent payments could not be compared (${message}); nothing was written`);
      }
    }

    const output: JobRunOutput = { processed: audit.checkedWallets + checkedPayments, failed: 0, ...(coverage.length > 0 ? { notes: coverage } : {}) };
    if (findings.length === 0) return output;

    const subject = `skipwait.me daily money check · ${findings.length} finding${findings.length === 1 ? "" : "s"}`;
    const shown = findings.slice(0, FINDINGS_EMAIL_LINE_LIMIT);
    const text = [
      "The daily read-only money check found entries that do not reconcile. Nothing was written; each line needs a human look.",
      "",
      `Wallets checked: ${audit.checkedWallets}. Credited payments checked: ${checkedPayments}.`,
      "",
      ...shown,
      ...(findings.length > shown.length ? [`...and ${findings.length - shown.length} more finding(s) not shown here.`] : []),
      ...(coverage.length > 0 ? ["", "Coverage (informational, not counted as findings):", ...coverage] : []),
      "",
      "Only ids, amounts, currencies and reasons are listed — no names, emails, or request content.",
    ].join("\n");
    const sent = await deps.sendEmail({ subject, text });
    await deps.recordActivity({ action: "billing.daily_money_check_alert", outcome: sent ? "success" : "failure", resourceType: "scheduled_job", resourceId: "daily-money-check", metadata: { findings: findings.length, checkedWallets: audit.checkedWallets, checkedPayments } }).catch(() => undefined);
    if (!sent) {
      // Fail the window so it is retried and reaches Sentry: a money mismatch
      // the owner never hears about is worse than a noisy retry.
      output.failed = 1;
      output.firstError = new Error(`The daily money check found ${findings.length} finding(s) but the owner email could not be sent`);
    }
    return output;
  };
}

export type MoneyCheckRunResult = { emailSent: boolean; findingsEmailed: boolean; subject: string | null; text: string | null };

/**
 * One on-demand run of the same read-only audit the daily job uses. It never
 * touches the job window or any money row. It returns the exact owner-email
 * text so an admin can read the findings even when delivery is down, and it
 * sends that same owner email through the normal adapter.
 */
export async function runMoneyCheckNow(nowMs: number, deps: DailyMoneyCheckDeps = defaultMoneyCheckDeps): Promise<MoneyCheckRunResult> {
  let captured: { subject: string; text: string } | null = null;
  let delivered = false;
  const run = createDailyMoneyCheck({
    ...deps,
    sendEmail: async input => {
      captured = input;
      delivered = await deps.sendEmail(input);
      return delivered;
    },
  });
  await run({ nowMs, windowKey: "manual" });
  const sent = captured as { subject: string; text: string } | null;
  return { emailSent: delivered, findingsEmailed: sent !== null, subject: sent?.subject ?? null, text: sent?.text ?? null };
}

/** The same audit with no email: findings text only (used by admin Skippie). Never sends or writes an alert-status row. */
export async function readMoneyCheckFindings(nowMs: number, deps: DailyMoneyCheckDeps = defaultMoneyCheckDeps): Promise<{ findingsFound: boolean; subject: string | null; text: string | null }> {
  const result = await runMoneyCheckNow(nowMs, { ...deps, sendEmail: async () => false, recordActivity: async () => undefined });
  return { findingsFound: result.findingsEmailed, subject: result.subject, text: result.text };
}
