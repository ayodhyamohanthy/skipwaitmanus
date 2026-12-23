import { describe, expect, it } from "vitest";
import { buildReferrerHome, monthStartUtc } from "./referrerHome";

const input = { verified: true, paused: false, capacity: 3, allocated: 1, usedThisMonth: 1, waiting: 4, expiringSoon: 1 };

describe("referrer home read model", () => {
  it("reports current capacity separately from monthly history", () => {
    expect(buildReferrerHome(input)).toEqual({
      capacity: { total: 3, allocated: 1, usedThisMonth: 1, left: 2 },
      routing: { state: "active" },
      waiting: 4,
      expiringSoon: 1,
    });
  });

  it("keeps capacity available after 28 monthly claims when no slots are allocated", () => {
    const home = buildReferrerHome({ ...input, allocated: 0, usedThisMonth: 28 });
    expect(home.capacity).toEqual({ total: 3, allocated: 0, usedThisMonth: 28, left: 3 });
    expect(home.routing.state).toBe("active");
  });

  it("is at capacity with three allocated slots even without monthly claims", () => {
    const home = buildReferrerHome({ ...input, allocated: 3, usedThisMonth: 0 });
    expect(home.capacity).toEqual({ total: 3, allocated: 3, usedThisMonth: 0, left: 0 });
    expect(home.routing.state).toBe("at_capacity");
  });

  it("never reports negative capacity when allocations exceed the limit", () => {
    const home = buildReferrerHome({ ...input, allocated: 5, usedThisMonth: 0 });
    expect(home.capacity).toEqual({ total: 3, allocated: 5, usedThisMonth: 0, left: 0 });
    expect(home.routing.state).toBe("at_capacity");
  });

  it("frees one place after a slot is released without changing monthly history", () => {
    const before = buildReferrerHome({ ...input, allocated: 3, usedThisMonth: 28 });
    const after = buildReferrerHome({ ...input, allocated: 2, usedThisMonth: 28 });
    expect(before.capacity.left).toBe(0);
    expect(before.routing.state).toBe("at_capacity");
    expect(after.capacity).toEqual({ total: 3, allocated: 2, usedThisMonth: 28, left: 1 });
    expect(after.routing.state).toBe("active");
  });

  it.each([
    { verified: true, paused: true, allocated: 3, state: "paused" },
    { verified: true, paused: true, allocated: 0, state: "paused" },
    { verified: false, paused: false, allocated: 3, state: "unverified" },
    { verified: false, paused: true, allocated: 0, state: "unverified" },
    { verified: false, paused: true, allocated: 3, state: "unverified" },
  ])("keeps $state precedence for verified=$verified, paused=$paused, allocated=$allocated", ({ state, ...overrides }) => {
    expect(buildReferrerHome({ ...input, ...overrides }).routing.state).toBe(state);
  });

  it.each([
    [Number.NaN, 3],
    [Number.POSITIVE_INFINITY, 3],
    [Number.NEGATIVE_INFINITY, 3],
    [-2, 1],
  ])("normalizes invalid counts (%s)", (value, total) => {
    const home = buildReferrerHome({ ...input, capacity: value, allocated: value, usedThisMonth: value, waiting: value, expiringSoon: value });
    expect(home).toEqual({
      capacity: { total, allocated: 0, usedThisMonth: 0, left: total },
      routing: { state: "active" },
      waiting: 0,
      expiringSoon: 0,
    });
  });

  it("normalizes fractional counts to whole requests", () => {
    expect(buildReferrerHome({ ...input, capacity: 3.9, allocated: 1.9, usedThisMonth: 28.9, waiting: 4.9, expiringSoon: 1.9 })).toEqual({
      capacity: { total: 3, allocated: 1, usedThisMonth: 28, left: 2 },
      routing: { state: "active" },
      waiting: 4,
      expiringSoon: 1,
    });
  });

  it("preserves the default capacity for zero", () => {
    expect(buildReferrerHome({ ...input, capacity: 0, allocated: 0 }).capacity.total).toBe(3);
  });

  it("bounds finite counts to safe integers", () => {
    const large = Number.MAX_VALUE;
    expect(buildReferrerHome({ ...input, capacity: large, allocated: large, usedThisMonth: large, waiting: large, expiringSoon: large })).toEqual({
      capacity: { total: Number.MAX_SAFE_INTEGER, allocated: Number.MAX_SAFE_INTEGER, usedThisMonth: Number.MAX_SAFE_INTEGER, left: 0 },
      routing: { state: "at_capacity" },
      waiting: Number.MAX_SAFE_INTEGER,
      expiringSoon: Number.MAX_SAFE_INTEGER,
    });
  });

  it("month starts at UTC midnight on the 1st", () => {
    expect(monthStartUtc(new Date("2026-10-31T23:59:59Z")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });
});
