// Dynamic sitemap for skipwait.me: public pages plus live jobs and
// opportunities, generated on each request from the API. Replaces the SPA
// HTML fallback that crawlers previously received at /sitemap.xml.
import { SITEMAP_STATIC_ROUTES, buildSitemapXml, companySitemapEntries, jobSitemapEntries } from "../shared/sitemap";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** 10,000 ids per read, 50,000 ids in total: five reads at most, one file, no index needed. */
const SITEMAP_JOB_PAGES = 5;

export const STATIC_ROUTES = SITEMAP_STATIC_ROUTES;


export const onRequest: PagesFunction<{ API_ORIGIN?: string }> = async (context) => {
  const origin = new URL(context.request.url).origin;
  const apiOrigin = context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  // Static routes omit <lastmod>: faking "today" on every request would make
  // crawlers re-validate static pages daily. Change dates only where the API
  // provides them; the sitemap stays honest and stable otherwise.
  const urls = STATIC_ROUTES.map(route => ({ loc: `${origin}${route.path}`, changefreq: route.changefreq, priority: route.priority }));

  // Live API reads must never fail silently: a sitemap that quietly drops
  // every job and company is worse than a loud one. Failures are logged and
  // stamped into the XML comment so a curl can see exactly what happened.
  const fetchJson = async (path: string, label: string): Promise<{ payload: Record<string, unknown> | null; note: string }> => {
    const url = `${apiOrigin}${path}`;
    try {
      const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "skipwait-sitemap/1.0 (+https://skipwait.me/sitemap.xml)" } });
      if (!response.ok) {
        console.error(`[sitemap] ${label} fetch failed: HTTP ${response.status} from ${url}`);
        return { payload: null, note: `http-${response.status}` };
      }
      return { payload: (await response.json()) as Record<string, unknown>, note: "ok" };
    } catch (error) {
      console.error(`[sitemap] ${label} fetch threw: ${error instanceof Error ? error.message : String(error)} (${url})`);
      return { payload: null, note: "threw" };
    }
  };

  // Only job detail URLs are listed. Opportunity Wall deep links
  // (/wall?opening=<id>) canonicalise back to /wall, so listing them would
  // spend crawl budget on near-duplicates of one page.
  //
  // SEARCH-sitemap-catalog-jobs: the jobs come from the catalog, not the legacy
  // /api/jobs table (which reads zero). /api/jobs/sitemap returns the same
  // eligibility the jobs page shows — open roles, a listed company, a verified
  // source — 10,000 ids per read, newest first, and caps the total at 50,000 so
  // one file can never grow past the sitemap limit.
  const sitemapJobs: Array<{ id: number; lastmod: string | null }> = [];
  let jobsNote = "ok";
  let jobsTotal = 0;
  for (let page = 0; page < SITEMAP_JOB_PAGES; page += 1) {
    const read = await fetchJson(`/api/jobs/sitemap?page=${page}`, "jobs");
    if (!read.payload) { jobsNote = read.note; break; }
    const payload = read.payload as { total?: number; jobs?: Array<{ id?: number; lastmod?: string | null }> };
    const batch = (payload.jobs ?? []).filter((job): job is { id: number; lastmod?: string | null } => typeof job.id === "number");
    sitemapJobs.push(...batch.map(job => ({ id: job.id, lastmod: job.lastmod ?? null })));
    jobsTotal = typeof payload.total === "number" ? payload.total : sitemapJobs.length;
    if (batch.length === 0 || sitemapJobs.length >= jobsTotal) break;
  }
  const jobEntries = jobSitemapEntries(origin, sitemapJobs);
  urls.push(...jobEntries);
  const jobCount = jobEntries.length;
  if (jobsTotal > jobCount) jobsNote = `${jobsNote}, capped=${jobCount} of ${jobsTotal}`;

  // Listed company pages (/explore/<slug>): each is a real, linkable page,
  // so every card in the directory is an anchor a crawler can follow.
  const companiesRead = await fetchJson("/api/companies", "companies");
  let companyCount = 0;
  if (companiesRead.payload) {
    const payload = companiesRead.payload as { companies?: Array<{ slug?: string }> };
    const companyEntries = companySitemapEntries(origin, payload.companies ?? []);
    urls.push(...companyEntries);
    companyCount = companyEntries.length;
  }

  const body = buildSitemapXml(urls, `jobs=${jobCount} (${jobsNote}), companies=${companyCount} (${companiesRead.note}), api=${apiOrigin}`);
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
};
