// JOBS-numbered-pages (D-612, D-443): server-rendered /jobs HTML so crawlers and agents without JavaScript read the
// same 50-role page, total count and numbered page links the app renders. Every failure falls back to today's page.
import { buildJobsResultsSearch, jobsResultsPageCount, jobsResultsPageOffset, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsFilters, type JobsResultsResponse } from "../../shared/jobsResults";
import { renderJobsListPage, renderJobsListStream, splitJobsListShell } from "../../shared/jobsListPageHtml";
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

/**
 * JOBS-edge-cache (23 Dec 2026): the API answers in ~0.15s warm and ~2.2s cold, and a cold answer lost the
 * race with STREAMED_LIST_WAIT_MS, so a cold visitor got a document with no jobs and then paid the same
 * round trip again in the browser. This keeps the page-1 answer at the edge for half a minute, so one cold
 * API hit is paid once per colo per half-minute instead of by every visitor, and the streamed document
 * carries the list again. A miss, a cache error or a missing Cache API never changes the answer.
 */
export const RESULTS_EDGE_CACHE_SECONDS = 30;

type CacheStorage = { default?: { match: (request: Request) => Promise<Response | undefined>; put: (request: Request, response: Response) => Promise<void> } };

async function readResults(env: Env, apiOrigin: string, filters: JobsResultsFilters, offset: number): Promise<JobsResultsResponse | null> {
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  params.set("offset", String(offset));
  const target = `${apiOrigin}/api/jobs/results?${params}`;
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(target, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? jobsResultsResponseSchema.safeParse(await hit.json()) : null;
      if (cached?.success) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await readPublicPageJson({
    url: target, schema: jobsResultsResponseSchema, fetcher: env.API,
    headers: { "user-agent": "skipwait-jobs-page/1.0 (+https://skipwait.me/llms.txt)" },
  });
  if (!read.ok) return null;
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(read.data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${RESULTS_EDGE_CACHE_SECONDS}` },
      }));
    } catch { /* storing is best effort; the answer is already read */ }
  }
  return read.data;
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

/**
 * D-925 (Refs #3633): the streamed page holds the document open for the server-rendered list for at
 * most this long. A page's deferred module entry and DOMContentLoaded wait for the response to close,
 * so waiting through the read's 2.5 s timeout and 6 s retry on a cold API held live 390 slow-4G
 * commit usable over 5000 ms. After this bound the shell closes and the app loads its own list; a
 * warm API answers in about 0.7 s and still injects the whole no-JS list.
 */
export const STREAMED_LIST_WAIT_MS = 2000;

/** D-744: send the shell head immediately, then the server-rendered list when the API answers. */
function streamJobsListPage(head: string, bodyPromise: Promise<string>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(head));
      try {
        controller.enqueue(encoder.encode(await bodyPromise));
      } catch {
        // The shell is already sent; close it without the list so the app renders its own fallback.
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=30", "x-skipwait-snapshot": "jobs" },
  });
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
  // D-744: page 1 GET streams the shell before the API answers; its canonical and title are fixed.
  // Pages past the end and HEAD keep the full render because the clamped canonical needs the API total.
  if (context.request.method === "GET" && state.page === 1) {
    let settled = false;
    let firstResults: JobsResultsResponse | null = null;
    const resultsPromise = readResults(context.env, apiOrigin, state.filters, 0).then(results => {
      settled = true;
      firstResults = results;
      return results;
    });
    const shellResponse = await shellPromise;
    const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
    if (shell === null) return fallback(context, "[jobs-page] fell back for page 1: app shell unreadable");
    if (settled) {
      // The API answered before the shell: render the full page as before (or fall back on failure).
      if (firstResults === null) return fallback(context, "[jobs-page] fell back: results unreadable for page 1");
      const html = renderJobsListPage(shell, firstResults, state.filters, state.selectedId, 1);
      if (html === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template");
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=30", "x-skipwait-snapshot": "jobs" },
      });
    }
    const parts = splitJobsListShell(shell, 1);
    if (parts === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template");
    const closedShell = `</div>${parts.tail}`;
    const bodyPromise = new Promise<string>(resolve => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (body: string) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve(body);
      };
      timer = setTimeout(() => finish(closedShell), STREAMED_LIST_WAIT_MS);
      resultsPromise.then(results => {
        if (results === null) { finish(closedShell); return; }
        const streamed = renderJobsListStream(shell, results, state.filters, state.selectedId, 1);
        finish(streamed ? streamed.body : closedShell);
      }, () => finish(closedShell));
    });
    return streamJobsListPage(parts.head, bodyPromise);
  }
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
