import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandedCheckoutIntents, employerPaymentFulfillments, paymentFulfillments } from "../drizzle/schema";
import { getRevenueSummary } from "./db";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const adminIdentity = () => ({ account: { id: 9, openId: "workos-admin", role: "admin" as const } });
const memberIdentity = () => ({ account: { id: 8, openId: "workos-member", role: "user" as const } });
const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-19T00:00:00.000Z");

/** One banded checkout intent row; each test overrides the ids and the money fields. */
const intent = (overrides: Row = {}): Row => ({
  id: 1, site: "live", checkoutIntentId: "ci_1", userId: 5, kind: "plan", planId: "early_to_mid",
  billingRoute: "IN", currency: "INR", expectedTotal: 22900, fingerprint: "fp_1", cart: "{}",
  hostedPageId: "hp_1", invoiceId: "inv_1", subscriptionId: "sub_1", status: "fulfilled",
  createdAt: NOW, updatedAt: NOW, expiresAt: NOW, replayDeadline: NOW, fulfilledAt: NOW,
  ...overrides,
});

/** One legacy credit-pack fulfillment row. */
const fulfillment = (overrides: Row = {}): Row => ({
  id: 1, provider: "chargebee", providerEventId: "ev_1", providerInvoiceId: "pinv_1",
  providerHostedPageId: "php_1", checkoutIntentId: "pci_1", userId: 5, role: "job_seeker",
  tokenCount: 4, amount: 39600, currency: "INR", status: "credited", createdAt: NOW,
  ...overrides,
});

/** One Razorpay employer unlock-credit payment row (ADMIN-revenue-employer). */
const employerPayment = (overrides: Row = {}): Row => ({
  id: 31, provider: "razorpay", providerOrderId: "order_31", checkoutKey: "chk_31", fingerprint: "fp_31",
  providerReceipt: "rcpt_31", providerPaymentId: "pay_31", userId: 5, pack: "starter", amount: 2900, currency: "INR",
  status: "credited", attemptCount: 0, createLeaseOwner: null, createLeaseExpiresAt: null, lastError: null,
  creditedAt: NOW, refundedAmount: 0, refundedCredits: 0, createdAt: NOW, updatedAt: NOW,
  ...overrides,
});

const seed = () => store.reset([
  [bandedCheckoutIntents, [
    intent({ id: 1, checkoutIntentId: "ci_1", hostedPageId: "hp_1", invoiceId: "inv_1", kind: "plan", planId: "early_to_mid", currency: "INR", expectedTotal: 22900 }),
    intent({ id: 2, checkoutIntentId: "ci_2", hostedPageId: "hp_2", invoiceId: "inv_2", kind: "plan", planId: "mid_to_senior", currency: "INR", expectedTotal: 89900 }),
    intent({ id: 3, checkoutIntentId: "ci_3", hostedPageId: "hp_3", invoiceId: "inv_3", kind: "referral", planId: null, currency: "INR", expectedTotal: 4900 }),
    intent({ id: 4, checkoutIntentId: "ci_4", hostedPageId: "hp_4", invoiceId: "inv_4", kind: "plan", planId: "early_to_mid", currency: "USD", expectedTotal: 449 }),
    // Not fulfilled: never counted in revenue.
    intent({ id: 5, checkoutIntentId: "ci_5", hostedPageId: "hp_5", invoiceId: "inv_5", kind: "plan", planId: "early_to_mid", currency: "INR", expectedTotal: 22900, status: "pending" }),
    intent({ id: 6, checkoutIntentId: "ci_6", hostedPageId: "hp_6", invoiceId: "inv_6", kind: "referral", planId: null, currency: "INR", expectedTotal: 9900, status: "cancelled" }),
    intent({ id: 7, checkoutIntentId: "ci_7", hostedPageId: "hp_7", invoiceId: "inv_7", kind: "plan", planId: "senior_to_executive", currency: "USD", expectedTotal: 2599, status: "requires_review" }),
    // QA-demo-test-billing-parts (D-393 (4)): a fulfilled TEST-site intent is never live revenue.
    intent({ id: 8, site: "test", checkoutIntentId: "ci_8", hostedPageId: "hp_8", invoiceId: "inv_8", kind: "plan", planId: "early_to_mid", currency: "INR", expectedTotal: 22900 }),
  ]],
  [paymentFulfillments, [
    fulfillment({ id: 11, providerEventId: "ev_11", providerInvoiceId: "pinv_11", providerHostedPageId: "php_11", checkoutIntentId: "pci_11", amount: 118800, currency: "INR", status: "credited" }),
    fulfillment({ id: 12, providerEventId: "ev_12", providerInvoiceId: "pinv_12", providerHostedPageId: "php_12", checkoutIntentId: "pci_12", amount: 9900, currency: "INR", status: "refunded" }),
    fulfillment({ id: 13, providerEventId: "ev_13", providerInvoiceId: "pinv_13", providerHostedPageId: "php_13", checkoutIntentId: "pci_13", amount: 3000, currency: "USD", status: "credited" }),
  ]],
  [employerPaymentFulfillments, [
    employerPayment({ id: 31 }),
    employerPayment({ id: 32, providerOrderId: "order_32", checkoutKey: "chk_32", providerReceipt: "rcpt_32", providerPaymentId: "pay_32", pack: "growth", amount: 12900 }),
    employerPayment({ id: 33, providerOrderId: "order_33", checkoutKey: "chk_33", providerReceipt: "rcpt_33", providerPaymentId: "pay_33", pack: "scale", amount: 39900, refundedAmount: 39900, refundedCredits: 200 }),
    // Not settled money: pending and requires_review rows never count as revenue.
    employerPayment({ id: 34, providerOrderId: "order_34", checkoutKey: "chk_34", providerReceipt: "rcpt_34", providerPaymentId: null, amount: 2900, status: "pending", creditedAt: null }),
    employerPayment({ id: 35, providerOrderId: "order_35", checkoutKey: "chk_35", providerReceipt: "rcpt_35", providerPaymentId: "pay_35", pack: "growth", amount: 12900, status: "requires_review", creditedAt: null }),
  ]],
]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("BILLING_ENV", "live");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});

afterEach(() => { vi.unstubAllEnvs(); });

describe("admin revenue summary includes the live banded sale (ADMIN-revenue-banded, D-604)", () => {
  it("counts fulfilled banded intents by currency, kind and plan; legacy credit packs and refunds are unchanged", async () => {
    const summary = await getRevenueSummary();

    expect(summary.banded.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 22900 + 89900 + 4900, count: 3 },
      { currency: "USD", totalAmount: 449, count: 1 },
    ]);
    expect(summary.banded.byKind).toEqual([
      { kind: "plan", currency: "INR", totalAmount: 22900 + 89900, count: 2 },
      { kind: "plan", currency: "USD", totalAmount: 449, count: 1 },
      { kind: "referral", currency: "INR", totalAmount: 4900, count: 1 },
    ]);
    expect(summary.banded.byPlan).toEqual([
      { planId: "early_to_mid", currency: "INR", totalAmount: 22900, count: 1 },
      { planId: "early_to_mid", currency: "USD", totalAmount: 449, count: 1 },
      { planId: "mid_to_senior", currency: "INR", totalAmount: 89900, count: 1 },
    ]);

    // Legacy credit-pack totals and refunds keep their exact existing meaning.
    expect(summary.byProvider).toEqual([
      { provider: "chargebee", currency: "INR", totalAmount: 118800, count: 1 },
      { provider: "chargebee", currency: "USD", totalAmount: 3000, count: 1 },
    ]);
    expect(summary.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 118800, count: 1 },
      { currency: "USD", totalAmount: 3000, count: 1 },
    ]);
    expect(summary.refundedTotalByCurrency).toEqual([{ currency: "INR", totalAmount: 9900, count: 1 }]);

    // ADMIN-revenue-employer: credited employer unlock-credit rows count with their recorded refunded amount;
    // pending and requires_review rows never count.
    expect(summary.employer).toEqual({
      totalsByCurrency: [{ currency: "INR", totalAmount: 2900 + 12900 + 39900, count: 3 }],
      byPack: [
        { pack: "starter", currency: "INR", totalAmount: 2900, count: 1 },
        { pack: "growth", currency: "INR", totalAmount: 12900, count: 1 },
        { pack: "scale", currency: "INR", totalAmount: 39900, count: 1 },
      ],
      refundedTotalByCurrency: [{ currency: "INR", totalAmount: 39900, count: 1 }],
    });
  });

  it("excludes a fulfilled TEST-site intent from live admin revenue and reads only the configured site", async () => {
    const live = await getRevenueSummary();
    // The live seed has three INR rows; the site:"test" row (ci_8) is not counted.
    expect(live.banded.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 22900 + 89900 + 4900, count: 3 },
      { currency: "USD", totalAmount: 449, count: 1 },
    ]);
    vi.stubEnv("BILLING_ENV", "test");
    const test = await getRevenueSummary();
    expect(test.banded.totalsByCurrency).toEqual([{ currency: "INR", totalAmount: 22900, count: 1 }]);
    expect(test.banded.byPlan).toEqual([{ planId: "early_to_mid", currency: "INR", totalAmount: 22900, count: 1 }]);
  });

  it("returns aggregate figures only — no person, invoice or checkout identifier", async () => {
    const summary = await getRevenueSummary();
    expect(Object.keys(summary).sort()).toEqual(["banded", "byProvider", "employer", "recordedAt", "refundedTotalByCurrency", "totalsByCurrency"]);
    expect(Object.keys(summary.banded).sort()).toEqual(["byKind", "byPlan", "totalsByCurrency"]);
    expect(Object.keys(summary.employer).sort()).toEqual(["byPack", "refundedTotalByCurrency", "totalsByCurrency"]);
    for (const row of [...summary.banded.totalsByCurrency, ...summary.banded.byKind, ...summary.banded.byPlan]) {
      expect(Object.keys(row).sort()).not.toContain("userId");
    }
    for (const row of [...summary.employer.totalsByCurrency, ...summary.employer.byPack, ...summary.employer.refundedTotalByCurrency]) {
      expect(Object.keys(row).sort()).not.toContain("userId");
    }
    expect(JSON.stringify(summary)).not.toMatch(/userId|invoiceId|checkoutIntentId|email|invoice|ci_\d|hp_\d/i);
  });

  it("serves the additive banded block through the admin-gated revenue route", async () => {
    const app = express(); app.use(express.json());
    const activity: Array<{ action?: string }> = [];
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => adminIdentity(),
      getRevenueSummary,
      recordActivity: async input => { activity.push(input as { action?: string }); },
    });
    const response = await request(app).get("/api/admin/revenue");
    expect(response.status).toBe(200);
    expect(response.body.revenue.banded).toEqual({
      totalsByCurrency: [
        { currency: "INR", totalAmount: 22900 + 89900 + 4900, count: 3 },
        { currency: "USD", totalAmount: 449, count: 1 },
      ],
      byKind: [
        { kind: "plan", currency: "INR", totalAmount: 22900 + 89900, count: 2 },
        { kind: "plan", currency: "USD", totalAmount: 449, count: 1 },
        { kind: "referral", currency: "INR", totalAmount: 4900, count: 1 },
      ],
      byPlan: [
        { planId: "early_to_mid", currency: "INR", totalAmount: 22900, count: 1 },
        { planId: "early_to_mid", currency: "USD", totalAmount: 449, count: 1 },
        { planId: "mid_to_senior", currency: "INR", totalAmount: 89900, count: 1 },
      ],
    });
    expect(response.body.revenue.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 118800, count: 1 },
      { currency: "USD", totalAmount: 3000, count: 1 },
    ]);
    expect(response.body.revenue.refundedTotalByCurrency).toEqual([{ currency: "INR", totalAmount: 9900, count: 1 }]);
    expect(response.body.revenue.employer).toEqual({
      totalsByCurrency: [{ currency: "INR", totalAmount: 2900 + 12900 + 39900, count: 3 }],
      byPack: [
        { pack: "starter", currency: "INR", totalAmount: 2900, count: 1 },
        { pack: "growth", currency: "INR", totalAmount: 12900, count: 1 },
        { pack: "scale", currency: "INR", totalAmount: 39900, count: 1 },
      ],
      refundedTotalByCurrency: [{ currency: "INR", totalAmount: 39900, count: 1 }],
    });
    expect(activity).toContainEqual(expect.objectContaining({ action: "admin.revenue_viewed" }));
  });

  it("refuses non-administrators and answers an empty banded block when the summary omits it", async () => {
    const denied = express(); denied.use(express.json());
    registerPrivateReferralRoutes(denied, { resolveIdentity: async () => memberIdentity(), getRevenueSummary });
    expect((await request(denied).get("/api/admin/revenue")).status).toBe(403);

    const older = express(); older.use(express.json());
    registerPrivateReferralRoutes(older, {
      resolveIdentity: async () => adminIdentity(),
      getRevenueSummary: async () => ({ byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [], recordedAt: new Date() }),
    });
    const response = await request(older).get("/api/admin/revenue");
    expect(response.status).toBe(200);
    expect(response.body.revenue.banded).toEqual({ totalsByCurrency: [], byKind: [], byPlan: [] });
    expect(response.body.revenue.employer).toEqual({ totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] });
  });
});

describe("admin revenue summary includes the live employer unlock-credit payments (ADMIN-revenue-employer)", () => {
  const employerSeed = () => store.reset([
    [employerPaymentFulfillments, [
      employerPayment({ id: 41, providerOrderId: "order_41", checkoutKey: "chk_41", providerReceipt: "rcpt_41", providerPaymentId: "pay_41", pack: "scale", amount: 39900, currency: "INR", refundedAmount: 1000 }),
      employerPayment({ id: 42, providerOrderId: "order_42", checkoutKey: "chk_42", providerReceipt: "rcpt_42", providerPaymentId: "pay_42", pack: "growth", amount: 12900, currency: "INR" }),
      employerPayment({ id: 43, providerOrderId: "order_43", checkoutKey: "chk_43", providerReceipt: "rcpt_43", providerPaymentId: "pay_43", pack: "starter", amount: 2900, currency: "INR" }),
      employerPayment({ id: 44, providerOrderId: "order_44", checkoutKey: "chk_44", providerReceipt: "rcpt_44", providerPaymentId: "pay_44", pack: "starter", amount: 2900, currency: "USD" }),
      // Not revenue: pending, requires_review, canceled and expired rows never count.
      employerPayment({ id: 45, providerOrderId: "order_45", checkoutKey: "chk_45", providerReceipt: "rcpt_45", providerPaymentId: null, status: "pending", creditedAt: null }),
      employerPayment({ id: 46, providerOrderId: "order_46", checkoutKey: "chk_46", providerReceipt: "rcpt_46", providerPaymentId: "pay_46", status: "requires_review", creditedAt: null }),
      employerPayment({ id: 47, providerOrderId: "order_47", checkoutKey: "chk_47", providerReceipt: "rcpt_47", providerPaymentId: null, status: "canceled", creditedAt: null }),
      employerPayment({ id: 48, providerOrderId: "order_48", checkoutKey: "chk_48", providerReceipt: "rcpt_48", providerPaymentId: null, status: "expired", creditedAt: null }),
    ]],
  ]);

  it("counts credited rows by pack and currency with the recorded refunded amount, sorted currency then pack, and excludes every non-credited row", async () => {
    employerSeed();
    const summary = await getRevenueSummary();
    expect(summary.employer).toEqual({
      totalsByCurrency: [
        { currency: "INR", totalAmount: 39900 + 12900 + 2900, count: 3 },
        { currency: "USD", totalAmount: 2900, count: 1 },
      ],
      byPack: [
        { pack: "starter", currency: "INR", totalAmount: 2900, count: 1 },
        { pack: "growth", currency: "INR", totalAmount: 12900, count: 1 },
        { pack: "scale", currency: "INR", totalAmount: 39900, count: 1 },
        { pack: "starter", currency: "USD", totalAmount: 2900, count: 1 },
      ],
      refundedTotalByCurrency: [{ currency: "INR", totalAmount: 1000, count: 1 }],
    });
  });

  it("returns an empty employer block when no employer payment is recorded", async () => {
    store.reset([]);
    const summary = await getRevenueSummary();
    expect(summary.employer).toEqual({ totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] });
  });

  it("serves the additive employer block through the admin-gated revenue route", async () => {
    employerSeed();
    const app = express(); app.use(express.json());
    registerPrivateReferralRoutes(app, { resolveIdentity: async () => adminIdentity(), getRevenueSummary, recordActivity: async () => undefined });
    const response = await request(app).get("/api/admin/revenue");
    expect(response.status).toBe(200);
    expect(response.body.revenue.employer.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 39900 + 12900 + 2900, count: 3 },
      { currency: "USD", totalAmount: 2900, count: 1 },
    ]);
    expect(response.body.revenue.employer.refundedTotalByCurrency).toEqual([{ currency: "INR", totalAmount: 1000, count: 1 }]);
  });
});

describe("legacy credit-pack totals follow the billing site (ADMIN-revenue-legacy-site, D-1550)", () => {
  const siteSeed = () => store.reset([
    [paymentFulfillments, [
      fulfillment({ id: 21, providerEventId: "ev_21", providerInvoiceId: "pinv_21", providerHostedPageId: "php_21", checkoutIntentId: "pci_21", amount: 39600, currency: "INR", status: "credited", billingSite: "live" }),
      fulfillment({ id: 22, providerEventId: "ev_22", providerInvoiceId: "pinv_22", providerHostedPageId: "php_22", checkoutIntentId: "pci_22", amount: 9900, currency: "INR", status: "credited", billingSite: "test" }),
      fulfillment({ id: 23, providerEventId: "ev_23", providerInvoiceId: "pinv_23", providerHostedPageId: "php_23", checkoutIntentId: "pci_23", amount: 9900, currency: "INR", status: "refunded", billingSite: "test" }),
      fulfillment({ id: 24, providerEventId: "ev_24", providerInvoiceId: "pinv_24", providerHostedPageId: "php_24", checkoutIntentId: "pci_24", amount: 3900, currency: "INR", status: "refunded", billingSite: "live" }),
      // Older unstamped rows keep counting in either environment.
      fulfillment({ id: 25, providerEventId: "ev_25", providerInvoiceId: "pinv_25", providerHostedPageId: "php_25", checkoutIntentId: "pci_25", amount: 1500, currency: "USD", status: "credited" }),
      fulfillment({ id: 26, providerEventId: "ev_26", providerInvoiceId: "pinv_26", providerHostedPageId: "php_26", checkoutIntentId: "pci_26", amount: 500, currency: "USD", status: "refunded" }),
    ]],
  ]);

  it("live mode counts live-stamped and unstamped legacy rows and excludes the test-stamped row", async () => {
    siteSeed();
    const live = await getRevenueSummary();
    expect(live.byProvider).toEqual([
      { provider: "chargebee", currency: "INR", totalAmount: 39600, count: 1 },
      { provider: "chargebee", currency: "USD", totalAmount: 1500, count: 1 },
    ]);
    expect(live.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 39600, count: 1 },
      { currency: "USD", totalAmount: 1500, count: 1 },
    ]);
    expect(live.refundedTotalByCurrency).toEqual([
      { currency: "INR", totalAmount: 3900, count: 1 },
      { currency: "USD", totalAmount: 500, count: 1 },
    ]);
  });

  it("test mode counts only the test-stamped row and excludes the live-stamped one", async () => {
    siteSeed();
    vi.stubEnv("BILLING_ENV", "test");
    const test = await getRevenueSummary();
    expect(test.byProvider).toEqual([
      { provider: "chargebee", currency: "INR", totalAmount: 9900, count: 1 },
      { provider: "chargebee", currency: "USD", totalAmount: 1500, count: 1 },
    ]);
    expect(test.totalsByCurrency).toEqual([
      { currency: "INR", totalAmount: 9900, count: 1 },
      { currency: "USD", totalAmount: 1500, count: 1 },
    ]);
    expect(test.refundedTotalByCurrency).toEqual([
      { currency: "INR", totalAmount: 9900, count: 1 },
      { currency: "USD", totalAmount: 500, count: 1 },
    ]);
  });
});
