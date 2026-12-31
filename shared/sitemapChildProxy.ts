// SEARCH-sitemap-children (owner, 28 Dec 2026): a child sitemap is served by the container, which reads
// its own database, and reached from the edge through the API service binding.
//
// A same-zone fetch from a Pages Function never reaches the Worker's route: it loops back into the Pages
// project and answers 404 (the silent failure QA found on /sitemap.xml). The binding is the only route to
// the container, so without it this answers 503 rather than serving an empty or a looping sitemap.
//
// JOBS-sitemap-latency: skipwait.me routes the child paths to the API Worker (wrangler.jsonc), so the
// Worker owns the production edge cache; the Pages Function reuses the same helper for its route.
import { isSitemapChildPath } from "./sitemapChildren";

/** The Worker accepts only its own public hosts, so the binding is called on the canonical origin. */
const CANONICAL_ORIGIN = "https://skipwait.me";
export const SITEMAP_CHILD_CACHE_SECONDS = 3_600;
const STORED_AT_HEADER = "x-sitemap-stored-at";
// The Worker Cache API entry already answers repeats within the published max-age=3600; keep Cloudflare's
// outer CDN cache from caching the bare path with its 4-hour Browser Cache TTL (which rewrote max-age=14400).
const OUTER_CACHE_HEADER = "cloudflare-cdn-cache-control";
const OUTER_CACHE_VALUE = "no-store";

export type SitemapChildCache = {
  match: (request: Request) => Promise<Response | undefined>;
  put: (request: Request, response: Response) => Promise<void>;
};

export type SitemapChildCacheContext = {
  /** Test seam; production uses the runtime's default Cache API. */
  cache?: SitemapChildCache;
  /** Deploy/build id namespaces the edge cache so a deploy never serves the previous build's child. */
  buildId?: string;
  waitUntil?: (promise: Promise<unknown>) => void;
  now?: () => number;
};

type SitemapChildEnv = {
  API?: { fetch: (input: Request) => Promise<Response> };
  /** Deploy id namespaces the Pages edge cache so a deploy never serves the previous build's child. */
  CF_PAGES_COMMIT_SHA?: string;
  /** Test seam; production uses the runtime's default Cache API. */
  cache?: SitemapChildCache;
};

export const defaultSitemapCache = (): SitemapChildCache | undefined => {
  const cache = (globalThis as { caches?: { default?: SitemapChildCache } }).caches?.default;
  return cache && typeof cache.match === "function" && typeof cache.put === "function" ? cache : undefined;
};

const unavailable = () => new Response("Sitemap temporarily unavailable\n", {
  status: 503,
  headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
});

const etagFor = async (body: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return `"${hex.slice(0, 32)}"`;
};

/** A matching If-None-Match answers 304 with the cached body's validators. */
const notModified = (request: Request, response: Response): Response | null => {
  const etag = response.headers.get("etag");
  if (!etag) return null;
  const candidates = (request.headers.get("if-none-match") ?? "").split(",").map(value => value.trim());
  const matches = candidates.some(value => value === "*" || value.replace(/^W\//, "") === etag.replace(/^W\//, ""));
  if (!matches) return null;
  return new Response(null, {
    status: 304,
    headers: {
      etag,
      "cache-control": response.headers.get("cache-control") ?? `public, max-age=${SITEMAP_CHILD_CACHE_SECONDS}`,
      [OUTER_CACHE_HEADER]: OUTER_CACHE_VALUE,
    },
  });
};

export function sitemapChildCacheKey(pathname: string, buildId: string): Request {
  return new Request(`${CANONICAL_ORIGIN}/__edge-cache${pathname}${buildId ? `?build=${encodeURIComponent(buildId)}` : ""}`, { method: "GET" });
}

/**
 * Serve a sitemap child from the edge cache when possible, bounded by the published max-age=3600.
 * The caller supplies `fetchUpstream` (the container fetch) so the Worker and the Pages Function
 * share one cache contract. A failed build note is served but never cached.
 */
export async function serveEdgeCachedSitemapChild(
  request: Request,
  context: SitemapChildCacheContext,
  fetchUpstream: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" || !isSitemapChildPath(url.pathname)) return fetchUpstream();
  const cache = context.cache ?? defaultSitemapCache();
  const key = sitemapChildCacheKey(url.pathname, context.buildId ?? "");
  const now = context.now ?? (() => Date.now());
  if (cache) {
    let hit: Response | undefined;
    try { hit = await cache.match(key); } catch { hit = undefined; }
    if (hit) {
      const storedAt = Number(hit.headers.get(STORED_AT_HEADER) || 0);
      const fresh = Number.isFinite(storedAt) && now() - storedAt < SITEMAP_CHILD_CACHE_SECONDS * 1000;
      if (fresh) {
        const headers = new Headers(hit.headers);
        headers.delete(STORED_AT_HEADER);
        headers.set(OUTER_CACHE_HEADER, OUTER_CACHE_VALUE);
        const served = new Response(hit.body, { status: hit.status, headers });
        return notModified(request, served) ?? served;
      }
      hit.body?.cancel().catch(() => undefined);
    }
  }
  let upstream: Response;
  try {
    upstream = await fetchUpstream();
  } catch {
    return unavailable();
  }
  if (upstream.status !== 200) {
    await upstream.body?.cancel().catch(() => undefined);
    return unavailable();
  }
  const body = await upstream.text();
  const headers = new Headers(upstream.headers);
  headers.set("content-type", "application/xml; charset=utf-8");
  headers.set("cache-control", `public, max-age=${SITEMAP_CHILD_CACHE_SECONDS}`);
  headers.set("etag", await etagFor(body));
  // A failed build still answers the empty-with-error note as today, but is never kept for an hour.
  if (cache && !/\((?:error|unavailable)\)/.test(body)) {
    const storeHeaders = new Headers(headers);
    storeHeaders.set(STORED_AT_HEADER, String(now()));
    const store = cache.put(key, new Response(body, { status: 200, headers: storeHeaders }));
    try {
      if (context.waitUntil) context.waitUntil(store.catch(() => undefined));
      else await store;
    } catch { /* cache write failure still serves the fresh child */ }
  }
  const servedHeaders = new Headers(headers);
  servedHeaders.set(OUTER_CACHE_HEADER, OUTER_CACHE_VALUE);
  const response = new Response(body, { status: 200, headers: servedHeaders });
  return notModified(request, response) ?? response;
}

export async function proxySitemapChild(request: Request, env: SitemapChildEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!isSitemapChildPath(url.pathname)) {
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const target = `${CANONICAL_ORIGIN}${url.pathname}`;
  const init = { method: "GET", headers: { accept: "application/xml" }, redirect: "manual" as const };
  const buildId = typeof env.CF_PAGES_COMMIT_SHA === "string" ? env.CF_PAGES_COMMIT_SHA.trim() : "";
  return serveEdgeCachedSitemapChild(request, { cache: env.cache, buildId }, async () => (
    env.API ? env.API.fetch(new Request(target, init)) : fetch(target, init)
  ));
}
