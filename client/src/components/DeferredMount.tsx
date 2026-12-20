// PERF-phone-budget-2500 (issue 2239): non-critical app chrome (install, push, badge, device prompt,
// toaster) mounts after the page has loaded and the browser is idle, so its chunks never compete
// with the route's own first paint. It still mounts on every visit, just a moment later.
import { useEffect, useState, type ReactNode } from "react";

type IdleWindow = {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

export function DeferredMount({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    const fire = () => { if (!cancelled) setReady(true); };
    const schedule = () => {
      const idleWindow = window as unknown as IdleWindow;
      if (typeof idleWindow.requestIdleCallback === "function") {
        const id = idleWindow.requestIdleCallback(fire, { timeout: 1500 });
        return () => idleWindow.cancelIdleCallback?.(id);
      }
      const timer = setTimeout(fire, 200);
      return () => clearTimeout(timer);
    };
    let cancelSchedule: (() => void) | undefined;
    if (document.readyState === "complete") {
      cancelSchedule = schedule();
    } else {
      const onLoad = () => { cancelSchedule = schedule(); };
      window.addEventListener("load", onLoad, { once: true });
      cancelSchedule = () => window.removeEventListener("load", onLoad);
    }
    return () => { cancelled = true; cancelSchedule?.(); };
  }, [ready]);
  return ready ? <>{children}</> : null;
}
