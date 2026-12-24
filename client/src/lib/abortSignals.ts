/**
 * Time bounds that hold on every browser we serve (WEBAPP-61, 24 Dec 2026).
 *
 * `AbortSignal.timeout` only exists from Safari 16 and `AbortSignal.any` from
 * Safari 17.4, so an iPhone on iOS 15 threw "AbortSignal.timeout is not a
 * function" on the first line of the best-bets read and lost the whole section.
 * A `typeof` check would only trade that crash for a silently unbounded request,
 * so the bound is built from AbortController here instead: the same deadline, on
 * every browser, with no version check anywhere.
 */

export type TimeBound = {
  /** Aborts when the deadline passes, when the caller aborts, or when done() runs. */
  signal: AbortSignal;
  /** True only when this bound's own deadline fired. */
  didTimeOut: () => boolean;
  /** Releases the timer and the caller's listener; call it when the work settles. */
  done: () => void;
};

/** One deadline that also honours the caller's own signal. */
export function withTimeBound(timeoutMs: number, callerSignal?: AbortSignal): TimeBound {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forward = () => {
    clearTimeout(timer);
    controller.abort();
  };
  if (callerSignal) {
    if (callerSignal.aborted) forward();
    else callerSignal.addEventListener("abort", forward, { once: true });
  }
  return {
    signal: controller.signal,
    didTimeOut: () => timedOut,
    done: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", forward);
    },
  };
}

/**
 * A signal that aborts after `timeoutMs`, the same shape as the native
 * `AbortSignal.timeout` on the browsers that have it (a TimeoutError reason, and a timer that
 * fires whether or not anyone is still listening). Use `withTimeBound` instead when the caller
 * also needs to know whether its own deadline is what ended the work.
 */
export function timeoutSignal(timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), timeoutMs);
  return controller.signal;
}
