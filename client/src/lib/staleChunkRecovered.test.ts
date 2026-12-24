import { beforeEach, describe, expect, it, vi } from "vitest";
import { isEmptyNamespaceRead, recoverFromStaleChunk, reloadOnceForStaleChunk, resetStaleChunkGuardForTest, staleChunkReloadStarted } from "./lazyWithReload";
import { tagRecoveredStaleChunk } from "./sentry";

const event = (value: string) => ({ exception: { values: [{ value }] } });

describe("stale chunk recovery", () => {
  beforeEach(() => { vi.resetModules(); resetStaleChunkGuardForTest(); });

  // D-1110: a browser that refuses sessionStorage used to get the error screen for a chunk one reload fixes,
  // because the guard could not prove a reload had not already happened. The in-memory flag proves it.
  it("still permits one reload when the browser refuses storage", () => {
    const reload = vi.fn();
    const refused = { now: () => 1_000, storage: () => null, reload };
    expect(reloadOnceForStaleChunk(refused)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    // A second failure inside the window is left to the error screen, so a reload cannot loop.
    expect(reloadOnceForStaleChunk({ now: () => 1_000 + 60_000 - 1, storage: () => null, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("still permits one reload when storage throws", () => {
    const reload = vi.fn();
    const throwing = { now: () => 60_000 + 10_000, storage: () => { throw new Error("denied"); }, reload };
    expect(reloadOnceForStaleChunk(throwing)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("tags a chunk failure as recovered once a reload has started, and leaves other errors alone", () => {
    // Set the state the way a real page does, rather than leaning on an earlier test: a reload started here.
    expect(reloadOnceForStaleChunk({ now: () => 60_000 * 5, storage: () => null, reload: vi.fn() })).toBe(true);
    expect(staleChunkReloadStarted()).toBe(true);
    const tagged = tagRecoveredStaleChunk(event("Failed to fetch dynamically imported module: https://skipwait.me/assets/DeviceAutoPrompt-CdaAsYCj.js"));
    expect(tagged.tags).toMatchObject({ stale_chunk: "recovered" });
    expect(tagged.level).toBe("warning");
    const other = tagRecoveredStaleChunk(event("Something else broke"));
    expect(other.tags ?? {}).not.toMatchObject({ stale_chunk: "recovered" });
  });
});

// SENTRY-chunk-anywhere (owner, 22 Dec 2026, QA on the 22 Dec build): a module that failed outside a lazy route
// left the page blank - #root empty, no reload, no error screen - because only Vite's preload event and the lazy
// routes had recovery. The window handlers now cover the rest.
describe("a stale page file that fails anywhere gets the same one reload", () => {
  beforeEach(() => resetStaleChunkGuardForTest());
  it("recovers from an import failure reported as a rejection or as a window error message", () => {
    const reload = vi.fn();
    const deps = { now: () => 60_000 * 20, storage: () => null, reload };
    expect(recoverFromStaleChunk(new Error("Failed to fetch dynamically imported module: https://skipwait.me/assets/DeviceAutoPrompt-CdaAsYCj.js"), deps)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    resetStaleChunkGuardForTest();
    const reload2 = vi.fn();
    const deps2 = { now: () => 60_000 * 30, storage: () => null, reload: reload2 };
    expect(recoverFromStaleChunk("error loading dynamically imported module", deps2)).toBe(true);
    expect(reload2).toHaveBeenCalledTimes(1);
  });

  // BUG-5301: while offline a failed chunk fetch is the network, not a stale deploy file; reloading landed on
  // the browser's offline error page and blanked the page.
  it("never reloads while the browser is offline", () => {
    const reload = vi.fn();
    const offline = { now: () => 60_000 * 50, storage: () => null, reload, online: () => false };
    expect(reloadOnceForStaleChunk(offline)).toBe(false);
    expect(recoverFromStaleChunk(new Error("Failed to fetch dynamically imported module: https://skipwait.me/assets/DeviceAutoPrompt-x.js"), offline)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("leaves an ordinary error to the error screen and to Sentry", () => {
    const reload = vi.fn();
    const deps = { now: () => 60_000 * 40, storage: () => null, reload };
    expect(recoverFromStaleChunk(new Error("Cannot read properties of undefined"), deps)).toBe(false);
    expect(recoverFromStaleChunk("Script error.", deps)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

// SENTRY-empty-namespace: a module that resolved with an empty namespace reads a property of undefined, which is
// a stale page file in a TypeError's clothes.
describe("a module that came back empty is a stale page file too", () => {
  it("recognises the empty-namespace read and nothing else", () => {
    expect(isEmptyNamespaceRead(new TypeError("Cannot read properties of undefined (reading 'DeviceAutoPrompt')"))).toBe(true);
    expect(isEmptyNamespaceRead(new TypeError("Cannot read properties of null (reading 'x')"))).toBe(false);
    expect(isEmptyNamespaceRead(new Error("Cannot read properties of undefined (reading 'x')"))).toBe(false);
  });
});
