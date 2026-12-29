// SEARCH-sitemap-children (owner, 28 Dec 2026): /sitemap-pages.xml is answered here because Pages answers
// this zone first. The container has served this path all along; nothing on the edge ever asked it, so the
// index named a child that returned 404 with the app shell to a browser and to Googlebot.
import { proxySitemapChild } from "../shared/sitemapChildProxy";

export const onRequest: PagesFunction<{ API?: { fetch: (input: Request) => Promise<Response> } }> =
  context => proxySitemapChild(context.request, context.env);
