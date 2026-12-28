// SEO-company-backend (D-430/D-537): an abandoned refresh must actually stop its I/O.
// The hourly refresh gives each identity a deadline and walks away from one that outlives it.
// Walking away used to leave the request open: the worker started the next identity while the
// old read still held a connection, so the four-at-a-time account was wrong under load and a
// stalled provider leaked work. The signal travels with the refresh's async context, so every
// board fetch that refresh starts carries it without threading a parameter through every
// source, catalogue and provider signature.
import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<AbortSignal>();

/** Runs `work` so that every board fetch it starts is cancelled when `signal` aborts. */
export function runWithRefreshSignal<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return store.run(signal, work);
}

/** The signal of the refresh this code is running inside, if any. */
export function currentRefreshSignal(): AbortSignal | undefined {
  return store.getStore();
}

/** One signal that aborts when any of the given ones does. */
export function combineSignals(...signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) { controller.abort(); break; }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}
