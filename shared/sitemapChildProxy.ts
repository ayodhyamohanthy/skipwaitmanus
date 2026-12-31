// SEARCH-sitemap-children (owner, 28 Dec 2026): a child sitemap is served by the container, which reads
// its own database, and reached from the edge through the API service binding.
//
// A same-zone fetch from a Pages Function never reaches the Worker's route: it loops back into the Pages
// project and answers 404 (the silent failure QA found on /sitemap.xml). The binding is the only route to
// the container, so without it this answers 503 rather than serving an empty or a looping sitemap.
import { isSitemapChildPath } from "./sitemapChildren";

/** The Worker accepts only its own public hosts, so the binding is called on the canonical origin. */
const CANONICAL_ORIGIN = "https://skipwait.me";
export const SITEMAP_CHILD_CACHE_SECONDS = 3_600;

type SitemapChildCache = {
  match: (request: Request) => Promise<Response | undefined>;
  put: (request: Request, response: Response) => Promise<void>;
};

type SitemapChildEnv = {
  API?: { fetch: (input: Request) => Promise<Response> };
  /** JOBS-sitemap-latency: deploy/build id namespaces the edge cache so a deploy never serves the previous build's child. */
  CF_PAGES_COMMIT_SHA?: string;
  /** Test seam; production uses the runtime's default Cache API. */
  cache?: SitemapChildCache;
};

const defaultCache = (): SitemapChildCache | undefined => {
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
    headers: { etag, "cache-control": response.headers.get("cache-control") ?? `public, max-age=${SITEMAP_CHILD_CACHE_SECONDS}` },
  });
};

export async function proxySitemapChild(request: Request, env: SitemapChildEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!isSitemapChildPath(url.pathname)) {
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const cache = env.cache ?? defaultCache();
  const build = typeof env.CF_PAGES_COMMIT_SHA === "string" ? env.CF_PAGES_COMMIT_SHA.trim() : "";
  const cacheKey = new Request(`${CANONICAL_ORIGIN}${url.pathname}${build ? `?build=${encodeURIComponent(build)}` : ""}`, { method: "GET" });
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return notModified(request, cached) ?? cached.clone();
    } catch { /* a cache failure never breaks the sitemap */ }
  }
  const target = `${CANONICAL_ORIGIN}${url.pathname}`;
  const init = { method: "GET", headers: { accept: "application/xml" }, redirect: "manual" as const };
  let upstream: Response;
  try {
    upstream = env.API ? await env.API.fetch(new Request(target, init)) : await fetch(target, init);
  } catch {
    return unavailable();
  }
  if (upstream.status !== 200) {
    await upstream.body?.cancel().catch(() => undefined);
    return unavailable();
  }
  const body = await upstream.text();
  const response = new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": `public, max-age=${SITEMAP_CHILD_CACHE_SECONDS}`,
      etag: await etagFor(body),
    },
  });
  if (cache) {
    try { await cache.put(cacheKey, response.clone()); } catch { /* cache write failure still serves the fresh child */ }
  }
  return notModified(request, response) ?? response;
}
