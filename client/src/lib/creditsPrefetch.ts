// PERF-phone-budget-2500-next: sw-prefetch.js starts the seeker's credit summary with the HTML on a
// signed-in browser, so the shell's credits pill (aria-busy while loading) and the claim-offer check do
// not wait for the app to mount and then for the network. Two consumers read the same URL, so two early
// answers are started; each consumer takes one once, and a stale, absent or failed answer asks normally.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const CREDITS_PREFETCH_MAX_AGE_MS = 30_000;

type PrefetchedCredits = { at: number; responses: Array<Promise<Response>> };
const holder = globalThis as unknown as { __swCredits?: PrefetchedCredits; __swCreditsBalanceTaken?: boolean };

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

/**
 * Takes one early answer for the shared credit-balance query, once per page. The query has more than one
 * observer (the shell pill and the composer), and React Query keeps whichever observer's queryFn it saw
 * last, so a per-hook flag can let a refetch after sending a request take the other stale early answer.
 * After the first read every retry/refetch asks the server.
 */
export function takePrefetchedCreditsForBalance(): Promise<Response | null> | null {
  if (holder.__swCreditsBalanceTaken) return null;
  holder.__swCreditsBalanceTaken = true;
  return takePrefetchedCredits();
}
