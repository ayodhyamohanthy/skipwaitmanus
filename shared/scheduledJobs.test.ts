import { describe, expect, it } from "vitest";
import { JOB_NAME_MAX, SCHEDULED_JOB_NAMES, jobWindowKey, scheduledJobNameSchema } from "./scheduledJobs";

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
