// QA-demo-test-billing-parts (D-393 (4), D-018): the D-018 paying-subscriber count never counts the two
// fixed sandbox accounts. A TEST-site plan on the demo seeker (or a wallet on the demo referrer) is not
// real supply; a real paid wallet, and a wallet whose user row has no email, stay counted.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { referralTransitionEvents, tokenBalances, users } from "../drizzle/schema";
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

describe("flow baseline prior decisions (D-50000001)", () => {
  const fixtureSource = async () => {
    const db = await getDb();
    if (!db) throw new Error("Missing baseline fixture database");
    return drizzleFlowBaselineSource(db);
  };
  const cutoff = Date.UTC(2026, 11, 3);
  const event = (referralRequestId: number, action: string, offsetSeconds = -1): Row => ({
    referralRequestId, action, createdAt: new Date(cutoff + offsetSeconds * 1000),
  });
  const ids = Array.from({ length: 501 }, (_, i) => i + 1);
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns only candidate IDs with a decision strictly before the cutoff, once per request", async () => {
    store.reset([[referralTransitionEvents, [
      event(1, "pass", -2), event(1, "pass"), event(2, "review"), event(3, "decline"), event(4, "approve"),
      event(5, "claim"), event(6, "expire"), event(7, "pass", 0), event(8, "pass", 1), event(99, "pass"),
    ]]]);
    const source = await fixtureSource();
    expect(await source.loadPriorDecisionRequestIds([1, 2, 3, 4, 5, 6, 7, 8], cutoff)).toEqual(new Set([1, 2, 3, 4]));
  });

  it("skips the history read for an empty candidate list", async () => {
    const source = await fixtureSource();
    const reads = vi.spyOn(store.db, "select");
    expect(await source.loadPriorDecisionRequestIds([], cutoff)).toEqual(new Set());
    expect(reads).not.toHaveBeenCalled();
  });

  it("reads 500 distinct candidates per batch and combines matches across the boundary", async () => {
    store.reset([[referralTransitionEvents, [event(1, "pass"), event(500, "review"), event(501, "decline")]]]);
    const source = await fixtureSource();
    const reads = vi.spyOn(store.db, "select");
    expect(await source.loadPriorDecisionRequestIds([...ids.slice(0, 500), 1], cutoff)).toEqual(new Set([1, 500]));
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockClear();
    expect(await source.loadPriorDecisionRequestIds(ids, cutoff)).toEqual(new Set([1, 500, 501]));
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("propagates a failed second read instead of returning partial history", async () => {
    store.reset([[referralTransitionEvents, [event(1, "pass"), event(501, "approve")]]]);
    const source = await fixtureSource();
    const failure = new Error("Second history read failed");
    const select = store.db.select;
    vi.spyOn(store.db, "select").mockImplementationOnce(select).mockImplementationOnce(() => { throw failure; });
    await expect(source.loadPriorDecisionRequestIds(ids, cutoff)).rejects.toBe(failure);
  });
});
