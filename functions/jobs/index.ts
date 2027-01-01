// JOBS-numbered-pages (D-612, D-443): server-rendered /jobs HTML so crawlers and agents without JavaScript read the
// same 50-role page, total count and numbered page links the app renders. Every failure falls back to today's page.
import { edgeCountryOf } from "../../shared/billingRegion";
import { countryName } from "../../shared/jobPostingPlace";
import { jobsResultsPageCount, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsResponse } from "../../shared/jobsResults";
import { JOBS_LIST_DESCRIPTION, JOBS_LIST_STATIC_SNAPSHOT, JOBS_LIST_TITLE, JOBS_SEED_WAIT_MS, jobsListCanonicalUrl, jobsPageSeedKey, renderJobsListPage, renderJobsListStream, splitJobsListShell, withDeferredEntryScript, withJobsFirstScreen, withJobsLocationDefault, type JobsPageSeed } from "../../shared/jobsListPageHtml";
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

/**
 * JOBS-fallback-stays-on-route (29 Dec 2026): which condition sent a /jobs request to its fallback. The value
 * travels in the response header, so a device run can name the trigger without reading the container log.
 */
export type JobsFallbackTrigger = "shell-unreadable" | "template-mismatch" | "results-unreadable";

/** A self-contained /jobs page: the static snapshot with no stylesheet, script or font to wait for. */
function standaloneJobsPage(): string {
  const canonical = jobsListCanonicalUrl(1);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${JOBS_LIST_TITLE}</title><meta name="description" content="${JOBS_LIST_DESCRIPTION}" /><link rel="canonical" href="${canonical}" /><style>body{margin:0;background:#fff;color:#0a0a0a;font:16px/1.5 system-ui,sans-serif}main{max-width:42rem;margin:0 auto;padding:2rem 1rem}a{color:inherit}</style></head><body><div id="root">${JOBS_LIST_STATIC_SNAPSHOT}</div></body></html>`;
}

/**
 * The page a /jobs visitor gets when the function cannot render the catalogue, and it stays on the route: the
 * shell with the static jobs snapshot inside #root when a usable shell was read, or a minimal self-contained page
 * when one was not. It must never hand a /jobs navigation the Pages not-found document - that document belongs to
 * another route, carries no x-skipwait-snapshot, and the visitor who asked for the catalogue was left on a page
 * that looked like home with a sign-in prompt over it (29 Dec 2026, iOS Safari, 1.8 s into boot). The marker names
 * the trigger, and no-store keeps a hiccup from being cached for 30 s.
 */
function fallbackPage(shell: string | null, trigger: JobsFallbackTrigger, headOnly: boolean): Response {
  const injected = shell === null ? null : shell.replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${JOBS_LIST_STATIC_SNAPSHOT}</div>`);
  const html = injected !== null && injected.includes(JOBS_LIST_STATIC_SNAPSHOT) ? injected : standaloneJobsPage();
  return new Response(headOnly ? null : html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-skipwait-snapshot": "jobs",
      "x-skipwait-snapshot-fallback": trigger,
      "cache-control": "no-store",
    },
  });
}

/** Says why, then answers with a jobs page instead of the not-found document. */
function fallback(context: Context, message: string, trigger: JobsFallbackTrigger, shell: string | null = null): Response {
  console.error(message);
  return fallbackPage(shell, trigger, context.request.method === "HEAD");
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
    if (shellText === null) return fallback(context, "[jobs-page] fell back for page 1: app shell unreadable", "shell-unreadable");
    // PERF-jobs-lighthouse: the app starts in this country instead of asking /api/locations/default again.
    const shell = country ? withJobsLocationDefault(shellText, country) : shellText;
    // PERF-jobs-lighthouse: the first screen paints from the inlined rules before the stylesheet and scripts.
    const pageShell = withDeferredEntryScript(withJobsFirstScreen(shell));
    if (answers.plain !== undefined && (!rankedRead || answers.ranked !== undefined)) {
      if (!answers.plain && !answers.ranked) return fallback(context, "[jobs-page] fell back: results unreadable for page 1", "results-unreadable", pageShell);
      const html = renderJobsListPage(pageShell, answers.plain, filters, selectedId, 1, undefined, answers.ranked);
      if (html === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template", "template-mismatch", pageShell);
      return new Response(withDeferredEntryScript(html), { status: 200, headers });
    }
    // On a country stream, a visitor who cleared their place needs the plain answer instead.
    const parts = splitJobsListShell(pageShell, 1,
      answers.ranked === null ? null : rankedKey,
      rankedKey && answers.plain !== null ? plainKey : null,
    );
    if (parts === null) return fallback(context, "[jobs-page] fell back for page 1: app shell is not the expected template", "template-mismatch", pageShell);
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
  // JOBS-page-fallback-shell (D-47000): a failed read on page 2 or beyond answers the app shell with the static
  // snapshot inside #root, as page 1 already does, so the entry script boots the app and it loads the page in the
  // browser instead of a standalone dead end. The shell is awaited on this failure path only, so the success path
  // keeps its read order; a shell that could not be read keeps the standalone snapshot page.
  const failedShell = async (): Promise<string | null> => {
    const response = await shellPromise;
    const text = response?.ok ? await response.text().catch(() => null) : null;
    return text === null ? null : withDeferredEntryScript(withJobsFirstScreen(text));
  };
  if (results === null) return fallback(context, `[jobs-page] fell back: results unreadable for page ${page}`, "results-unreadable", await failedShell());
  // A page past the end shows the last page (D-612).
  const lastPage = jobsResultsPageCount(results.total);
  if (page > lastPage) {
    page = lastPage;
    const clamped = await read(jobsPageSeedKey(state.filters, page));
    if (clamped === null) return fallback(context, `[jobs-page] fell back: last page ${lastPage} unreadable`, "results-unreadable", await failedShell());
    results = clamped;
  }
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (shell === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell unreadable`, "shell-unreadable");
  const pageShell = withDeferredEntryScript(withJobsFirstScreen(shell));
  const html = renderJobsListPage(pageShell, results, state.filters, state.selectedId, page);
  if (html === null) return fallback(context, `[jobs-page] fell back for page ${page}: app shell is not the expected template`, "template-mismatch", pageShell);
  return new Response(context.request.method === "HEAD" ? null : withDeferredEntryScript(html), { status: 200, headers: pageHeaders() });
};
