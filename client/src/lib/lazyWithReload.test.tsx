// @vitest-environment jsdom
import React, { Component, Suspense, type ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyWithReloadUsing, reloadOnceForStaleChunk, STALE_CHUNK_RELOAD_WINDOW_MS, type StaleChunkReloadDeps } from "./lazyWithReload";

afterEach(cleanup);

function fakeDeps(start = 1_000_000) {
  const store = new Map<string, string>();
  let clock = start;
  const reload = vi.fn();
  const deps: StaleChunkReloadDeps = {
    now: () => clock,
    storage: () => ({ getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } }),
    reload,
  };
  return { deps, reload, advance: (ms: number) => { clock += ms; } };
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
  it("reloads once, then not again inside the window, then again after it", () => {
    const { deps, reload, advance } = fakeDeps();
    expect(reloadOnceForStaleChunk(deps)).toBe(true);
    advance(STALE_CHUNK_RELOAD_WINDOW_MS - 1);
    expect(reloadOnceForStaleChunk(deps)).toBe(false);
    advance(1);
    expect(reloadOnceForStaleChunk(deps)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("never reloads without storage, or when storage throws, so it cannot loop", () => {
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => null, reload })).toBe(false);
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => { throw new Error("SecurityError"); }, reload })).toBe(false);
    expect(reloadOnceForStaleChunk({ now: () => 1, storage: () => ({ getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); } }), reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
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
