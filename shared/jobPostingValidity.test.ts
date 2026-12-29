// SEO-job-posting-required-fields (owner, 24 Dec 2026): validThrough states when skipwait.me stops
// showing a posting, never when the employer's job closes. These pin the three cases that matter: a
// date we own, never earlier than datePosted, and no date at all when we cannot honestly give one.
import { describe, expect, it } from "vitest";
import { ABSENCE_RETIRE_AFTER_MS, QUIET_SWEEP_MS, jobPostingValidThrough } from "./jobPostingValidity";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-12-25T09:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

describe("jobPostingValidThrough", () => {
  it("is the retire window, nine hours, three quiet sweeps at the D-614 cadence", () => {
    expect(ABSENCE_RETIRE_AFTER_MS).toBe(3 * QUIET_SWEEP_MS);
    expect(ABSENCE_RETIRE_AFTER_MS).toBe(9 * HOUR);
  });

  it("adds our own window to the last time the sweep saw the posting", () => {
    expect(jobPostingValidThrough(iso(NOW - 2 * HOUR), "2026-12-20", NOW)).toBe(iso(NOW + 7 * HOUR));
  });

  it("moves forward as the sweep keeps seeing the posting", () => {
    const earlier = jobPostingValidThrough(iso(NOW - 2 * HOUR), null, NOW);
    const later = jobPostingValidThrough(iso(NOW - 1 * HOUR), null, NOW);
    expect(Date.parse(later as string)).toBeGreaterThan(Date.parse(earlier as string));
  });

  it("is never earlier than datePosted", () => {
    expect(jobPostingValidThrough(iso(NOW - 2 * HOUR), iso(NOW + 30 * HOUR), NOW)).toBe(iso(NOW + 30 * HOUR));
  });

  it("gives no date when the payload carries no lastSeenAt", () => {
    expect(jobPostingValidThrough(null, "2026-12-20", NOW)).toBeNull();
    expect(jobPostingValidThrough(undefined, null, NOW)).toBeNull();
    expect(jobPostingValidThrough("not a date", null, NOW)).toBeNull();
  });

  it("gives no date when the window has already passed rather than a date in the past", () => {
    // Last seen eleven hours ago: past our own nine-hour window, so the page must not claim the role is
    // open until a date that has already gone by.
    expect(jobPostingValidThrough(iso(NOW - 11 * HOUR), "2026-12-20", NOW)).toBeNull();
    // Exactly at the boundary counts as gone.
    expect(jobPostingValidThrough(iso(NOW - ABSENCE_RETIRE_AFTER_MS), null, NOW)).toBeNull();
    // One minute inside the window still gives a date.
    expect(jobPostingValidThrough(iso(NOW - ABSENCE_RETIRE_AFTER_MS + 60_000), null, NOW)).toBe(iso(NOW + 60_000));
  });
});
