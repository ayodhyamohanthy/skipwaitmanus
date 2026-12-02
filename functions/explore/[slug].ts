// AGENT-READ-company-pages (D-443, D-445): /explore/<slug> answers a plain fetch with the company's real
// facts (name, blurb, whether verified employees have joined, open jobs, request link, JSON-LD) instead of
// the home page's HTML, so search engines, AI assistants and agents can read it. The app still mounts over
// it for people. Every failure falls back to exactly today's response; nothing here can break the page.
import { COMPANY_PAGE_SLUG, companyPageCompanySchema, companyPageJobsSchema, renderCompanyPage, type CompanyPageJob } from "../../shared/companyPageHtml";

/**
 * The same API origin the /api proxy uses (functions/api/[[path]].ts). A Pages Function's own fetch to
 * https://skipwait.me/api/... does not reach the API container (it answered 404 for every company on Dec 2),
 * so the configured origin comes first; without one, the page is served unchanged.
 */
const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx); index.html holds the landing page. */
export const APP_SHELL_PATH = "/app-shell";
const API_TIMEOUT_MS = 2500;

type Env = { API_ORIGIN?: string; ASSETS?: { fetch: (input: Request | URL | string) => Promise<Response> } };

async function readJson(url: string): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "skipwait-company-page/1.0 (+https://skipwait.me/llms.txt)" }, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (response.status === 404) return { status: 404, body: null };
    if (!response.ok) return { status: response.status, body: null };
    return { status: 200, body: await response.json() };
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction<Env> = async context => {
  const slug = String(context.params.slug ?? "");
  if (!COMPANY_PAGE_SLUG.test(slug) || context.request.method !== "GET" || !context.env.ASSETS) return context.next();
  const apiOrigin = context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const base = `${apiOrigin}/api/companies/${encodeURIComponent(slug)}`;

  const [shellResponse, companyRead, jobsRead] = await Promise.all([
    context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null),
    readJson(base),
    readJson(`${base}/jobs`),
  ]);

  // Never trust a non-success answer enough to change the page's status: on Dec 2 an unreachable API answered 404
  // for every company and turned real company pages into 404s. Anything but a parsed company serves today's page.
  const company = companyPageCompanySchema.safeParse((companyRead?.body as { company?: unknown } | null)?.company);
  if (!shellResponse?.ok || !company.success) {
    console.error(`[company-page] fell back for ${slug}: shell=${shellResponse?.status ?? "error"} company=${companyRead?.status ?? "error"}`);
    return context.next();
  }
  const jobsParsed = jobsRead?.status === 200 ? companyPageJobsSchema.safeParse(jobsRead.body) : null;
  const jobs: CompanyPageJob[] | null = jobsParsed?.success ? jobsParsed.data : null;

  const html = renderCompanyPage(await shellResponse.text(), company.data, jobs);
  if (!html) {
    console.error(`[company-page] fell back for ${slug}: app shell is not the expected template`);
    return context.next();
  }
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "company" },
  });
};
