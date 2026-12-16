// REACH-backend (D-429): exact retention cutoffs, a bounded round-robin backlog, and cleanup that runs while off.
import { describe, expect, it } from "vitest";
import { REACH_TELEMETRY_ENABLED } from "../shared/reach";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import { createReachRetention, REACH_RETENTION_TABLES, reachRetentionCutoffs, type ReachRetentionStore, type ReachRetentionTable } from "./reachRetention";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";

const NOW = Date.parse("2026-12-03T10:15:30.250Z");

function backlog(rows: Partial<Record<ReachRetentionTable, number>>) {
  const left = { reachResolutionReceipts: 0, reachDailySearchers: 0, reachCompanyDays: 0, reachCollectionDays: 0, ...rows };
  const calls: Array<{ table: ReachRetentionTable; cutoff: string; limit: number }> = [];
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
  it("purges receipts an hour after their horizon, searchers past eight UTC days and counts past 90", () => {
    expect(reachRetentionCutoffs(NOW)).toEqual({
      reachResolutionReceipts: "2026-12-03 09:15:30.250",
      reachDailySearchers: "2026-11-25",
      reachCompanyDays: "2026-09-04",
      reachCollectionDays: "2026-09-04",
    });
  });
  it("moves day cutoffs only at UTC midnight", () => {
    expect(reachRetentionCutoffs(Date.parse("2026-12-03T23:59:59.999Z")).reachDailySearchers).toBe("2026-11-25");
    expect(reachRetentionCutoffs(Date.parse("2026-12-04T00:00:00.000Z")).reachDailySearchers).toBe("2026-11-26");
  });
  it("refuses an invalid clock", () => {
    expect(() => reachRetentionCutoffs(Number.NaN)).toThrow(RangeError);
  });
});

describe("reach retention job", () => {
  it("does nothing more than one empty batch per table when there is no backlog", async () => {
    const { store, calls } = backlog({});
    expect(await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" })).toEqual({ processed: 0, failed: 0 });
    expect(calls.map(call => call.table)).toEqual([...REACH_RETENTION_TABLES]);
    expect(calls.every(call => call.limit === 500)).toBe(true);
  });

  it("shares 20 batches of 500 round-robin so one backlog never starves another", async () => {
    const { store, calls, left } = backlog({ reachResolutionReceipts: 50_000, reachDailySearchers: 1_200, reachCompanyDays: 10, reachCollectionDays: 0 });
    const result = await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls).toHaveLength(20);
    expect(calls.slice(0, 4).map(call => call.table)).toEqual([...REACH_RETENTION_TABLES]);
    expect(left).toEqual({ reachResolutionReceipts: 50_000 - 15 * 500, reachDailySearchers: 0, reachCompanyDays: 0, reachCollectionDays: 0 });
    expect(result).toEqual({ processed: 15 * 500 + 1_200 + 10, failed: 0 });
  });

  it("stops a table after a short batch and finishes a moderate backlog in one run", async () => {
    const { store, calls, left } = backlog({ reachDailySearchers: 1_000 });
    await createReachRetention(async () => store)({ nowMs: NOW, windowKey: "2026-12-03T10:00Z" });
    expect(calls.map(call => call.table)).toEqual([...REACH_RETENTION_TABLES, "reachDailySearchers", "reachDailySearchers"]);
    expect(left.reachDailySearchers).toBe(0);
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
