// AGENT-ACT-checkout-recovery (D-443, D-475): an agent that prepared a hosted checkout
// confirms the completed payment through the same owner-scoped provider-page recovery
// the person's return routes run (/api/chargebee/subscription-recovery and
// /api/chargebee/credit-recovery), and reads the typed outcome immediately:
// activated / credited / pending / cancelled / requires_review. Only the calling
// grant's own proposal is ever read; replay never credits twice.
import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentCheckoutProposals,
  agentReferralSpends,
  assistantApprovals,
  bandedCheckoutIntents,
  seekerAgentControls,
  seekerAgentGrants,
  users,
} from "../drizzle/schema";
import {
  AGENT_CHECKOUT_CONFIRM_SCOPE_ERROR,
  agentCheckoutConfirmResultSchema,
  agentCheckoutProposalViewSchema,
} from "../shared/agentPaymentGrants";
import { bandedReferralRecovery, createAgentPaymentRouteDeps, type AgentPaymentRouteDeps } from "./agentPaymentGrants";
import type { CheckoutRecoveryDeps, PaymentRecoveryRow, SubscriptionCheckoutIntentRecoveryRow } from "./checkoutRecovery";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type DraftRow, type EventRow, type GrantRow, type SeekerAgentStore } from "./seekerAgentRoutes";

const dbStore = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
  ...values,
});

const NOW = new Date("2026-01-02T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const USER = 7;
const OTHER_USER = 8;
const GRANT = 11;
const OTHER_GRANT = 12;
const KEY = `swa_${"c".repeat(64)}`;
const UUID_A = "33333333-3333-4333-8333-333333333333";
const PLAN_PRICE = { currency: "USD", itemPriceId: "skipwait_early_to_mid_monthly-USD", amount: 499 };
const REFERRAL_PRICE = { currency: "INR", amount: 22900 };

const grantRow = (over: Row = {}): GrantRow => full(seekerAgentGrants, {
  id: GRANT, userId: USER, name: "checkout-bot", keyPrefix: "swa_cccccccc", keyHash: "hash",
  canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + 7 * HOUR), revokedAt: null, lastUsedAt: null,
  createdAt: NOW, updatedAt: NOW,
  paymentScopes: ["checkout:prepare"], allowPaidBalanceSpend: false, maxReferralsPerGrant: 0, paidReferralsSpent: 0,
  allowedBands: ["mid"], allowedPlanIds: ["early_to_mid"],
  ...over,
}) as unknown as GrantRow;

const planProposal = (over: Row = {}): Row => full(agentCheckoutProposals, {
  id: 41, userId: USER, grantId: GRANT, idempotencyKey: UUID_A, bodyHash: "hash", approvalId: 51,
  site: "test", kind: "plan", planId: "early_to_mid", billingRoute: "INTL", currency: PLAN_PRICE.currency,
  expectedTotal: PLAN_PRICE.amount, checkoutIntentId: "bp_intent_1", hostedPageId: "hp_plan_1",
  checkoutUrl: "https://example-test.chargebee.com/pages/v3/hp_plan_1/checkout",
  status: "awaiting_human_checkout", failureReason: null, createdAt: NOW, updatedAt: NOW,
  ...over,
});

const referralProposal = (over: Row = {}): Row => planProposal({
  id: 42, approvalId: 52, kind: "referral", planId: null, billingRoute: "IN", currency: REFERRAL_PRICE.currency,
  expectedTotal: REFERRAL_PRICE.amount, checkoutIntentId: "br_intent_1", hostedPageId: "hp_ref_1",
  checkoutUrl: "https://example-test.chargebee.com/pages/v3/hp_ref_1/checkout",
  ...over,
});

const planIntent = (over: Partial<SubscriptionCheckoutIntentRecoveryRow> = {}): SubscriptionCheckoutIntentRecoveryRow => ({
  hostedPageId: "hp_plan_1", checkoutIntentId: "bp_intent_1", userId: USER, role: "job_seeker", plan: "early_to_mid",
  itemPriceId: PLAN_PRICE.itemPriceId, currency: PLAN_PRICE.currency, status: "pending", failureReason: null, site: "test", ...over,
});

const succeededSubscriptionPage = {
  hostedPageId: "hp_plan_1", state: "succeeded", passThruContent: "bp_intent_1", subscriptionId: "sub_1", customerId: "cust_1",
  subscription: {
    id: "sub_1", customerId: "cust_1", status: "active", currency: PLAN_PRICE.currency, itemPriceId: PLAN_PRICE.itemPriceId,
    currentTermStart: new Date("2026-01-02T00:00:00Z"), currentTermEnd: new Date("2026-02-01T00:00:00Z"), resourceVersion: 5,
  },
};

const paymentRow = (over: Partial<PaymentRecoveryRow> = {}): PaymentRecoveryRow => ({
  id: 61, status: "pending", hostedPageId: "hp_ref_1", checkoutIntentId: "br_intent_1", tokenCount: 0,
  amount: REFERRAL_PRICE.amount, currency: REFERRAL_PRICE.currency, reconciliationReason: null, ...over,
});

const paidReferralPage = (over: Record<string, unknown> = {}) => ({
  hostedPageId: "hp_ref_1", invoiceId: "inv_ref_1", passThruContent: "br_intent_1", amount: REFERRAL_PRICE.amount,
  currency: REFERRAL_PRICE.currency, pageState: "succeeded", invoiceStatus: "paid", paymentStatus: "paid", paid: true, ...over,
});

/** Mutable recovery fake: each call sees what earlier calls "wrote", so replay is idempotent as in the database. */
function recoveryFakes() {
  let intent: SubscriptionCheckoutIntentRecoveryRow | undefined = planIntent();
  let payment: PaymentRecoveryRow | undefined = paymentRow();
  const spies = {
    getSubscriptionCheckoutIntent: vi.fn(async () => intent),
    retrieveCheckout: vi.fn(async () => succeededSubscriptionPage as never),
    markSubscriptionCheckoutIntentCancelled: vi.fn(async () => { if (intent) intent = { ...intent, status: "cancelled" }; }),
    markSubscriptionCheckoutIntentReview: vi.fn(async (_hp: string, reason: string) => { if (intent) intent = { ...intent, failureReason: reason }; }),
    applySubscriptionEvent: vi.fn(async () => { if (intent) intent = { ...intent, status: "activated" }; return { status: "applied" }; }),
    alertRetiredPlanEvent: vi.fn(async () => undefined),
    getPaymentRecovery: vi.fn(async () => payment),
    retrieveHostedPage: vi.fn(async () => paidReferralPage() as never),
    markPaymentForReview: vi.fn(async (_id: number, reason: string) => { if (payment) payment = { ...payment, status: "requires_review", reconciliationReason: reason }; }),
    alertPaymentReview: vi.fn(async () => undefined),
    fulfillPayment: vi.fn(async () => { if (payment) payment = { ...payment, status: "credited" }; return { status: "credited" }; }),
    getCreditSummary: vi.fn(async () => ({ totalAvailable: 3 })),
    recordActivity: vi.fn(async () => undefined),
  };
  return {
    spies,
    setIntent: (next: SubscriptionCheckoutIntentRecoveryRow | undefined) => { intent = next; },
    setPayment: (next: PaymentRecoveryRow | undefined) => { payment = next; },
  };
}

function resetDb(seed: { grants?: Row[]; proposals?: Row[]; controls?: Row[]; banded?: Row[] } = {}) {
  dbStore.reset([
    [users, [full(users, { id: USER, name: "Asha Rao", email: "asha@example.test" })]],
    [seekerAgentGrants, seed.grants ?? [grantRow() as unknown as Row]],
    [seekerAgentControls, seed.controls ?? []],
    [assistantApprovals, []],
    [agentCheckoutProposals, seed.proposals ?? []],
    [agentReferralSpends, []],
    [bandedCheckoutIntents, seed.banded ?? []],
  ]);
}

function fakeAgentStore(getGrant: () => GrantRow): { store: SeekerAgentStore; events: EventRow[] } {
  const events: EventRow[] = [];
  const store = {
    createGrant: async () => { throw new Error("not used"); },
    listGrants: async () => [getGrant()],
    getGrantForUser: async (userId: number, id: number) => (userId === USER && id === GRANT ? getGrant() : undefined),
    findGrantByKeyHash: async () => getGrant(),
    revokeGrant: async () => true,
    setAutoSend: async () => true,
    touchLastUsed: async () => undefined,
    isPaused: async () => dbStore.rows(seekerAgentControls).some(row => row.userId === USER && row.pausedAt !== null),
    setPaused: async () => undefined,
    createDraft: async input => ({ id: 1, status: "draft", createdAt: NOW, ...(input as object) } as DraftRow),
    listDraftsByGrant: async () => [],
    getDraftForGrant: async () => undefined,
    createSendRequest: async input => ({ id: 1, expiresAt: (input as { expiresAt: Date }).expiresAt }),
    sumDraftCreditsSince: async () => 0,
    countDraftsSince: async () => 0,
    listEvents: async () => events,
    recordEvent: async (input: { userId: number; grantId: number | null; agentName: string; action: string; outcome: string; detail?: string | null }) => { events.push({ id: events.length + 1, createdAt: NOW, detail: null, ...input } as EventRow); },
  } as unknown as SeekerAgentStore;
  return { store, events };
}

function makeApp(options: {
  payments: AgentPaymentRouteDeps;
  enabled?: boolean;
  grant?: () => GrantRow;
}) {
  const { store, events } = fakeAgentStore(options.grant ?? (() => dbStore.rows(seekerAgentGrants)[0] as unknown as GrantRow));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    autoSendEnabled: () => false,
    allowedUser: userId => userId === USER,
    resolveIdentity: async () => ({ account: { id: USER } }),
    store,
    listCompanies: async () => [],
    prices: async (_req, region) => ({ region, currency: "USD", free: { openRequests: 3, creditsPerMonth: 3 }, plans: [], packs: [], sessions: [] } as never),
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    agentPayments: options.payments,
    now: () => NOW.getTime(),
  } as never);
  return { app, events };
}

function confirmApp(options: { recovery?: ReturnType<typeof recoveryFakes>; grant?: () => GrantRow; paymentsEnabled?: boolean; enabled?: boolean } = {}) {
  const recovery = options.recovery ?? recoveryFakes();
  const payments = createAgentPaymentRouteDeps(async () => dbStore.db as never, {
    enabled: () => options.paymentsEnabled ?? true,
    checkout: () => ({ checkout: {} as never, recovery: recovery.spies as unknown as CheckoutRecoveryDeps }),
  });
  const { app, events } = makeApp({ payments, enabled: options.enabled, grant: options.grant });
  return { app, recovery, events };
}

const sendConfirm = (app: express.Express, body: unknown, key = KEY) => request(app).post("/api/agent/v1/checkout-intent/confirm").set("Authorization", `Bearer ${key}`).send(body);
const readProposal = (app: express.Express, approvalId: number | string, key = KEY) => request(app).get(`/api/agent/v1/checkout-intent/${approvalId}`).set("Authorization", `Bearer ${key}`);

beforeEach(() => {
  resetDb();
  resetAgentCallWindowsForTest();
});
afterEach(() => resetAgentCallWindowsForTest());

describe("POST /api/agent/v1/checkout-intent/confirm: plan checkouts recover through the shared subscription path", () => {
  it("activates a succeeded plan page once and a replay reads the activated state without a second grant", async () => {
    resetDb({ proposals: [planProposal()] });
    const { app, recovery } = confirmApp();
    const first = await sendConfirm(app, { approvalId: 51 });
    expect(first.status).toBe(200);
    expect(agentCheckoutConfirmResultSchema.parse(first.body)).toEqual({ status: "activated", approvalId: 51, hostedPageId: "hp_plan_1" });
    expect(recovery.spies.applySubscriptionEvent).toHaveBeenCalledTimes(1);
    expect(recovery.spies.applySubscriptionEvent.mock.calls[0]?.[0]).toMatchObject({
      eventId: "hosted_page:hp_plan_1", hostedPageId: "hp_plan_1", passThruContent: "bp_intent_1",
      subscriptionId: "sub_1", status: "active", currency: "USD", itemPriceId: PLAN_PRICE.itemPriceId,
    });

    const replay = await sendConfirm(app, { approvalId: 51 });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: "activated", approvalId: 51, hostedPageId: "hp_plan_1" });
    expect(recovery.spies.applySubscriptionEvent).toHaveBeenCalledTimes(1);
    expect(recovery.spies.retrieveCheckout).toHaveBeenCalledTimes(1);
  });

  it("confirms by hostedPageId too and answers pending, cancelled and requires_review from the provider page", async () => {
    resetDb({ proposals: [planProposal()] });
    const { app, recovery } = confirmApp();
    recovery.spies.retrieveCheckout.mockResolvedValueOnce({ ...succeededSubscriptionPage, state: "acknowledged" } as never);
    const pending = await sendConfirm(app, { hostedPageId: "hp_plan_1" });
    expect(pending.status).toBe(200);
    expect(pending.body.status).toBe("pending");
    expect(recovery.spies.applySubscriptionEvent).not.toHaveBeenCalled();

    recovery.spies.retrieveCheckout.mockResolvedValueOnce({ ...succeededSubscriptionPage, state: "cancelled" } as never);
    const cancelled = await sendConfirm(app, { approvalId: 51 });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(recovery.spies.markSubscriptionCheckoutIntentCancelled).toHaveBeenCalledWith("hp_plan_1", "checkout_expired");

    recovery.setIntent(planIntent());
    recovery.spies.retrieveCheckout.mockResolvedValueOnce({
      ...succeededSubscriptionPage,
      subscription: { ...succeededSubscriptionPage.subscription, status: "cancelled" },
    } as never);
    const review = await sendConfirm(app, { approvalId: 51 });
    expect(review.status).toBe(200);
    expect(review.body.status).toBe("requires_review");
    expect(recovery.spies.applySubscriptionEvent).not.toHaveBeenCalled();
    expect(recovery.spies.markSubscriptionCheckoutIntentReview).toHaveBeenCalledWith("hp_plan_1", "review_status");
    expect(recovery.spies.alertRetiredPlanEvent).toHaveBeenCalledTimes(1);
  });

  it("refuses a provider page that disagrees with the intent as requires_review, alerting and granting nothing", async () => {
    resetDb({ proposals: [planProposal()] });
    const { app, recovery } = confirmApp();
    recovery.spies.retrieveCheckout.mockResolvedValueOnce({ ...succeededSubscriptionPage, passThruContent: "bp_OTHER" } as never);
    const response = await sendConfirm(app, { approvalId: 51 });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("requires_review");
    expect(recovery.spies.applySubscriptionEvent).not.toHaveBeenCalled();
    expect(recovery.spies.markSubscriptionCheckoutIntentReview).toHaveBeenCalledWith("hp_plan_1", "review_mismatch");
    expect(recovery.spies.alertRetiredPlanEvent).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/agent/v1/checkout-intent/confirm: extra-referral checkouts recover through the shared credit path", () => {
  it("credits a paid owned referral page once with the hosted_page event id and a replay never credits twice", async () => {
    resetDb({ proposals: [referralProposal()] });
    const { app, recovery } = confirmApp();
    const first = await sendConfirm(app, { approvalId: 52 });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ status: "credited", approvalId: 52, hostedPageId: "hp_ref_1" });
    expect(recovery.spies.fulfillPayment).toHaveBeenCalledTimes(1);
    expect(recovery.spies.fulfillPayment.mock.calls[0]?.[0]).toMatchObject({
      eventId: "hosted_page:hp_ref_1", hostedPageId: "hp_ref_1", invoiceId: "inv_ref_1",
      passThruContent: "br_intent_1", amount: REFERRAL_PRICE.amount, currency: "INR", site: "test",
    });

    const replay = await sendConfirm(app, { hostedPageId: "hp_ref_1" });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: "credited", approvalId: 52, hostedPageId: "hp_ref_1" });
    expect(recovery.spies.fulfillPayment).toHaveBeenCalledTimes(1);
  });

  it("answers pending for an unpaid page and requires_review with an alert for a mismatched amount, crediting nothing", async () => {
    resetDb({ proposals: [referralProposal()] });
    const { app, recovery } = confirmApp();
    recovery.spies.retrieveHostedPage.mockResolvedValueOnce(paidReferralPage({ paid: false }) as never);
    const pending = await sendConfirm(app, { approvalId: 52 });
    expect(pending.status).toBe(200);
    expect(pending.body.status).toBe("pending");
    expect(recovery.spies.fulfillPayment).not.toHaveBeenCalled();

    recovery.spies.retrieveHostedPage.mockResolvedValueOnce(paidReferralPage({ amount: 19900 }) as never);
    const mismatch = await sendConfirm(app, { approvalId: 52 });
    expect(mismatch.status).toBe(200);
    expect(mismatch.body.status).toBe("requires_review");
    expect(recovery.spies.fulfillPayment).not.toHaveBeenCalled();
    expect(recovery.spies.markPaymentForReview).toHaveBeenCalledWith(61, "provider_page_mismatch", { invoiceId: "inv_ref_1", paidAmount: 19900, paidCurrency: "INR" });
    expect(recovery.spies.alertPaymentReview).toHaveBeenCalledTimes(1);
  });

  it("answers requires_review when the fulfilment path refuses the payment", async () => {
    resetDb({ proposals: [referralProposal()] });
    const { app, recovery } = confirmApp();
    recovery.spies.fulfillPayment.mockResolvedValueOnce({ status: "requires_review", reason: "amount_mismatch" } as never);
    const response = await sendConfirm(app, { approvalId: 52 });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("requires_review");
    expect(recovery.spies.markPaymentForReview).toHaveBeenCalledWith(61, "reconciliation_rejected", { invoiceId: "inv_ref_1", paidAmount: REFERRAL_PRICE.amount, paidCurrency: "INR" });
  });
});

describe("POST /api/agent/v1/checkout-intent/confirm: ownership, scope and switches", () => {
  it("answers another user's or another grant's proposal 404 and never reads or credits it", async () => {
    resetDb({ proposals: [planProposal({ userId: OTHER_USER }), planProposal({ id: 43, approvalId: 53, grantId: OTHER_GRANT })] });
    const { app, recovery } = confirmApp();
    const otherUser = await sendConfirm(app, { approvalId: 51 });
    expect(otherUser.status).toBe(404);
    const otherGrant = await sendConfirm(app, { approvalId: 53 });
    expect(otherGrant.status).toBe(404);
    const byPage = await sendConfirm(app, { hostedPageId: "hp_plan_1" });
    expect(byPage.status).toBe(404);
    expect(recovery.spies.getSubscriptionCheckoutIntent).not.toHaveBeenCalled();
    expect(recovery.spies.applySubscriptionEvent).not.toHaveBeenCalled();
    expect(recovery.spies.retrieveCheckout).not.toHaveBeenCalled();
  });

  it("refuses without the send scope and records the denial", async () => {
    resetDb({ proposals: [planProposal()], grants: [grantRow({ canSend: false }) as unknown as Row] });
    const { app, recovery, events } = confirmApp();
    const response = await sendConfirm(app, { approvalId: 51 });
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: AGENT_CHECKOUT_CONFIRM_SCOPE_ERROR, code: "checkout_confirm_scope"});
    expect(events.some(event => event.action === "agent.checkout_intent_confirm" && event.outcome === "denied")).toBe(true);
    expect(recovery.spies.getSubscriptionCheckoutIntent).not.toHaveBeenCalled();
  });

  it("answers 400 unless exactly one of approvalId or hostedPageId is sent", async () => {
    resetDb({ proposals: [planProposal()] });
    const { app } = confirmApp();
    expect((await sendConfirm(app, {})).status).toBe(400);
    expect((await sendConfirm(app, { approvalId: 51, hostedPageId: "hp_plan_1" })).status).toBe(400);
    expect((await sendConfirm(app, { approvalId: 51, extra: true })).status).toBe(400);
  });

  it("answers 409 while the proposal is still creating or failed, and 404 while the switches are off or unauthenticated", async () => {
    resetDb({ proposals: [planProposal({ status: "creating", hostedPageId: null, checkoutUrl: null })] });
    const creating = confirmApp();
    const creatingResponse = await sendConfirm(creating.app, { approvalId: 51 });
    expect(creatingResponse.status).toBe(409);
    expect(creatingResponse.body.code).toBe("checkout_in_progress");

    resetDb({ proposals: [planProposal({ status: "failed", hostedPageId: null, checkoutUrl: null })] });
    const failedResponse = await sendConfirm(confirmApp().app, { approvalId: 51 });
    expect(failedResponse.status).toBe(409);
    expect(failedResponse.body.code).toBe("checkout_failed");

    resetDb({ proposals: [planProposal()] });
    resetAgentCallWindowsForTest();
    expect((await sendConfirm(confirmApp({ enabled: false }).app, { approvalId: 51 })).status).toBe(404);
    expect((await sendConfirm(confirmApp({ paymentsEnabled: false }).app, { approvalId: 51 })).status).toBe(404);
    expect((await request(confirmApp().app).post("/api/agent/v1/checkout-intent/confirm").send({ approvalId: 51 })).status).toBe(401);
  });
});

describe("GET /api/agent/v1/checkout-intent/:approvalId: the grant's own proposal status", () => {
  it("reads the own proposal's prepare status and hosted page, and answers another grant's or malformed id 404", async () => {
    resetDb({ proposals: [planProposal(), referralProposal(), planProposal({ id: 43, approvalId: 53, grantId: OTHER_GRANT })] });
    const { app, recovery } = confirmApp();
    const own = await readProposal(app, 51);
    expect(own.status).toBe(200);
    expect(agentCheckoutProposalViewSchema.parse(own.body)).toEqual({
      approvalId: 51, kind: "plan", status: "awaiting_human_checkout",
      hostedPageId: "hp_plan_1", checkoutUrl: "https://example-test.chargebee.com/pages/v3/hp_plan_1/checkout",
    });
    const referral = await readProposal(app, 52);
    expect(referral.status).toBe(200);
    expect(referral.body).toMatchObject({ approvalId: 52, kind: "referral", status: "awaiting_human_checkout", hostedPageId: "hp_ref_1" });
    expect((await readProposal(app, 53)).status).toBe(404);
    expect((await readProposal(app, "zz")).status).toBe(404);
    expect(recovery.spies.getSubscriptionCheckoutIntent).not.toHaveBeenCalled();
    expect(recovery.spies.getPaymentRecovery).not.toHaveBeenCalled();
  });
});

describe("bandedReferralRecovery: a banded extra-referral row read as the credit recovery contract", () => {
  const bandedIntentRow = (over: Row = {}): Row => full(bandedCheckoutIntents, {
    id: 81, site: "test", checkoutIntentId: "br_intent_1", userId: USER, kind: "referral", planId: null,
    billingRoute: "IN", currency: "INR", expectedTotal: REFERRAL_PRICE.amount, fingerprint: "fp", cart: {},
    hostedPageId: "hp_ref_1", invoiceId: null, subscriptionId: null, status: "pending", failureReason: null,
    createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, lastCheckedAt: null, fulfilledAt: null,
    ...over,
  });

  it("maps the payer's own referral intent status and refuses another owner, another role or a plan intent", async () => {
    resetDb({ banded: [bandedIntentRow()] });
    const db = dbStore.db as never;
    expect(await bandedReferralRecovery(db, USER, "job_seeker", "hp_ref_1")).toEqual({
      id: 81, status: "pending", hostedPageId: "hp_ref_1", checkoutIntentId: "br_intent_1", tokenCount: 0,
      amount: REFERRAL_PRICE.amount, currency: "INR", reconciliationReason: null,
    });
    expect(await bandedReferralRecovery(db, OTHER_USER, "job_seeker", "hp_ref_1")).toBeUndefined();
    expect(await bandedReferralRecovery(db, USER, "referrer", "hp_ref_1")).toBeUndefined();
    expect(await bandedReferralRecovery(db, USER, "job_seeker", "hp_unknown")).toBeUndefined();

    resetDb({ banded: [bandedIntentRow({ status: "fulfilled", fulfilledAt: NOW })] });
    expect((await bandedReferralRecovery(db, USER, "job_seeker", "hp_ref_1"))?.status).toBe("credited");

    resetDb({ banded: [bandedIntentRow({ status: "requires_review", failureReason: "review_mismatch" })] });
    const review = await bandedReferralRecovery(db, USER, "job_seeker", "hp_ref_1");
    expect(review?.status).toBe("requires_review");
    expect(review?.reconciliationReason).toBe("review_mismatch");

    resetDb({ banded: [bandedIntentRow({ kind: "plan", checkoutIntentId: "bp_intent_9", hostedPageId: "hp_plan_9" })] });
    expect(await bandedReferralRecovery(db, USER, "job_seeker", "hp_plan_9")).toBeUndefined();
  });
});
