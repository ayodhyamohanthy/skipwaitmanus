import { describe, expect, it } from "vitest";
import { JOB_NAME_MAX, SCHEDULED_JOB_NAMES, jobTickResultSchema, jobWindowKey, scheduledJobNameSchema } from "./scheduledJobs";

describe("scheduled jobs contract additions for board discovery", () => {
  it("registers board-discovery-sweep once, within the column width, and parses strictly", () => {
    expect(SCHEDULED_JOB_NAMES).toContain("board-discovery-sweep");
    expect(SCHEDULED_JOB_NAMES.filter(name => name === "board-discovery-sweep")).toHaveLength(1);
    expect(SCHEDULED_JOB_NAMES.every(name => name.length <= JOB_NAME_MAX)).toBe(true);
    expect(scheduledJobNameSchema.parse("board-discovery-sweep")).toBe("board-discovery-sweep");
    expect(scheduledJobNameSchema.safeParse("board-discovery").success).toBe(false);
  });

  it("keeps discovery and jobs-index windows on the same UTC-hour boundary", () => {
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    expect(jobWindowKey(now, 60 * 60_000)).toBe("2026-12-12T12:00Z");
    expect(jobWindowKey(now + 3_599_999, 60 * 60_000)).toBe("2026-12-12T12:00Z");
    expect(jobWindowKey(now + 3_600_000, 60 * 60_000)).toBe("2026-12-12T13:00Z");
  });
});

// OPS-run-record-honest (D-707): a run's notes travel on the tick result instead of being dropped.
describe("job tick result notes", () => {
  const result = { job: "job-catalog-sync", windowKey: "2026-12-31T10:00Z", outcome: "ran", attempt: 1, processed: 2, failed: 0 };

  it("accepts bounded notes and keeps the result strict", () => {
    expect(jobTickResultSchema.parse({ ...result, notes: ["publish: 2 read, 2 published, 0 unchanged (304), 0 superseded, 0 failed, 0 closed"] }).notes)
      .toEqual(["publish: 2 read, 2 published, 0 unchanged (304), 0 superseded, 0 failed, 0 closed"]);
    expect(jobTickResultSchema.parse(result).notes).toBeUndefined();
    expect(jobTickResultSchema.safeParse({ ...result, notes: [""] }).success).toBe(false);
    expect(jobTickResultSchema.safeParse({ ...result, notes: ["x".repeat(301)] }).success).toBe(false);
    expect(jobTickResultSchema.safeParse({ ...result, notes: Array.from({ length: 21 }, () => "x") }).success).toBe(false);
    expect(jobTickResultSchema.safeParse({ ...result, extra: true }).success).toBe(false);
  });
});
