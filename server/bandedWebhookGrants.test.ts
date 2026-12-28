import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bandedCheckoutIntents,
  bandedFoundingCounters,
  bandedFoundingMemberships,
  bandedReferralBalances,
  billingReviewOutbox,
  operationalActivityLogs,
  paymentFulfillments,
  subscriptionCheckoutIntents,
  subscriptionEvents,
  tokenBalances,
  tokenTransactions,
} from "../drizzle/schema";
import { applyChargebeePaymentRefund, applyChargebeeSubscriptionEvent, fulfillChargebeePayment } from "./db";
import { bandedCheckoutIntentId } from "./bandedCheckout";
import { bandedIntentFingerprint, type BandedCart } from "../shared/bandedGrants";
import { bandedReferralItemPriceId } from "../shared/bandedCatalog";

import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

vi.mock("./chargebeeEnvironment", () => ({
  resolveChargebeeRuntime: () => ({ environment: "test", site: "fixture-test", apiKey: "fixture-key" }),
  resolveBillingEnvironment: () => "test",
}));

const dialect = new MySqlDialect();

function matches(condition: any, row: object): boolean {
  if (!condition) return true;
  try {
    const query = dialect.sqlToQuery(condition as SQL);
    let paramIdx = 0;
    const parts = query.sql.split(/\band\b/i);
    for (const part of parts) {
      const eqMatch = /`[^`]+`\.`([^`]+)`\s*=\s*\?/i.exec(part);
      if (eqMatch) {
        const col = eqMatch[1];
        const expected = query.params[paramIdx++];
        if ((row as Record<string, unknown>)[col] !== expected) return false;
        continue;
      }
      const likeMatch = /`[^`]+`\.`([^`]+)`\s*like\s*\?/i.exec(part);
      if (likeMatch) {
        const col = likeMatch[1];
        const expected = String(query.params[paramIdx++] ?? "").replace(/%$/, "");
        const actual = String((row as Record<string, unknown>)[col] ?? "");
        if (!actual.startsWith(expected)) return false;
        continue;
      }
    }
    return true;
  } catch {
    return true;
  }
}

const NOW = new Date("2026-11-23T10:00:00.000Z");
const TERM_START = new Date("2026-11-23T00:00:00.000Z");
const TERM_END = new Date("2026-12-23T00:00:00.000Z");

let tables: Record<string, any[]>;

function fixtureDatabase() {
  const getTableRows = (table: unknown): any[] => {
    if (table === tokenBalances) return tables.tokenBalances;
    if (table === subscriptionEvents) return tables.subscriptionEvents;
    if (table === subscriptionCheckoutIntents) return tables.subscriptionCheckoutIntents;
    if (table === bandedCheckoutIntents) return tables.bandedCheckoutIntents;
    if (table === bandedFoundingCounters) return tables.bandedFoundingCounters;
    if (table === bandedFoundingMemberships) return tables.bandedFoundingMemberships;
    if (table === bandedReferralBalances) return tables.bandedReferralBalances;
    if (table === tokenTransactions) return tables.tokenTransactions;
    if (table === paymentFulfillments) return tables.paymentFulfillments;
    if (table === billingReviewOutbox) return tables.billingReviewOutbox;
    if (table === operationalActivityLogs) return tables.operationalActivityLogs;
    return [];
  };

  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        where: (condition: any) => ({
          limit: (n: number) => {
            const rows = getTableRows(table).filter(r => matches(condition, r));
            const filtered = rows.slice(0, n);
            return {
              then: (resolve: (v: any) => any) => Promise.resolve(filtered).then(resolve),
              for: async () => filtered,
            };
          },
          orderBy: () => ({
            limit: (n: number) => {
              const rows = getTableRows(table).filter(r => matches(condition, r));
              const filtered = rows.slice(0, n);
              return {
                then: (resolve: (v: any) => any) => Promise.resolve(filtered).then(resolve),
                for: async () => filtered,
              };
            },
            then: (resolve: (v: any) => any) => Promise.resolve(getTableRows(table).filter(r => matches(condition, r))).then(resolve),
          }),
          then: (resolve: (v: any) => any) => Promise.resolve(getTableRows(table).filter(r => matches(condition, r))).then(resolve),
        }),
        limit: (n: number) => Promise.resolve(getTableRows(table).slice(0, n)),
        then: (resolve: (v: any) => any) => Promise.resolve(getTableRows(table)).then(resolve),
      }),
    }),
    insert: (table: unknown) => ({
      values: (row: any) => {
        const rows = getTableRows(table);
        const id = rows.length + 1;
        const inserted = { id, ...row };
        rows.push(inserted);
        return {
          onDuplicateKeyUpdate: async () => [{ affectedRows: 1, insertId: id }],
          then: (resolve: (v: any) => any) => Promise.resolve([{ affectedRows: 1, insertId: id }]).then(resolve),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: any) => ({
        where: () => {
          const rows = getTableRows(table);
          for (const row of rows) {
            Object.assign(row, patch);
          }
          return Promise.resolve([{ affectedRows: rows.length }]);
        },
      }),
    }),
  };

  return {
    transaction: async (cb: (txArg: any) => Promise<any>) => cb(tx),
    select: tx.select,
    insert: tx.insert,
    update: tx.update,
  };
}

beforeEach(() => {
  vi.stubEnv("BILLING_ENV", "test");
  vi.stubEnv("CHARGEBEE_SITE", "fixture-test");
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");

  tables = {
    tokenBalances: [
      {
        id: 1,
        userId: 77,
        role: "job_seeker",
        plan: "free",
        balance: 0,
        monthlyAllowance: 3,
        monthlyCreditsRemaining: 3,
        monthlyCycleKey: "2026-11",
        subscriptionId: null,
        subscriptionStatus: null,
        subscriptionCurrentTermStart: null,
        subscriptionCurrentTermEnd: null,
        subscriptionResourceVersion: null,
      },
    ],
    subscriptionEvents: [],
    subscriptionCheckoutIntents: [
      {
        id: 1,
        userId: 77,
        role: "job_seeker",
        plan: "early_to_mid",
        hostedPageId: "hp_plan_001",
        checkoutIntentId: "bp_intent_001",
        itemPriceId: "skipwait_early_to_mid_monthly-INR",
        amount: 299900,
        currency: "INR",
        status: "pending",
      },
    ],
    bandedCheckoutIntents: [],
    bandedFoundingCounters: [
      { id: 1, site: "test", planId: "early_to_mid", issuedCount: 0, reservedCount: 1, updatedAt: NOW },
    ],
    bandedFoundingMemberships: [
      {
        id: 1,
        site: "test",
        planId: "early_to_mid",
        userId: 77,
        checkoutIntentId: "bp_intent_001",
        status: "reserved",
        issuedSequence: null,
        subscriptionId: null,
        expiresAt: new Date(NOW.getTime() + 6 * 3600_000),
        createdAt: NOW,
      },
    ],
    bandedReferralBalances: [],
    tokenTransactions: [],
    paymentFulfillments: [],
    billingReviewOutbox: [],
    operationalActivityLogs: [],
  };

  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDatabase());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("banded webhook fulfillment", () => {
  it("activates a banded plan subscription, issues founding place, and grants included referrals", async () => {
    const userId = 77;
    const checkoutIntentId = "bp_intent_001";
    const hostedPageId = "hp_plan_001";
    const subscriptionId = "sub_banded_001";

    const result = await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_created_001",
      eventType: "subscription_created",
      hostedPageId,
      passThruContent: checkoutIntentId,
      subscriptionId,
      plan: "early_to_mid",
      status: "active",
      currency: "INR",
      currentTermStart: TERM_START,
      currentTermEnd: TERM_END,
      resourceVersion: 1,
    });

    expect(result).toMatchObject({ status: "applied", plan: "early_to_mid" });
    expect(tables.subscriptionEvents).toHaveLength(1);

    // Duplicate delivery is idempotent
    const replay = await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_created_001",
      eventType: "subscription_created",
      hostedPageId,
      passThruContent: checkoutIntentId,
      subscriptionId,
      plan: "early_to_mid",
      status: "active",
      currency: "INR",
      currentTermStart: TERM_START,
      currentTermEnd: TERM_END,
      resourceVersion: 1,
    });
    expect(replay).toEqual({ status: "duplicate" });

    // Cancellation returns wallet to free and cancels subscription
    const cancelled = await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_cancelled_001",
      eventType: "subscription_cancelled",
      subscriptionId,
      plan: "early_to_mid",
      status: "cancelled",
      resourceVersion: 2,
    });
    expect(cancelled).toMatchObject({ status: "applied" });
    // PAY-cancel-keeps-term (owner, 22 Dec 2026): a cancellation stops the renewal, not the access. The paid plan runs
    // to its term end; only the subscription id that would renew it is gone.
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    expect(tables.tokenBalances[0].subscriptionStatus).toBe("cancelled");
    expect(tables.tokenBalances[0].subscriptionId).toBeNull();
  });

  // PAY-cancel-matches-term (owner, 22 Dec 2026): Chargebee delivered a real cancellation (ev_16CYkqVeOCgPKBMoy,
  // 21 Dec 05:14:31, SUCCEEDED at :38) and the app kept reporting the plan active. A cancellation names no checkout
  // intent, so the lookup has to reach the term we granted, not only the wallet's own subscription id.
  it("applies a cancellation when the wallet's subscription id has drifted, by matching the term we granted", async () => {
    const userId = 77;
    const subscriptionId = "AzqPtjVeO6DFEBGsi";
    await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_created_drift", eventType: "subscription_created",
      hostedPageId: "hp_plan_001", passThruContent: "bp_intent_001",
      subscriptionId, plan: "early_to_mid", status: "active", currency: "INR",
      currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1,
    });
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    const termEndBefore = tables.tokenBalances[0].subscriptionCurrentTermEnd;
    const creditsBefore = tables.tokenBalances[0].monthlyCreditsRemaining;
    // The drift that produced the incident: the wallet no longer names the subscription Chargebee knows.
    tables.tokenBalances[0].subscriptionId = null;

    const cancelled = await applyChargebeeSubscriptionEvent({
      eventId: "ev_16CYkqVeOCgPKBMoy", eventType: "subscription_cancelled",
      subscriptionId, status: "cancelled", resourceVersion: 2,
    });
    expect(cancelled).toMatchObject({ status: "applied" });
    expect(tables.tokenBalances[0].subscriptionStatus).toBe("cancelled");
    // The paid plan and its dates stay: a cancellation stops the renewal, it does not claw back the term.
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    expect(tables.tokenBalances[0].subscriptionId).toBeNull();
    expect(termEndBefore).toBeInstanceOf(Date);
    expect(tables.tokenBalances[0].subscriptionCurrentTermEnd).toBe(termEndBefore);
    expect(tables.tokenBalances[0].monthlyCreditsRemaining).toBe(creditsBefore);
    expect(tables.billingReviewOutbox).toHaveLength(0);
  });

  // PAY-receipt-outcome (owner, 22 Dec 2026): a receipt proves we received an event, not that we applied it. The
  // 05:14 delivery wrote a receipt and dropped the event; the 03:06 redelivery found that receipt and returned
  // "duplicate" before any park, so a cancelled subscription kept reading as active. This is that exact sequence.
  it("applies a cancellation redelivered after the old drop left only a receipt", async () => {
    const subscriptionId = "AzqPtjVeO6DFEBGsi";
    await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_created_incident", eventType: "subscription_created",
      hostedPageId: "hp_plan_001", passThruContent: "bp_intent_001",
      subscriptionId, plan: "early_to_mid", status: "active", currency: "INR",
      currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1,
    });
    const termEndBefore = tables.tokenBalances[0].subscriptionCurrentTermEnd;
    const creditsBefore = tables.tokenBalances[0].monthlyCreditsRemaining;
    const includedBefore = tables.bandedReferralBalances.map(row => row.includedRemaining);
    expect(includedBefore.length).toBeGreaterThan(0);
    tables.tokenBalances[0].subscriptionId = null;
    // The original delivery: recorded, never applied, no outcome on the row.
    tables.subscriptionEvents.push({
      id: 99, provider: "chargebee", providerEventId: "ev_16CYkqVeOCgPKBMoy",
      subscriptionId, resourceVersion: 2, eventType: "subscription_cancelled", createdAt: NOW,
    });

    const redelivered = await applyChargebeeSubscriptionEvent({
      eventId: "ev_16CYkqVeOCgPKBMoy", eventType: "subscription_cancelled",
      subscriptionId, status: "cancelled", resourceVersion: 2,
    });

    expect(redelivered).toMatchObject({ status: "applied" });
    // The owner's acceptance, in his words: plan still early_to_mid until the term end, subscriptionStatus cancelled,
    // 3 credits intact, renewal stopped.
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    expect(tables.tokenBalances[0].subscriptionStatus).toBe("cancelled");
    expect(tables.tokenBalances[0].subscriptionId).toBeNull();
    expect(tables.tokenBalances[0].monthlyCreditsRemaining).toBe(creditsBefore);
    expect(termEndBefore).toBeInstanceOf(Date);
    expect(tables.tokenBalances[0].subscriptionCurrentTermEnd).toBe(termEndBefore);
    // Included referrals run to the term end too: a cancellation takes away the renewal, nothing else.
    expect(tables.bandedReferralBalances.map(row => row.includedRemaining)).toEqual(includedBefore);
    expect(tables.subscriptionEvents.find(row => row.providerEventId === "ev_16CYkqVeOCgPKBMoy")?.outcome).toBe("applied");
    expect(tables.billingReviewOutbox).toHaveLength(0);
  });

  it("parks a redelivered grant that was never applied instead of granting twice", async () => {
    const subscriptionId = "sub_redelivered_grant";
    tables.subscriptionEvents.push({
      id: 98, provider: "chargebee", providerEventId: "ev_grant_dropped",
      subscriptionId, resourceVersion: 1, eventType: "subscription_created", createdAt: NOW,
    });

    const redelivered = await applyChargebeeSubscriptionEvent({
      eventId: "ev_grant_dropped", eventType: "subscription_created",
      subscriptionId, plan: "early_to_mid", status: "active", currency: "INR",
      currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1,
    });

    expect(redelivered).toMatchObject({ status: "ignored", reason: "redelivery_of_unapplied_event" });
    expect(tables.tokenBalances[0].plan).toBe("free");
    expect(tables.billingReviewOutbox).toHaveLength(1);
    const payload = JSON.parse(String(tables.billingReviewOutbox[0].payload));
    expect(payload.evidence).toMatchObject({ reason: "unapplied_event", detail: "redelivery_of_unapplied_event" });
  });

  it("leaves a trace for a redelivery of an event we once dropped, and none for one we applied", async () => {
    const subscriptionId = "sub_trace";
    tables.tokenBalances[0].subscriptionId = subscriptionId;
    tables.tokenBalances[0].subscriptionStatus = "active";
    tables.tokenBalances[0].plan = "early_to_mid";
    tables.subscriptionEvents.push({
      id: 97, provider: "chargebee", providerEventId: "ev_dropped_once",
      subscriptionId, resourceVersion: 1, eventType: "subscription_created", outcome: "dropped", createdAt: NOW,
    });
    const droppedReplay = await applyChargebeeSubscriptionEvent({
      eventId: "ev_dropped_once", eventType: "subscription_created",
      subscriptionId, plan: "early_to_mid", status: "active", currency: "INR", resourceVersion: 1,
    });
    expect(droppedReplay).toEqual({ status: "duplicate" });
    expect(tables.billingReviewOutbox).toHaveLength(1);
    const payload = JSON.parse(String(tables.billingReviewOutbox[0].payload));
    expect(payload.evidence).toMatchObject({ reason: "unapplied_event", detail: "redelivery_of_dropped_event" });

    // An event we did apply is a plain duplicate: no second row, no trace.
    tables.subscriptionEvents.push({
      id: 96, provider: "chargebee", providerEventId: "ev_applied_once",
      subscriptionId, resourceVersion: 1, eventType: "subscription_created", outcome: "applied", createdAt: NOW,
    });
    const appliedReplay = await applyChargebeeSubscriptionEvent({
      eventId: "ev_applied_once", eventType: "subscription_created",
      subscriptionId, plan: "early_to_mid", status: "active", currency: "INR", resourceVersion: 1,
    });
    expect(appliedReplay).toEqual({ status: "duplicate" });
    expect(tables.billingReviewOutbox).toHaveLength(1);
  });

  it("parks a cancellation for a subscription we never granted instead of dropping it", async () => {
    const cancelled = await applyChargebeeSubscriptionEvent({
      eventId: "ev_cancel_unknown", eventType: "subscription_cancelled",
      subscriptionId: "sub_never_seen", status: "cancelled", resourceVersion: 1,
    });
    expect(cancelled).toMatchObject({ status: "ignored", reason: "unknown_subscription" });
    expect(tables.billingReviewOutbox).toHaveLength(1);
    const payload = JSON.parse(String(tables.billingReviewOutbox[0].payload));
    expect(payload.classification).toBe("unapplied");
    expect(payload.evidence).toMatchObject({ reason: "unknown_subscription", subscriptionId: "sub_never_seen" });
  });

  it("fulfills extra referrals checkout through fulfillChargebeePayment and refunds unspent", async () => {
    const userId = 88;
    const checkoutIntentId = "br_intent_001";
    const hostedPageId = "hp_ref_001";
    const invoiceId = "inv_ref_001";

    const cart: BandedCart = {
      kind: "referral",
      currency: "INR",
      lines: [
        {
          level: "early",
          quantity: 2,
          itemPriceId: bandedReferralItemPriceId("early", "INR"),
          unitAmount: 149900,
          amount: 299800,
        },
      ],
      subtotal: 299800,
      discountPct: 0,
      discountAmount: 0,
      total: 299800,
    };

    tables.tokenBalances.push({
      id: 2,
      userId: 88,
      role: "job_seeker",
      plan: "early_to_mid",
      balance: 0,
      monthlyAllowance: 3,
      monthlyCreditsRemaining: 0,
      monthlyCycleKey: "2026-11",
      subscriptionId: "sub_user_88",
      subscriptionStatus: "active",
      subscriptionCurrentTermStart: TERM_START,
      subscriptionCurrentTermEnd: TERM_END,
      subscriptionResourceVersion: 1,
    });

    tables.bandedCheckoutIntents.push({
      id: 1,
      site: "test",
      checkoutIntentId,
      hostedPageId,
      userId,
      kind: "referral",
      planId: "early_to_mid",
      billingRoute: "IN",
      currency: "INR",
      expectedTotal: 299800,
      fingerprint: bandedIntentFingerprint(cart),
      cart,
      status: "pending",
      createdAt: NOW,
      updatedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 6 * 3600_000),
      replayDeadline: new Date(NOW.getTime() + 25 * 60_000),
    });

    const paymentResult = await fulfillChargebeePayment({
      eventId: "ev_pay_ref_001",
      hostedPageId,
      invoiceId,
      passThruContent: checkoutIntentId,
      amount: 299800,
      currency: "INR",
    });

    expect(paymentResult).toMatchObject({ status: "credited" });

    // Duplicate fulfillment is idempotent
    const duplicatePayment = await fulfillChargebeePayment({
      eventId: "ev_pay_ref_001",
      hostedPageId,
      invoiceId,
      passThruContent: checkoutIntentId,
      amount: 299800,
      currency: "INR",
    });
    expect(duplicatePayment).toMatchObject({ status: "duplicate" });

    // Refund revokes unspent units
    const refundResult = await applyChargebeePaymentRefund({
      eventId: "ev_refund_ref_001",
      invoiceId,
      refundAmount: 299800,
      currency: "INR",
    });
    expect(refundResult).toMatchObject({ status: "revoked", tokenCount: 2 });
  });
});

// CHECKOUT-anchored-identity (28 Dec 2026): a grant is once per checkout, not once per receipt. The webhook and the
// recovery describe one checkout with different event ids. Two of those paths are already refused by a page-keyed
// receipt lookup and by the receipt's own effect-visibility check; the state neither can see is a checkout that is
// already paid for with no receipt left to find - the intent is activated and the wallet carries the live term, and
// the table has no row for this event or this page. That is what the guard below is for, and it is the case this
// test builds.
describe("one checkout grants once even when no receipt is left to find", () => {
  it("refuses a second grant for an activated checkout whose receipt is not in the table", async () => {
    const liveTermEnd = new Date(Date.now() + 20 * 24 * 3_600_000);
    // The checkout is paid: the intent is activated and the wallet carries the subscription with a live term.
    tables.subscriptionCheckoutIntents[0].status = "activated";
    Object.assign(tables.tokenBalances[0], {
      plan: "early_to_mid",
      subscriptionId: "sub_banded_001",
      subscriptionStatus: "active",
      subscriptionCurrentTermStart: TERM_START,
      subscriptionCurrentTermEnd: liveTermEnd,
    });
    expect(tables.subscriptionEvents).toHaveLength(0);

    // The provider describes the same checkout again, on the path that has its own event id.
    const replay = await applyChargebeeSubscriptionEvent({
      eventId: "ev_recovery_created_001",
      eventType: "subscription_created",
      hostedPageId: "hp_plan_001",
      passThruContent: "bp_intent_001",
      subscriptionId: "sub_banded_001",
      plan: "early_to_mid",
      status: "active",
      currency: "INR",
      currentTermStart: TERM_START,
      currentTermEnd: liveTermEnd,
      resourceVersion: 1,
    });

    expect(replay).toEqual({ status: "duplicate" });
    expect(tables.tokenBalances[0].subscriptionCurrentTermEnd).toEqual(liveTermEnd);
  });
});

// The case that actually distinguishes the narrower drop condition from the guard main carries today: an event that
// carries the checkout's own page, names the activated intent and the same subscription, but is not the checkout.
// Main's guard drops it; the narrower one lets it through, because a renewal is money for a second term.
describe("a page-carrying event that is not the checkout still applies", () => {
  it("applies a renewal that names the same checkout instead of dropping it as a duplicate", async () => {
    const liveTermEnd = new Date(Date.now() + 20 * 24 * 3_600_000);
    tables.subscriptionCheckoutIntents[0].status = "activated";
    Object.assign(tables.tokenBalances[0], {
      plan: "early_to_mid",
      subscriptionId: "sub_banded_001",
      subscriptionStatus: "active",
      subscriptionCurrentTermStart: TERM_START,
      subscriptionCurrentTermEnd: liveTermEnd,
    });

    const renewalTermEnd = new Date(liveTermEnd.getTime() + 30 * 24 * 3_600_000);
    const renewal = await applyChargebeeSubscriptionEvent({
      eventId: "ev_renewed_001",
      eventType: "subscription_renewed",
      hostedPageId: "hp_plan_001",
      passThruContent: "bp_intent_001",
      subscriptionId: "sub_banded_001",
      plan: "early_to_mid",
      status: "active",
      currency: "INR",
      currentTermStart: liveTermEnd,
      currentTermEnd: renewalTermEnd,
      resourceVersion: 2,
    });

    expect(renewal).not.toEqual({ status: "duplicate" });
    expect(tables.tokenBalances[0].subscriptionCurrentTermEnd).toEqual(renewalTermEnd);
  });
});
