import { useEffect, useRef, useState } from "react";

/**
 * Loading-state timing per the pending-screens spec (§2.2 / §2.4):
 *  - hold the skeleton for at least `minVisibleMs` so a fast response does
 *    not flash a skeleton for a single frame;
 *  - after `slowAfterMs` surface an honest "taking longer than expected"
 *    line instead of leaving the user staring at a silent skeleton.
 *
 * Returns `{ showSkeleton, isSlow }`. Callers render the skeleton while
 * `showSkeleton` is true and append the slow line when `isSlow` is true.
 */
export function useSlowLoad(loading: boolean, { minVisibleMs = 300, slowAfterMs = 15_000 }: { minVisibleMs?: number; slowAfterMs?: number } = {}) {
  // PERF-phone-budget-2500-next: a page that mounts already loading already shows its skeleton; holding is
  // only the state that keeps that skeleton up after loading ends. Starting it at `loading` avoids one full
  // extra commit on every prefetched route, and with minVisibleMs 0 the hook never toggles holding at all.
  const [holding, setHolding] = useState(loading && minVisibleMs > 0);
  const [isSlow, setIsSlow] = useState(false);
  const startedAt = useRef<number | null>(loading ? Date.now() : null);
  const holdingRef = useRef(loading && minVisibleMs > 0);
  const setHoldingValue = (value: boolean) => {
    if (holdingRef.current === value) return;
    holdingRef.current = value;
    setHolding(value);
  };

  useEffect(() => {
    if (loading) {
      startedAt.current = Date.now();
      if (minVisibleMs > 0) setHoldingValue(true);
      setIsSlow(false);
      const slowTimer = window.setTimeout(() => setIsSlow(true), slowAfterMs);
      return () => window.clearTimeout(slowTimer);
    }
    setIsSlow(false);
    const elapsed = startedAt.current === null ? minVisibleMs : Date.now() - startedAt.current;
    const remaining = Math.max(0, minVisibleMs - elapsed);
    if (remaining === 0) { setHoldingValue(false); return; }
    setHoldingValue(true);
    const holdTimer = window.setTimeout(() => setHoldingValue(false), remaining);
    return () => window.clearTimeout(holdTimer);
  }, [loading, minVisibleMs, slowAfterMs]);

  return { showSkeleton: loading || holding, isSlow: loading && isSlow };
}
