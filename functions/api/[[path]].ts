// Pages Function: proxies every /api/* request from skipwait.me to the API
// server (Cloudflare Containers). Keeps frontend and API same-origin so
// cookies, WorkOS redirects, and CORS all work without extra domains.
//
// PERF-jobs-cold (19 Dec 2026): the default first page of /api/jobs/results is
// the one read every visitor makes, and it was reaching the container every
// time (cf-cache-status: DYNAMIC, 3.5 s cold, about 0.9 s warm). That one
// response is now kept at the edge for 60 seconds, served stale while it
// refreshes in the background, and keyed on the build id so a deploy busts it.
// Only the default view is cached: any filter, search, paging or sort parameter
// bypasses the cache entirely, and so does a request that carries an
// Authorization header.
const DEFAULT_API_ORIGIN = "https://skipwaitmanus.ayodhya-711.workers.dev";

export const JOBS_RESULTS_PATH = "/api/jobs/results";
/** How long an edge copy is fresh. After this it is served stale once and refreshed in the background. */
export const JOBS_CACHE_FRESH_MS = 60_000;
/** The only query the cache answers: the default first page, with no filter, search, paging or sort. */
export const JOBS_CACHE_QUERY_KEYS = ["offset"] as const;
const STORED_AT_HEADER = "x-edge-stored-at";
const CACHE_HEADER = "x-edge-cache";

/** True only for the default first page: `offset=0` or absent, and nothing else in the query. */
export function isDefaultJobsResultsRequest(url: URL): boolean {
  if (url.pathname !== JOBS_RESULTS_PATH) return false;
  for (const [key, value] of url.searchParams.entries()) {
    if (!(JOBS_CACHE_QUERY_KEYS as readonly string[]).includes(key)) return false;
    if (key === "offset" && value !== "0") return false;
  }
  return true;
}

/** A request that carries a bearer token is answered from the container, never from the shared edge copy. */
export function isPersonalisedRequest(request: Request): boolean {
  return request.headers.has("authorization");
}

function edgeCacheKey(url: URL, buildId: string): Request {
  return new Request(`https://skipwait.me/__edge-cache${JOBS_RESULTS_PATH}?build=${encodeURIComponent(buildId)}`, { method: "GET" });
}

export const onRequest: PagesFunction<{ API_ORIGIN?: string; CF_PAGES_COMMIT_SHA?: string }> = async (context) => {
  const url = new URL(context.request.url);
  const apiOrigin = context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const target = `${apiOrigin}${url.pathname}${url.search}`;
  const headers = new Headers(context.request.headers);
  headers.set("x-forwarded-host", url.hostname);
  headers.delete("host");

  const cacheable = context.request.method === "GET"
    && isDefaultJobsResultsRequest(url)
    && !isPersonalisedRequest(context.request)
    && typeof caches !== "undefined" && Boolean(caches.default);
  const buildId = context.env.CF_PAGES_COMMIT_SHA || "dev";
  const key = cacheable ? edgeCacheKey(url, buildId) : null;
  const cache = cacheable ? caches.default : null;

  const upstreamFetch = async (): Promise<Response> => {
    const upstream = await fetch(target, {
      method: context.request.method,
      headers,
      body: ["GET", "HEAD"].includes(context.request.method) ? undefined : await context.request.arrayBuffer(),
      redirect: "manual",
    });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    responseHeaders.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    responseHeaders.set("X-Frame-Options", "DENY");
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    responseHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
    responseHeaders.set("Content-Security-Policy-Report-Only", "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
    const location = responseHeaders.get("location");
    if (location) {
      try {
        const redirect = new URL(location);
        // Compare the parsed origin, never a string prefix: a lookalike host must not be rewritten.
        if (redirect.origin === new URL(apiOrigin).origin) {
          responseHeaders.set("location", `${url.origin}${redirect.pathname}${redirect.search}${redirect.hash}`);
        }
      } catch {
        // A relative or malformed Location is left as the upstream sent it.
      }
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  };

  if (!cache || !key) return upstreamFetch();

  const hit = await cache.match(key);
  if (hit) {
    const storedAt = Number(hit.headers.get(STORED_AT_HEADER) || 0);
    const fresh = Number.isFinite(storedAt) && Date.now() - storedAt < JOBS_CACHE_FRESH_MS;
    const served = new Response(hit.body, { status: hit.status, headers: new Headers(hit.headers) });
    served.headers.delete(STORED_AT_HEADER);
    served.headers.set(CACHE_HEADER, fresh ? "hit" : "stale");
    if (!fresh) {
      // Serve the stale copy now and refresh behind the response, so the next visitor gets a fresh one.
      context.waitUntil((async () => {
        const refreshed = await upstreamFetch();
        if (refreshed.status === 200 && !refreshed.headers.has("set-cookie")) {
          const store = new Headers(refreshed.headers);
          store.set(STORED_AT_HEADER, String(Date.now()));
          await cache.put(key, new Response(refreshed.clone().body, { status: refreshed.status, headers: store }));
        }
      })().catch(() => undefined));
    }
    return served;
  }

  const response = await upstreamFetch();
  if (response.status === 200 && !response.headers.has("set-cookie")) {
    const store = new Headers(response.headers);
    store.set(STORED_AT_HEADER, String(Date.now()));
    context.waitUntil(cache.put(key, new Response(response.clone().body, { status: response.status, headers: store })).catch(() => undefined));
  }
  const served = new Response(response.body, { status: response.status, headers: new Headers(response.headers) });
  served.headers.set(CACHE_HEADER, "miss");
  return served;
};
