// PERF-jobs-cold (D-751): the default first page of /api/jobs/results is the one read every visitor makes.
// On skipwait.me the API Worker (src/worker.ts) serves /api/*, so the edge cache lives there; the Pages
// Function re-exports these helpers for its own route. Only the default view is cached: any filter, search,
// paging or sort parameter bypasses the cache, and so does a request that carries an Authorization header.

import { canonicalCountryLabel } from "./countryLabels";

export const JOBS_RESULTS_PATH = "/api/jobs/results";
/** How long an edge copy is fresh. After this it is served stale once and refreshed in the background. */
export const JOBS_CACHE_FRESH_MS = 60_000;
/**
 * The only query the cache answers: the default first page, with no filter, search, paging or sort.
 * `location` is allowed because the page fills in the visitor's country before its first request, so
 * every real signed-out visit carries it; it joins the key only for a country label (see
 * `cacheableJobsLocation`), which keeps the entry count bounded by the country list.
 */
export const JOBS_CACHE_QUERY_KEYS = ["offset", "location"] as const;
export const STORED_AT_HEADER = "x-edge-stored-at";
export const CACHE_HEADER = "x-edge-cache";

/**
 * The default first page, as the cache can answer it: `offset=0` or absent, and a `location` that
 * names a country. Anything else - a search term, a level, a page, a city or postcode in `location` -
 * is a different view and goes to the container.
 */
export function cacheableJobsLocation(url: URL): { cacheable: boolean; location: string | null } {
  if (url.pathname !== JOBS_RESULTS_PATH) return { cacheable: false, location: null };
  let cacheable = true;
  let location: string | null = null;
  url.searchParams.forEach((value, key) => {
    if (!(JOBS_CACHE_QUERY_KEYS as readonly string[]).includes(key)) cacheable = false;
    else if (key === "offset" && value !== "0") cacheable = false;
    else if (key === "location") {
      // Only a country label from the closed set may join the key, so free text cannot fragment it.
      const country = canonicalCountryLabel(value);
      if (country === null) cacheable = false;
      else if (location !== null && location !== country) cacheable = false;
      else location = country;
    }
  });
  return { cacheable, location };
}

/** True only for the default first page: `offset=0` or absent, and a country or no location. */
export function isDefaultJobsResultsRequest(url: URL): boolean {
  return cacheableJobsLocation(url).cacheable;
}

/** A request that carries a bearer token is answered from the container, never from the shared edge copy. */
export function isPersonalisedRequest(request: Request): boolean {
  return request.headers.has("authorization");
}

export function edgeCacheKey(buildId: string, location: string | null): Request {
  const suffix = location === null ? "" : `&location=${encodeURIComponent(location)}`;
  return new Request(`https://skipwait.me/__edge-cache${JOBS_RESULTS_PATH}?build=${encodeURIComponent(buildId)}${suffix}`, { method: "GET" });
}

export type EdgeJobsCacheContext = {
  /** The build/release id: a deploy changes the key so two builds never share an entry. */
  readonly buildId: string;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly now?: () => number;
};

/**
 * Serve the default first /api/jobs/results page from the edge cache when possible. The caller supplies
 * `fetchUpstream` (the container fetch) so the Worker and the Pages Function share one cache contract.
 */
export async function serveEdgeCachedJobs(
  request: Request,
  context: EdgeJobsCacheContext,
  fetchUpstream: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  // Cloudflare's CacheStorage exposes the default cache as `caches.default`; the DOM lib does not type it.
  const edgeCaches = typeof caches !== "undefined" ? caches as CacheStorage & { default?: Cache } : undefined;
  const cache = edgeCaches?.default;
  const view = cacheableJobsLocation(url);
  const cacheable = request.method === "GET"
    && view.cacheable
    && !isPersonalisedRequest(request)
    && Boolean(cache);
  if (!cacheable || !cache) return fetchUpstream();
  const key = edgeCacheKey(context.buildId, view.location);
  const now = context.now ?? (() => Date.now());
  const hit = await cache.match(key);
  if (hit) {
    const storedAt = Number(hit.headers.get(STORED_AT_HEADER) || 0);
    const fresh = Number.isFinite(storedAt) && now() - storedAt < JOBS_CACHE_FRESH_MS;
    const served = new Response(hit.body, { status: hit.status, headers: new Headers(hit.headers) });
    served.headers.delete(STORED_AT_HEADER);
    served.headers.set(CACHE_HEADER, fresh ? "hit" : "stale");
    if (!fresh) {
      // Serve the stale copy now and refresh behind the response, so the next visitor gets a fresh one.
      context.waitUntil((async () => {
        const refreshed = await fetchUpstream();
        if (refreshed.status === 200 && !refreshed.headers.has("set-cookie")) {
          const store = new Headers(refreshed.headers);
          store.set(STORED_AT_HEADER, String(now()));
          await cache.put(key, new Response(refreshed.clone().body, { status: refreshed.status, headers: store }));
        }
      })().catch(() => undefined));
    }
    return served;
  }
  const response = await fetchUpstream();
  if (response.status === 200 && !response.headers.has("set-cookie")) {
    const store = new Headers(response.headers);
    store.set(STORED_AT_HEADER, String(now()));
    context.waitUntil(cache.put(key, new Response(response.clone().body, { status: response.status, headers: store })).catch(() => undefined));
  }
  const served = new Response(response.body, { status: response.status, headers: new Headers(response.headers) });
  served.headers.set(CACHE_HEADER, "miss");
  return served;
}
