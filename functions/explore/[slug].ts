// AGENT-READ-company-pages (D-443, D-445): /explore/<slug> answers a plain fetch with the company's real
// facts (name, blurb, whether verified employees have joined, open jobs, request link, JSON-LD) instead of
// the home page's HTML, so search engines, AI assistants and agents can read it. The app still mounts over
// it for people. Every failure falls back to exactly today's response; nothing here can break the page.
import { COMPANY_PAGE_SLUG, companyPageCompanySchema, companyPageJobsSchema, companyPageOpeningsSchema, renderCompanyPage, type CompanyPageJob, type CompanyPageOpening } from "../../shared/companyPageHtml";
import { companyDetailResponseSchema } from "../../shared/companies";
import { z } from "zod";

/**
 * A Pages Function's own fetch to https://skipwait.me/api/... never reaches the API Worker (Cloudflare does not
 * run another Worker's route for a same-zone subrequest, so it answered 404 for every company on Dec 2). The
 * `API` service binding (wrangler.toml) calls the API Worker directly; the canonical URL it receives passes
 * src/worker.ts's host check. Without the binding, the configured origin is tried, and any failure serves the
 * page unchanged.
 */
const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx); index.html holds the landing page. */
export const APP_SHELL_PATH = "/app-shell";
const API_TIMEOUT_MS = 2500;

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };

async function readJson(api: Fetcher | undefined, url: string): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await (api ? api.fetch(url, init()) : fetch(url, init()));
    if (response.status === 404) return { status: 404, body: null };
    if (!response.ok) return { status: response.status, body: null };
    return { status: 200, body: await response.json() };
  } catch {
    return null;
  }
}

function init(): RequestInit {
  return { headers: { accept: "application/json", "user-agent": "skipwait-company-page/1.0 (+https://skipwait.me/llms.txt)" }, signal: AbortSignal.timeout(API_TIMEOUT_MS) };
}

export const onRequest: PagesFunction<Env> = async context => {
  const slug = String(context.params.slug ?? "");
  if (!COMPANY_PAGE_SLUG.test(slug) || context.request.method !== "GET" || !context.env.ASSETS) return context.next();
  // Through the binding the URL must be the canonical one the API Worker accepts.
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const base = `${apiOrigin}/api/companies/${encodeURIComponent(slug)}`;

  const [shellResponse, companyRead, jobsRead, openingsRead] = await Promise.all([
    context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null),
    readJson(context.env.API, base),
    readJson(context.env.API, `${base}/jobs`),
    readJson(context.env.API, `${base}/opportunities`),
  ]);

  // Never trust a non-success answer enough to change the page's status: on Dec 2 an unreachable API answered 404
  // for every company and turned real company pages into 404s. Anything but a parsed company serves today's page.
  const company = z.object({ company: companyPageCompanySchema }).safeParse(companyRead?.body);
  if (!shellResponse?.ok || !company.success || company.data.company.slug !== slug) {
    // EXPLORE-clean-slugs (0149): a company address that was renamed answers 301 to the address that
    // replaced it, so a link indexed or shared before the rename still lands on the company.
    const aliasRead = await readJson(context.env.API, `${apiOrigin}/api/companies/${encodeURIComponent(slug)}/alias`);
    const alias = z.object({ slug: z.string().regex(COMPANY_PAGE_SLUG) }).safeParse(aliasRead?.body);
    if (alias.success && alias.data.slug !== slug) {
      return new Response(null, {
        status: 301,
        headers: { location: new URL(`/explore/${alias.data.slug}`, context.request.url).toString(), "cache-control": "public, max-age=300" },
      });
    }
    console.error(`[company-page] fell back for ${slug}: shell=${shellResponse?.status ?? "error"} company=${companyRead?.status ?? "error"}`);
    return context.next();
  }
  const jobsParsed = jobsRead?.status === 200 ? companyPageJobsSchema.safeParse(jobsRead.body) : null;
  const jobs: CompanyPageJob[] | null = jobsParsed?.success ? jobsParsed.data : null;
  // RULES-ask (D-517): employee-posted roles and their rules, readable without JavaScript.
  const openingsParsed = openingsRead?.status === 200 ? companyPageOpeningsSchema.safeParse(openingsRead.body) : null;
  const openings: CompanyPageOpening[] | null = openingsParsed?.success ? openingsParsed.data : null;

  // Reuse only the existing public response, never request cookies or personalized data. Incomplete
  // details still produce the established readable HTML, but cannot become a client placeholder.
  const detail = companyDetailResponseSchema.safeParse(companyRead?.body);
  const snapshot = detail.success && detail.data.company.slug === slug ? detail.data : undefined;
  const html = renderCompanyPage(await shellResponse.text(), company.data.company, jobs, snapshot, openings);
  if (!html) {
    console.error(`[company-page] fell back for ${slug}: app shell is not the expected template`);
    return context.next();
  }
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "company" },
  });
};
