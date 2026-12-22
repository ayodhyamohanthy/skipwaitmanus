import { describe, expect, it } from "vitest";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import { SCHEDULED_JOB_NAMES } from "../shared/scheduledJobs";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";

describe("board discovery scheduled job registration", () => {
  it("mounts discovery hourly immediately before jobs-index-sweep, which stays last", () => {
    expect(SCHEDULED_JOB_NAMES).toContain("board-discovery-sweep");
    const names = SCHEDULED_JOBS.map(job => job.name);
    expect(names).toEqual([...SCHEDULED_JOB_NAMES]);
    expect(names.at(-1)).toBe("jobs-index-sweep");
    expect(names.at(-2)).toBe("board-discovery-sweep");
    const job = SCHEDULED_JOBS.find(entry => entry.name === "board-discovery-sweep");
    expect(job).toMatchObject({ name: "board-discovery-sweep", windowMs: 60 * 60_000, leaseMs: 10 * 60_000 });
    expect(job?.description.length).toBeGreaterThan(0);
    expect(job?.description.length).toBeLessThanOrEqual(200);
  });

  it("is released and reaches its store, failing visibly without a database instead of skipping as flag_off", async () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
    const job = SCHEDULED_JOBS.find(entry => entry.name === "board-discovery-sweep");
    if (!job) throw new Error("board-discovery-sweep is registered");
    // Released with no database in a unit run: the job reaches its store and fails the window visibly, never a silent "flag_off".
    expect(process.env.DATABASE_URL).toBeUndefined();
    const output = await job.run({ nowMs: Date.parse("2026-12-12T12:00:00.000Z"), windowKey: "2026-12-12T12:00Z" });
    expect(output.skipped).not.toBe("flag_off");
    expect(output.failed).toBe(1);
  });
});

describe("outcome capture scheduled job registration (D-985)", () => {
  it("mounts the outcome-capture sweep hourly before the two search sweeps that stay last", () => {
    expect(SCHEDULED_JOB_NAMES).toContain("outcome-capture-sweep");
    const names = SCHEDULED_JOBS.map(job => job.name);
    expect(names).toEqual([...SCHEDULED_JOB_NAMES]);
    expect(names.at(-1)).toBe("jobs-index-sweep");
    expect(names.at(-2)).toBe("board-discovery-sweep");
    expect(names.indexOf("outcome-capture-sweep")).toBeLessThan(names.indexOf("board-discovery-sweep"));
    const job = SCHEDULED_JOBS.find(entry => entry.name === "outcome-capture-sweep");
    expect(job).toMatchObject({ name: "outcome-capture-sweep", windowMs: 60 * 60_000, leaseMs: 5 * 60_000 });
    expect(job?.description.length).toBeGreaterThan(0);
    expect(job?.description.length).toBeLessThanOrEqual(200);
  });

  it("reaches its store without a database instead of skipping as flag_off", async () => {
    const job = SCHEDULED_JOBS.find(entry => entry.name === "outcome-capture-sweep");
    if (!job) throw new Error("outcome-capture-sweep is registered");
    // No database in a unit run: the sweep reaches its store and reports the missing database visibly, never a silent "flag_off".
    expect(process.env.DATABASE_URL).toBeUndefined();
    const output = await job.run({ nowMs: Date.parse("2026-12-21T12:00:00.000Z"), windowKey: "2026-12-21T12:00Z" });
    expect(output.skipped).not.toBe("flag_off");
    expect(output.skipped).toBe("database unavailable");
  });
});
