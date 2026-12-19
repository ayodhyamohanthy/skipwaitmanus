// JOBS-numbered-pages (D-612, D-443): server-rendered /jobs HTML so crawlers and agents without JavaScript read the
// same 50-role page, total count and numbered page links the app renders. Every failure falls back to today's page.
// P0-jobs-page-fallback (D-645): the API read is retried once with a longer bound, and a real fallback says so
// instead of answering a 200 that claims a rendered page.
import { buildJobsResultsSearch, jobsResultsPageCount, jobsResultsPageOffset, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsFilters, type JobsResultsResponse } from "../../shared/jobsResults";
import { renderJobsListPage } from "../../shared/jobsListPageHtml";
import { PUBLIC_PAGE_READ_BOUNDS, publicPageFallback, readPublicPageJson } from "../../shared/publicPageRead";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx). */
export const APP_SHELL_PATH = "/app-shell";
const READ_HEADERS = { accept: "application/json", "user-agent": "skipwait-jobs-page/1.0 (+https://skipwait.me/llms.txt)" };

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };

async function readResults(env: Env, apiOrigin: string, filters: JobsResultsFilters, offset: number): Promise<JobsResultsResponse | null> {
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  params.set("offset", String(offset));
  const target = `${apiOrigin}/api/jobs/results?${params}`;
  const read = await readPublicPageJson(env.API, target, { ...PUBLIC_PAGE_READ_BOUNDS, headers: READ_HEADERS });
  if (read === null) return null;
  const parsed = jobsResultsResponseSchema.safeParse(read.json);
  return parsed.success ? parsed.data : null;
}

/** The shell as this fallback must answer it, or null when it could not be read. */
async function fallbackShell(shellPromise: Promise<Response | null>): Promise<string | null> {
  const shellResponse = await shellPromise.then(response => response, () => null);
  return shellResponse?.ok ? shellResponse.text().catch(() => null) : null;
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return context.next();
  const url = new URL(context.request.url);
  const state = readJobsResultsUrl(url.search);
  // A malformed /jobs link keeps today's response; the app renders its own reset message.
  if (state.error) return context.next();
  if (!context.env?.ASSETS) return context.next();
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const shellPromise = context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null);
  let page = state.page;
  let results = await readResults(context.env, apiOrigin, state.filters, jobsResultsPageOffset(page));
  if (results === null) {
    console.error(`[jobs-page] fell back: results unreadable for page ${page}`);
    const fallback = publicPageFallback(await fallbackShell(shellPromise));
    return fallback ?? context.next();
  }
  // A page past the end shows the last page (D-612).
  const lastPage = jobsResultsPageCount(results.total);
  if (page > lastPage) {
    page = lastPage;
    const clamped = await readResults(context.env, apiOrigin, state.filters, jobsResultsPageOffset(page));
    if (clamped === null) {
      console.error(`[jobs-page] fell back: last page ${lastPage} unreadable`);
      const fallback = publicPageFallback(await fallbackShell(shellPromise));
      return fallback ?? context.next();
    }
    results = clamped;
  }
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (shell === null) {
    console.error(`[jobs-page] fell back for page ${page}: app shell unreadable`);
    return context.next();
  }
  const html = renderJobsListPage(shell, results, state.filters, state.selectedId, page);
  if (html === null) {
    console.error(`[jobs-page] fell back for page ${page}: app shell is not the expected template`);
    return context.next();
  }
  return new Response(context.request.method === "HEAD" ? null : html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=30", "x-skipwait-snapshot": "jobs" },
  });
};
