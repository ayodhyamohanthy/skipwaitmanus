// JOBS-numbered-pages (D-612, D-443): server-rendered /jobs HTML so crawlers and agents without JavaScript read the
// same 50-role page, total count and numbered page links the app renders. Every failure falls back to today's page.
import { buildJobsResultsSearch, jobsResultsPageCount, jobsResultsPageOffset, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsFilters, type JobsResultsResponse } from "../../shared/jobsResults";
import { renderJobsListPage } from "../../shared/jobsListPageHtml";
import { readPublicPageJson } from "../../shared/publicPageRead";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/**
 * Refs #3528: the /jobs route shell the build saves (scripts/prerender-public-pages.tsx): the pristine
 * template with the /jobs lazy page graph (JobExplorer, JobsResultsPage) preloaded. The generic
 * /app-shell carries the company-page graph instead, so serving it here made the search form wait
 * for the entry and page chunks one slow-4G round trip after another.
 */
export const JOBS_SHELL_PATH = "/jobs-shell";

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };
type Context = Parameters<PagesFunction<Env>>[0];

async function readResults(env: Env, apiOrigin: string, filters: JobsResultsFilters, offset: number): Promise<JobsResultsResponse | null> {
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  params.set("offset", String(offset));
  const target = `${apiOrigin}/api/jobs/results?${params}`;
  const read = await readPublicPageJson({
    url: target, schema: jobsResultsResponseSchema, fetcher: env.API,
    headers: { "user-agent": "skipwait-jobs-page/1.0 (+https://skipwait.me/llms.txt)" },
  });
  return read.ok ? read.data : null;
}

/** Serves today's page, says it is a fallback and keeps a hiccup from being cached for 30 s. */
async function fallback(context: Context, message: string): Promise<Response> {
  console.error(message);
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-skipwait-snapshot-fallback", "1");
  return new Response(context.request.method === "HEAD" ? null : response.body, { status: response.status, statusText: response.statusText, headers });
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return context.next();
  const url = new URL(context.request.url);
  const state = readJobsResultsUrl(url.search);
  // A malformed /jobs link keeps today's response; the app renders its own reset message.
  if (state.error) return context.next();
  if (!context.env?.ASSETS) return context.next();
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const shellPromise = context.env.ASSETS.fetch(new URL(JOBS_SHELL_PATH, context.request.url)).catch(() => null);
  let page = state.page;
  let results = await readResults(context.env, apiOrigin, state.filters, jobsResultsPageOffset(page));
  if (results === null) return fallback(context, `[jobs-page] fell back: results unreadable for page ${page}`);
  // A page past the end shows the last page (D-612).
  const lastPage = jobsResultsPageCount(results.total);
  if (page > lastPage) {
    page = lastPage;
    const clamped = await readResults(context.env, apiOrigin, state.filters, jobsResultsPageOffset(page));
    if (clamped === null) return fallback(context, `[jobs-page] fell back: last page ${lastPage} unreadable`);
    results = clamped;
  }
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (shell === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell unreadable`);
  const html = renderJobsListPage(shell, results, state.filters, state.selectedId, page);
  if (html === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell is not the expected template`);
  return new Response(context.request.method === "HEAD" ? null : html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=30", "x-skipwait-snapshot": "jobs" },
  });
};
