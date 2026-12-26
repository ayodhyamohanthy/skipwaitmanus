// PERF-phone-budget-2500-next: optional shell chrome mounts a moment after the screen's first paint, so its
// chunks do not take bandwidth and CPU from the route graph and the data that make the screen usable.
import { Suspense, useEffect, useState, type ReactNode } from "react";

export function DeferredMount({ ms = 600, fallback = null, children }: { ms?: number; fallback?: ReactNode; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  if (!ready) return <>{fallback}</>;
  return <Suspense fallback={fallback}>{children}</Suspense>;
}
