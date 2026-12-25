// PERF-phone-budget-2500-next: sw-prefetch.js starts the signed-in seeker's credit balance with the HTML.
// It starts a second read for Claim offer unless the viewport is known to be below 500px, where the
// shell hides that slot. Each answer is taken once; a stale, absent or failed answer falls back to a normal read.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const CREDITS_PREFETCH_MAX_AGE_MS = 30_000;

type PrefetchedCredits = { at: number; responses: Array<Promise<Response>> };
const holder = globalThis as unknown as { __swCredits?: PrefetchedCredits };

/** Takes one early credit-summary answer once, or null when absent, stale or failed. */
export function takePrefetchedCredits(): Promise<Response | null> | null {
  const early = holder.__swCredits;
  if (!early) return null;
  if (Date.now() - early.at > CREDITS_PREFETCH_MAX_AGE_MS) { holder.__swCredits = undefined; return null; }
  const answer = early.responses.shift();
  if (!answer) return null;
  if (early.responses.length === 0) holder.__swCredits = undefined;
  return answer.catch(() => null);
}
