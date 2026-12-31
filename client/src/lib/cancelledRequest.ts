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
 *  - a teardown happened in the same task turn as the rejection (pagehide, beforeunload, or the tab becoming
 *    hidden), which is what cancels in-flight fetches on iOS and Android.
 * Everything else still reports, including a rejection with no such evidence: that is either a real network
 * failure or a server that never answered, and both are worth knowing. Do not widen this to a list of URLs or to
 * "this endpoint is noisy" - a list would hide the one occurrence that matters.
 */

/** True while the current task turn is still the one a teardown started in. */
let teardownInThisTurn = false;

/**
 * Records that the page is going away. The flag lives for the rest of this task turn only: a rejection that the
 * teardown caused is delivered in the same turn, and one that arrives later is something else.
 */
export function notePageTeardown(): void {
  teardownInThisTurn = true;
  setTimeout(() => { teardownInThisTurn = false; }, 0);
}

/** Test-only: forget a noted teardown. */
export function resetPageTeardownForTest(): void {
  teardownInThisTurn = false;
}

function isAbortError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return error.name === "AbortError";
  return error instanceof Error && error.name === "AbortError";
}

/** True only when the client can show it cancelled this request itself. */
export function isCancelledRequest(error: unknown): boolean {
  return isAbortError(error) || teardownInThisTurn;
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
    if (document.visibilityState === "hidden") notePageTeardown();
  }, { passive: true });
}
