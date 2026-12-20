// PERF-phone-budget-2500 (issue 2239): index.html starts /explore's directory and default-location reads
// at page load, in parallel with the entry and route chunks, so the page does not wait for auth.me
// and the first render before its data request starts. Each read takes its one early answer once;
// a stale, absent or failed answer asks the server normally.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const EXPLORE_PREFETCH_MAX_AGE_MS = 30_000;

export type ExplorePrefetchKey = "companies" | "location";
type PrefetchedExplore = { at: number } & Partial<Record<ExplorePrefetchKey, Promise<Response>>>;
const holder = globalThis as unknown as { __swExplore?: PrefetchedExplore };

/** Takes this key's early answer once (removing it from the holder), or null when absent, stale or failed. */
export function takePrefetchedExplore(key: ExplorePrefetchKey): Promise<Response | null> | null {
  const early = holder.__swExplore;
  if (!early) return null;
  if (Date.now() - early.at > EXPLORE_PREFETCH_MAX_AGE_MS) { holder.__swExplore = undefined; return null; }
  const answer = early[key];
  if (!answer) return null;
  delete early[key];
  if (!early.companies && !early.location) holder.__swExplore = undefined;
  return answer.catch(() => null);
}
