// Sitemap index for skipwait.me (SEARCH-job-pages-pages, D-545). Production serves this and its
// child sitemaps from the API container through the Worker; this Pages Function keeps the
// fallback shape. Page URLs live in /sitemap-pages.xml and job URLs in the jobs child files
// (/sitemap-jobs.xml, /sitemap-jobs-2.xml, JOBS-sitemap-split D-60000) so each can be managed and
// withdrawn independently. Static routes stay exported for the coverage tests.
import { SITEMAP_STATIC_ROUTES, buildSitemapIndexXml } from "../shared/sitemap";
import { sitemapChildLocations, sitemapIndexNote } from "../shared/sitemapChildren";

const DEFAULT_API_ORIGIN = "https://skipwait.me";

export const STATIC_ROUTES = SITEMAP_STATIC_ROUTES;

export const onRequest: PagesFunction<{ API_ORIGIN?: string }> = async context => {
  const origin = new URL(context.request.url).origin;
  const apiOrigin = context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  // SEARCH-sitemap-children: the children come from the shared list the edge handlers are keyed on, so the
  // index and the paths that answer it cannot drift apart again.
  const children = sitemapChildLocations(origin);
  const body = buildSitemapIndexXml(children, `${sitemapIndexNote()}, api=${apiOrigin}`);
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
};
