// PERF-phone-budget-2500-next: sw-prefetch.js starts the private trust-score summary with the HTML on a
// signed-in browser, so the TrustScoreCard section (aria-busy while it loads) does not hold the page's
// ready state behind a request that only starts after the app mounts. One early answer, taken once.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const TRUST_PREFETCH_MAX_AGE_MS = 30_000;

type PrefetchedTrust = { at: number; response: Promise<Response> };
const holder = globalThis as unknown as { __swTrust?: PrefetchedTrust };

/** Takes the early trust-score answer once, or null when absent, stale or failed. */
export function takePrefetchedTrust(): Promise<Response | null> | null {
  const early = holder.__swTrust;
  if (!early) return null;
  holder.__swTrust = undefined;
  if (Date.now() - early.at > TRUST_PREFETCH_MAX_AGE_MS) return null;
  return early.response.catch(() => null);
}
