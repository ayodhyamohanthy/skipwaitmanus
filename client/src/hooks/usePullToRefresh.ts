// MOBILE-app-shell (D-435 (1)): pull down at the top of a screen to refresh it.
// Touch only, so mouse and keyboard users are unaffected. The page itself never
// moves: the shell shows a one-line status instead, so nothing jumps.
import { useEffect, useRef, useState } from "react";
import { PULL_REFRESH_THRESHOLD_PX, pullDistance } from "@shared/mobileApp";

export type PullState = "idle" | "pulling" | "ready" | "refreshing";

type TouchLike = Event & { touches?: ArrayLike<{ clientY: number }> };
const firstY = (event: TouchLike): number | null => {
  const point = event.touches?.[0];
  return point ? point.clientY : null;
};

export function usePullToRefresh({ enabled, onRefresh, canRefresh }: { enabled: boolean; onRefresh(): Promise<unknown> | unknown; /** False when the screen has nothing a pull could re-read. */ canRefresh?: () => boolean }): { state: PullState; distance: number } {
  const [state, setState] = useState<PullState>("idle");
  const [distance, setDistance] = useState(0);
  const start = useRef<number | null>(null);
  const current = useRef(0);
  const busy = useRef(false);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const allowed = useRef(canRefresh);
  allowed.current = canRefresh;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    // A refresh can settle after the screen (or a test) has gone; never set state then.
    let alive = true;
    const reset = () => { start.current = null; current.current = 0; setDistance(0); };
    const onStart = (event: Event) => {
      if (busy.current || window.scrollY > 0 || allowed.current?.() === false) { start.current = null; return; }
      start.current = firstY(event as TouchLike);
    };
    const onMove = (event: Event) => {
      if (start.current === null || busy.current) return;
      const y = firstY(event as TouchLike);
      if (y === null) return;
      const next = pullDistance(start.current, y);
      current.current = next;
      setDistance(next);
      setState(next === 0 ? "idle" : next >= PULL_REFRESH_THRESHOLD_PX ? "ready" : "pulling");
    };
    const onEnd = () => {
      if (start.current === null || busy.current) return;
      const pulled = current.current;
      reset();
      if (pulled < PULL_REFRESH_THRESHOLD_PX) { setState("idle"); return; }
      busy.current = true;
      setState("refreshing");
      let pending: unknown;
      try { pending = refresh.current(); } catch (error) { pending = Promise.reject(error); }
      Promise.resolve(pending)
        .catch(() => { /* the screen keeps its own error state; the pull only re-reads */ })
        .finally(() => { busy.current = false; if (alive) setState("idle"); });
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      alive = false;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [enabled]);

  return { state, distance };
}
