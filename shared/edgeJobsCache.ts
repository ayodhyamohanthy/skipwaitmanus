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
/**
 * The country-ranked default (D-1150): a signed-out first visit to /jobs asks for `loc=<country>&locDefault=1`,
 * the whole catalog ranked with that country first. It is a different answer from `location` (which filters),
 * so it is keyed as its own entry, and only for a country label with `locDefault=1`.
 */
export const JOBS_RANKED_QUERY_KEYS = ["loc", "locDefault"] as const;
export const STORED_AT_HEADER = "x-edge-stored-at";
export const CACHE_HEADER = "x-edge-cache";

/**
 * The default first page, as the cache can answer it: `offset=0` or absent, and a `location` that
 * names a country. Anything else - a search term, a level, a page, a city or postcode in `location` -
 * is a different view and goes to the container.
 */
export function cacheableJobsLocation(url: URL): { cacheable: boolean; location: string | null } {
  // The page snapshots (src/pageSnapshots.ts) key by `location` alone, so a ranked request stays uncacheable here:
  // it must never be answered with the snapshot of the plain default page.
  const view = cacheableJobsView(url);
  if (view.ranked !== null) return { cacheable: false, location: null };
  return { cacheable: view.cacheable, location: view.location };
}

/** What the edge cache can answer: the plain default, a country `location`, or a country-ranked default. */
export type JobsCacheView = { readonly cacheable: boolean; readonly location: string | null; readonly ranked: string | null };

/**
 * The edge cache's reading of a request. `ranked` is set only for `loc=<country label>&locDefault=1` with no
 * `location`; any other `loc` or `locDefault` (a chosen ranking place, a city, a second value, `locDefault` alone)
 * is a different view and goes to the container, so the entry count stays bounded by the country list.
 */
export function cacheableJobsView(url: URL): JobsCacheView {
  const refused: JobsCacheView = { cacheable: false, location: null, ranked: null };
  if (url.pathname !== JOBS_RESULTS_PATH) return refused;
  let cacheable = true;
  let location: string | null = null;
  let ranked: string | null = null;
  let rankedDefault = false;
  const allowed = [...JOBS_CACHE_QUERY_KEYS, ...JOBS_RANKED_QUERY_KEYS] as readonly string[];
  url.searchParams.forEach((value, key) => {
    if (!allowed.includes(key)) cacheable = false;
    else if (key === "offset") {
      if (value !== "0") cacheable = false;
    } else if (key === "locDefault") {
      if (value === "1") rankedDefault = true;
      else cacheable = false;
    } else {
      // Only a country label from the closed set may join the key, so free text cannot fragment it.
      const country = canonicalCountryLabel(value);
      const current = key === "location" ? location : ranked;
      if (country === null || (current !== null && current !== country)) cacheable = false;
      else if (key === "location") location = country;
      else ranked = country;
    }
  });
  // `loc` is cached only as the connection's default, and never together with `location`.
  if (ranked !== null && (!rankedDefault || location !== null)) cacheable = false;
  if (rankedDefault && ranked === null) cacheable = false;
  return cacheable ? { cacheable, location, ranked } : refused;
}

/** True only for the default first page: `offset=0` or absent, and a country or no location. */
export function isDefaultJobsResultsRequest(url: URL): boolean {
  return cacheableJobsLocation(url).cacheable;
}

/** A request that carries a bearer token is answered from the container, never from the shared edge copy. */
export function isPersonalisedRequest(request: Request): boolean {
  return request.headers.has("authorization");
}

export function edgeCacheKey(buildId: string, location: string | null, ranked: string | null = null): Request {
  const suffix = ranked !== null
    ? `&loc=${encodeURIComponent(ranked)}&locDefault=1`
    : location === null ? "" : `&location=${encodeURIComponent(location)}`;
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
  const view = cacheableJobsView(url);
  const cacheable = request.method === "GET"
    && view.cacheable
    && !isPersonalisedRequest(request)
    && Boolean(cache);
  if (!cacheable || !cache) return fetchUpstream();
  const key = edgeCacheKey(context.buildId, view.location, view.ranked);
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
