import { describe, expect, it, vi } from "vitest";
import { createDirectoryListCache, DIRECTORY_LIST_MAX_AGE_MS } from "./companyDirectoryListCache";

/** A clock a test moves by hand, so an age bound is asserted rather than waited out. */
function clock(startMs = 1_000_000) {
  let nowMs = startMs;
  return { now: () => nowMs, advance: (ms: number) => { nowMs += ms; } };
}

describe("directory list cache", () => {
  it("serves one load to every caller waiting on it", async () => {
    const c = clock();
    const load = vi.fn(async () => "directory");
    const cache = createDirectoryListCache({ load, maxAgeMs: 60_000, now: c.now, log: () => undefined });
    // A cold cache under concurrency must not start a load per request: that stampede is what the cache exists to stop.
    const results = await Promise.all(Array.from({ length: 30 }, () => cache.get()));
    expect(results).toEqual(Array(30).fill("directory"));
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.state().loads).toBe(1);
  });

  it("answers from the copy in memory until the bound passes, then loads again", async () => {
    const c = clock();
    const load = vi.fn(async () => `load-${load.mock.calls.length}`);
    const cache = createDirectoryListCache({ load, maxAgeMs: 60_000, now: c.now, log: () => undefined });
    expect(await cache.get()).toBe("load-1");
    c.advance(59_999);
    expect(await cache.get()).toBe("load-1");
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.state().hits).toBe(1);
    // Exactly at the bound is no longer "younger than the bound".
    c.advance(1);
    expect(await cache.get()).toBe("load-2");
    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.state().loads).toBe(2);
  });

  it("refuses to serve a copy older than the bound when the refresh fails", async () => {
    const c = clock();
    const lines: string[] = [];
    const load = vi.fn(async () => "first").mockImplementationOnce(async () => "first");
    const cache = createDirectoryListCache({ load, maxAgeMs: 60_000, now: c.now, log: line => lines.push(line) });
    expect(await cache.get()).toBe("first");
    c.advance(60_001);
    load.mockRejectedValueOnce(new Error("database is down"));
    // A stale company list is worse than a slow one, so the failure reaches the caller and the old copy is not served.
    await expect(cache.get()).rejects.toThrow("database is down");
    expect(lines.some(line => line.includes("refresh_failed") && line.includes("stale_age_ms=60001"))).toBe(true);
    expect(cache.state().lastErrorMs).toBe(c.now());
    // The failed copy is still the only one there is, and it is still too old: the next call tries again rather than serving it.
    load.mockResolvedValueOnce("second");
    expect(await cache.get()).toBe("second");
  });

  it("reports a first load that fails without inventing an age", async () => {
    const c = clock();
    const lines: string[] = [];
    const cache = createDirectoryListCache({ load: async () => { throw new Error("cold failure"); }, maxAgeMs: 60_000, now: c.now, log: line => lines.push(line) });
    await expect(cache.get()).rejects.toThrow("cold failure");
    expect(lines.some(line => line.includes("refresh_failed stale_age_ms=none"))).toBe(true);
    expect(cache.state().loadedAtMs).toBeNull();
  });

  it("drops the copy on invalidate so a local write does not wait out the bound", async () => {
    const c = clock();
    const load = vi.fn(async () => `load-${load.mock.calls.length}`);
    const cache = createDirectoryListCache({ load, maxAgeMs: 60_000, now: c.now, log: () => undefined });
    expect(await cache.get()).toBe("load-1");
    cache.invalidate();
    expect(await cache.get()).toBe("load-2");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("falls back to the default bound when the configured value is unreadable", async () => {
    // A NaN bound would mean "always stale" and switch the cache off without saying so.
    vi.resetModules();
    vi.stubEnv("DIRECTORY_LIST_MAX_AGE_MS", "not-a-number");
    const reloaded = await import("./companyDirectoryListCache");
    expect(reloaded.DIRECTORY_LIST_MAX_AGE_MS).toBe(60_000);
    vi.unstubAllEnvs();
    vi.resetModules();
    expect(DIRECTORY_LIST_MAX_AGE_MS).toBeGreaterThan(0);
  });
});

describe("the bound a process should use", () => {
  it("is zero outside production, so a fixture write is visible on the next read", async () => {
    vi.resetModules();
    const { directoryListMaxAgeMs } = await import("./companyDirectoryListCache");
    expect(directoryListMaxAgeMs({ NODE_ENV: "test" })).toBe(0);
    expect(directoryListMaxAgeMs({ NODE_ENV: "development" })).toBe(0);
    expect(directoryListMaxAgeMs({})).toBe(0);
    expect(directoryListMaxAgeMs({ NODE_ENV: "production" })).toBe(60_000);
    expect(directoryListMaxAgeMs({ NODE_ENV: "production", DIRECTORY_LIST_MAX_AGE_MS: "5000" })).toBe(5_000);
    // An unreadable value in production falls back to the default rather than to zero, which would switch the cache off.
    expect(directoryListMaxAgeMs({ NODE_ENV: "production", DIRECTORY_LIST_MAX_AGE_MS: "nope" })).toBe(60_000);
  });
});
