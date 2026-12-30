// JOBS-sitemap-split (D-60000): the catalog passed the 50,000-URL limit of one sitemap file, so the
// jobs sitemap is split across child files under the index. /sitemap-jobs-2.xml is the second page
// (the overflow past page 1, /sitemap-jobs.xml). Pages answers this zone first, so this edge handler
// proxies the child to the container through the API service binding like the other children.
import { proxySitemapChild } from "../shared/sitemapChildProxy";

export const onRequest: PagesFunction<{ API?: { fetch: (input: Request) => Promise<Response> } }> =
  context => proxySitemapChild(context.request, context.env);
