// GROUP-recovery (§6.7, D-413): refund evidence from provider credit notes, the locked
// refund decision and its ledger effects, cancellation ending only the included term,
// and bounded idempotent recovery batches over the real store on in-memory drizzle.
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bandedReferralBalances, canonicalPeople, groupPlanAllocations, groupPlanEmailOutbox, groupPlanGrantReceipts,
  groupPlanGroups, groupPlanOrders, groupPlanPaymentComponents, groupPlanProviderEvents, operationalActivityLogs,
  tokenBalances, tokenTransactions, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { bandedPlanItemPriceId, bandedReferralItemPriceId } from "../shared/bandedCatalog";
import { refundBandedDebitTx, spendBandedReferralTx } from "./bandedSpend";
import { assessGroupPlanRefund } from "./groupPlanRefunds";
import {
  buildGroupPlanRefundEvidence, createGroupPlanRecoveryService, createGroupPlanRecoveryStore,
  GROUP_CANCELLATION_ACTION, GROUP_REFUND_RECORDED_ACTION, GROUP_REFUND_REVIEW_ACTION,
  type GroupPlanRecoveryServiceDeps, type GroupPlanRecoverySnapshot,
} from "./groupPlanRecovery";
import { createGroupPlanGrantStore } from "./groupPlanGrantStore";
import { createGroupPlanPaymentStore } from "./groupPlanPaymentStore";
import {
  groupCycleIdentity, groupIncludedCycleKey, groupProviderTermKey, groupPurchaseLotKey, groupWithdrawalLedgerKey,
} from "./groupPlanGrants";
import type { GroupProviderCreditNote, GroupProviderSubscription } from "./groupPlanProvider";
import type { GroupPlanDb } from "./groupPlanStore";

const mem = createInMemoryDrizzle();
const db: GroupPlanDb = Object.assign(drizzle.mock(), mem.db);
const grantStore = createGroupPlanGrantStore(db);
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});

const SITE = "group-proof", ENVIRONMENT = "test" as const;
const NOW = new Date("2026-12-19T10:00:00.000Z");
const TERM_START = new Date("2026-12-19T00:00:00.000Z");
const TERM_END = new Date("2027-01-19T00:00:00.000Z");
const CUSTOMER = "cust-group-1", SUB = "sub-group-1";
const INVOICE = "inv-extras-1", PLAN_INVOICE = "inv-plan-1";
const REFERRAL_AMOUNT = 39800, PLAN_AMOUNT = 89900;
const PLAN_ITEM = bandedPlanItemPriceId("mid_to_senior", "INR");
const EXTRAS_ITEM = bandedReferralItemPriceId("mid", "INR");
const GROUP = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ALLOCATION_A = "11111111-1111-4111-8111-111111111111";
const ALLOCATION_B = "11111111-1111-4111-8111-222222222222";
const PLAN_COMPONENT = "22222222-2222-4222-8222-111111111111";
const REFERRAL_COMPONENT = "22222222-2222-4222-8222-222222222222";
const BUYER_PERSON = 1, BUYER_USER = 2;
const CANDIDATE_USER = 11, CANDIDATE_PERSON = 7, ALIAS_ID = 9, WALLET_ID = 30;
const CANDIDATE_B_USER = 12, CANDIDATE_B_PERSON = 8, ALIAS_B_ID = 10, WALLET_B_ID = 31;
const LOT_KEY = groupPurchaseLotKey(SITE, ENVIRONMENT, INVOICE, REFERRAL_COMPONENT);
const TERM_KEY = groupProviderTermKey(SITE, ENVIRONMENT, SUB, TERM_START);
const CYCLE_KEY = groupIncludedCycleKey(SITE, ENVIRONMENT, SUB, TERM_START, "mid");
const LEDGER_PURCHASE_ID = 500;
const LEDGER_B_PURCHASE_ID = 501;

type SeedOptions = {
  readonly allocationState?: string;
  readonly receipts?: boolean;
  readonly spentUnits?: number;
  /** D-1358: the spend was returned by a withdrawn/expired ask (reversal row present). */
  readonly reversedSpend?: boolean;
  readonly secondAllocation?: boolean;
  readonly outboxReview?: boolean;
  readonly claimedAt?: boolean;
  readonly orderState?: string;
  readonly componentState?: string;
};

function seed(options: SeedOptions = {}) {
  const withReceipts = options.receipts !== false;
  const spent = options.spentUnits ?? 0;
  const allocationState = options.allocationState ?? "active";
  const claimedAt = options.claimedAt === false ? null : TERM_START;
  const allocationRow = (id: string, index: number, candidatePerson: number | null, aliasId: number | null) => full(groupPlanAllocations, {
    id, groupId: GROUP, orderId: ORDER, recipientIndex: index, normalizedEmail: `asha${index + 1}@example.test`,
    buyerCanonicalPersonId: BUYER_PERSON, candidateCanonicalPersonId: candidatePerson, verifiedAliasId: aliasId,
    plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }], currency: "INR",
    subtotal: BigInt(REFERRAL_AMOUNT), discount: BigInt(0), total: BigInt(REFERRAL_AMOUNT),
    state: allocationState, paymentComponentId: REFERRAL_COMPONENT, paidAt: TERM_START, claimedAt,
    activatedAt: allocationState === "active" ? TERM_START : null, createdAt: TERM_START, updatedAt: TERM_START,
  });
  const receipts: Row[] = withReceipts ? [
    full(groupPlanGrantReceipts, {
      id: 1, allocationId: ALLOCATION_A, componentId: PLAN_COMPONENT, providerTermKey: TERM_KEY, level: "mid",
      grantKind: "included", ledgerTransactionId: 400, grantedUnits: BigInt(5), remainingUnits: BigInt(5),
      revokedUnits: BigInt(0), candidateProofAt: TERM_START, createdAt: TERM_START,
    }),
    full(groupPlanGrantReceipts, {
      id: 2, allocationId: ALLOCATION_A, componentId: REFERRAL_COMPONENT, providerTermKey: LOT_KEY, level: "mid",
      grantKind: "purchased", ledgerTransactionId: LEDGER_PURCHASE_ID, grantedUnits: BigInt(2),
      remainingUnits: BigInt(2), revokedUnits: BigInt(0), candidateProofAt: TERM_START, createdAt: TERM_START,
    }),
    ...(options.secondAllocation ? [full(groupPlanGrantReceipts, {
      id: 3, allocationId: ALLOCATION_B, componentId: REFERRAL_COMPONENT, providerTermKey: LOT_KEY, level: "mid",
      grantKind: "purchased", ledgerTransactionId: LEDGER_B_PURCHASE_ID, grantedUnits: BigInt(2),
      remainingUnits: BigInt(2), revokedUnits: BigInt(0), candidateProofAt: TERM_START, createdAt: TERM_START,
    })] : []),
  ] : [];
  mem.reset([
    [canonicalPeople, [
      full(canonicalPeople, { id: BUYER_PERSON }), full(canonicalPeople, { id: CANDIDATE_PERSON }),
      ...(options.secondAllocation ? [full(canonicalPeople, { id: CANDIDATE_B_PERSON })] : []),
    ]],
    [users, [
      full(users, { id: BUYER_USER, canonicalPersonId: BUYER_PERSON, suspended: false }),
      full(users, { id: CANDIDATE_USER, canonicalPersonId: CANDIDATE_PERSON, suspended: false }),
      ...(options.secondAllocation ? [full(users, { id: CANDIDATE_B_USER, canonicalPersonId: CANDIDATE_B_PERSON, suspended: false })] : []),
    ]],
    [verifiedLoginAliases, [
      full(verifiedLoginAliases, { id: ALIAS_ID, provider: "workos", subject: "s1", openId: "o1", canonicalPersonId: CANDIDATE_PERSON, canonicalUserId: CANDIDATE_USER, verifiedAt: TERM_START }),
      ...(options.secondAllocation ? [full(verifiedLoginAliases, { id: ALIAS_B_ID, provider: "workos", subject: "s2", openId: "o2", canonicalPersonId: CANDIDATE_B_PERSON, canonicalUserId: CANDIDATE_B_USER, verifiedAt: TERM_START })] : []),
    ]],
    [tokenBalances, [
      full(tokenBalances, { id: WALLET_ID, userId: CANDIDATE_USER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "mid_to_senior", subscriptionId: SUB, subscriptionStatus: "active", subscriptionCurrency: "INR", subscriptionCurrentTermStart: TERM_START, subscriptionCurrentTermEnd: TERM_END }),
      ...(options.secondAllocation ? [full(tokenBalances, { id: WALLET_B_ID, userId: CANDIDATE_B_USER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: "2026-12", plan: "mid_to_senior", subscriptionId: SUB, subscriptionStatus: "active", subscriptionCurrency: "INR", subscriptionCurrentTermStart: TERM_START, subscriptionCurrentTermEnd: TERM_END })] : []),
    ]],
    [bandedReferralBalances, [
      full(bandedReferralBalances, {
        id: 1, userId: CANDIDATE_USER, level: "mid",
        includedRemaining: withReceipts ? 5 : 0,
        includedCycleKey: withReceipts ? CYCLE_KEY : null,
        includedExpiresAt: withReceipts ? TERM_END : null,
        purchasedRemaining: (withReceipts ? 2 : 0) - spent + (options.reversedSpend ? 1 : 0),
      }),
      ...(options.secondAllocation ? [full(bandedReferralBalances, { userId: CANDIDATE_B_USER, level: "mid", includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, purchasedRemaining: 2 })] : []),
    ]],
    [tokenTransactions, withReceipts ? [
      full(tokenTransactions, { id: 400, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: 5, kind: "plan_grant", source: "banded:included:mid", sourceCycleKey: groupCycleIdentity(CYCLE_KEY), referenceType: "group_plan_term", referenceId: `${ALLOCATION_A}:mid`, idempotencyKey: "inc-a" }),
      ...([
        full(tokenTransactions, { id: LEDGER_PURCHASE_ID, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "group_plan_allocation", referenceId: `${ALLOCATION_A}:mid`, idempotencyKey: "pur-a" }),
        ...(spent > 0 ? [full(tokenTransactions, { id: 502, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: -spent, kind: "credit_spend", source: "banded:spend", referenceType: "ask", referenceId: "ask-1", idempotencyKey: "spend-a", creditGrantId: LEDGER_PURCHASE_ID })] : []),
        ...(options.reversedSpend ? [full(tokenTransactions, { id: 503, userId: CANDIDATE_USER, role: "job_seeker", tokenCount: 1, kind: "withdrawal_refund", source: "banded:spend", referenceType: "referral_request", referenceId: "ask-1#refund1", idempotencyKey: "return-a", reversesTransactionId: 502, creditGrantId: LEDGER_PURCHASE_ID })] : []),
        ...(options.secondAllocation ? [full(tokenTransactions, { id: LEDGER_B_PURCHASE_ID, userId: CANDIDATE_B_USER, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "group_plan_allocation", referenceId: `${ALLOCATION_B}:mid`, idempotencyKey: "pur-b" })] : []),
      ]),
    ] : []],
    [operationalActivityLogs, []],
    [groupPlanProviderEvents, []],
    [groupPlanGroups, [full(groupPlanGroups, {
      id: GROUP, buyerCanonicalPersonId: BUYER_PERSON, buyerUserId: BUYER_USER, site: SITE, environment: ENVIRONMENT,
      createdAt: TERM_START, updatedAt: TERM_START,
    })]],
    [groupPlanOrders, [full(groupPlanOrders, {
      id: ORDER, groupId: GROUP, buyerCanonicalPersonId: BUYER_PERSON, kind: "initial", state: options.orderState ?? "complete",
      site: SITE, environment: ENVIRONMENT, currency: "INR", billingRoute: "chargebee_hosted",
      policyVersion: "v1", catalogVersion: "v1", quoteFingerprint: "f".repeat(64), idempotencyKey: "e".repeat(64),
      recipientCount: options.secondAllocation ? 2 : 1, subtotal: BigInt(REFERRAL_AMOUNT * (options.secondAllocation ? 2 : 1)),
      discount: BigInt(0), total: BigInt(REFERRAL_AMOUNT * (options.secondAllocation ? 2 : 1)),
      normalizedRecipients: Array.from({ length: options.secondAllocation ? 2 : 1 }, (_, index) => ({
        email: `asha${index + 1}@example.test`, plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }],
      })), createdAt: TERM_START, updatedAt: TERM_START,
    })]],
    [groupPlanAllocations, [
      allocationRow(ALLOCATION_A, 0, CANDIDATE_PERSON, ALIAS_ID),
      ...(options.secondAllocation ? [allocationRow(ALLOCATION_B, 1, CANDIDATE_B_PERSON, ALIAS_B_ID)] : []),
    ]],
    [groupPlanPaymentComponents, [
      full(groupPlanPaymentComponents, {
        id: PLAN_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan", kind: "recurring",
        itemPriceId: PLAN_ITEM, quantity: BigInt(1), amount: BigInt(PLAN_AMOUNT), currency: "INR", state: "paid",
        idempotencyKey: "p".repeat(64), providerCustomerId: CUSTOMER, providerInvoiceId: PLAN_INVOICE,
        providerSubscriptionId: SUB, termStart: TERM_START, termEnd: TERM_END, paidAt: TERM_START,
        createdAt: TERM_START, updatedAt: TERM_START,
      }),
      full(groupPlanPaymentComponents, {
        id: REFERRAL_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "referrals", kind: "one_time",
        itemPriceId: EXTRAS_ITEM, quantity: BigInt(2), amount: BigInt(REFERRAL_AMOUNT), currency: "INR",
        state: options.componentState ?? "paid",
        idempotencyKey: "r".repeat(64), providerCustomerId: CUSTOMER, providerInvoiceId: INVOICE,
        paidAt: options.componentState === undefined || options.componentState === "paid" ? TERM_START : null,
        createdAt: TERM_START, updatedAt: TERM_START,
      }),
    ]],
    [groupPlanGrantReceipts, receipts],
    [groupPlanEmailOutbox, options.outboxReview ? [full(groupPlanEmailOutbox, {
      id: 77, allocationId: ALLOCATION_A, purpose: "activation", destination: "asha@example.test",
      attempts: 5, nextAttemptAt: TERM_START, providerState: "review", failureCode: "delivery_failed",
      createdAt: TERM_START, updatedAt: TERM_START,
    })] : []],
  ]);
}

function creditNote(over: Partial<GroupProviderCreditNote> = {}): GroupProviderCreditNote {
  return {
    creditNoteId: "cn-1", customerId: CUSTOMER, referenceInvoiceId: INVOICE, type: "refundable", status: "refunded",
    currency: "INR", total: REFERRAL_AMOUNT, date: NOW, amountRefunded: REFERRAL_AMOUNT, amountAllocated: 0,
    amountAvailable: 0, refundedAt: NOW, voidedAt: null, resourceVersion: 2,
    linkedRefunds: [{
      txnId: "rf-1", appliedAmount: REFERRAL_AMOUNT, appliedAt: NOW, txnStatus: "success",
      txnDate: NOW, txnAmount: REFERRAL_AMOUNT, refundReasonCode: null,
    }],
    ...over,
  };
}

const refundRequest = (over: Record<string, unknown> = {}) => ({
  version: 1, site: SITE, environment: ENVIRONMENT, allocationId: ALLOCATION_A,
  componentId: REFERRAL_COMPONENT, creditNoteId: "cn-1", refundId: null, source: "reconcile", ...over,
});

function service(over: Partial<GroupPlanRecoveryServiceDeps> = {}) {
  return createGroupPlanRecoveryService({
    store: createGroupPlanRecoveryStore(db),
    readCreditNote: async () => creditNote(),
    now: () => NOW,
    ...over,
  });
}

const rows = (table: MySqlTable) => mem.rows(table);
const row = (table: MySqlTable, id: string | number) => rows(table).find(candidate => candidate.id === id);

beforeEach(() => seed());

describe("Group refund evidence from provider credit notes", () => {
  const snapshot = (over: Partial<GroupPlanRecoverySnapshot> = {}): GroupPlanRecoverySnapshot => ({
    allocation: {
      version: 1, id: ALLOCATION_A, groupId: GROUP, orderId: ORDER, recipientIndex: 0,
      normalizedEmail: "asha@example.test", buyerCanonicalPersonId: BUYER_PERSON, candidateId: CANDIDATE_PERSON,
      verifiedAliasId: ALIAS_ID, plan: "mid_to_senior", extras: [{ level: "mid", quantity: 2 }], currency: "INR",
      amountShare: { subtotal: REFERRAL_AMOUNT, discount: 0, total: REFERRAL_AMOUNT }, state: "active",
      paymentComponentId: REFERRAL_COMPONENT, paidAt: TERM_START.toISOString(), claimedAt: TERM_START.toISOString(),
      activatedAt: TERM_START.toISOString(), refundedAt: null, createdAt: TERM_START.toISOString(),
      updatedAt: TERM_START.toISOString(),
    },
    order: {
      id: ORDER, groupId: GROUP, state: "complete", site: SITE, environment: ENVIRONMENT,
      buyerCanonicalPersonId: BUYER_PERSON, total: REFERRAL_AMOUNT, subtotal: REFERRAL_AMOUNT, discount: 0,
    },
    components: [{
      id: REFERRAL_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "referrals",
      kind: "one_time", itemPriceId: EXTRAS_ITEM, quantity: 2, amount: REFERRAL_AMOUNT, currency: "INR",
      state: "paid", idempotencyKey: "r".repeat(64), providerCustomerId: CUSTOMER, providerPageId: "hp-1",
      providerInvoiceId: INVOICE, providerSubscriptionId: null, termStart: null, termEnd: null,
      paidAt: TERM_START.toISOString(),
    }],
    receipts: [{
      id: 2, componentId: REFERRAL_COMPONENT, providerTermKey: LOT_KEY, level: "mid", grantKind: "purchased",
      ledgerTransactionId: LEDGER_PURCHASE_ID, grantedUnits: 2, remainingUnits: 2, revokedUnits: 0, spentUnits: 0,
    }],
    balances: [{ level: "mid", includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, purchasedRemaining: 2 }],
    refundHistory: [], historyUnreadable: false,
    ...over,
  });
  const build = (note: GroupProviderCreditNote | null, over: Partial<GroupPlanRecoverySnapshot> = {}, refundId: string | null = null) =>
    buildGroupPlanRefundEvidence({ site: SITE, allocationId: ALLOCATION_A, componentId: REFERRAL_COMPONENT, snapshot: snapshot(over), creditNote: note, refundId });

  it("maps a verified full invoice refund to the unused purchased lot", () => {
    const evidence = build(creditNote());
    expect(assessGroupPlanRefund(evidence)).toEqual({
      kind: "revoke_purchased", allocationId: ALLOCATION_A, grantReference: LOT_KEY, level: "mid", revokeUnits: 2,
    });
  });

  it("treats a credit note for another customer or invoice as untrusted and never revokes", () => {
    for (const note of [creditNote({ customerId: "cust-other" }), creditNote({ referenceInvoiceId: "inv-other" })]) {
      const evidence = build(note);
      expect(evidence.refund.trust).toBe("untrusted");
      expect(evidence.refund.scope).toBeNull();
      expect(assessGroupPlanRefund(evidence)).toEqual({ kind: "requires_review", reason: "untrusted_refund", revokeUnits: 0 });
    }
  });

  it("never guesses one refund when a note links several and none is selected", () => {
    const note = creditNote({
      linkedRefunds: [
        { txnId: "rf-1", appliedAmount: REFERRAL_AMOUNT, appliedAt: NOW, txnStatus: "success", txnDate: NOW, txnAmount: REFERRAL_AMOUNT, refundReasonCode: null },
        { txnId: "rf-2", appliedAmount: 100, appliedAt: NOW, txnStatus: "success", txnDate: NOW, txnAmount: 100, refundReasonCode: null },
      ],
    });
    expect(assessGroupPlanRefund(build(note))).toEqual({ kind: "requires_review", reason: "unreadable_refund", revokeUnits: 0 });
    // With an explicit refund id the selected refund is unambiguous.
    expect(assessGroupPlanRefund(build(note, {}, "rf-1"))).toMatchObject({ kind: "revoke_purchased", revokeUnits: 2 });
  });

  it("reports a failed or pending linked refund as not final", () => {
    const failed = creditNote({ linkedRefunds: [{ txnId: "rf-1", appliedAmount: REFERRAL_AMOUNT, appliedAt: NOW, txnStatus: "failure", txnDate: NOW, txnAmount: REFERRAL_AMOUNT, refundReasonCode: null }] });
    const pending = creditNote({ linkedRefunds: [{ txnId: "rf-1", appliedAmount: REFERRAL_AMOUNT, appliedAt: NOW, txnStatus: "in_progress", txnDate: NOW, txnAmount: REFERRAL_AMOUNT, refundReasonCode: null }] });
    expect(assessGroupPlanRefund(build(failed))).toEqual({ kind: "not_final", outcome: "failed", revokeUnits: 0 });
    expect(assessGroupPlanRefund(build(pending))).toEqual({ kind: "not_final", outcome: "pending", revokeUnits: 0 });
  });

  it("never treats a plan-term credit note as a revocable purchased lot", () => {
    const withoutPurchased = snapshot({
      components: [{
        id: REFERRAL_COMPONENT, orderId: ORDER, site: SITE, environment: ENVIRONMENT, purpose: "plan",
        kind: "recurring", itemPriceId: PLAN_ITEM, quantity: 1, amount: REFERRAL_AMOUNT, currency: "INR",
        state: "paid", idempotencyKey: "r".repeat(64), providerCustomerId: CUSTOMER, providerPageId: "hp-1",
        providerInvoiceId: INVOICE, providerSubscriptionId: SUB, termStart: TERM_START.toISOString(),
        termEnd: TERM_END.toISOString(), paidAt: TERM_START.toISOString(),
      }],
    });
    const evidence = buildGroupPlanRefundEvidence({
      site: SITE, allocationId: ALLOCATION_A, componentId: REFERRAL_COMPONENT,
      snapshot: withoutPurchased, creditNote: creditNote(), refundId: null,
    });
    expect(assessGroupPlanRefund(evidence)).toEqual({ kind: "requires_review", reason: "included_plan_requires_review", revokeUnits: 0 });
  });
});

describe("Group refund recovery over the locked store", () => {
  it("revokes the exact unused purchased lot once with one ledger row and an immutable receipt", async () => {
    const result = await service().recoverRefund(refundRequest());
    expect(result).toMatchObject({
      allocationId: ALLOCATION_A, componentId: REFERRAL_COMPONENT, refundId: "rf-1",
      applied: { status: "revoked", revokeUnits: 2, grantReference: LOT_KEY, level: "mid" },
    });
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 2n, remainingUnits: 0n });
    const balance = rows(bandedReferralBalances).find(candidate => candidate.userId === CANDIDATE_USER && candidate.level === "mid");
    expect(balance).toMatchObject({ purchasedRemaining: 0, includedRemaining: 5 });
    const ledger = rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund");
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ userId: CANDIDATE_USER, tokenCount: -2, creditGrantId: LEDGER_PURCHASE_ID, referenceType: "group_plan_refund", referenceId: `${ALLOCATION_A}:mid` });
    const receipt = rows(operationalActivityLogs).find(candidate => candidate.action === GROUP_REFUND_RECORDED_ACTION);
    expect(JSON.parse(String(receipt?.metadata))).toMatchObject({ refundId: "rf-1", decision: "revoke_purchased", revokeUnits: 2, amountMinor: REFERRAL_AMOUNT });
    expect(rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({ refundId: "rf-1", outcome: "refunded", componentId: REFERRAL_COMPONENT, amount: BigInt(REFERRAL_AMOUNT) })]);

    const replay = await service().recoverRefund(refundRequest());
    expect(replay.applied).toEqual({ status: "duplicate", decision: { kind: "duplicate", revokeUnits: 0 } });
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund")).toHaveLength(1);
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 2n, remainingUnits: 0n });
  });

  it("parks a partial refund in durable review with zero revocation and zero money moved", async () => {
    const partial = creditNote({ amountRefunded: 1000, total: 1000 });
    const result = await service({ readCreditNote: async () => partial }).recoverRefund(refundRequest());
    expect(result.applied).toEqual({ status: "requires_review", reason: "partial_refund" });
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 0n, remainingUnits: 2n });
    expect(rows(bandedReferralBalances).find(candidate => candidate.userId === CANDIDATE_USER && candidate.level === "mid")?.purchasedRemaining).toBe(2);
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund")).toHaveLength(0);
    expect(row(groupPlanAllocations, ALLOCATION_A)?.state).toBe("requires_review");
    expect(row(groupPlanPaymentComponents, REFERRAL_COMPONENT)?.state).toBe("requires_review");
    expect(rows(groupPlanOrders)[0]?.state).toBe("requires_review");
    expect(rows(operationalActivityLogs).some(candidate => candidate.action === GROUP_REFUND_REVIEW_ACTION)).toBe(true);
    expect(rows(groupPlanProviderEvents)).toEqual([expect.objectContaining({ refundId: "rf-1", outcome: "requires_review" })]);
  });

  it("prevents activation when a verified refund arrives before any grant", async () => {
    seed({ receipts: false, allocationState: "paid" });
    const result = await service().recoverRefund(refundRequest());
    expect(result.applied).toEqual({ status: "prevented", allocationId: ALLOCATION_A });
    expect(row(groupPlanAllocations, ALLOCATION_A)).toMatchObject({ state: "refunded", refundedAt: NOW });
    expect(row(groupPlanPaymentComponents, REFERRAL_COMPONENT)?.state).toBe("refunded");
    expect(rows(groupPlanGrantReceipts)).toEqual([]);
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund")).toHaveLength(0);
    // A delayed repeat never re-activates or revokes later.
    const replay = await service().recoverRefund(refundRequest());
    expect(replay.applied).toMatchObject({ status: "duplicate" });
  });

  it("sends a partially spent lot to review instead of taking the balance negative", async () => {
    seed({ spentUnits: 1 });
    const result = await service().recoverRefund(refundRequest());
    expect(result.applied).toEqual({ status: "requires_review", reason: "spent_units" });
    expect(rows(bandedReferralBalances).find(candidate => candidate.userId === CANDIDATE_USER && candidate.level === "mid")?.purchasedRemaining).toBe(1);
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund")).toHaveLength(0);
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 0n, remainingUnits: 2n });
  });

  // D-1358 (GROUP-purchased-spend-reversal): a spend returned by a withdrawal is not spent, so a
  // full refund of the lot revokes the restored units and queues no spent_units review.
  it("revokes the restored units when the only spend was returned before the refund", async () => {
    seed({ spentUnits: 1, reversedSpend: true });
    const result = await service().recoverRefund(refundRequest());
    expect(result.applied).toMatchObject({ status: "revoked", revokeUnits: 2 });
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 2n, remainingUnits: 0n });
    expect(rows(bandedReferralBalances).find(candidate => candidate.userId === CANDIDATE_USER && candidate.level === "mid")?.purchasedRemaining).toBe(0);
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund" && candidate.tokenCount === -2)).toHaveLength(1);
    expect(rows(operationalActivityLogs).some(candidate => candidate.action === GROUP_REFUND_REVIEW_ACTION)).toBe(false);
  });

  it("keeps two allocations funded by the same invoice independent", async () => {
    seed({ secondAllocation: true });
    const first = await service().recoverRefund(refundRequest());
    expect(first.applied).toMatchObject({ status: "revoked", revokeUnits: 2 });
    const second = await service().recoverRefund(refundRequest({ allocationId: ALLOCATION_B }));
    expect(second.applied).toMatchObject({ status: "revoked", revokeUnits: 2 });
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 2n });
    expect(row(groupPlanGrantReceipts, 3)).toMatchObject({ revokedUnits: 2n });
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "withdrawal_refund")).toHaveLength(2);
    expect((await service().recoverRefund(refundRequest())).applied).toMatchObject({ status: "duplicate" });
  });
});

describe("Group cancellation over the locked store", () => {
  const cancelled: GroupProviderSubscription = {
    subscriptionId: SUB, customerId: CUSTOMER, status: "cancelled", currency: "INR",
    currentTermStart: TERM_START, currentTermEnd: TERM_END, nextBillingAt: null, resourceVersion: 3, items: [],
  };
  const scope = { site: SITE, environment: ENVIRONMENT, subscriptionId: SUB };
  const cancel = (subscription: GroupProviderSubscription | null = cancelled) =>
    service({ readSubscription: async () => subscription }).recoverCancelledSubscription(scope);
  const balancesAndLedger = () => [tokenBalances, bandedReferralBalances, groupPlanGrantReceipts, tokenTransactions].map(rows);

  it("cancellation ends only the current included term and keeps purchased units", async () => {
    const result = await cancel();
    expect(result).toEqual({ allocations: 1, endedIncludedUnits: 5 });
    const balance = rows(bandedReferralBalances).find(candidate => candidate.userId === CANDIDATE_USER && candidate.level === "mid");
    expect(balance).toMatchObject({ includedRemaining: 0, includedCycleKey: null, purchasedRemaining: 2 });
    expect(row(groupPlanGrantReceipts, 1)).toMatchObject({ revokedUnits: 5n, remainingUnits: 0n });
    expect(row(groupPlanGrantReceipts, 2)).toMatchObject({ revokedUnits: 0n, remainingUnits: 2n });
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "plan_credit_expiry")).toEqual([
      expect.objectContaining({ tokenCount: -5, referenceType: "group_plan_cancellation" }),
    ]);
    expect(rows(operationalActivityLogs).some(candidate => candidate.action === GROUP_CANCELLATION_ACTION)).toBe(true);
    // Repeated cancellation is idempotent.
    expect(await cancel()).toEqual({ allocations: 1, endedIncludedUnits: 0 });
    expect(rows(tokenTransactions).filter(candidate => candidate.kind === "plan_credit_expiry")).toHaveLength(1);
  });

  it.each([
    ["immediate", TERM_START],
    ["delayed", new Date("2026-12-19T09:15:19.333Z")],
  ] as const)("expires the %s claim's included grants once with their 16-character ledger identities", async (_, claimedAt) => {
    seed({ allocationState: "claimed", receipts: false });
    await mem.db.update(groupPlanAllocations).set({ claimedAt }).where(eq(groupPlanAllocations.id, ALLOCATION_A));
    await mem.db.update(tokenBalances).set({ plan: "free", subscriptionId: null, subscriptionStatus: null,
      subscriptionCurrency: null, subscriptionCurrentTermStart: null, subscriptionCurrentTermEnd: null,
    }).where(eq(tokenBalances.id, WALLET_ID));
    expect(await service({ grantStore }).retryAllocation(ALLOCATION_A)).toMatchObject({ grant: "grant" });
    const grants = rows(tokenTransactions).filter(tx => tx.kind === "plan_grant");
    expect(grants).toHaveLength(2);
    expect(await cancel()).toEqual({ allocations: 1, endedIncludedUnits: 5 });
    const expiries = rows(tokenTransactions).filter(tx => tx.kind === "plan_credit_expiry");
    expect(expiries).toHaveLength(2);
    for (const [level, units] of [["mid", 3], ["senior", 2]] as const) {
      const referenceId = `${ALLOCATION_A}:${level}`;
      const providerTermKey = groupProviderTermKey(SITE, ENVIRONMENT, SUB, claimedAt);
      const sourceCycleKey = groupCycleIdentity(groupIncludedCycleKey(SITE, ENVIRONMENT, SUB, claimedAt, level));
      expect(sourceCycleKey).toHaveLength(16);
      expect(grants.find(tx => tx.referenceId === referenceId)).toMatchObject({ tokenCount: units, sourceCycleKey });
      expect(expiries.find(tx => tx.referenceId === referenceId)).toMatchObject({ tokenCount: -units, sourceCycleKey,
        referenceType: "group_plan_cancellation", userId: CANDIDATE_USER,
        idempotencyKey: groupWithdrawalLedgerKey(ALLOCATION_A, providerTermKey, level) });
      expect(rows(bandedReferralBalances).find(balance => balance.level === level)).toMatchObject({
        includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, purchasedRemaining: level === "mid" ? 2 : 0,
      });
      expect(rows(groupPlanGrantReceipts).find(receipt => receipt.grantKind === "included" && receipt.level === level))
        .toMatchObject({ componentId: PLAN_COMPONENT, providerTermKey,
          remainingUnits: 0n, revokedUnits: BigInt(units) });
    }
    expect(row(tokenBalances, WALLET_ID)).toMatchObject({ monthlyCreditsRemaining: 3, monthlyCycleKey: "2026-12" });
    expect(rows(groupPlanGrantReceipts).find(receipt => receipt.grantKind === "purchased"))
      .toMatchObject({ providerTermKey: LOT_KEY, remainingUnits: 2n, revokedUnits: 0n });
    const after = balancesAndLedger();
    expect(await cancel()).toEqual({ allocations: 1, endedIncludedUnits: 0 });
    expect(balancesAndLedger()).toEqual(after);
    expect(rows(operationalActivityLogs).filter(log => log.action === GROUP_CANCELLATION_ACTION)).toHaveLength(1);
  });

  it.each([2, 5])("expires only the remaining units after %i spends and prevents a later reversal from restoring them", async spent => {
    await db.transaction(async tx => {
      const [wallet] = await tx.select().from(tokenBalances).where(eq(tokenBalances.id, WALLET_ID));
      for (let i = 0; i < spent; i++) {
        const { chargedCost } = await spendBandedReferralTx(tx, { wallet, level: 4, now: NOW,
          meta: { referenceType: "referral_request", referenceId: String(100 + i), idempotencyKey: `spend-${i}` } });
        expect(chargedCost.source[0]).toMatchObject({ bucket: "included", cycleKey: groupCycleIdentity(CYCLE_KEY) });
      }
    });
    const remaining = 5 - spent;
    expect(rows(bandedReferralBalances)[0]?.includedRemaining).toBe(remaining);
    const receipts = rows(groupPlanGrantReceipts);
    expect(await cancel()).toEqual({ allocations: 1, endedIncludedUnits: remaining });
    expect(rows(tokenTransactions).filter(tx => tx.kind === "plan_credit_expiry").map(tx => tx.tokenCount))
      .toEqual(remaining === 0 ? [] : [-remaining]);
    if (remaining === 0) expect(rows(groupPlanGrantReceipts)).toEqual(receipts);
    expect(row(groupPlanGrantReceipts, 1)?.revokedUnits).toBe(BigInt(remaining));
    const reversal = await db.transaction(async tx => {
      const [wallet] = await tx.select().from(tokenBalances).where(eq(tokenBalances.id, WALLET_ID));
      const [debit] = await tx.select().from(tokenTransactions).where(eq(tokenTransactions.kind, "credit_spend")).limit(1);
      return refundBandedDebitTx(tx, wallet, debit, new Date(NOW.getTime() + 1));
    });
    expect(reversal).toEqual({ handled: true, restored: 0, monthly: 3 });
    expect(rows(bandedReferralBalances)[0]).toMatchObject({ includedRemaining: 0, includedCycleKey: null,
      includedExpiresAt: null, purchasedRemaining: 2 });
  });

  async function expectNoExpiry(subscription: GroupProviderSubscription | null = cancelled) {
    const before = balancesAndLedger();
    expect((await cancel(subscription)).endedIncludedUnits).toBe(0);
    expect(balancesAndLedger()).toEqual(before);
    expect(rows(operationalActivityLogs).some(log => log.action === GROUP_CANCELLATION_ACTION)).toBe(false);
  }

  it("leaves a replacement cycle with a nonzero balance intact", async () => {
    await mem.db.update(bandedReferralBalances).set({ includedCycleKey: groupIncludedCycleKey(SITE, ENVIRONMENT, SUB, NOW, "mid") })
      .where(eq(bandedReferralBalances.userId, CANDIDATE_USER));
    await expectNoExpiry();
  });

  it.each([
    ["another component", { componentId: REFERRAL_COMPONENT }],
    ["another claim term", { providerTermKey: groupProviderTermKey(SITE, ENVIRONMENT, SUB, NOW) }],
    ["a missing grant ledger entry", { ledgerTransactionId: null }],
    ["fewer units than the balance", { remainingUnits: 3n }],
  ] as const)("does not debit a matching balance against a receipt for %s", async (_, patch) => {
    const [change] = await mem.db.update(groupPlanGrantReceipts).set(patch).where(eq(groupPlanGrantReceipts.id, 1n));
    expect(change.affectedRows).toBe(1);
    await expectNoExpiry();
  });

  it("does not apply a provider cancellation from a different term to this seat", async () => {
    await expectNoExpiry({ ...cancelled, currentTermStart: new Date("2026-11-19T00:00:00.000Z"), currentTermEnd: TERM_START });
  });

  it.each([{ providerInvoiceId: null }, { paidAt: null }, { termEnd: null }])("requires a settled component with complete payment evidence: %o", async patch => {
    await mem.db.update(groupPlanPaymentComponents).set(patch).where(eq(groupPlanPaymentComponents.id, PLAN_COMPONENT));
    await expectNoExpiry();
  });

  it.each([
    ["another subscription", { subscriptionId: "sub-other" }],
    ["another customer", { customerId: "cust-other" }],
    ["another currency", { currency: "USD" }],
    ["a missing provider term", { currentTermStart: null }],
    ["a stopped renewal (D-1056)", { status: "non_renewing" }],
  ] as const)("keeps the paid seat intact for %s", async (_, patch) => {
    await expectNoExpiry({ ...cancelled, ...patch });
  });

  it.each([{ site: "other-site" }, { environment: "live" }])("rechecks the component scope under lock after a stale lookup: %o", async patch => {
    const store = createGroupPlanRecoveryStore(db);
    vi.spyOn(store, "listSubscriptionAllocations").mockResolvedValue([ALLOCATION_A]);
    await mem.db.update(groupPlanPaymentComponents).set(patch).where(eq(groupPlanPaymentComponents.id, PLAN_COMPONENT));
    const before = balancesAndLedger();
    const recovery = service({ store, readSubscription: async () => cancelled });
    expect((await recovery.recoverCancelledSubscription(scope)).endedIncludedUnits).toBe(0);
    expect(balancesAndLedger()).toEqual(before);
  });

  it("leaves money alone if provider evidence is absent or the read fails", async () => {
    await expectNoExpiry(null);
    const before = balancesAndLedger();
    const recovery = service({ readSubscription: async () => { throw new Error("provider unavailable"); } });
    await expect(recovery.recoverCancelledSubscription(scope)).rejects.toThrow("provider unavailable");
    expect(balancesAndLedger()).toEqual(before);
  });
});

describe("Buyer recovery view and per-component provider recheck", () => {
  it("returns a sanitized recovery view only to the order's own signed-in buyer", async () => {
    const store = createGroupPlanRecoveryStore(mem.db as never);
    const view = await store.readBuyerRecoveryView({ orderId: ORDER, userId: BUYER_USER });
    expect(view).toMatchObject({ orderId: ORDER, state: "complete", currency: "INR", total: REFERRAL_AMOUNT, requiresReview: false });
    expect(view?.allocations).toEqual([{ id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "active" }]);
    expect(JSON.stringify(view)).not.toMatch(/email|candidate|buyer/i);
    expect(await store.readBuyerRecoveryView({ orderId: ORDER, userId: 999 })).toBeNull();
  });

  it("re-reads provider invoice truth through settlement for one bound pending component", async () => {
    seed({ receipts: false, allocationState: "awaiting_payment", orderState: "pending_payment", componentState: "pending_payment" });
    const readInvoice = vi.fn(async () => ({
      invoiceId: INVOICE, customerId: CUSTOMER, subscriptionId: null, status: "paid" as const, currency: "INR" as const,
      total: REFERRAL_AMOUNT, amountPaid: REFERRAL_AMOUNT, amountDue: 0, paidAt: TERM_START, resourceVersion: 1,
      paid: true, lineItemsNextOffset: null,
      lineItems: [{
        lineItemId: "li-1", entityId: EXTRAS_ITEM, entityType: "addon", quantity: 2, amount: REFERRAL_AMOUNT,
        unitAmount: null, discountAmount: null, taxAmount: null, pricingModel: null, dateFrom: null, dateTo: null, subscriptionId: null,
      }],
    }));
    const svc = service({
      paymentStore: createGroupPlanPaymentStore(mem.db as never),
      readInvoice,
      readSubscription: async () => null,
    });
    const result = await svc.recoverComponentPayment(REFERRAL_COMPONENT, "return");
    expect(result).toEqual({ status: "settled" });
    expect(readInvoice).toHaveBeenCalledWith(SITE, ENVIRONMENT, INVOICE);
    expect(row(groupPlanPaymentComponents, REFERRAL_COMPONENT)).toMatchObject({ state: "paid" });
    expect(row(groupPlanAllocations, ALLOCATION_A)).toMatchObject({ state: "paid" });
    // A paid component is not re-read on a second buyer recovery call.
    expect(await svc.recoverComponentPayment(REFERRAL_COMPONENT, "return")).toEqual({ status: "skipped", reason: "not_payable" });
  });

  it("skips unknown or unbound components without touching the provider", async () => {
    const readInvoice = vi.fn(async () => null);
    const svc = service({ paymentStore: createGroupPlanPaymentStore(mem.db as never), readInvoice });
    expect(await svc.recoverComponentPayment("99999999-9999-4999-8999-999999999999")).toEqual({ status: "skipped", reason: "no_provider_binding" });
    expect(readInvoice).not.toHaveBeenCalled();
  });
});

describe("Bounded Group recovery batches and review queue", () => {
  it("retries only claimed paid allocations, applies the grant once, and records one bounded batch activity", async () => {
    seed({ receipts: false, allocationState: "claimed" });
    const svc = service({ grantStore });
    const first = await svc.runBatch({ limit: 1 });
    expect(first).toMatchObject({ allocationsRetried: 1, grantsApplied: 1 });
    expect(row(groupPlanAllocations, ALLOCATION_A)?.state).toBe("active");
    const receiptsAfter = rows(groupPlanGrantReceipts).length;
    expect(receiptsAfter).toBeGreaterThan(0);
    const second = await svc.runBatch({ limit: 1 });
    expect(second).toMatchObject({ allocationsRetried: 0, grantsApplied: 0 });
    expect(rows(groupPlanGrantReceipts)).toHaveLength(receiptsAfter);
    expect(rows(operationalActivityLogs).filter(candidate => candidate.action === "group.recovery.batch")).toHaveLength(2);
  });

  it("enqueues a paid allocation with no activation obligation before sending due emails (GROUP-qa gap 4)", async () => {
    seed({ receipts: false, allocationState: "paid" });
    const enqueued: string[] = [];
    let dueCalls = 0;
    const svc = service({
      notifications: {
        enqueuePaidActivation: async (allocationId: string) => ({ status: "enqueued", allocationId }),
        enqueueMissingPaid: async () => { enqueued.push(ALLOCATION_A); return 1; },
        runDue: async () => { dueCalls += 1; return { claimed: 1, sent: 1, failed: 0, unknown: 0, review: 0, deferred: 0, skipped: 0, stale: 0 }; },
        readStatus: async () => null,
        readReviewQueue: async () => [],
      },
    });
    const summary = await svc.runBatch({ limit: 5 });
    expect(summary.activationRuns).toBe(1);
    expect(enqueued).toEqual([ALLOCATION_A]);
    expect(dueCalls).toBe(1);
  });

  it("lists allocation review and activation-email review rows for the admin queue", async () => {
    seed({ allocationState: "requires_review", outboxReview: true });
    const items = await createGroupPlanRecoveryStore(mem.db as never).listReviewItems(10);
    expect(items).toHaveLength(2);
    expect(items.find(item => item.kind === "activation_email")).toMatchObject({ id: "77", allocationId: ALLOCATION_A, state: "review", reason: "delivery_failed" });
    expect(items.find(item => item.kind === "allocation")).toMatchObject({ id: ALLOCATION_A, state: "requires_review" });
  });

  it("records an admin acknowledgement as an immutable activity row and nothing else", async () => {
    const store = createGroupPlanRecoveryStore(mem.db as never);
    const before = rows(groupPlanAllocations);
    const svc = service({ store });
    await svc.acknowledgeReview({ allocationId: ALLOCATION_A, actorUserId: BUYER_USER, note: "Checked with provider" });
    expect(rows(groupPlanAllocations)).toEqual(before);
    expect(rows(operationalActivityLogs)).toEqual([expect.objectContaining({
      actorUserId: BUYER_USER, action: "group.review.acknowledged", outcome: "success",
      resourceType: "group_plan_allocation", resourceId: ALLOCATION_A,
    })]);
  });
});
