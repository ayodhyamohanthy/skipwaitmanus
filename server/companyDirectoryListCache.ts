// DIRECTORY-list-cache (2 Jan 2027). The row this closes: "Search loads the entire companies directory per request, so a
// bounded pool refuses under concurrency".
//
// What it fixes: every /api/search call read the whole `companies` table AND the whole `company_domains` table, then
// assembled a directory snapshot from them. With the job pool at three connections and a queue of six, thirty concurrent
// searches meant ninety acquisitions against nine and the tenth was refused outright ("Queue limit reached."), which is
// what the 11:39Z and 20:00Z alert windows were. The two whole-table reads are the part that does not have to happen per
// request: the directory changes when an administrator or a discovery adds a company, not between two searches a second
// apart.
//
// What it deliberately does NOT cache: the referrer read that decides which companies show as present. That one is a
// targeted lookup over the domains the snapshot holds, it is the part that changes with member activity, and leaving it
// live means presence is exactly as fresh as it was before this change.
//
// Staleness is bounded and loud. A copy is served only while it is younger than `maxAgeMs`; past that the caller waits
// for a refresh, and if the refresh fails the caller gets the failure rather than a directory quietly older than the
// bound. A stale company list is worse than a slow one - it can show a company that no longer exists or hide one that
// does, and nothing in the response would say so.
//
// One load serves every caller waiting on it. That is the second half of the pool fix: without single-flight, a cold
// cache under thirty concurrent searches would start thirty loads, which is the stampede the cache exists to prevent.

export type DirectoryListCacheState = {
  /** When the copy now in memory was loaded, or null before the first load. */
  loadedAtMs: number | null;
  /** Age of that copy in ms, or null before the first load. */
  ageMs: number | null;
  /** Completed loads. */
  loads: number;
  /** Calls answered from the copy in memory. */
  hits: number;
  /** When a load last failed, or null. */
  lastErrorMs: number | null;
};

export type DirectoryListCache<T> = {
  /** The current copy, loading or refreshing when there is none or it is older than the bound. */
  get(): Promise<T>;
  /** Drop the copy so the next call loads. An in-flight load is not cancelled; its result replaces nothing. */
  invalidate(): void;
  state(): DirectoryListCacheState;
};

/**
 * DIRECTORY-list-cache-max-age: how long a copy may be served. A minute is short enough that a company added by an
 * administrator or a discovery is searchable within a minute, and long enough that a busy minute costs one load per
 * process instead of one per search. Absent, blank or unreadable falls back to the default rather than to zero, because
 * a NaN max age would mean "always stale" and turn the cache off silently.
 */
export const DIRECTORY_LIST_MAX_AGE_MS = (() => {
  const raw = Number(process.env.DIRECTORY_LIST_MAX_AGE_MS ?? "");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 60_000;
})();

/**
 * The bound this process should use. Zero outside production, and that is deliberate: a suite that writes a company
 * fixture expects the next read to see it, and a cache is a capacity measure for a deployment rather than a change to
 * what a test means. Production reads the configured value, defaulting to a minute.
 */
export function directoryListMaxAgeMs(env: Record<string, string | undefined> = process.env): number {
  if ((env.NODE_ENV ?? "") !== "production") return 0;
  const raw = Number(env.DIRECTORY_LIST_MAX_AGE_MS ?? "");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 60_000;
}

export function createDirectoryListCache<T>(options: {
  load: () => Promise<T>;
  maxAgeMs: number;
  now?: () => number;
  /** Where the load and failure lines go. Tests pass a collector; production leaves it at console.warn. */
  log?: (line: string) => void;
}): DirectoryListCache<T> {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(line));
  const maxAgeMs = Number.isFinite(options.maxAgeMs) && options.maxAgeMs >= 0 ? options.maxAgeMs : DIRECTORY_LIST_MAX_AGE_MS;
  let entry: { value: T; atMs: number } | null = null;
  let inFlight: Promise<T> | null = null;
  let loads = 0;
  let hits = 0;
  let lastErrorMs: number | null = null;

  const ageOf = (atMs: number) => Math.max(0, now() - atMs);

  const refresh = async (): Promise<T> => {
    const startedMs = now();
    try {
      const value = await options.load();
      entry = { value, atMs: now() };
      loads += 1;
      log(`[directory-list-cache] loaded load_ms=${now() - startedMs} max_age_ms=${maxAgeMs}`);
      return value;
    } catch (error) {
      lastErrorMs = now();
      // Named with the age of the copy that was NOT served, so a reader can tell a first load failing from a refresh
      // failing over an old directory.
      const staleAge = entry ? String(ageOf(entry.atMs)) : "none";
      log(`[directory-list-cache] refresh_failed stale_age_ms=${staleAge} load_ms=${now() - startedMs}`);
      throw error;
    }
  };

  return {
    async get(): Promise<T> {
      // Strictly younger than the bound: a copy exactly at the bound is no longer served, which is what "younger than
      // maxAgeMs" says and what the tests pin at 59_999 against 60_000.
      if (entry && ageOf(entry.atMs) < maxAgeMs) {
        hits += 1;
        return entry.value;
      }
      // One load for every caller waiting on it: a cold cache under concurrency must not start a load per request.
      const pending = inFlight ?? refresh().finally(() => { inFlight = null; });
      inFlight = pending;
      return pending;
    },
    invalidate(): void {
      entry = null;
    },
    state(): DirectoryListCacheState {
      return { loadedAtMs: entry?.atMs ?? null, ageMs: entry ? ageOf(entry.atMs) : null, loads, hits, lastErrorMs };
    },
  };
}
