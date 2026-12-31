// QA-demo-test-billing-parts (D-393 (4), D-018): the D-018 paying-subscriber count never counts the two
// fixed sandbox accounts. A TEST-site plan on the demo seeker (or a wallet on the demo referrer) is not
// real supply; a real paid wallet, and a wallet whose user row has no email, stay counted.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenBalances, users } from "../drizzle/schema";
import { getDb } from "./db";
import { drizzleFlowBaselineSource } from "./flowBaselineSource";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
  ...values,
});

const seed = () => store.reset([
  [users, [
    full(users, { id: 1, email: "seeker@reviewer.skipwait.me" }),
    full(users, { id: 2, email: "referrer@reviewer.skipwait.me" }),
    full(users, { id: 3, email: "real@example.com" }),
    full(users, { id: 4, email: null }),
  ]],
  [tokenBalances, [
    full(tokenBalances, { id: 1, userId: 1, role: "job_seeker", plan: "early_to_mid" }),
    full(tokenBalances, { id: 2, userId: 2, role: "job_seeker", plan: "early_to_mid" }),
    full(tokenBalances, { id: 3, userId: 3, role: "job_seeker", plan: "early_to_mid" }),
    full(tokenBalances, { id: 4, userId: 4, role: "job_seeker", plan: "early_to_mid" }),
    full(tokenBalances, { id: 5, userId: 3, role: "referrer", plan: "free" }),
  ]],
]);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("flow baseline subscriber wallets exclude the fixed sandbox accounts (D-393 (4), D-018)", () => {
  it("drops the demo seeker and demo referrer wallets, keeps a real paid wallet and a null-email wallet", async () => {
    const db = await getDb();
    expect(db).toBeTruthy();
    const wallets = await drizzleFlowBaselineSource(db!).loadSubscriberWallets();
    // The two sandbox wallets (ids 1 and 2) are gone; the real paid wallet, the null-email wallet and the
    // real referrer's free wallet remain.
    expect(wallets).toHaveLength(3);
    expect(wallets.filter(wallet => wallet.plan === "early_to_mid")).toHaveLength(2);
    expect(wallets.filter(wallet => wallet.plan === "free")).toHaveLength(1);
  });

  it("selects subscriptionStatus and subscriptionCurrentTermStart beside the term end", async () => {
    const termStart = new Date("2026-12-01T00:00:00Z");
    const termEnd = new Date("2026-12-31T00:00:00Z");
    store.reset([
      [users, [full(users, { id: 1, email: "real@example.com" })]],
      [tokenBalances, [full(tokenBalances, { id: 1, userId: 1, role: "job_seeker", plan: "mid_to_senior", subscriptionStatus: "cancelled", subscriptionCurrentTermStart: termStart, subscriptionCurrentTermEnd: termEnd })]],
    ]);
    const db = await getDb();
    const wallets = await drizzleFlowBaselineSource(db!).loadSubscriberWallets();
    expect(wallets).toEqual([{ plan: "mid_to_senior", trialEndsAt: null, subscriptionStatus: "cancelled", subscriptionCurrentTermStart: termStart, subscriptionCurrentTermEnd: termEnd }]);
  });
});
