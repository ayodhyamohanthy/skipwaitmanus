// QA-demo-test-billing-parts (D-393): a pending TEST-site banded intent reconciles on the TEST
// runtime only, and live recovery never reads a TEST intent.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandedCheckoutIntents, subscriptionCheckoutIntents } from "../drizzle/schema";
import { createDemoTestPendingReconcile, type DemoTestPendingReconcileDeps } from "./chargebeePendingReconcile";
import { getDb, listPendingSubscriptionCheckoutIntents } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const DEMO_ID = 9;
const intent = (over: Partial<{ id: number; kind: "plan" | "referral"; hostedPageId: string; checkoutIntentId: string; userId: number; expectedTotal: number; currency: string }> = {}) => ({
  id: 1, kind: "referral" as const, hostedPageId: "hp_test_1", checkoutIntentId: "br_test_1", userId: DEMO_ID, expectedTotal: 299800, currency: "INR", ...over,
});

function depsWith(over: Partial<DemoTestPendingReconcileDeps> = {}) {
  const calls = { fulfill: [] as unknown[], apply: [] as unknown[], reviews: [] as Array<{ id: number; reason: string }>, alerts: [] as unknown[], cancels: [] as Array<{ hostedPageId: string; reason: string }>, touches: 0 };
  const deps: DemoTestPendingReconcileDeps = {
    enabled: () => true,
    demoSeekerUserId: vi.fn(async () => DEMO_ID),
    listPending: vi.fn(async () => [intent()]),
    retrieveHostedPage: vi.fn(async () => ({ hostedPageId: "hp_test_1", invoiceId: "inv_test_1", passThruContent: "br_test_1", amount: 299800, currency: "INR", paid: true })),
    retrieveCheckout: vi.fn(async () => null),
    fulfillReferral: vi.fn(async input => { calls.fulfill.push(input); return { status: "credited" }; }),
    applyPlanSubscription: vi.fn(async input => { calls.apply.push(input); return { status: "applied" }; }),
    markReview: vi.fn(async (id, reason) => { calls.reviews.push({ id, reason }); }),
    cancelPlanIntent: vi.fn(async (hostedPageId, reason) => { calls.cancels.push({ hostedPageId, reason }); }),
    touch: vi.fn(async () => { calls.touches += 1; }),
    alert: vi.fn(async input => { calls.alerts.push(input); }),
    ...over,
  };
  return { deps, calls, run: createDemoTestPendingReconcile(deps) };
}

describe("demo TEST banded pending reconcile (D-393)", () => {
  it("does nothing while the demo switch is off", async () => {
    const { deps, run } = depsWith({ enabled: () => false });
    const out = await run({ nowMs: NOW, windowKey: "test" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(deps.listPending).not.toHaveBeenCalled();
  });

  it("reconciles a paid TEST referral intent on the TEST runtime and fulfills it with site test", async () => {
    const { deps, calls, run } = depsWith();
    const out = await run({ nowMs: NOW, windowKey: "test" });
    expect(out).toEqual({ processed: 1, failed: 0 });
    expect(calls.fulfill).toEqual([expect.objectContaining({
      eventId: "hosted_page:hp_test_1", hostedPageId: "hp_test_1", invoiceId: "inv_test_1", passThruContent: "br_test_1", amount: 299800, currency: "INR", site: "test",
    })]);
    expect(deps.retrieveCheckout).not.toHaveBeenCalled();
    expect(calls.reviews).toEqual([]);
  });

  it("reconciles a succeeded TEST plan checkout through applyPlanSubscription with site test", async () => {
    const { deps, calls, run } = depsWith({
      listPending: vi.fn(async () => [intent({ kind: "plan", hostedPageId: "hp_plan_1", checkoutIntentId: "bp_test_1", expectedTotal: 229900 })]),
      retrieveCheckout: vi.fn(async () => ({
        hostedPageId: "hp_plan_1", state: "succeeded", passThruContent: "bp_test_1", subscriptionId: "sub_test_1", customerId: "cust_1",
        subscription: { id: "sub_test_1", status: "active", currency: "INR" as const, itemPriceId: "skipwait_early_to_mid_monthly-INR" },
      })),
    });
    const out = await run({ nowMs: NOW, windowKey: "test" });
    expect(out).toEqual({ processed: 1, failed: 0 });
    expect(deps.retrieveHostedPage).not.toHaveBeenCalled();
    expect(calls.apply).toEqual([expect.objectContaining({ hostedPageId: "hp_plan_1", passThruContent: "bp_test_1", subscriptionId: "sub_test_1", status: "active", site: "test" })]);
  });

  it("cancels an expired TEST plan checkout and parks a mismatched paid page for review with an alert", async () => {
    const expired = depsWith({
      listPending: vi.fn(async () => [intent({ kind: "plan", hostedPageId: "hp_plan_1", checkoutIntentId: "bp_test_1" })]),
      retrieveCheckout: vi.fn(async () => ({ hostedPageId: "hp_plan_1", state: "expired", passThruContent: "bp_test_1", subscriptionId: null, customerId: null, subscription: null })),
    });
    const cancelled = await expired.run({ nowMs: NOW, windowKey: "test" });
    expect(cancelled).toEqual({ processed: 1, failed: 0 });
    expect(expired.calls.cancels).toEqual([{ hostedPageId: "hp_plan_1", reason: "checkout_expired" }]);

    const mismatched = depsWith({
      retrieveHostedPage: vi.fn(async () => ({ hostedPageId: "hp_test_1", invoiceId: "inv_test_1", passThruContent: "br_test_1", amount: 100, currency: "INR", paid: true })),
    });
    await mismatched.run({ nowMs: NOW, windowKey: "test" });
    expect(mismatched.calls.fulfill).toEqual([]);
    expect(mismatched.calls.reviews).toEqual([{ id: 1, reason: "review_mismatch" }]);
    expect(mismatched.calls.alerts).toHaveLength(1);
  });

  it("refuses a non-demo intent, parks it for review and alerts without any grant", async () => {
    const { deps, calls, run } = depsWith({ listPending: vi.fn(async () => [intent({ userId: 77 })]) });
    const out = await run({ nowMs: NOW, windowKey: "test" });
    expect(out).toEqual({ processed: 0, failed: 0 });
    expect(deps.fulfillReferral).not.toHaveBeenCalled();
    expect(calls.reviews).toEqual([{ id: 1, reason: "non_demo_account" }]);
    expect(calls.alerts).toHaveLength(1);
  });
});

describe("live subscription recovery ignores TEST-site banded plan intents (D-393)", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
    ...values,
  });
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([
      [subscriptionCheckoutIntents, [
        full(subscriptionCheckoutIntents, { id: 1, hostedPageId: "hp_test_1", checkoutIntentId: "bp_test_1", userId: DEMO_ID, status: "pending", failureReason: null, createdAt: new Date(NOW - 60 * 60_000), plan: "early_to_mid", role: "job_seeker", itemPriceId: "skipwait_early_to_mid_monthly-INR", amount: 229900, currency: "INR" }),
        full(subscriptionCheckoutIntents, { id: 2, hostedPageId: "hp_live_1", checkoutIntentId: "bp_live_1", userId: 50, status: "pending", failureReason: null, createdAt: new Date(NOW - 60 * 60_000), plan: "start", role: "job_seeker", itemPriceId: "skipwait_start_30d-INR", amount: 9900, currency: "INR" }),
      ]],
      [bandedCheckoutIntents, [
        full(bandedCheckoutIntents, { id: 1, site: "test", checkoutIntentId: "bp_test_1", userId: DEMO_ID, kind: "plan", planId: "early_to_mid", status: "pending", billingRoute: "IN", currency: "INR", expectedTotal: 229900, fingerprint: "fp", cart: "{}", createdAt: new Date(NOW - 60 * 60_000) }),
      ]],
    ]);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("lists the live pending intent but never the TEST-site banded plan intent", async () => {
    const db = await getDb();
    expect(db).toBeTruthy();
    const rows = await listPendingSubscriptionCheckoutIntents(new Date(NOW - 15 * 60_000), new Date(NOW - 3 * 86_400_000), 25);
    expect(rows.map(row => row.checkoutIntentId)).toEqual(["bp_live_1"]);
  });
});
