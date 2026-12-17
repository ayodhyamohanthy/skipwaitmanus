/**
 * A signal that aborts when `signal` does or after `timeoutMs`, whichever comes
 * first. (AbortSignal.any would do this, but not every phone browser has it.)
 */
export function withTimeout(signal: AbortSignal, timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  if (signal.aborted) {
    controller.abort();
    return controller.signal;
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  signal.addEventListener(
    "abort",
    () => {
      window.clearTimeout(timer);
      controller.abort();
    },
    { once: true },
  );
  controller.signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
  return controller.signal;
}
