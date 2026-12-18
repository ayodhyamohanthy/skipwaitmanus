// PERF-requests-usable (Refs #2665): index.html starts the three /requests reads at page load on a signed-in browser,
// in parallel with the route shell and the app download, so the page's next step and its LCP (the Skippy paragraph) do
// not wait for auth.me, then /api/company-referrals/mine and its open referrals, and only then /api/skippie/access.
// Each read takes its one early answer once; a stale, absent or network-failed answer asks the server normally.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const REQUESTS_PREFETCH_MAX_AGE_MS = 30_000;

export type RequestsPrefetchKey = "mine" | "interests" | "skippy";
type PrefetchedRequests = { at: number } & Partial<Record<RequestsPrefetchKey, Promise<Response>>>;
const holder = globalThis as unknown as { __swRequests?: PrefetchedRequests };

/** Takes this key's early answer once (removing it from the holder), or null when absent, stale or failed. */
export function takePrefetchedRequests(key: RequestsPrefetchKey): Promise<Response | null> | null {
  const early = holder.__swRequests;
  if (!early) return null;
  if (Date.now() - early.at > REQUESTS_PREFETCH_MAX_AGE_MS) { holder.__swRequests = undefined; return null; }
  const answer = early[key];
  if (!answer) return null;
  delete early[key];
  if (!early.mine && !early.interests && !early.skippy) holder.__swRequests = undefined;
  return answer.catch(() => null);
}

/** The early answer when one is waiting and arrived; otherwise what `request` sends, started at once. */
export async function earlyOrRequest(take: Promise<Response | null> | null, request: () => Promise<Response>): Promise<Response> {
  const prefetched = take ? await take : null;
  return prefetched ?? request();
}
