import { describe, expect, it } from "vitest";
import { decideBehind, minutesBetween, targetContainsLive } from "./liveBehindMain.mjs";

const live = "a".repeat(40);
const target = "b".repeat(40);
const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const now = () => new Date().toISOString();

describe("live behind main", () => {
  it("reads the compare direction the right way round", () => {
    // compare/<live>.../<target> status "ahead" means the target contains the live commit. Getting this
    // backwards on 22 Dec 2026 produced a false rollback report, so it is pinned here.
    expect(targetContainsLive("ahead")).toBe(true);
    expect(targetContainsLive("identical")).toBe(true);
    expect(targetContainsLive("behind")).toBe(false);
    expect(targetContainsLive("diverged")).toBe(false);
  });

  it("alerts only when live is an ancestor of the green target and the threshold has passed", () => {
    const decision = decideBehind({ live, target, compareStatus: "ahead", greenSince: minutesAgo(25), now: now() });
    expect(decision.behind).toBe(true);
    expect(decision.minutes).toBeGreaterThanOrEqual(25);
  });

  it("stays quiet under the threshold", () => {
    expect(decideBehind({ live, target, compareStatus: "ahead", greenSince: minutesAgo(5), now: now() }).behind).toBe(false);
  });

  it("stays quiet when live is the green target, or is not an ancestor of it", () => {
    expect(decideBehind({ live: target, target, compareStatus: "identical", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "behind", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "diverged", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
  });

  it("never alerts on a value it could not read", () => {
    expect(decideBehind({ live: null, target, compareStatus: "ahead", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target: null, compareStatus: "ahead", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "ahead", greenSince: null, now: now() }).behind).toBe(false);
  });

  it("floors minutes and refuses unreadable timestamps", () => {
    expect(minutesBetween("2026-12-22T10:00:00Z", "2026-12-22T10:21:30Z")).toBe(21);
    expect(minutesBetween("not a date", "2026-12-22T10:21:30Z")).toBeNull();
  });
});
