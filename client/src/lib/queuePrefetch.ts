// PERF-phone-budget-2500-next: sw-prefetch.js starts /queue's access verdict and its inbox reads at page load,
// in parallel with the route shell and the app download, so the queue does not wait for auth.me, then the
// access check, then the inbox reads, one round trip after another. Each read takes its one early answer once;
// a stale, absent or failed answer asks the server normally.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const QUEUE_PREFETCH_MAX_AGE_MS = 30_000;

export type QueuePrefetchKey = "access" | "fresh" | "saved" | "completed" | "home" | "prefs";
type PrefetchedQueue = { at: number } & Partial<Record<QueuePrefetchKey, Promise<Response>>>;
const holder = globalThis as unknown as { __swQueue?: PrefetchedQueue };

/** True while sw-prefetch.js has an unread early answer for this key (the inbox lists start beside the access check). */
export function hasPrefetchedQueue(key: QueuePrefetchKey): boolean {
  const early = holder.__swQueue;
  if (!early) return false;
  if (Date.now() - early.at > QUEUE_PREFETCH_MAX_AGE_MS) { holder.__swQueue = undefined; return false; }
  return Boolean(early[key]);
}

/** Takes this key's early answer once (removing it from the holder), or null when absent, stale or failed. */
export function takePrefetchedQueue(key: QueuePrefetchKey): Promise<Response | null> | null {
  const early = holder.__swQueue;
  if (!early) return null;
  if (Date.now() - early.at > QUEUE_PREFETCH_MAX_AGE_MS) { holder.__swQueue = undefined; return null; }
  const answer = early[key];
  if (!answer) return null;
  delete early[key];
  if (!early.access && !early.fresh && !early.saved && !early.completed && !early.home && !early.prefs) holder.__swQueue = undefined;
  return answer.catch(() => null);
}
