// REASONS-coach-durable-store §7 store proofs, part 1: races between independent store instances on separate
// connection pools (two processes) for the last user slot, global slot and monetary unit; day and lifetime
// ceilings; linked logins of one person; replay keys scoped to their owner. Each asserts which caller won and the
// durable rows, not only totals.
import { drizzle } from "drizzle-orm/mysql2";
import type { Pool } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createReasonsCoachBudgetStore, type ReasonsCoachBudgetAdmission } from "../server/reasonsCoachBudgetStore";
import { input, isolatedDatabase, key, ledger, micros, options, otherInput, provision, type Clock } from "./reasons-coach-budget.fixture";

const roomy = { lifetimeCeilingMicros: micros(1000), dailyCeilingMicros: micros(1000) };
const at = (iso: string) => () => ({ now: new Date(iso), trusted: true } satisfies Clock);
function second(connect: () => Pool, clock?: () => Clock) {
  return createReasonsCoachBudgetStore(options(drizzle(connect()), { clock }));
}
function sorted(results: ReasonsCoachBudgetAdmission[]) {
  return results.map(result => result.state).sort();
}

test("two processes race for a person's last daily request: exactly one is admitted", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const first = await provision(database, {}, roomy);
    const other = second(connect);
    for (const n of [1, 2, 3, 4]) expect((await first.admit({ accountId: 1, key: key(n), input })).state).toBe("admitted");
    const race = await Promise.all([first.admit({ accountId: 1, key: key(5), input }), other.admit({ accountId: 1, key: key(6), input })]);
    expect(sorted(race)).toEqual(["admitted", "exhausted"]);
    expect((await other.admit({ accountId: 2, key: key(7), input })).state).toBe("admitted");
    const rows = await ledger(pool);
    expect(rows.users).toEqual([
      { day: "2026-12-08", principal: "person:1", requests: 5 },
      { day: "2026-12-08", principal: "person:2", requests: 1 },
    ]);
    expect(rows.receipts.filter(row => row.principal === "person:1")).toHaveLength(5);
    expect(rows.poolConsumed).toBe(micros(6));
    expect(rows.days).toEqual([{ day: "2026-12-08", requests: 6, consumed: micros(6), ceiling: micros(1000) }]);
  });
});

test("the day's last global slot goes to exactly one of two people on two processes", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const first = await provision(database, {}, roomy);
    await pool.query("UPDATE reasonsCoachGlobalDays SET requestCount = 199");
    const race = await Promise.all([first.admit({ accountId: 1, key: key(1), input }), second(connect).admit({ accountId: 2, key: key(2), input })]);
    expect(sorted(race)).toEqual(["admitted", "exhausted"]);
    const rows = await ledger(pool);
    expect(rows.days[0]?.requests).toBe(200);
    expect(rows.days[0]?.consumed).toBe(micros(1));
    expect(rows.receipts).toHaveLength(1);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("the last unit of lifetime money goes to one caller and the next day stays exhausted", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const first = await provision(database, {}, { lifetimeCeilingMicros: micros(2), dailyCeilingMicros: micros(10) });
    expect((await first.admit({ accountId: 1, key: key(1), input })).state).toBe("admitted");
    const race = await Promise.all([first.admit({ accountId: 1, key: key(2), input }), second(connect).admit({ accountId: 2, key: key(3), input })]);
    expect(sorted(race)).toEqual(["admitted", "exhausted"]);
    const tomorrow = second(connect, at("2026-12-09T01:00:00.000Z"));
    expect(await tomorrow.admit({ accountId: 3, key: key(4), input })).toEqual({ state: "exhausted", retryAfterSeconds: 82_800 });
    const rows = await ledger(pool);
    expect(rows.poolConsumed).toBe(micros(2));
    expect(rows.receipts).toHaveLength(2);
    expect(rows.days.map(day => [day.day, day.requests, day.consumed])).toEqual([["2026-12-08", 2, micros(2)], ["2026-12-09", 0, "0"]]);
  });
});

test("a spent day ceiling denies until the next UTC day, which opens fresh counts without returning money", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const first = await provision(database, {}, { lifetimeCeilingMicros: micros(10), dailyCeilingMicros: micros(1) });
    expect((await first.admit({ accountId: 1, key: key(1), input })).state).toBe("admitted");
    expect(await first.admit({ accountId: 2, key: key(2), input })).toEqual({ state: "exhausted", retryAfterSeconds: 82_800 });
    expect((await second(connect, at("2026-12-09T01:00:00.000Z")).admit({ accountId: 2, key: key(3), input })).state).toBe("admitted");
    const rows = await ledger(pool);
    expect(rows.days.map(day => [day.day, day.requests, day.consumed])).toEqual([["2026-12-08", 1, micros(1)], ["2026-12-09", 1, micros(1)]]);
    expect(rows.poolConsumed).toBe(micros(2));
  });
});

test("two logins of one person share one daily quota, including a race between the logins", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const first = await provision(database, {}, roomy);
    const other = second(connect);
    for (const [accountId, n] of [[3, 1], [3, 2], [4, 3], [4, 4]] as const) expect((await first.admit({ accountId, key: key(n), input })).state).toBe("admitted");
    const race = await Promise.all([first.admit({ accountId: 3, key: key(5), input }), other.admit({ accountId: 4, key: key(6), input })]);
    expect(sorted(race)).toEqual(["admitted", "exhausted"]);
    const rows = await ledger(pool);
    expect(rows.users).toEqual([{ day: "2026-12-08", principal: "person:3", requests: 5 }]);
    expect(new Set(rows.receipts.map(row => row.principal))).toEqual(new Set(["person:3"]));
    expect(new Set(rows.receipts.map(row => row.accountId))).toEqual(new Set([3, 4]));
  });
});

test("a replay key belongs to its owner; changed input under a used key is a conflict that charges nothing", async () => {
  await isolatedDatabase(async (pool, database) => {
    const store = await provision(database, {}, roomy);
    expect((await store.admit({ accountId: 1, key: key(1), input })).state).toBe("admitted");
    expect((await store.admit({ accountId: 2, key: key(1), input })).state).toBe("admitted");
    expect((await store.admit({ accountId: 5, key: key(1), input })).state).toBe("admitted");
    expect(await store.admit({ accountId: 1, key: key(1), input: otherInput })).toEqual({ state: "key_conflict" });
    expect(await store.admit({ accountId: 1, key: key(1), input })).toEqual({ state: "replay" });
    expect(await store.admit({ accountId: 2, key: key(1), input })).toEqual({ state: "replay" });
    const rows = await ledger(pool);
    expect(rows.receipts.map(row => row.principal).sort()).toEqual(["account:5", "person:1", "person:2"]);
    expect(rows.users.map(row => [row.principal, row.requests])).toEqual([["account:5", 1], ["person:1", 1], ["person:2", 1]]);
    expect(rows.poolConsumed).toBe(micros(3));
  });
});
