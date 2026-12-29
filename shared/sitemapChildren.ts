// SEARCH-sitemap-children (owner, 28 Dec 2026): one list of the child sitemaps the index names.
//
// The index, the container's routes and the edge proxies all read this list. On 28 Dec 2026 they did
// not: the index answered 200 and named /sitemap-pages.xml and /sitemap-jobs.xml, the container served
// both, and the edge answered both with a 404 and the app shell - for a browser user agent and for
// Googlebot. The site published no URLs to a crawler at all, and every test in the repository was green
// because nothing asserted that the paths the index names are paths something answers.
//
// JOBS-sitemap-split (D-60000, 30 Dec 2026): the catalog passed the 50,000-URL limit of one sitemap
// file, so the jobs sitemap is split across child files under the same index. /sitemap-jobs.xml stays
// page 1 and /sitemap-jobs-2.xml holds the overflow; each file holds at most 50,000 URLs. Every path
// in this list has a Pages Function (functions/<path>.ts) and a Worker route on both zones.
export const SITEMAP_PAGES_CHILD_PATH = "/sitemap-pages.xml";
export const SITEMAP_JOB_CHILD_PATHS = ["/sitemap-jobs.xml", "/sitemap-jobs-2.xml"] as const;
export const SITEMAP_CHILD_PATHS = [SITEMAP_PAGES_CHILD_PATH, ...SITEMAP_JOB_CHILD_PATHS] as const;
export type SitemapChildPath = (typeof SITEMAP_CHILD_PATHS)[number];
export type SitemapJobChildPath = (typeof SITEMAP_JOB_CHILD_PATHS)[number];

export const isSitemapChildPath = (pathname: string): pathname is SitemapChildPath =>
  (SITEMAP_CHILD_PATHS as readonly string[]).includes(pathname);

/** The 0-based page of the jobs sitemap a child path serves (0 = /sitemap-jobs.xml), or undefined for the pages child. */
export const sitemapJobChildIndex = (pathname: string): number | undefined => {
  const index = (SITEMAP_JOB_CHILD_PATHS as readonly string[]).indexOf(pathname);
  return index >= 0 ? index : undefined;
};

/** The index's <sitemap> entries, built from the same list, so a rename cannot land on one side only. */
export const sitemapChildLocations = (origin: string): { loc: string }[] =>
  SITEMAP_CHILD_PATHS.map(path => ({ loc: `${origin}${path}` }));

/** The index's live note: the pages child and every jobs child, from the same list. */
export const sitemapIndexNote = (): string =>
  `pages=${SITEMAP_PAGES_CHILD_PATH}, jobs=${SITEMAP_JOB_CHILD_PATHS.join(",")}`;
