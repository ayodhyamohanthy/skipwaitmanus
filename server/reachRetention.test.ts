// REACH-backend (D-429) + REACH-invite-backend (D-450 (5)): exact retention cutoffs, a bounded round-robin
// backlog, bounded invitation-arrival pruning and cleanup that runs while collection is off.
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { REACH_TELEMETRY_ENABLED } from "../shared/reach";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import {
  createDrizzleReachRetentionStore, createReachRetention, REACH_INVITE_RETENTION_TABLE, REACH_RETENTION_TABLES,
  reachRetentionCutoffs, type ReachPrunableTable, type ReachRetentionStore,
} from "./reachRetention";
import type { ReachDb } from "./reachStore";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";

const NOW = Date.parse("2026-12-03T10:15:30.250Z");

function backlog(rows: Partial<Record<ReachPrunableTable, number>>) {
  const left: Record<ReachPrunableTable, number> = { reachResolutionReceipts: 0, reachDailySearchers: 0, reachCompanyDays: 0, reachCollectionDays: 0, reachInviteArrivals: 0, ...rows };
  const calls: Array<{ table: ReachPrunableTable; cutoff: string; limit: number }> = [];
  const store: ReachRetentionStore = {
    async deleteBatch(table, cutoff, limit) {
      calls.push({ table, cutoff, limit });
      const deleted = Math.min(limit, left[table]);
      left[table] -= deleted;
      return deleted;
    },
  };
  return { store, calls, left };
}

describe("reach retention cutoffs", () => {
  it("purges receipts an hour after their horizon, searchers past eight UTC days, counts and invite arrivals past 90", () => {
    expect(reachRetentionCutoffs(NOW)).toEqual({
      reachResolutionReceipts: "2026-12-03 09:15:30.250",
      reachDailySearchers: "2026-11-25",
      reachCompanyDays: "2026-09-04",
      reachCollectionDays: "2026-09-04",
      reachInviteArrivals: "2026-09-04 00:00:00.000",
    });
  });
  it("moves day cutoffs only at UTC midnight", () => {
    expect(reachRetentionCutoffs(Date.parse("2026-12-03T23:59:59.999Z")).reachDailySearchers).toBe("2026-11-25");
    expect(reachRetentionCutoffs(Date.parse("2026-12-04T00:00:00.000Z")).reachDailySearchers).toBe("2026-11-26");
    expect(reachRetentionCutoffs(Date.parse("2026-12-04T00:00:00.000Z")).reachInviteArrivals).toBe("2026-09-05 00:00:00.000");
  });
  it("refuses an invalid clock", () => {
    expect(() => reachRetentionCutoffs(Number.NaN)).toThrow(RangeError);
  });
});

describe("reach retention job", () => {
  it("does nothing more than one empty batch per table when there is no backlog", async () => {
    const { store, calls } = backlog({});
    expect(await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" })).toEqual({ processed: 0, failed: 0 });
    expect(calls.map(call => call.table)).toEqual([...REACH_RETENTION_TABLES, REACH_INVITE_RETENTION_TABLE]);
    expect(calls.every(call => call.limit === 500)).toBe(true);
  });

  it("shares 20 batches of 500 round-robin so one backlog never starves another", async () => {
    const { store, calls, left } = backlog({ reachResolutionReceipts: 50_000, reachDailySearchers: 1_200, reachCompanyDays: 10, reachCollectionDays: 0 });
    const result = await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls.slice(0, 20)).toHaveLength(20);
    expect(calls.slice(0, 4).map(call => call.table)).toEqual([...REACH_RETENTION_TABLES]);
    expect(left).toEqual({ reachResolutionReceipts: 50_000 - 15 * 500, reachDailySearchers: 0, reachCompanyDays: 0, reachCollectionDays: 0, reachInviteArrivals: 0 });
    expect(result).toEqual({ processed: 15 * 500 + 1_200 + 10, failed: 0 });
    // Invitation arrivals get their own bounded pass after the four search-telemetry tables.
    expect(calls[20]).toEqual({ table: REACH_INVITE_RETENTION_TABLE, cutoff: "2026-09-04 00:00:00.000", limit: 500 });
  });

  it("stops a table after a short batch and finishes a moderate backlog in one run", async () => {
    const { store, calls, left } = backlog({ reachDailySearchers: 1_000 });
    await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls.map(call => call.table)).toEqual([...REACH_RETENTION_TABLES, "reachDailySearchers", "reachDailySearchers", REACH_INVITE_RETENTION_TABLE]);
    expect(left.reachDailySearchers).toBe(0);
  });

  it("prunes invitation arrivals past the 90-day UTC boundary in bounded batches, counting them in processed", async () => {
    const { store, calls, left } = backlog({ reachInviteArrivals: 60_000 });
    const result = await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls.filter(call => call.table === REACH_INVITE_RETENTION_TABLE)).toHaveLength(20);
    expect(left.reachInviteArrivals).toBe(50_000);
    expect(result).toEqual({ processed: 10_000, failed: 0 });
    expect(calls.find(call => call.table === REACH_INVITE_RETENTION_TABLE)).toMatchObject({ cutoff: "2026-09-04 00:00:00.000", limit: 500 });
  });

  it("stops its invitation pass on a short batch", async () => {
    const { store, calls, left } = backlog({ reachInviteArrivals: 1_200 });
    const result = await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls.filter(call => call.table === REACH_INVITE_RETENTION_TABLE)).toHaveLength(3);
    expect(left.reachInviteArrivals).toBe(0);
    expect(result).toEqual({ processed: 1_200, failed: 0 });
  });

  it("treats a missing invite table as nothing to prune while other driver errors still fail", async () => {
    const dialect = new MySqlDialect();
    const wrapped = new Error("wrapped", { cause: Object.assign(new Error("no table"), { errno: 1146, code: "ER_NO_SUCH_TABLE" }) });
    const seen: string[] = [];
    const db = {
      execute: async (query: SQL) => {
        const compiled = dialect.sqlToQuery(query);
        seen.push(compiled.sql);
        if (compiled.sql.includes("reachInviteArrivals")) throw wrapped;
        return [{ affectedRows: 2 }];
      },
    };
    const store = createDrizzleReachRetentionStore(db as unknown as ReachDb);
    expect(await store.deleteBatch(REACH_INVITE_RETENTION_TABLE, "2026-09-04 00:00:00.000", 500)).toBe(0);
    expect(await store.deleteBatch("reachCompanyDays", "2026-09-04", 500)).toBe(2);
    const other = { execute: async () => { throw Object.assign(new Error("connect lost"), { errno: 2013 }); } };
    await expect(createDrizzleReachRetentionStore(other as unknown as ReachDb).deleteBatch(REACH_INVITE_RETENTION_TABLE, "2026-09-04 00:00:00.000", 500)).rejects.toMatchObject({ errno: 2013 });
    expect(seen[0]).toContain("reachInviteArrivals");
  });

  it("runs while collection is off, and fails visibly without a database", async () => {
    expect(REACH_TELEMETRY_ENABLED).toBe(false);
    const { store, calls } = backlog({ reachCompanyDays: 3 });
    expect((await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" })).processed).toBe(3);
    expect(calls.length).toBeGreaterThan(0);
    await expect(createReachRetention(async () => { throw new JobRunStoreUnavailableError(); })({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" })).rejects.toBeInstanceOf(JobRunStoreUnavailableError);
  });

  it("is registered hourly with a short lease", () => {
    const job = SCHEDULED_JOBS.find(entry => entry.name === "reach-telemetry-retention");
    expect(job).toMatchObject({ windowMs: 60 * 60_000, leaseMs: 5 * 60_000 });
  });
});
