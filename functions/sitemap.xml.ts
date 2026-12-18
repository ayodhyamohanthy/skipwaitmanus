// Dynamic sitemap for skipwait.me: public pages plus live jobs and
// opportunities, generated on each request from the API. Replaces the SPA
// HTML fallback that crawlers previously received at /sitemap.xml.
import { COMPANY_SEO_ENABLED, COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES, createCompanySeoPublicationPageSchema, type CompanySeoPublication } from "../shared/companySeo";
import { SITEMAP_STATIC_ROUTES, buildSitemapXml, companySitemapEntries, companySeoSitemapEntries, jobSitemapEntries } from "../shared/sitemap";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** 10,000 ids per read, 50,000 ids in total: five reads at most, one file, no index needed. */
const SITEMAP_JOB_PAGES = 5;
/** SEO-company-edge: bounded feed pagination and per-request deadline. */
const SEO_FEED_MAX_PAGES = 100;
const SEO_FEED_DEADLINE_MS = 8_000;

export const STATIC_ROUTES = SITEMAP_STATIC_ROUTES;

type PublicationPage = { publications: CompanySeoPublication[]; nextCursor: string | null };
type PublicationPageRead = { ok: true; page: PublicationPage } | { ok: false; note: string };

async function fetchPublicationPage(apiOrigin: string, cursor: string | null, nowMs: number): Promise<PublicationPageRead> {
  const path = `/api/company-seo/publications${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`;
  const url = `${apiOrigin}${path}`;
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "skipwait-sitemap/1.0 (+https://skipwait.me/sitemap.xml)" },
      redirect: "manual",
      signal: AbortSignal.timeout(SEO_FEED_DEADLINE_MS),
    });
    if (!response.ok) {
      console.error(`[sitemap] company SEO publications fetch failed: HTTP ${response.status} from ${url}`);
      return { ok: false, note: `http-${response.status}` };
    }
    const declared = response.headers.get("content-length");
    if (declared !== null && Number(declared) > COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES) {
      console.error(`[sitemap] company SEO publications response too large from ${url}`);
      return { ok: false, note: "oversized" };
    }
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES) {
      console.error(`[sitemap] company SEO publications response too large from ${url}`);
      return { ok: false, note: "oversized" };
    }
    let payload: unknown;
    try { payload = JSON.parse(text); } catch {
      console.error(`[sitemap] company SEO publications response is not JSON from ${url}`);
      return { ok: false, note: "invalid" };
    }
    const parsed = createCompanySeoPublicationPageSchema(() => nowMs).safeParse(payload);
    if (!parsed.success) {
      console.error(`[sitemap] company SEO publications response failed validation from ${url}`);
      return { ok: false, note: "invalid" };
    }
    return { ok: true, page: { publications: parsed.data.publications, nextCursor: parsed.data.nextCursor } };
  } catch (error) {
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    console.error(`[sitemap] company SEO publications fetch ${timeout ? "timed out" : "threw"}: ${error instanceof Error ? error.message : String(error)} (${url})`);
    return { ok: false, note: timeout ? "timeout" : "threw" };
  }
}

/** One bounded feed read for the whole company inventory; a failed or
 * incomplete feed is omitted and reported, never filled from seed data. */
async function readCompanySeoPublications(apiOrigin: string, nowMs: number): Promise<{ publications: CompanySeoPublication[]; note: string }> {
  const publications: CompanySeoPublication[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < SEO_FEED_MAX_PAGES; page += 1) {
    const read = await fetchPublicationPage(apiOrigin, cursor, nowMs);
    if (!read.ok) return { publications: [], note: read.note };
    publications.push(...read.page.publications);
    if (read.page.nextCursor === null) return { publications, note: "ok" };
    if (read.page.nextCursor === cursor || seen.has(read.page.nextCursor)) {
      console.error("[sitemap] company SEO publications cursor repeated");
      return { publications: [], note: "invalid" };
    }
    seen.add(read.page.nextCursor);
    cursor = read.page.nextCursor;
  }
  console.error("[sitemap] company SEO publications exceeded its page bound");
  return { publications: [], note: "capped" };
}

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

  let companyCount = 0;
  let companiesNote: string;
  if (COMPANY_SEO_ENABLED) {
    // SEO-company-edge: one typed publication feed, never the unfiltered
    // directory list. Failed/expired inventory is omitted and reported.
    const nowMs = Date.now();
    const feed = await readCompanySeoPublications(apiOrigin, nowMs);
    companiesNote = `seo:${feed.note}`;
    if (feed.note === "ok") {
      const companyEntries = companySeoSitemapEntries(feed.publications, nowMs);
      urls.push(...companyEntries);
      companyCount = companyEntries.length;
    }
  } else {
    // Listed company pages (/explore/<slug>): each is a real, linkable page,
    // so every card in the directory is an anchor a crawler can follow.
    const companiesRead = await fetchJson("/api/companies", "companies");
    companiesNote = companiesRead.note;
    if (companiesRead.payload) {
      const payload = companiesRead.payload as { companies?: Array<{ slug?: string }> };
      const companyEntries = companySitemapEntries(origin, payload.companies ?? []);
      urls.push(...companyEntries);
      companyCount = companyEntries.length;
    }
  }

  const body = buildSitemapXml(urls, `jobs=${jobCount} (${jobsNote}), companies=${companyCount} (${companiesNote}), api=${apiOrigin}`);
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
};
