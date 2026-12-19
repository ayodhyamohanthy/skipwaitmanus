import { useEffect, useState } from "react";

/**
 * PERF-jobs-cold (19 Dec 2026): true once the page has painted and the browser is idle, or after
 * `fallbackMs` if it never idles. The first jobs row should not compete with the notification
 * badge, the credits summary and the banded-offer read for the same container: those are moved to
 * this signal, not removed, so a signed-in visitor still sees every one of them a moment later.
 */
export function useAfterFirstPaint(fallbackMs = 1200): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    let done = false;
    const fire = () => { if (!done) { done = true; setReady(true); } };
    const idleWindow = window as unknown as {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | undefined;
    if (typeof idleWindow.requestIdleCallback === "function") idleId = idleWindow.requestIdleCallback(fire, { timeout: fallbackMs });
    const timer = setTimeout(fire, fallbackMs);
    return () => {
      clearTimeout(timer);
      if (idleId !== undefined && typeof idleWindow.cancelIdleCallback === "function") idleWindow.cancelIdleCallback(idleId);
    };
  }, [fallbackMs, ready]);
  return ready;
}
