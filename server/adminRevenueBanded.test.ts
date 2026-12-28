import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandedCheckoutIntents, paymentFulfillments } from "../drizzle/schema";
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
    expect(Object.keys(summary).sort()).toEqual(["banded", "byProvider", "recordedAt", "refundedTotalByCurrency", "totalsByCurrency"]);
    expect(Object.keys(summary.banded).sort()).toEqual(["byKind", "byPlan", "totalsByCurrency"]);
    for (const row of [...summary.banded.totalsByCurrency, ...summary.banded.byKind, ...summary.banded.byPlan]) {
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
