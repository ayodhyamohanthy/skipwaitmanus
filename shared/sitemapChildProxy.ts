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

type SitemapChildEnv = { API?: { fetch: (input: Request) => Promise<Response> } };

const unavailable = () => new Response("Sitemap temporarily unavailable\n", {
  status: 503,
  headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
});

export async function proxySitemapChild(request: Request, env: SitemapChildEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!isSitemapChildPath(url.pathname)) {
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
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
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": `public, max-age=${SITEMAP_CHILD_CACHE_SECONDS}` },
  });
}
