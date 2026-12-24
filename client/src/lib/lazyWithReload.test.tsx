// @vitest-environment jsdom
import React, { Component, Suspense, type ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyWithReloadUsing, reloadOnceForStaleChunk, resetStaleChunkGuardForTest, type StaleChunkReloadDeps } from "./lazyWithReload";

afterEach(cleanup);
beforeEach(() => resetStaleChunkGuardForTest());

function fakeDeps(start = 1_000_000, options: { online?: boolean } = {}) {
  const store = new Map<string, string>();
  let clock = start;
  const reload = vi.fn();
  let isOnline = options.online ?? true;
  const listeners = new Set<() => void>();
  const deps: StaleChunkReloadDeps = {
    now: () => clock,
    storage: () => ({ getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } }),
    reload,
    online: () => isOnline,
    onOnline: callback => { listeners.add(callback); return () => { listeners.delete(callback); }; },
  };
  return {
    deps, reload,
    advance: (ms: number) => { clock += ms; },
    goOnline: () => { isOnline = true; for (const callback of Array.from(listeners)) callback(); },
  };
}

const staleChunk = () => new TypeError("Failed to fetch dynamically imported module: https://skipwait.me/assets/ReferrerHome-old.js");

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <p>error: {this.state.error.message}</p> : this.props.children; }
}

async function renderLazy(Page: React.ComponentType) {
  render(<Boundary><Suspense fallback={<p>loading</p>}><Page /></Suspense></Boundary>);
  // Let the rejected import settle and React re-render.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}

describe("reloadOnceForStaleChunk", () => {
  it("reloads once in the tab session and never again, however long the tab lives", () => {
    // CHUNK-reload-once: the old guard was a sixty-second window, so a file the deploy really did not serve
    // reloaded the page every minute forever. The session flag is the guard, so the second failure is final.
    const { deps, reload, advance } = fakeDeps();
    expect(reloadOnceForStaleChunk(deps)).toBe(true);
    expect(reloadOnceForStaleChunk(deps)).toBe(false);
    advance(24 * 60 * 60_000);
    expect(reloadOnceForStaleChunk(deps)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("still reloads once when storage is refused, and never a second time (D-1110)", () => {
    // A private-mode browser has no sessionStorage; refusing storage must not mean refusing the one reload that
    // fixes a stale tab, and the in-memory flag still stops a loop inside that page.
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => null, reload })).toBe(true);
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => null, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once when storage throws, and never a second time", () => {
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => { throw new Error("SecurityError"); }, reload })).toBe(true);
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => ({ getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); } }), reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("lazyWithReload", () => {
  it("reloads once for a stale page file and keeps showing loading, never the error screen", async () => {
    const { deps, reload } = fakeDeps();
    await renderLazy(lazyWithReloadUsing(deps)(() => Promise.reject(staleChunk())));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText("loading")).toBeTruthy();
    expect(screen.queryByText(/^error:/)).toBeNull();
  });

  it("shows the error screen when the reload already ran inside the window", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps, reload } = fakeDeps();
    expect(reloadOnceForStaleChunk(deps)).toBe(true);
    await renderLazy(lazyWithReloadUsing(deps)(() => Promise.reject(staleChunk())));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/dynamically imported module/)).toBeTruthy();
  });

  // BUG-5301: a chunk import that fails while the browser is offline is the network, not a stale deploy file.
  // Reloading then navigated to the browser's offline error page and blanked the page mid-journey.
  it("never reloads while offline, keeps the loading fallback and loads the component once back online", async () => {
    const { deps, reload, goOnline } = fakeDeps(1_000_000, { online: false });
    let attempts = 0;
    const Page = lazyWithReloadUsing(deps)(() => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(staleChunk()) : Promise.resolve({ default: () => <p>page</p> });
    });
    render(<Boundary><Suspense fallback={<p>loading</p>}><Page /></Suspense></Boundary>);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText("loading")).toBeTruthy();
    expect(screen.queryByText(/^error:/)).toBeNull();
    await act(async () => { goOnline(); await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(screen.getByText("page")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("still reloads once when the retry after reconnecting finds a stale page file", async () => {
    const { deps, reload, goOnline } = fakeDeps(1_000_000, { online: false });
    const Page = lazyWithReloadUsing(deps)(() => Promise.reject(staleChunk()));
    render(<Boundary><Suspense fallback={<p>loading</p>}><Page /></Suspense></Boundary>);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { goOnline(); await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText("loading")).toBeTruthy();
  });

  it("never reloads for an ordinary error, and renders a page that loads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps, reload } = fakeDeps();
    await renderLazy(lazyWithReloadUsing(deps)(() => Promise.reject(new Error("render bug"))));
    expect(screen.getByText("error: render bug")).toBeTruthy();
    cleanup();
    await renderLazy(lazyWithReloadUsing(deps)(() => Promise.resolve({ default: () => <p>page</p> })));
    expect(screen.getByText("page")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});
