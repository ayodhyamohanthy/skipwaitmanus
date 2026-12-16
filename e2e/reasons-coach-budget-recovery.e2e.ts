// REASONS-coach-durable-store §7 store proofs, part 2: restart, policy rotation, revocation, clock and midnight
// fences, expiry, provider failure and completion-write loss, and what a receipt stores. Every case asserts the
// number of provider calls and that the reserved liability stays spent: no refund, no redispatch.
import { drizzle } from "drizzle-orm/mysql2";
import type { Pool } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createReasonsCoachBudgetStore } from "../server/reasonsCoachBudgetStore";
import { funding, input, isolatedDatabase, key, ledger, micros, options, provision, type Clock } from "./reasons-coach-budget.fixture";

const roomy = { lifetimeCeilingMicros: micros(1000), dailyCeilingMicros: micros(1000) };
const at = (iso: string) => () => ({ now: new Date(iso), trusted: true } satisfies Clock);
function counted() {
  const calls = { count: 0 };
  const operation = async () => { calls.count += 1; return { state: "succeeded" as const, value: "question" }; };
  return { calls, operation };
}
async function admitted(store: ReturnType<typeof createReasonsCoachBudgetStore>, accountId: number, n: number) {
  const result = await store.admit({ accountId, key: key(n), input });
  if (result.state !== "admitted") throw new Error(`expected admission, got ${result.state}`);
  return result;
}
async function waiting(pool: Pool): Promise<number> {
  const [rows] = await pool.query(`SELECT COUNT(DISTINCT w.REQUESTING_THREAD_ID) AS total FROM performance_schema.data_lock_waits w
    JOIN performance_schema.data_locks requested ON requested.ENGINE=w.ENGINE AND requested.ENGINE_LOCK_ID=w.REQUESTING_ENGINE_LOCK_ID
    WHERE requested.OBJECT_SCHEMA=DATABASE()`) as unknown as [Array<{ total: number | string }>];
  return Number(rows[0]?.total ?? 0);
}
const fresh = (connect: () => Pool, settings: Parameters<typeof options>[1] = {}) => createReasonsCoachBudgetStore(options(drizzle(connect()), settings));

test("a restarted process can neither use nor re-mint an earlier capability, and the reservation stays spent", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    const before = await admitted(await provision(database, {}, roomy), 1, 1);
    const after = fresh(connect);
    const { calls, operation } = counted();
    expect(await after.dispatch({ capability: before.capability, accountId: 1, input }, operation)).toEqual({ state: "unavailable" });
    expect(await after.admit({ accountId: 1, key: key(1), input })).toEqual({ state: "replay" });
    expect(calls.count).toBe(0);
    const rows = await ledger(pool);
    expect(rows.receipts).toEqual([{ principal: "person:1", accountId: 1, state: "reserved", dispatched: 0, liability: micros(1) }]);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("rotation keeps counts and spent money, only tightens the day ceiling, and stops an old-revision capability", async () => {
  await isolatedDatabase(async (pool, database) => {
    const rev1 = await provision(database, {}, { lifetimeCeilingMicros: micros(10), dailyCeilingMicros: micros(5) });
    const old = await admitted(rev1, 1, 1);
    const rev2 = await provision(database, { policyRevision: 2 }, { policyRevision: 2, lifetimeCeilingMicros: micros(10), consumedMicros: micros(1), dailyCeilingMicros: micros(2) });
    const { calls, operation } = counted();
    expect(await rev1.dispatch({ capability: old.capability, accountId: 1, input }, operation)).toEqual({ state: "unavailable" });
    expect(calls.count).toBe(0);
    expect(await rev2.admit({ accountId: 1, key: key(1), input })).toEqual({ state: "replay" });
    expect((await rev2.admit({ accountId: 1, key: key(2), input })).state).toBe("admitted");
    expect((await rev2.admit({ accountId: 2, key: key(3), input })).state).toBe("exhausted");
    expect(await rev1.admit({ accountId: 2, key: key(4), input })).toEqual({ state: "unavailable", reason: "policy" });
    // A later revision cannot raise today's ceiling back up.
    const rev3 = await provision(database, { policyRevision: 3 }, { policyRevision: 3, lifetimeCeilingMicros: micros(10), consumedMicros: micros(2), dailyCeilingMicros: micros(5) });
    expect((await rev3.admit({ accountId: 2, key: key(5), input })).state).toBe("exhausted");
    const rows = await ledger(pool);
    expect(rows.days).toEqual([{ day: "2026-12-08", requests: 2, consumed: micros(2), ceiling: micros(2) }]);
    expect(rows.users.map(row => [row.principal, row.requests])).toEqual([["person:1", 2], ["person:2", 0]]);
    expect(rows.receipts.map(row => [row.state, row.dispatched])).toEqual([["reserved", 0], ["reserved", 0]]);
    expect(rows.poolConsumed).toBe(micros(2));
  });
});

test("a rotation cannot mint money: changed consumed, lifetime or an equal revision is refused", async () => {
  await isolatedDatabase(async (pool, database) => {
    const store = await provision(database, {}, roomy);
    await admitted(store, 1, 1);
    for (const change of [{ policyRevision: 2, consumedMicros: "0" }, { policyRevision: 2, consumedMicros: micros(1), lifetimeCeilingMicros: micros(2000) }, { policyRevision: 1, consumedMicros: micros(1) }]) {
      expect(await store.provision({ funding: funding({ ...roomy, ...change }), enabled: true, dryRun: false })).toEqual({ state: "unavailable", reason: "policy" });
    }
    expect((await ledger(pool)).poolConsumed).toBe(micros(1));
  });
});

test("revocation stops new admissions and an unspent capability, and keeps its liability spent", async () => {
  await isolatedDatabase(async (pool, database) => {
    const store = await provision(database, {}, roomy);
    const minted = await admitted(store, 1, 1);
    expect(await store.revoke({ poolId: funding().poolId, dryRun: false })).toEqual({ state: "applied" });
    const { calls, operation } = counted();
    expect(await store.dispatch({ capability: minted.capability, accountId: 1, input }, operation)).toEqual({ state: "unavailable" });
    expect(await store.admit({ accountId: 2, key: key(2), input })).toEqual({ state: "unavailable", reason: "disabled" });
    expect(calls.count).toBe(0);
    const rows = await ledger(pool);
    expect(rows.receipts.map(row => [row.state, row.dispatched])).toEqual([["reserved", 0]]);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("a clock behind the high-water mark or untrusted is refused, so a stale process stays out of the new day", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    await provision(database, { clock: at("2026-12-08T23:59:59.000Z") }, roomy);
    const late = fresh(connect, { clock: at("2026-12-09T00:00:00.500Z") });
    expect((await late.admit({ accountId: 1, key: key(1), input })).state).toBe("admitted");
    expect(await fresh(connect, { clock: at("2026-12-08T23:59:59.900Z") }).admit({ accountId: 2, key: key(2), input })).toEqual({ state: "unavailable", reason: "clock" });
    expect(await fresh(connect, { clock: () => ({ now: new Date("2026-12-09T00:00:01.000Z"), trusted: false }) }).admit({ accountId: 2, key: key(3), input })).toEqual({ state: "unavailable", reason: "clock" });
    const rows = await ledger(pool);
    expect(rows.days.map(day => [day.day, day.requests])).toEqual([["2026-12-08", 0], ["2026-12-09", 1]]);
    expect(rows.receipts).toHaveLength(1);
  });
});

test("midnight fence: a stale process that started before the new day's first admission committed is refused", async () => {
  await isolatedDatabase(async (pool, database, connect) => {
    await provision(database, { clock: at("2026-12-08T23:59:59.000Z") }, roomy);
    const blocker = await connect().getConnection();
    try {
      // Hold the pool row so the new day's admission stops after its control lock, then start the stale process.
      await blocker.query("START TRANSACTION");
      await blocker.query("SELECT id FROM reasonsCoachFundingPools FOR UPDATE");
      const late = fresh(connect, { clock: at("2026-12-09T00:00:00.500Z") }).admit({ accountId: 1, key: key(1), input });
      await expect.poll(() => waiting(pool), { timeout: 8_000, intervals: [20, 50, 100] }).toBe(1);
      const stale = fresh(connect, { clock: at("2026-12-08T23:59:59.900Z") }).admit({ accountId: 2, key: key(2), input });
      await expect.poll(() => waiting(pool), { timeout: 8_000, intervals: [20, 50, 100], message: "both processes must wait on a lock" }).toBe(2);
      await blocker.query("COMMIT");
      expect((await late).state).toBe("admitted");
      expect(await stale).toEqual({ state: "unavailable", reason: "clock" });
    } finally { blocker.release(); }
    const rows = await ledger(pool);
    expect(rows.days.map(day => [day.day, day.requests])).toEqual([["2026-12-08", 0], ["2026-12-09", 1]]);
    expect(rows.receipts.map(row => row.principal)).toEqual(["person:1"]);
    const [[control]] = await pool.query("SELECT DATE_FORMAT(highWaterAt, '%Y-%m-%dT%H:%i:%s.%f') AS mark FROM reasonsCoachControl") as unknown as [[{ mark: string }]];
    expect(control.mark).toBe("2026-12-09T00:00:00.500000");
  });
});

test("a capability past its deadline, or funding past its expiry, makes no call", async () => {
  await isolatedDatabase(async (pool, database) => {
    let now = new Date("2026-12-08T01:00:00.000Z");
    const store = await provision(database, { clock: () => ({ now, trusted: true }) }, { ...roomy, expiresAt: "2026-12-08T02:00:00.000Z" });
    const minted = await admitted(store, 1, 1);
    now = new Date("2026-12-08T01:00:11.000Z");
    const { calls, operation } = counted();
    expect(await store.dispatch({ capability: minted.capability, accountId: 1, input }, operation)).toEqual({ state: "unavailable" });
    now = new Date("2026-12-08T02:00:00.000Z");
    expect(await store.admit({ accountId: 2, key: key(2), input })).toEqual({ state: "unavailable", reason: "expired" });
    expect(calls.count).toBe(0);
    const rows = await ledger(pool);
    expect(rows.receipts.map(row => [row.state, row.dispatched])).toEqual([["reserved", 0]]);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("a provider call that throws is recorded unknown and is never redispatched", async () => {
  await isolatedDatabase(async (pool, database) => {
    const store = await provision(database, {}, roomy);
    const minted = await admitted(store, 1, 1);
    let calls = 0;
    expect(await store.dispatch({ capability: minted.capability, accountId: 1, input }, async () => { calls += 1; throw new Error("socket closed"); })).toEqual({ state: "unavailable" });
    expect(await store.admit({ accountId: 1, key: key(1), input })).toEqual({ state: "replay" });
    expect(calls).toBe(1);
    const rows = await ledger(pool);
    expect(rows.receipts.map(row => [row.state, row.dispatched])).toEqual([["unknown", 1]]);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("a lost completion write keeps the money spent, reports the failure and never calls again", async () => {
  await isolatedDatabase(async (pool, database) => {
    await provision(database, {}, roomy);
    const failures: string[] = [];
    const store = createReasonsCoachBudgetStore({ ...options(database), onFailure: stage => { failures.push(stage); } });
    const minted = await admitted(store, 2, 1);
    let calls = 0;
    // The person's identity changes while the call is in flight, so the completion write is refused.
    const result = await store.dispatch({ capability: minted.capability, accountId: 2, input }, async () => {
      calls += 1;
      await pool.query("UPDATE users SET canonicalPersonId = 3 WHERE id = 2");
      return { state: "succeeded" as const, value: "question" };
    });
    expect(result).toEqual({ state: "completed", outcome: "succeeded", value: "question" });
    expect(failures).toEqual(["completion"]);
    expect(await store.admit({ accountId: 2, key: key(1), input })).toEqual({ state: "unavailable", reason: "identity_changed" });
    expect(calls).toBe(1);
    const rows = await ledger(pool);
    expect(rows.receipts.map(row => [row.principal, row.state, row.dispatched])).toEqual([["person:2", "reserved", 1]]);
    expect(rows.poolConsumed).toBe(micros(1));
  });
});

test("a receipt stores digests only: no reasons text or raw key", async () => {
  await isolatedDatabase(async (pool, database) => {
    await admitted(await provision(database, {}, roomy), 1, 0xabcdef);
    const [rows] = await pool.query("SELECT * FROM reasonsCoachReceipts") as unknown as [Array<Record<string, unknown>>];
    expect(rows).toHaveLength(1);
    const stored = JSON.stringify(rows, (_name, value: unknown) => typeof value === "bigint" ? value.toString() : value);
    for (const reason of input.reasons) expect(stored).not.toContain(reason);
    expect(stored).not.toContain(key(0xabcdef));
    expect(String(rows[0]?.keyDigest)).toMatch(/^[a-f0-9]{64}$/);
    expect(String(rows[0]?.inputHmac)).toMatch(/^[a-f0-9]{64}$/);
  });
});
