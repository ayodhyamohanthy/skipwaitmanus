// MOBILE-sheet-back (D-23500, docs/MOBILE-PWA-STANDARD.md item 12): a modal sheet open on the client owns one
// marked history entry, so the phone's back button and back gesture close the sheet instead of leaving the
// screen. Explicit Close, Escape, scrim and unmount consume that entry in place (history.back() only on the entry
// this sheet pushed), so repeated open/close cycles stay bounded and a later Back follows normal history.
import { useEffect, useRef } from "react";

/** The history.state key carrying the sheet's own token; no URL is changed. */
export const SHEET_BACK_FLAG = "goalSheetBack";

let nextToken = 0;

function historyState(): Record<string, unknown> {
  const state: unknown = typeof window !== "undefined" ? window.history.state : null;
  return state && typeof state === "object" ? state as Record<string, unknown> : {};
}

/**
 * Keep one marked history entry while `open` is true. Back (popstate) that leaves the marked entry closes the
 * sheet through `onClose` without navigating; an explicit close removes only the entry this sheet pushed.
 */
export function useSheetBackClose(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const tokenRef = useRef<number | null>(null);
  const openRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || !open) return undefined;
    openRef.current = true;
    const token = tokenRef.current ?? (tokenRef.current = ++nextToken);
    // Push one entry (same URL) when this sheet opens; an entry already marked for this sheet is reused, never
    // pushed twice.
    if (historyState()[SHEET_BACK_FLAG] !== token) {
      window.history.pushState({ ...historyState(), [SHEET_BACK_FLAG]: token }, "");
    }
    const onPopState = () => {
      // Back or Forward moved off our marked entry: close the sheet in place; the page underneath stays.
      if (historyState()[SHEET_BACK_FLAG] !== token) closeRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      openRef.current = false;
      // Deferred a microtask so a StrictMode or fast remount that re-runs the effect at once keeps the entry;
      // otherwise the entry this sheet pushed is stepped out of, never unknown history.
      queueMicrotask(() => {
        if (openRef.current) return;
        if (historyState()[SHEET_BACK_FLAG] === token) window.history.back();
      });
    };
  }, [open]);
}
