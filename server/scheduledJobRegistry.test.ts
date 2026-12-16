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

  it("does nothing while the discovery switch is off, with no store or transport touched", async () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(false);
    const job = SCHEDULED_JOBS.find(entry => entry.name === "board-discovery-sweep");
    if (!job) throw new Error("board-discovery-sweep is registered");
    await expect(job.run({ nowMs: Date.parse("2026-12-12T12:00:00.000Z"), windowKey: "2026-12-12T12:00Z" }))
      .resolves.toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
  });
});
