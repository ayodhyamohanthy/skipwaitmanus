// @vitest-environment jsdom
// EXPLORE-rows-gate (31 Dec 2026): the shell's widget reads wait for a job list to paint rather than for the
// first paint, because on /explore the results chunk the rows wait for lands after the first paint. The
// ceiling that keeps those reads reachable is measured from when the search settled, so the gate never opens
// ahead of a list that is about to arrive. These pin the gate itself.
import { describe, expect, it, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  jobRowsPaintedSince, markJobRowsPainted, markSearchSettled, resetJobRowsPaintedForTests,
  searchSettledSince, useJobRowsPainted, ROWS_GATE_CEILING_MS,
} from "./jobRowsPainted";

describe("useJobRowsPainted", () => {
  beforeEach(() => { resetJobRowsPaintedForTests(); vi.useRealTimers(); });

  it("stays closed while no job list has painted and no search has settled", () => {
    const { result } = renderHook(() => useJobRowsPainted(60_000));
    expect(result.current).toBe(false);
  });

  it("opens when a job list paints after the hook mounted", () => {
    const { result } = renderHook(() => useJobRowsPainted(60_000));
    expect(result.current).toBe(false);
    act(() => { markJobRowsPainted(); });
    expect(result.current).toBe(true);
  });

  it("is not opened by a list that painted on an earlier screen", () => {
    markJobRowsPainted();
    const { result } = renderHook(() => useJobRowsPainted(60_000));
    expect(result.current).toBe(false);
    expect(jobRowsPaintedSince(0)).toBe(true);
  });

  it("is not opened by a search that settled on an earlier screen", () => {
    markSearchSettled();
    const { result } = renderHook(() => useJobRowsPainted(60_000));
    expect(result.current).toBe(false);
    expect(searchSettledSince(0)).not.toBeNull();
  });

  it("opens on its own after the ceiling once the search has settled, so an empty answer still loads the widgets", async () => {
    const { result } = renderHook(() => useJobRowsPainted(50));
    act(() => { markSearchSettled(); });
    await waitFor(() => expect(result.current).toBe(true), { timeout: 4_000 });
  });

  it("keeps a ceiling short enough to be a ceiling", () => {
    expect(ROWS_GATE_CEILING_MS).toBe(1200);
  });
});
