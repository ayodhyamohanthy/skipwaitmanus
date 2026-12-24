// QA-demo-test-billing-parts (D-393, D-641): the TEST-site webhook route and the site:"test"
// grants/refunds/cancellations it applies through the existing banded handlers, with the
// `demo-test:` ledger marker on every write and replay kept once-only.
import express from "express";
import request from "supertest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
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
  users,
} from "../drizzle/schema";
import { bandedReferralItemPriceId } from "../shared/bandedCatalog";
import { bandedIntentFingerprint, type BandedCart } from "../shared/bandedGrants";
import { applyChargebeePaymentRefund, applyChargebeeSubscriptionEvent, fulfillChargebeePayment } from "./db";
import { createDemoTestWebhookHandler, registerDemoTestBillingWebhookRoute, type DemoTestWebhookDeps } from "./demoTestBillingWebhook";
import { registerChargebeeRoutes } from "./chargebeeRoutes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const DEMO_EMAIL = "seeker@reviewer.skipwait.me";
const DEMO_ID = 9;
const OTHER_ID = 77;
const TEST_SECRET = "test-webhook-secret";
const BASIC = `Basic ${Buffer.from(`skipwait:${TEST_SECRET}`).toString("base64")}`;
const NOW_S = Math.floor(Date.UTC(2026, 11, 19, 9) / 1000);
const NOW = new Date(NOW_S * 1000);
const TERM_START = new Date("2026-12-19T00:00:00.000Z");
const TERM_END = new Date("2027-01-19T00:00:00.000Z");

beforeEach(() => {
  vi.stubEnv("DEMO_TEST_BILLING_ENABLED", "true");
  vi.stubEnv("BILLING_ENV", "live");
  vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait");
  vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "live-key");
  vi.stubEnv("CHARGEBEE_LIVE_WEBHOOK_SECRET", "live-secret");
  vi.stubEnv("CHARGEBEE_SITE", "skipwait-test");
  vi.stubEnv("CHARGEBEE_API_KEY", "test-key");
  vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", TEST_SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); });

const planSubscriptionPayload = () => ({
  id: "ev_sub_ok",
  event_type: "subscription_created",
  content: {
    subscription: {
      id: "sub_test_1",
      status: "active",
      currency_code: "INR",
      current_term_start: NOW_S,
      current_term_end: NOW_S + 30 * 86_400,
      resource_version: 1,
      subscription_items: [{ item_price_id: "skipwait_early_to_mid_monthly-INR" }],
    },
    hosted_page: { id: "hp_test_1", pass_thru_content: "bp_test_1" },
  },
});
const referralPaymentPayload = () => ({
  id: "ev_pay_ok",
  event_type: "payment_succeeded",
  content: {
    payment: { id: "pay_test_1", amount: 149900, currency_code: "INR", invoice_id: "inv_test_ref", hosted_page_id: "hp_test_ref", pass_thru_content: "br_test_1" },
    invoice: { id: "inv_test_ref", amount: 149900, currency: "INR" },
    hosted_page: { id: "hp_test_ref", pass_thru_content: "br_test_1" },
  },
});
const refundPayload = () => ({
  id: "ev_refund_ok",
  event_type: "payment_refunded",
  content: {
    transaction: { type: "refund", amount: 149900, currency_code: "INR" },
    invoice: { id: "inv_test_ref" },
  },
});

function routeWith(overrides: Partial<DemoTestWebhookDeps> = {}) {
  const calls = { alerts: 0, recorded: 0, apply: [] as unknown[] };
  const deps: DemoTestWebhookDeps = {
    resolveIntent: vi.fn(async () => ({ id: 1, userId: DEMO_ID, kind: "referral" as const, status: "pending" })),
    demoSeekerUserId: vi.fn(async () => DEMO_ID),
    recordEventOnce: vi.fn(async () => { calls.recorded += 1; return true; }),
    applySubscription: vi.fn(async input => { calls.apply.push({ kind: "subscription", input }); return { status: "applied" }; }),
    fulfillPayment: vi.fn(async input => { calls.apply.push({ kind: "payment", input }); return { status: "credited" }; }),
    applyRefund: vi.fn(async input => { calls.apply.push({ kind: "refund", input }); return { status: "revoked", tokenCount: 1 }; }),
    recordActivity: vi.fn(async () => undefined),
    alert: vi.fn(async () => { calls.alerts += 1; }),
    ...overrides,
  };
  const app = express();
  app.use(express.json());
  registerDemoTestBillingWebhookRoute(app, deps);
  return { app, deps, calls };
}

describe("demo TEST webhook route (D-393)", () => {
  it("switch off: the route does not exist (404) and reads nothing", async () => {
    vi.stubEnv("DEMO_TEST_BILLING_ENABLED", "false");
    const { app, deps } = routeWith();
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(referralPaymentPayload());
    expect(res.status).toBe(404);
    expect(deps.resolveIntent).not.toHaveBeenCalled();
  });

  it("refuses 401 when the TEST secret is missing or wrong", async () => {
    const none = routeWith();
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", "");
    expect((await request(none.app).post("/api/chargebee/test-webhook").send(referralPaymentPayload())).status).toBe(401);
    vi.stubEnv("CHARGEBEE_WEBHOOK_SECRET", TEST_SECRET);
    expect((await request(none.app).post("/api/chargebee/test-webhook").set("Authorization", `Basic ${Buffer.from("skipwait:wrong").toString("base64")}`).send(referralPaymentPayload())).status).toBe(401);
    expect((await request(none.app).post("/api/chargebee/test-webhook").send(referralPaymentPayload())).status).toBe(401);
    expect(none.deps.fulfillPayment).not.toHaveBeenCalled();
  });

  it("applies a mapped TEST referral payment through fulfillPayment with site test and returns its status", async () => {
    const { app, deps } = routeWith();
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(referralPaymentPayload());
    expect(res.status).toBe(200);
    expect(res.body.obligations.payment).toEqual({ status: "credited" });
    expect(deps.fulfillPayment).toHaveBeenCalledWith(expect.objectContaining({
      eventId: "ev_pay_ok", hostedPageId: "hp_test_ref", passThruContent: "br_test_1", invoiceId: "inv_test_ref", amount: 149900, currency: "INR", site: "test",
    }));
  });

  it("applies a mapped TEST plan subscription event with site test and ignores a redelivery duplicate", async () => {
    const applied = routeWith({ resolveIntent: vi.fn(async () => ({ id: 1, userId: DEMO_ID, kind: "plan" as const, status: "pending" })) });
    const res = await request(applied.app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(planSubscriptionPayload());
    expect(res.status).toBe(200);
    expect(res.body.obligations.subscription).toEqual({ status: "applied" });
    expect(applied.deps.applySubscription).toHaveBeenCalledWith(expect.objectContaining({
      eventId: "ev_sub_ok", hostedPageId: "hp_test_1", passThruContent: "bp_test_1", subscriptionId: "sub_test_1", site: "test",
    }));

    const replay = routeWith({
      resolveIntent: vi.fn(async () => ({ id: 1, userId: DEMO_ID, kind: "plan" as const, status: "fulfilled" })),
      applySubscription: vi.fn(async () => ({ status: "duplicate" })),
    });
    const again = await request(replay.app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(planSubscriptionPayload());
    expect(again.status).toBe(200);
    expect(again.body.obligations.subscription).toEqual({ status: "duplicate" });
  });

  it("applies a mapped TEST referral refund with site test", async () => {
    const { app, deps } = routeWith();
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(refundPayload());
    expect(res.status).toBe(200);
    expect(res.body.obligations.refund).toEqual({ status: "revoked", tokenCount: 1 });
    expect(deps.applyRefund).toHaveBeenCalledWith(expect.objectContaining({ eventId: "ev_refund_ok", invoiceId: "inv_test_ref", refundAmount: 149900, currency: "INR", site: "test" }));
  });

  it("an unmapped TEST event records once, grants nothing and alerts once", async () => {
    const recorded = new Set<string>();
    const { app, deps, calls } = routeWith({
      resolveIntent: vi.fn(async () => null),
      recordEventOnce: vi.fn(async ({ eventId }) => { if (recorded.has(eventId)) return false; recorded.add(eventId); calls.recorded += 1; return true; }),
    });
    for (let i = 0; i < 2; i += 1) {
      const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(referralPaymentPayload());
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ received: true, ignored: true, reason: "unmapped_event" });
    }
    expect(deps.fulfillPayment).not.toHaveBeenCalled();
    expect(calls.recorded).toBe(1);
    expect(calls.alerts).toBe(1);
  });

  it("a TEST event mapped to a real (non-demo) account grants nothing, records once and alerts", async () => {
    const { app, deps, calls } = routeWith({
      resolveIntent: vi.fn(async () => ({ id: 2, userId: OTHER_ID, kind: "referral" as const, status: "pending" })),
    });
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(referralPaymentPayload());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ignored: true, reason: "non_demo_account" });
    expect(deps.fulfillPayment).not.toHaveBeenCalled();
    expect(calls.alerts).toBe(1);
  });

  it("a mapped refund whose result needs review is refused, recorded and alerted", async () => {
    const { app, calls } = routeWith({ applyRefund: vi.fn(async () => ({ status: "review", reason: "refund_partial" })) });
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(refundPayload());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ignored: true, reason: "refund_partial" });
    expect(calls.alerts).toBe(1);
  });

  it("is mounted by registerChargebeeRoutes and answers 404 while the switch is off", async () => {
    vi.stubEnv("DEMO_TEST_BILLING_ENABLED", "false");
    const app = express();
    app.use(express.json());
    registerChargebeeRoutes(app, {
      resolveIdentity: vi.fn(async () => undefined),
      createPaymentIntent: vi.fn(async () => undefined),
      fulfillPayment: vi.fn(async () => undefined),
    });
    const res = await request(app).post("/api/chargebee/test-webhook").set("Authorization", BASIC).send(referralPaymentPayload());
    expect(res.status).toBe(404);
  });
});

// ---- Real banded handlers on a site:"test" fixture (D-393 (4)) ----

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

let tables: Record<string, any[]>;
function fixtureDatabase() {
  const getTableRows = (table: unknown): any[] => {
    for (const [name, rows] of Object.entries({
      tokenBalances, subscriptionEvents, subscriptionCheckoutIntents, bandedCheckoutIntents, bandedFoundingCounters,
      bandedFoundingMemberships, bandedReferralBalances, tokenTransactions, paymentFulfillments, billingReviewOutbox,
      operationalActivityLogs, users,
    })) {
      if ((table as { [key: string]: unknown })[Symbol.for("drizzle:Name")] === name) return tables[name];
    }
    return [];
  };
  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        where: (condition: any) => ({
          limit: (n: number) => {
            const rows = getTableRows(table).filter(r => matches(condition, r)).slice(0, n);
            return {
              then: (resolve: (v: any) => any) => Promise.resolve(rows).then(resolve),
              for: async () => rows,
            };
          },
          orderBy: () => ({
            limit: (n: number) => {
              const rows = getTableRows(table).filter(r => matches(condition, r)).slice(0, n);
              return { then: (resolve: (v: any) => any) => Promise.resolve(rows).then(resolve), for: async () => rows };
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
        rows.push({ id, ...row });
        return {
          onDuplicateKeyUpdate: async () => [{ affectedRows: 1, insertId: id }],
          then: (resolve: (v: any) => any) => Promise.resolve([{ affectedRows: 1, insertId: id }]).then(resolve),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: any) => ({
        where: (condition?: any) => {
          const rows = getTableRows(table).filter(row => matches(condition, row));
          for (const row of rows) Object.assign(row, patch);
          return Promise.resolve([{ affectedRows: rows.length }]);
        },
      }),
    }),
  };
  return { transaction: async (cb: (txArg: any) => Promise<any>) => cb(tx), select: tx.select, insert: tx.insert, update: tx.update };
}

const walletRow = (userId: number, over: Record<string, unknown> = {}) => ({
  id: 1, userId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3,
  monthlyCycleKey: "2026-12", subscriptionId: null, subscriptionStatus: null, subscriptionCurrentTermStart: null,
  subscriptionCurrentTermEnd: null, subscriptionResourceVersion: null, ...over,
});

const bandedTestCart = (): BandedCart => ({
  kind: "referral",
  currency: "INR",
  lines: [{ level: "early", quantity: 2, itemPriceId: bandedReferralItemPriceId("early", "INR"), unitAmount: 149900, amount: 299800 }],
  subtotal: 299800,
  discountPct: 0,
  discountAmount: 0,
  total: 299800,
});

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  tables = {
    users: [
      { id: DEMO_ID, email: DEMO_EMAIL },
      { id: OTHER_ID, email: "real@example.com" },
    ],
    tokenBalances: [walletRow(DEMO_ID)],
    subscriptionEvents: [],
    subscriptionCheckoutIntents: [],
    bandedCheckoutIntents: [],
    bandedFoundingCounters: [],
    bandedFoundingMemberships: [],
    bandedReferralBalances: [],
    tokenTransactions: [],
    paymentFulfillments: [],
    billingReviewOutbox: [],
    operationalActivityLogs: [],
  };
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDatabase());
});

describe("TEST-site grants, refunds and cancellations through the banded handlers (D-393 (4))", () => {
  it("plan subscription: grants included referrals, marks every TEST ledger row, replays once, cancels once", async () => {
    tables.bandedCheckoutIntents.push({
      id: 1, site: "test", checkoutIntentId: "bp_test_1", hostedPageId: "hp_test_1", userId: DEMO_ID, kind: "plan", planId: "early_to_mid",
      billingRoute: "IN", currency: "INR", expectedTotal: 229900, fingerprint: "fp", cart: {}, status: "pending",
      createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, invoiceId: null, subscriptionId: null, fulfilledAt: null,
    });
    tables.subscriptionCheckoutIntents.push({
      id: 1, userId: DEMO_ID, role: "job_seeker", plan: "early_to_mid", hostedPageId: "hp_test_1", checkoutIntentId: "bp_test_1",
      itemPriceId: "skipwait_early_to_mid_monthly-INR", amount: 229900, currency: "INR", status: "pending", billingPeriod: "monthly", kind: "new", createdAt: NOW,
    });
    const event = {
      eventId: "ev_sub_ok", eventType: "subscription_created", hostedPageId: "hp_test_1", passThruContent: "bp_test_1",
      subscriptionId: "sub_test_1", status: "active", currency: "INR" as const, currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1, site: "test" as const,
    };
    const applied = await applyChargebeeSubscriptionEvent(event);
    expect(applied).toMatchObject({ status: "applied", plan: "early_to_mid" });
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    const grants = tables.tokenTransactions.filter(row => row.kind === "plan_grant");
    expect(grants.length).toBeGreaterThan(0);
    expect(grants.every(row => String(row.referenceId).startsWith("demo-test:"))).toBe(true);

    const replay = await applyChargebeeSubscriptionEvent(event);
    expect(replay).toEqual({ status: "duplicate" });
    expect(tables.tokenTransactions.filter(row => row.kind === "plan_grant")).toHaveLength(grants.length);

    const cancelled = await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_cancel", eventType: "subscription_cancelled", subscriptionId: "sub_test_1", status: "cancelled", site: "test" as const,
    });
    expect(cancelled).toMatchObject({ status: "applied" });
    // PAY-cancel-keeps-term (owner, 22 Dec 2026): a cancellation stops the renewal, not the access. The paid plan runs
    // to its term end, so the wallet keeps it and the only thing removed is the subscription id that would renew it.
    expect(tables.tokenBalances[0].plan).toBe("early_to_mid");
    expect(tables.tokenBalances[0].subscriptionStatus).toBe("cancelled");
    expect(tables.tokenBalances[0].subscriptionId).toBeNull();
    // Nothing is clawed back when the cancellation lands: no expiry row is written, because what he paid for runs out
    // with the term (PAY-cancel-keeps-term, 22 Dec 2026). The paid plan, its dates and its included referrals stay.
    const cancels = tables.tokenTransactions.filter(row => row.kind === "plan_credit_expiry");
    expect(cancels).toHaveLength(0);
  });

  it("extra-referral payment and refund: marks the purchase and the refund, revokes once", async () => {
    const cart = bandedTestCart();
    tables.bandedCheckoutIntents.push({
      id: 1, site: "test", checkoutIntentId: "br_test_1", hostedPageId: "hp_test_ref", userId: DEMO_ID, kind: "referral", planId: null,
      billingRoute: "IN", currency: "INR", expectedTotal: 299800, fingerprint: bandedIntentFingerprint({ site: "test", userId: DEMO_ID, kind: "referral", billingRoute: "IN", currency: "INR", expectedTotal: 299800, cart }),
      cart, status: "pending", createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, invoiceId: null, subscriptionId: null, fulfilledAt: null,
    });
    const paid = await fulfillChargebeePayment({
      eventId: "ev_pay_ok", hostedPageId: "hp_test_ref", invoiceId: "inv_test_ref", passThruContent: "br_test_1", amount: 299800, currency: "INR", site: "test",
    });
    expect(paid).toMatchObject({ status: "credited" });
    const purchases = tables.tokenTransactions.filter(row => row.kind === "purchase");
    expect(purchases).toHaveLength(1);
    expect(purchases[0].referenceId).toBe("demo-test:inv_test_ref:early");
    expect(tables.bandedReferralBalances[0].purchasedRemaining).toBe(2);

    const again = await fulfillChargebeePayment({
      eventId: "ev_pay_ok", hostedPageId: "hp_test_ref", invoiceId: "inv_test_ref", passThruContent: "br_test_1", amount: 299800, currency: "INR", site: "test",
    });
    expect(again).toEqual({ status: "duplicate", tokenCount: 0 });

    const refunded = await applyChargebeePaymentRefund({ eventId: "ev_refund_ok", invoiceId: "inv_test_ref", refundAmount: 299800, currency: "INR", site: "test" });
    expect(refunded).toMatchObject({ status: "revoked", tokenCount: 2 });
    const refunds = tables.tokenTransactions.filter(row => row.kind === "withdrawal_refund");
    expect(refunds).toHaveLength(1);
    expect(refunds[0].referenceId).toBe("demo-test:ev_refund_ok:early");
    expect(tables.bandedReferralBalances[0].purchasedRemaining).toBe(0);

    // A redelivered refund changes nothing and writes no second refund row.
    await applyChargebeePaymentRefund({ eventId: "ev_refund_ok", invoiceId: "inv_test_ref", refundAmount: 299800, currency: "INR", site: "test" });
    expect(tables.tokenTransactions.filter(row => row.kind === "withdrawal_refund")).toHaveLength(1);
    expect(tables.bandedReferralBalances[0].purchasedRemaining).toBe(0);
  });

  it("a TEST-site plan event for a non-demo account is ignored and grants nothing", async () => {
    tables.tokenBalances[0] = walletRow(OTHER_ID);
    tables.bandedCheckoutIntents.push({
      id: 1, site: "test", checkoutIntentId: "bp_other", hostedPageId: "hp_other", userId: OTHER_ID, kind: "plan", planId: "early_to_mid",
      billingRoute: "IN", currency: "INR", expectedTotal: 229900, fingerprint: "fp", cart: {}, status: "pending",
      createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, invoiceId: null, subscriptionId: null, fulfilledAt: null,
    });
    tables.subscriptionCheckoutIntents.push({
      id: 1, userId: OTHER_ID, role: "job_seeker", plan: "early_to_mid", hostedPageId: "hp_other", checkoutIntentId: "bp_other",
      itemPriceId: "skipwait_early_to_mid_monthly-INR", amount: 229900, currency: "INR", status: "pending", billingPeriod: "monthly", kind: "new", createdAt: NOW,
    });
    const result = await applyChargebeeSubscriptionEvent({
      eventId: "ev_other", eventType: "subscription_created", hostedPageId: "hp_other", passThruContent: "bp_other",
      subscriptionId: "sub_other", status: "active", currency: "INR", currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1, site: "test",
    });
    expect(result).toEqual({ status: "ignored", reason: "demo_test_non_demo_account" });
    expect(tables.tokenTransactions).toHaveLength(0);
    expect(tables.subscriptionEvents).toHaveLength(0);
  });

  it("the live path (no site override) never applies a TEST-site intent", async () => {
    const cart = bandedTestCart();
    tables.bandedCheckoutIntents.push({
      id: 1, site: "test", checkoutIntentId: "br_test_1", hostedPageId: "hp_test_ref", userId: DEMO_ID, kind: "referral", planId: null,
      billingRoute: "IN", currency: "INR", expectedTotal: 299800, fingerprint: "fp", cart, status: "pending",
      createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, invoiceId: null, subscriptionId: null, fulfilledAt: null,
    });
    const live = await fulfillChargebeePayment({
      eventId: "ev_pay_live_path", hostedPageId: "hp_test_ref", invoiceId: "inv_test_ref", passThruContent: "br_test_1", amount: 299800, currency: "INR",
    });
    expect(live).toEqual({ status: "ignored", reason: "unknown_checkout" });
    expect(tables.tokenTransactions).toHaveLength(0);
    expect(tables.bandedReferralBalances).toHaveLength(0);
  });

  it("the live subscription path never applies a TEST-site plan intent", async () => {
    tables.bandedCheckoutIntents.push({
      id: 1, site: "test", checkoutIntentId: "bp_test_1", hostedPageId: "hp_test_1", userId: DEMO_ID, kind: "plan", planId: "early_to_mid",
      billingRoute: "IN", currency: "INR", expectedTotal: 229900, fingerprint: "fp", cart: {}, status: "pending",
      createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, invoiceId: null, subscriptionId: null, fulfilledAt: null,
    });
    tables.subscriptionCheckoutIntents.push({
      id: 1, userId: DEMO_ID, role: "job_seeker", plan: "early_to_mid", hostedPageId: "hp_test_1", checkoutIntentId: "bp_test_1",
      itemPriceId: "skipwait_early_to_mid_monthly-INR", amount: 229900, currency: "INR", status: "pending", billingPeriod: "monthly", kind: "new", createdAt: NOW,
    });
    const live = await applyChargebeeSubscriptionEvent({
      eventId: "ev_sub_live_path", eventType: "subscription_created", hostedPageId: "hp_test_1", passThruContent: "bp_test_1",
      subscriptionId: "sub_test_1", status: "active", currency: "INR", currentTermStart: TERM_START, currentTermEnd: TERM_END, resourceVersion: 1,
    });
    expect(live).toEqual({ status: "ignored", reason: "demo_test_event_on_live_site" });
    expect(tables.tokenTransactions).toHaveLength(0);
    expect(tables.tokenBalances[0].plan).toBe("free");
  });
});
