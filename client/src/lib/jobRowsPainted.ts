// EXPLORE-rows-gate (31 Dec 2026): the shell's widget reads (credits, the alerts badge, Skippy access,
// best bets) do not gate a page's own rows, but on /explore they still compete with the results chunk
// that does. First paint is too early a gate for that: the chunk can land seconds later, so a read that
// starts at first paint is already in flight when the rows arrive. Those four therefore wait for a job
// list to actually paint, and the ceiling that keeps them reachable is measured from when the search
// request settled - not from first paint, which would open the gate ahead of a list that is about to
// arrive. Anything that changes how the page renders (the account language, the time zone and date
// format) stays on the first-paint gate: a late read there would paint the page wrong and then correct
// it, which is worse than a widget that arrives a moment late.
import { useEffect, useRef, useState } from "react";
import { useAfterFirstPaint } from "./useAfterFirstPaint";

/** How long after the search settles (or, with no search, after the first paint) the gate opens on its own. */
export const ROWS_GATE_CEILING_MS = 1200;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

let lastRowsMarkAt = -Infinity;
let lastSearchSettledAt = -Infinity;
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of [...listeners]) listener();
}

/** Called once a job list (or a resolved posting card) has painted its rows. */
export function markJobRowsPainted(): void {
  lastRowsMarkAt = now();
  announce();
}

/** Called once the page's search has an answer, an error, or a refusal: the rows are on their way or never come. */
export function markSearchSettled(): void {
  lastSearchSettledAt = now();
  announce();
}

/** True when rows painted after `since`, so a mark from an earlier screen never opens a later gate. */
export function jobRowsPaintedSince(since: number): boolean {
  return lastRowsMarkAt > since;
}

/** The time the search settled, when it settled after `since`; null when it has not settled this screen. */
export function searchSettledSince(since: number): number | null {
  return lastSearchSettledAt > since ? lastSearchSettledAt : null;
}

export function subscribeJobRowsPainted(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam: forget every mark and listener. */
export function resetJobRowsPaintedForTests(): void {
  lastRowsMarkAt = -Infinity;
  lastSearchSettledAt = -Infinity;
  listeners.clear();
}

function useGateVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeJobRowsPainted(() => setVersion(current => current + 1)), []);
  return version;
}

/**
 * True once a job list has painted since this hook mounted, or `ceilingMs` after the search settled
 * when no list arrives (an empty answer, a company page, a failed search). On a route with no search
 * the ceiling runs from the first paint instead, so every reader still loads. The mark is never
 * inherited from an earlier screen: a gate opened for one search does not silently open the next one.
 */
export function useJobRowsPainted(ceilingMs: number = ROWS_GATE_CEILING_MS): boolean {
  const [ready, setReady] = useState(false);
  const painted = useAfterFirstPaint();
  const mountedAt = useRef<number>(now());
  const version = useGateVersion();
  useEffect(() => {
    if (ready) return;
    const since = mountedAt.current;
    if (jobRowsPaintedSince(since)) { setReady(true); return; }
    const settledAt = searchSettledSince(since);
    const anchor = settledAt ?? (painted ? now() : null);
    if (anchor === null) return;
    const timer = setTimeout(() => setReady(true), Math.max(0, anchor + ceilingMs - now()));
    return () => clearTimeout(timer);
  }, [ready, painted, version, ceilingMs]);
  return ready;
}
