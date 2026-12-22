import { beforeEach, describe, expect, it, vi } from "vitest";
import { reloadOnceForStaleChunk, staleChunkReloadStarted, STALE_CHUNK_RELOAD_WINDOW_MS } from "./lazyWithReload";
import { tagRecoveredStaleChunk } from "./sentry";

const event = (value: string) => ({ exception: { values: [{ value }] } });

describe("stale chunk recovery", () => {
  beforeEach(() => { vi.resetModules(); });

  // D-1110: a browser that refuses sessionStorage used to get the error screen for a chunk one reload fixes,
  // because the guard could not prove a reload had not already happened. The in-memory flag proves it.
  it("still permits one reload when the browser refuses storage", () => {
    const reload = vi.fn();
    const refused = { now: () => 1_000, storage: () => null, reload };
    expect(reloadOnceForStaleChunk(refused)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    // A second failure inside the window is left to the error screen, so a reload cannot loop.
    expect(reloadOnceForStaleChunk({ now: () => 1_000 + STALE_CHUNK_RELOAD_WINDOW_MS - 1, storage: () => null, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("still permits one reload when storage throws", () => {
    const reload = vi.fn();
    const throwing = { now: () => STALE_CHUNK_RELOAD_WINDOW_MS + 10_000, storage: () => { throw new Error("denied"); }, reload };
    expect(reloadOnceForStaleChunk(throwing)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("tags a chunk failure as recovered once a reload has started, and leaves other errors alone", () => {
    // Set the state the way a real page does, rather than leaning on an earlier test: a reload started here.
    expect(reloadOnceForStaleChunk({ now: () => STALE_CHUNK_RELOAD_WINDOW_MS * 5, storage: () => null, reload: vi.fn() })).toBe(true);
    expect(staleChunkReloadStarted()).toBe(true);
    const tagged = tagRecoveredStaleChunk(event("Failed to fetch dynamically imported module: https://skipwait.me/assets/DeviceAutoPrompt-CdaAsYCj.js"));
    expect(tagged.tags).toMatchObject({ stale_chunk: "recovered" });
    expect(tagged.level).toBe("warning");
    const other = tagRecoveredStaleChunk(event("Something else broke"));
    expect(other.tags ?? {}).not.toMatchObject({ stale_chunk: "recovered" });
  });
});
