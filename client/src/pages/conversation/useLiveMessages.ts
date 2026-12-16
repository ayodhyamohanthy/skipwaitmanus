import { useEffect, useRef } from "react";

/**
 * FIRSTVISIT-chat-live (docs/plans/FIRSTVISIT-fixes.md §2.23): how often an open conversation asks for new messages.
 * Live, Dec 9 2026: a message did not reach the other person's open page within 45 seconds; it took a reload.
 */
export const LIVE_MESSAGES_INTERVAL_MS = 5_000;

type LiveMessagesOptions<T> = {
  /** False while there is nothing to refresh: signed out, the request not loaded, or messaging not open yet. */
  enabled: boolean;
  /** One refresh. A rejection is ignored (the list on screen stays; the next interval asks again). */
  poll: () => Promise<T>;
  /** Receives each answer, unless the page went away while the request was in flight. */
  onResult: (result: T) => void;
};

/**
 * Refreshes an open thread on a steady clock while the page is visible and online. Hidden tabs and offline devices
 * ask nothing and catch up the moment they return. At most one request runs at a time, so a slow answer never queues
 * a pile of them. No new dependency: a timer and the browser's visibility and connection events.
 */
export function useLiveMessages<T>({ enabled, poll, onResult }: LiveMessagesOptions<T>): void {
  // The clock must not restart each time the page re-renders with new callbacks.
  const pollRef = useRef(poll);
  const onResultRef = useRef(onResult);
  pollRef.current = poll;
  onResultRef.current = onResult;

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let inFlight = false;
    const refresh = async () => {
      if (stopped || inFlight || document.visibilityState !== "visible" || navigator.onLine === false) return;
      inFlight = true;
      try {
        const result = await pollRef.current();
        if (!stopped) onResultRef.current(result);
      } catch {
        // Keep what is on screen; the next interval asks again.
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => { void refresh(); }, LIVE_MESSAGES_INTERVAL_MS);
    const catchUp = () => { void refresh(); };
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("online", catchUp);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [enabled]);
}
