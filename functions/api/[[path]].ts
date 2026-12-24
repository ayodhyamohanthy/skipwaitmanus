// Pages Function: proxies every /api/* request from skipwait.me to the API
// server (Cloudflare Containers). Keeps frontend and API same-origin so
// cookies, WorkOS redirects, and CORS all work without extra domains.
//
// PERF-jobs-cold (19 Dec 2026): the default first page of /api/jobs/results is
// the one read every visitor makes, and it was reaching the container every
// time (cf-cache-status: DYNAMIC, 3.5 s cold, about 0.9 s warm). The shared
// edge cache in shared/edgeJobsCache.ts keeps that one response for 60 seconds,
// serves it stale while it refreshes in the background, and keys it on the
// build id so a deploy busts it. On skipwait.me the API Worker (src/worker.ts)
// serves /api/* and uses the same shared cache; this Pages Function keeps the
// same contract for the Pages route.
import {
  JOBS_CACHE_FRESH_MS, JOBS_CACHE_QUERY_KEYS, JOBS_RESULTS_PATH,
  isDefaultJobsResultsRequest, isPersonalisedRequest, serveEdgeCachedJobs,
} from "../../shared/edgeJobsCache";

export { JOBS_CACHE_FRESH_MS, JOBS_CACHE_QUERY_KEYS, JOBS_RESULTS_PATH, isDefaultJobsResultsRequest, isPersonalisedRequest };

const DEFAULT_API_ORIGIN = "https://skipwaitmanus.ayodhya-711.workers.dev";

export const onRequest: PagesFunction<{ API_ORIGIN?: string; CF_PAGES_COMMIT_SHA?: string }> = async (context) => {
  const url = new URL(context.request.url);
  const apiOrigin = context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const target = `${apiOrigin}${url.pathname}${url.search}`;
  const headers = new Headers(context.request.headers);
  headers.set("x-forwarded-host", url.hostname);
  headers.delete("host");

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

  return serveEdgeCachedJobs(context.request, {
    buildId: context.env.CF_PAGES_COMMIT_SHA || "dev",
    waitUntil: promise => context.waitUntil(promise),
  }, upstreamFetch);
};
