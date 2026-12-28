// SEARCH-sitemap-children (owner, 28 Dec 2026): one list of the child sitemaps the index names.
//
// The index, the container's routes and the edge proxies all read this list. On 28 Dec 2026 they did
// not: the index answered 200 and named /sitemap-pages.xml and /sitemap-jobs.xml, the container served
// both, and the edge answered both with a 404 and the app shell - for a browser user agent and for
// Googlebot. The site published no URLs to a crawler at all, and every test in the repository was green
// because nothing asserted that the paths the index names are paths something answers.
export const SITEMAP_CHILD_PATHS = ["/sitemap-pages.xml", "/sitemap-jobs.xml"] as const;
export type SitemapChildPath = (typeof SITEMAP_CHILD_PATHS)[number];

export const isSitemapChildPath = (pathname: string): pathname is SitemapChildPath =>
  (SITEMAP_CHILD_PATHS as readonly string[]).includes(pathname);

/** The index's <sitemap> entries, built from the same list, so a rename cannot land on one side only. */
export const sitemapChildLocations = (origin: string): { loc: string }[] =>
  SITEMAP_CHILD_PATHS.map(path => ({ loc: `${origin}${path}` }));
