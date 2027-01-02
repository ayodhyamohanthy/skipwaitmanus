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
 *    fetches on iOS and Android, and the rejection is delivered in that turn or the one after it.
 * Everything else still reports, including a rejection with no such evidence: that is either a real network
 * failure or a server that never answered, and both are worth knowing. Do not widen this to a list of URLs or to
 * "this endpoint is noisy" - a list would hide the one occurrence that matters.
 *
 * Why one turn and not the same turn (31 Dec 2026, measured rather than assumed): the same-turn rule was written
 * first and the first post-fix events walked straight through it. Both were bare TypeErrors with no HTTP status -
 * six account-scoped reads starting and dying in the same millisecond after a document replacement, and a single
 * /api/jobs/results dying 2ms after it started - while the teardown flag had already cleared. A document going
 * away kills its fetches and their rejections are delivered in the turn after the unload, by construction, so a
 * same-turn rule rejects the very case it was written for. One turn is the browser's own boundary and not a
 * millisecond count nobody can defend; two turns on is not the unload and still reports.
 *
 * And one turn after the rejection still missed it, because the ordering itself was assumed rather than measured
 * (1 Jan 2027, SENTRY-8X/68 still firing on the build carrying the turn rule): a browser kills in-flight fetches as
 * it starts tearing the document down and dispatches pagehide AFTER that, so at the moment the rejection is handled
 * no teardown has been noted yet and no window measured from the teardown can ever catch it. The answer is not a
 * longer window - it is to decide one turn later than the rejection, which catches the teardown whichever side of
 * the rejection it lands on. `afterOneTurn` is that decision, and the evidence requirement is unchanged: a real
 * teardown must still happen, and a fetch that dies with none is still reported.
 */

/**
 * Task turns left in which a rejection may still be the one a teardown caused: the turn the teardown fired in,
 * plus the one after it. Counted in turns rather than milliseconds on purpose.
 */
let teardownTurnsLeft = 0;
let turnTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * How many teardowns have been noted, ever. Monotonic, so a caller can take a mark, wait a turn, and ask whether one
 * arrived in between - the only way to see a teardown that fires AFTER the rejection it caused.
 */
let teardownCount = 0;

function scheduleTurnTick(): void {
  if (turnTimer !== null) return;
  turnTimer = setTimeout(() => {
    turnTimer = null;
    teardownTurnsLeft -= 1;
    if (teardownTurnsLeft > 0) scheduleTurnTick();
  }, 0);
}

/**
 * Records that the page is going away. The evidence lives for this turn and the next one, and no longer: a
 * rejection the teardown caused is delivered in the turn after the unload, and one that arrives later is
 * something else.
 */
export function notePageTeardown(): void {
  teardownTurnsLeft = 2;
  teardownCount += 1;
  scheduleTurnTick();
}

/**
 * Records that the tab went hidden. A hidden tab is NOT an unload: the page is alive, its fetches still run, and a
 * failure there is a real one. It keeps the same-turn rule, so it earns one turn and not two.
 *
 * Why this is separate rather than the same call (31 Dec 2026): the turn counter is decremented by `setTimeout(0)`,
 * and browsers throttle a hidden tab's timers - to about a second in a background tab and to about a minute after
 * five minutes hidden. Sharing the unload path would have made "this turn and the next" up to two minutes of wall
 * clock in exactly the state that fires it, and suppressed every genuine failure in that window as a teardown. A
 * rule whose comment claims more than its code does is the mistake this whole file is recovering from; it is not
 * one to repeat one layer down.
 */
export function noteTabHidden(): void {
  // Never shorten a window an unload already opened: a hide that lands during an unload is still that unload.
  if (teardownTurnsLeft < 1) teardownTurnsLeft = 1;
  teardownCount += 1;
  scheduleTurnTick();
}

/** Test-only: forget a noted teardown. */
export function resetPageTeardownForTest(): void {
  teardownTurnsLeft = 0;
  teardownCount = 0;
  if (turnTimer !== null) { clearTimeout(turnTimer); turnTimer = null; }
}

/** Take this before waiting a turn; compare it with `teardownArrivedSince` afterwards. */
export function teardownMark(): number {
  return teardownCount;
}

/** True when a teardown was noted since the mark was taken. */
export function teardownArrivedSince(mark: number): boolean {
  return teardownCount !== mark;
}

/**
 * The buffered decision: one task turn after the rejection, drop it if a teardown arrived in that turn and report it
 * if none did. This is what makes the rule independent of the ordering - a teardown before the rejection is handled
 * by `cancelledRequestEvidence` and never reaches here, a teardown after it is caught here, and a fetch that simply
 * failed is reported. One turn is the whole grace; do not lengthen it to catch more, because two turns on is not the
 * unload and a failure arriving then is a real one.
 */
export function afterOneTurn(mark: number, onCancelled: () => void, onReport: () => void): void {
  setTimeout(() => {
    if (teardownArrivedSince(mark)) onCancelled();
    else onReport();
  }, 0);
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
export function cancelledRequestEvidence(error: unknown): CancelledRequestEvidence | null {
  if (isAbortError(error)) return "abort";
  return teardownTurnsLeft > 0 ? "teardown" : null;
}

/** True only when the client can show it cancelled this request itself. */
export function isCancelledRequest(error: unknown): boolean {
  return cancelledRequestEvidence(error) !== null;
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
