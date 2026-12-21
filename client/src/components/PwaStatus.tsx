import { useEffect, useState } from "react";
import { Signal, WifiOff } from "lucide-react";
// The goal wrapper variants live with the goal primitives (D-048-F-app-wrapper);
// with the kit layer gone (D-332) every route renders the goal variant.
import { GoalNotice } from "./goal/wrapper/GoalNotice";

export const SW_UPDATE_EVENT = "skipwait:sw-update";

/**
 * A new deploy's worker is installed and waiting. Activate it quietly: no banner, no reload. The page the person is on
 * keeps running; the next navigation picks up the new version. (Navigations are network-first, so nothing stale is served.)
 */
export function PwaUpdatePrompt() {
  useEffect(() => {
    const onUpdate = (event: Event) => { (event as CustomEvent<ServiceWorker>).detail?.postMessage({ type: "SKIP_WAITING" }); };
    window.addEventListener(SW_UPDATE_EVENT, onUpdate);
    return () => window.removeEventListener(SW_UPDATE_EVENT, onUpdate);
  }, []);
  return null;
}

type NetworkInformation = { effectiveType?: string; saveData?: boolean; addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void };
const connection = (): NetworkInformation | undefined => (typeof navigator === "undefined" ? undefined : (navigator as unknown as { connection?: NetworkInformation }).connection);
export const isSlowConnection = (c: NetworkInformation | undefined) => Boolean(c && (c.effectiveType === "slow-2g" || c.effectiveType === "2g"));

/** Slow-connection state. Only claims what is true: the device reports a 2G-class link. */
export function SlowConnectionNotice() {
  const [slow, setSlow] = useState(() => isSlowConnection(connection()));
  useEffect(() => {
    const c = connection();
    if (!c?.addEventListener) return;
    const update = () => setSlow(isSlowConnection(c));
    c.addEventListener("change", update);
    return () => c.removeEventListener?.("change", update);
  }, []);
  if (!slow || (typeof navigator !== "undefined" && !navigator.onLine)) return null;
  return <GoalNotice icon={<Signal className="size-4 shrink-0" aria-hidden="true" />}>Slow connection. Pages may take a moment to load.</GoalNotice>;
}

/** Offline banner. Hidden on /offline, which carries the same banner itself. */
export function OfflineNotice() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const restore = () => setOnline(true);
    const lose = () => setOnline(false);
    window.addEventListener("online", restore);
    window.addEventListener("offline", lose);
    return () => { window.removeEventListener("online", restore); window.removeEventListener("offline", lose); };
  }, []);
  if (online || (typeof window !== "undefined" && window.location.pathname === "/offline")) return null;
  // Copy claims only what navigator reports: offline is not proof that saved data exists (PR 877 review).
  return <GoalNotice icon={<WifiOff className="size-4 shrink-0" aria-hidden="true" />}>You&apos;re offline.</GoalNotice>;
}
