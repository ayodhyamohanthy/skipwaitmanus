// SEO-company-warm: the cycle fills the store a page open would fill, staggered so the six-hour mark is not a burst.
import { afterEach, describe, expect, it, vi } from "vitest";
import { startCompanySeoWarmup } from "./companySeoWarm";

afterEach(() => { vi.useRealTimers(); });

describe("company SEO warm cycle", () => {
  it("warms one slug per gap, in a cycle, and reloads the list when it runs out", async () => {
    vi.useFakeTimers();
    const warmed: string[] = [];
    const slugs = vi.fn(async () => ["a", "b", "c"]);
    const stop = startCompanySeoWarmup({
      slugs, warm: async slug => { warmed.push(slug); }, gapMs: 1_000, random: () => 0,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(warmed).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(warmed).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(warmed).toEqual(["a", "b", "c"]);
    // A full pass reloads rather than stopping: that is the refresh the six-hour expiry needs.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(warmed).toEqual(["a", "b", "c", "a"]);
    expect(slugs).toHaveBeenCalledTimes(2);
    stop();
  });

  it("starts each process at a different point so instances do not warm the same page together", async () => {
    vi.useFakeTimers();
    const warmed: string[] = [];
    const stop = startCompanySeoWarmup({
      slugs: async () => ["a", "b", "c", "d"], warm: async slug => { warmed.push(slug); }, gapMs: 1_000, random: () => 0.5,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(warmed).toEqual(["c"]);
    stop();
  });

  it("keeps going when a warm fails, and stops when told to", async () => {
    vi.useFakeTimers();
    const warmed: string[] = [];
    const log = vi.fn();
    const stop = startCompanySeoWarmup({
      slugs: async () => ["a", "b"],
      warm: async slug => { if (slug === "a") throw new Error("source down"); warmed.push(slug); },
      gapMs: 1_000, random: () => 0, log,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith("[company-seo-warm] warm failed", expect.objectContaining({ slug: "a" }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(warmed).toEqual(["b"]);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(warmed).toEqual(["b"]);
  });
});
