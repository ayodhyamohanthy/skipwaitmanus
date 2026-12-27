// MONEY-check-billing-site-stamp (D-1307, issue #5840): a pack checkout row records which Chargebee
// site created its hosted page, the daily money check reports stamped vs unknown pack rows honestly,
// and pending reconciliation asks the row's own site. Synthetic fixtures only.
import { existsSync, readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import type { Request } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paymentFulfillments } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { createChargebeePaymentIntent } from "./db";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { startKitPackCheckout } from "./kitCheckout";
import { retrievePendingHostedPage } from "./chargebeePendingReconcile";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("billingSite schema and additive migration", () => {
  it("adds a nullable billingSite (test/live) column to paymentFulfillments", () => {
    const column = getTableColumns(paymentFulfillments).billingSite;
    expect(column).toBeDefined();
    expect(column.notNull).toBe(false);
    expect(column.enumValues).toEqual(["test", "live"]);
  });

  it("migration 0192 is guarded, idempotent, refuses an incompatible definition and never backfills a guessed site", () => {
    const target = new URL("../drizzle/deploy/0192_payment_fulfillment_billing_site.sql", import.meta.url);
    expect(existsSync(target)).toBe(true);
    const sql = readFileSync(target, "utf8");
    expect(sql).toContain("`billingSite`");
    expect(sql).toContain("ENUM(''test'',''live'') NULL");
    expect(sql).toContain("COLUMN_TYPE = 'enum(''test'',''live'')'");
    expect(sql).toMatch(/information_schema\.COLUMNS/);
    expect(sql).toContain("COLUMN_NAME = 'billingSite'");
    expect(sql).toContain("IS_NULLABLE = 'YES'");
    expect(sql).toContain("PREPARE");
    expect(sql).not.toMatch(/UPDATE\s+`?paymentFulfillments/i);
  });
});

describe("createChargebeePaymentIntent stores the site stamp", () => {
  const store = createInMemoryDrizzle();
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
    store.reset([[paymentFulfillments, []]]);
  });

  it.each(["test", "live"] as const)("writes billingSite=%s on the new row", async billingSite => {
    await createChargebeePaymentIntent({ hostedPageId: "hp_site", checkoutIntentId: "intent_site", userId: 7, role: "job_seeker", tokenCount: 1, amount: 9900, currency: "INR", billingSite });
    expect(store.rows(paymentFulfillments)).toHaveLength(1);
    expect(store.rows(paymentFulfillments)[0]).toMatchObject({ providerHostedPageId: "hp_site", billingSite });
  });
});

describe("kit credit pack checkout records the runtime that created its page", () => {
  const req = { hostname: "skipwait.me" } as Request;
  const request = { packId: "pack_5", billingCountry: "INTL", role: "job_seeker" };
  const urls = { redirectUrl: "https://skipwait.me/plans", cancelUrl: "https://skipwait.me/plans" };
  const createPackCheckout = async () => ({ checkoutUrl: "https://checkout.example/pack", hostedPageId: "hp_pack" });
  const common = { isAvailable: () => true, createPackCheckout, newCheckoutIntentId: () => "intent_pack", packSalesPaused: false };

  it("returns the environment of the credentials that created the page, never a second runtime", async () => {
    const live = await startKitPackCheckout({ req, request, customer: {}, urls, deps: { ...common, credentials: () => ({ site: "skipwait-live", apiKey: "live-key", environment: "live" }) } });
    const test = await startKitPackCheckout({ req, request, customer: {}, urls, deps: { ...common, credentials: () => ({ site: "skipwait-test", apiKey: "test-key", environment: "test" }) } });
    expect(live).toMatchObject({ ok: true, billingSite: "live" });
    expect(test).toMatchObject({ ok: true, billingSite: "test" });
  });

  it("falls back to the configured BILLING_ENV when the checkout had no resolved credentials", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    const live = await startKitPackCheckout({ req, request, customer: {}, urls, deps: common });
    expect(live).toMatchObject({ ok: true, billingSite: "live" });
  });
});

describe("pending reconciliation retrieves from the row's own stamped site", () => {
  it("uses the stamped site's own runtime credentials, test or live", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_LIVE_SITE", "skipwait-live");
    vi.stubEnv("CHARGEBEE_LIVE_API_KEY", "live-key");
    vi.stubEnv("CHARGEBEE_SITE", "skipwait-test");
    vi.stubEnv("CHARGEBEE_API_KEY", "test-key");
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return Response.json({ hosted_page: { id: "hp_7", state: "succeeded", pass_thru_content: "intent_7" } });
    }));
    const test = await retrievePendingHostedPage("hp_7", "test");
    expect(test?.hostedPageId).toBe("hp_7");
    expect(urls[0]).toContain("https://skipwait-test.chargebee.com/api/v2/hosted_pages/hp_7");
    urls.length = 0;
    await retrievePendingHostedPage("hp_7", "live");
    expect(urls[0]).toContain("https://skipwait-live.chargebee.com/api/v2/hosted_pages/hp_7");
  });
});
