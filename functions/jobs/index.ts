// JOBS-numbered-pages (D-612, D-443): server-rendered /jobs HTML so crawlers and agents without JavaScript read the
// same 50-role page, total count and numbered page links the app renders. Every failure falls back to today's page.
import { edgeCountryOf } from "../../shared/billingRegion";
import { countryName } from "../../shared/jobPostingPlace";
import { jobsResultsPageCount, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsResponse } from "../../shared/jobsResults";
import { JOBS_SEED_WAIT_MS, jobsPageSeedKey, renderJobsListPage, renderJobsListStream, splitJobsListShell, withDeferredEntryScript, withJobsFirstScreen, withJobsLocationDefault, type JobsPageSeed } from "../../shared/jobsListPageHtml";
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

async function readResults(env: Env, target: string): Promise<JobsResultsResponse | null> {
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
export const STREAMED_LIST_WAIT_MS = JOBS_SEED_WAIT_MS;

function pageHeaders(countrySpecific = false): HeadersInit {
  return {
    "content-type": "text/html; charset=utf-8", "x-skipwait-snapshot": "jobs",
    "cache-control": countrySpecific ? "private, no-store" : "public, max-age=30",
  };
}

/** D-744: send the shell head immediately, then the server-rendered list when the API answers. */
function streamJobsListPage(head: string, bodyPromise: Promise<string>, headers: HeadersInit): Response {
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
  return new Response(stream, { status: 200, headers });
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return context.next();
  const url = new URL(context.request.url);
  const state = readJobsResultsUrl(url.search);
  // A malformed /jobs link keeps today's response; the app renders its own reset message.
  if (state.error) return context.next();
  if (!context.env?.ASSETS) return context.next();
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const read = (key: string) => readResults(context.env, `${apiOrigin}${key}`).catch(() => null);
  const shellPromise = context.env.ASSETS.fetch(new URL(JOBS_SHELL_PATH, context.request.url)).catch(() => null);
  // D-744: page 1 GET streams the shell before the API answers; its canonical and title are fixed.
  // Pages past the end and HEAD keep the full render because the clamped canonical needs the API total.
  if (context.request.method === "GET" && state.page === 1) {
    // D-1150: the connection can rank a first visit, never override a chosen place or job.
    const { filters, selectedId } = state;
    const code = selectedId === null && !filters.loc && !filters.location ? edgeCountryOf(context.request) : null;
    const country = code && countryName(code);
    const plainKey = jobsPageSeedKey(filters, 1);
    const rankedKey = country ? jobsPageSeedKey({ ...filters, loc: country }, 1, true) : null;
    const headers = pageHeaders(rankedKey !== null);
    // Undefined means still in flight, null means failed. Keep the two outcomes independent.
    const answers: { plain?: JobsResultsResponse | null; ranked?: JobsPageSeed | null } = {};
    const plainRead = read(plainKey).then(response => { answers.plain = response; });
    const rankedRead = rankedKey === null ? null : read(rankedKey).then(response => {
      answers.ranked = response && { key: rankedKey, response };
    });
    const shellResponse = await shellPromise;
    const shellText = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
    if (shellText === null) return fallback(context, "[jobs-page] fell back for page 1: app shell unreadable");
    // PERF-jobs-lighthouse: the app starts in this country instead of asking /api/locations/default again.
    const shell = country ? withJobsLocationDefault(shellText, country) : shellText;
    // PERF-jobs-lighthouse: the first screen paints from the inlined rules before the stylesheet and scripts.
    const pageShell = withDeferredEntryScript(withJobsFirstScreen(shell));
    if (answers.plain !== undefined && (!rankedRead || answers.ranked !== undefined)) {
      if (!answers.plain && !answers.ranked) return fallback(context, "[jobs-page] fell back: results unreadable for page 1");
      const html = renderJobsListPage(pageShell, answers.plain, filters, selectedId, 1, undefined, answers.ranked);
      if (html === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template");
      return new Response(withDeferredEntryScript(html), { status: 200, headers });
    }
    // On a country stream, a visitor who cleared their place needs the plain answer instead.
    const parts = splitJobsListShell(pageShell, 1,
      answers.ranked === null ? null : rankedKey,
      rankedKey && answers.plain !== null ? plainKey : null,
    );
    if (parts === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template");
    // One deadline for both reads. At the cutoff emit only answers already available under their own keys.
    const ready = new Promise<void>(resolve => {
      const timer = setTimeout(resolve, STREAMED_LIST_WAIT_MS);
      const complete = rankedRead ? Promise.all([plainRead, rankedRead]) : plainRead;
      void complete.then(() => { clearTimeout(timer); resolve(); });
    });
    const body = ready.then(() => {
      const rendered = renderJobsListStream(parts, answers.plain ?? null, filters, selectedId, 1, undefined, answers.ranked);
      return withDeferredEntryScript(rendered?.body ?? `</div>${parts.tail}`);
    });
    return streamJobsListPage(parts.head, body, headers);
  }
  let page = state.page;
  let results = await read(jobsPageSeedKey(state.filters, page));
  if (results === null) return fallback(context, `[jobs-page] fell back: results unreadable for page ${page}`);
  // A page past the end shows the last page (D-612).
  const lastPage = jobsResultsPageCount(results.total);
  if (page > lastPage) {
    page = lastPage;
    const clamped = await read(jobsPageSeedKey(state.filters, page));
    if (clamped === null) return fallback(context, `[jobs-page] fell back: last page ${lastPage} unreadable`);
    results = clamped;
  }
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (shell === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell unreadable`);
  const pageShell = withDeferredEntryScript(withJobsFirstScreen(shell));
  const html = renderJobsListPage(pageShell, results, state.filters, state.selectedId, page);
  if (html === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell is not the expected template`);
  return new Response(context.request.method === "HEAD" ? null : withDeferredEntryScript(html), { status: 200, headers: pageHeaders() });
};
