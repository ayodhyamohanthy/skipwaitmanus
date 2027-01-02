/**
 * A request the page itself cancelled is not a failure worth reporting.
 *
 * SENTRY-8X/68 (31 Dec 2026): the page's own fetches were being filed as production errors. The events named
 * /api/jobs/results on /jobs and the account-scoped wave on /referrer-home, with no HTTP status on any network
 * breadcrumb, and the edge log agreed - every one of those requests is a 499 Client Closed Request and
 * /api/jobs/results produced no 5xx at all in six hours. They are requests the page cancelled: a route change, a
 * reload, or a tab going hidden. A browser reports a cancelled fetch as "Load failed" on Safari and "Failed to
 * fetch" on Chrome, which is the same text a dead network produces, so neither the message nor the URL can be the
 * test.
 *
 * The test is evidence that the client cancelled:
 *  - the rejection is an AbortError, i.e. an AbortSignal path fired, or
 *  - a teardown fired (pagehide, beforeunload, or the tab becoming hidden), which is what cancels in-flight
 *    fetches on iOS and Android, and the rejection is delivered shortly after it.
 * Everything else still reports, including a rejection with no such evidence: that is either a real network
 * failure or a server that never answered, and both are worth knowing. Do not widen this to a list of URLs or to
 * "this endpoint is noisy" - a list would hide the one occurrence that matters.
 *
 * Why the test is the request and not a count of turns (2 Jan 2027): the first version of this file asked how many
 * task turns had passed since a teardown, which is not the same question as "was this request already in flight when
 * the page went away". A request that STARTED after the teardown is a real failure, and the turn counter suppressed it
 * anyway; two turns is also minutes in a throttled background tab, where the timers that count them are the ones the
 * browser slows down. So the evidence is now the request: it started at or before the teardown, and its rejection
 * arrives inside a short wall-clock window of it.
 */

/**
 * How long after a teardown or a hide a rejection may still be the one it caused.
 *
 * A wall-clock window, not a count of task turns. The turn counter this replaced suppressed anything that
 * arrived within two turns of a teardown, which is not the same question as "was this request already in
 * flight when the page went away": a request that STARTED after the teardown is a real failure, and two
 * turns is a long time to hide one - minutes in a throttled background tab.
 *
 * Three seconds is the browser's own delivery bound here: the rejections that walked through the old
 * same-turn rule were delivered 2ms and 60ms after the unload, and nothing measured has arrived later
 * than that. A request that started before the teardown and rejects inside the window is the unload.
 */
export const TEARDOWN_WINDOW_MS = 3_000;

/** When the last teardown or hide was noted, or null when none has been. */
let lastTeardownAt: number | null = null;

/**
 * Records that the page is going away. This marks a moment; whether a rejection belongs to it is decided
 * per request, by whether that request had already started at the moment and arrived inside the window.
 */
export function notePageTeardown(): void {
  lastTeardownAt = Date.now();
}

/**
 * Records that the tab went hidden. Same mark as an unload: the browser kills in-flight fetches when a tab
 * is hidden too, and the request-keyed test below is what keeps this from swallowing failures that start
 * after the hide - which is the hole a longer window would have opened.
 */
export function noteTabHidden(): void {
  lastTeardownAt = Date.now();
}

/** Test-only: forget a noted teardown. */
export function resetPageTeardownForTest(): void {
  lastTeardownAt = null;
}

function isAbortError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return error.name === "AbortError";
  return error instanceof Error && error.name === "AbortError";
}

export type CancelledRequestEvidence = "abort" | "teardown";

/**
 * Which piece of evidence says the client cancelled this request, or null when there is none. Named rather than
 * boolean so the caller can record which branch suppressed it: if the teardown path turns out to account for
 * almost everything, that should be visible rather than inferred from a quiet dashboard.
 */
export function cancelledRequestEvidence(error: unknown, startedAt?: number): CancelledRequestEvidence | null {
  if (isAbortError(error)) return "abort";
  if (lastTeardownAt === null) return null;
  if (Date.now() - lastTeardownAt > TEARDOWN_WINDOW_MS) return null;
  // A request that started after the teardown cannot have been cancelled by it. Without a start time the
  // window is all there is, so callers that know when their request began should pass it.
  if (startedAt !== undefined && startedAt > lastTeardownAt) return null;
  return "teardown";
}

/** True only when the client can show it cancelled this request itself. */
export function isCancelledRequest(error: unknown, startedAt?: number): boolean {
  return cancelledRequestEvidence(error, startedAt) !== null;
}

/**
 * Watches for the three events a browser fires when a page is going away. Registered once from the app shell; the
 * listeners are passive and do nothing but set a flag, so they cannot delay the teardown they are watching.
 */
export function installTeardownWatch(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("pagehide", notePageTeardown, { passive: true });
  window.addEventListener("beforeunload", notePageTeardown, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") noteTabHidden();
  }, { passive: true });
}
