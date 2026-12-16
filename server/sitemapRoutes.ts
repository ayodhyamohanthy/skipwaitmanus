// Sitemap from the source of truth: the API container reads its own DB, so
// skipwait.me/sitemap.xml never depends on a Pages-to-Worker same-zone fetch
// (those loop back into the Pages project and 404 - the silent failure QA
// found). The Pages Function stays as the fallback shape; both build through
// shared/sitemap.ts. Failures here are loud: error log + the live note.
import type { Express, Request, Response } from "express";
import { SITEMAP_STATIC_ROUTES, buildSitemapXml, companySitemapEntries, type SitemapEntry } from "../shared/sitemap";

export type SitemapRouteDeps = {
  listCompanySlugs: () => Promise<Array<{ slug?: string }>>;
};

export function registerSitemapRoutes(app: Express, deps: SitemapRouteDeps) {
  app.get("/sitemap.xml", async (req: Request, res: Response) => {
    // The container always sits behind the Worker on https; req.protocol is
    // the internal hop, never the public scheme.
    const origin = `https://${req.get("host") ?? "skipwait.me"}`;
    const entries: SitemapEntry[] = SITEMAP_STATIC_ROUTES.map(route => ({ loc: `${origin}${route.path}`, changefreq: route.changefreq, priority: route.priority }));
    let companyCount = 0;
    let companiesNote = "db";
    // SEARCH-job-pages: no job URLs here. /jobs?job=<id> renders the same app shell with a canonical pointing at
    // /jobs, so Google treats every one of them as an alternate of one page (24,366 of them, "Discovered - currently
    // not indexed"). They come back only when a job has its own path, its own title and server-rendered content.
    //
    // The lesson, for whoever adds URLs to this file next: the roles being invisible to search was real, but we
    // shipped a URL shape before the page behind it was worth indexing, and that is what turned a gap into crawl
    // waste. A URL belongs in a sitemap only when a crawler that follows it lands on a page with its own content and
    // its own canonical, not on an app shell shared with every other URL of that shape.
    try {
      const companies = await deps.listCompanySlugs();
      const companyEntries = companySitemapEntries(origin, companies);
      entries.push(...companyEntries);
      companyCount = companyEntries.length;
    } catch (error) {
      companiesNote = "error";
      console.error("[sitemap] companies read failed:", error instanceof Error ? error.message : error);
    }
    res.set("content-type", "application/xml; charset=utf-8").set("cache-control", "public, max-age=3600");
    res.send(buildSitemapXml(entries, `jobs=0 (not listed: query-string job URLs are alternates of /jobs), companies=${companyCount} (${companiesNote}), source=api-container`));
  });
}
