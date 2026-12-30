// AGENT-READ-demand-list (D-443, D-086): server-rendered /explore HTML carries the public demand list so
// crawlers, agents and LLMs read who is asking where without JavaScript. Every failure serves today's page unchanged.
import { companyDemandListResponseSchema, type DemandListEntry } from "../../shared/companyDemand";
import { demandListMarkup, injectExploreDemandList } from "../../shared/exploreDemandHtml";
import { exploreQueryAnswerMarkup, exploreQueryText, injectExploreQueryAnswer } from "../../shared/exploreQueryHtml";
import { readPublicPageJson } from "../../shared/publicPageRead";
import { searchResponseSchema, type SearchResponse } from "../../shared/search";
import { withCriticalExploreStyles } from "../../shared/exploreCriticalCss";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/**
 * A warm API answers in about 0.15 s; a cold one can take over 2 s. After this bound the page is sent without the
 * server-rendered list (the app still loads it) so a cold API never holds the document (D-925's streamed bound).
 */
export const EXPLORE_DEMAND_WAIT_MS = 1200;
/** Keeps a warm answer at the edge for half a minute so one cold API hit is paid once per colo, not per visitor. */
export const EXPLORE_DEMAND_EDGE_CACHE_SECONDS = 30;
/** AGENT-READ-explore-query (D-443, D-1392): the query answer read shares the demand read's bound and edge cache. */
export const EXPLORE_SEARCH_WAIT_MS = 1200;
export const EXPLORE_SEARCH_EDGE_CACHE_SECONDS = 30;
const READ_HEADERS = { "user-agent": "skipwait-explore-page/1.0 (+https://skipwait.me/llms.txt)" };

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher };
type DemandList = { companies: DemandListEntry[] };
type CacheStorage = { default?: { match: (request: Request) => Promise<Response | undefined>; put: (request: Request, response: Response) => Promise<void> } };

async function readDemand(env: Env, target: string): Promise<DemandList | null> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(target, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? companyDemandListResponseSchema.safeParse(await hit.json()) : null;
      if (cached?.success) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await readPublicPageJson({
    url: target,
    schema: companyDemandListResponseSchema,
    fetcher: env.API,
    headers: READ_HEADERS,
  });
  if (!read.ok) return null;
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(read.data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${EXPLORE_DEMAND_EDGE_CACHE_SECONDS}` },
      }));
    } catch { /* storing is best effort; the answer is already read */ }
  }
  return read.data;
}

/** Reads the public search answer for one query, edge-cached per query for 30 s like the demand read. */
async function readSearch(env: Env, target: string): Promise<SearchResponse | null> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(target, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? searchResponseSchema.safeParse(await hit.json()) : null;
      if (cached?.success) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await readPublicPageJson({
    url: target,
    schema: searchResponseSchema,
    fetcher: env.API,
    headers: READ_HEADERS,
  });
  if (!read.ok) return null;
  // A degraded discovery answer is never cached, as the API itself answers it no-store.
  if (cache && key && read.data.discoveryState !== "degraded") {
    try {
      await cache.put(key, new Response(JSON.stringify(read.data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${EXPLORE_SEARCH_EDGE_CACHE_SECONDS}` },
      }));
    } catch { /* storing is best effort; the answer is already read */ }
  }
  return read.data;
}

/** Resolves with the value, or null after `ms`, so a slow API never holds the page past its bound. */
function waitAtMost<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    void promise.then(
      value => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

/** Today's page headers with the new body's length left to the runtime. */
function htmlResponse(base: Response, html: string): Response {
  const headers = new Headers(base.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(html, { status: base.status, statusText: base.statusText, headers });
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET") return context.next();
  const env = context.env ?? {};
  // Through the binding the URL must be the canonical one the API Worker accepts (functions/explore/[slug].ts).
  const apiOrigin = env.API ? DEFAULT_API_ORIGIN : env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const query = exploreQueryText(new URL(context.request.url).searchParams.get("q"));
  const demandTarget = `${apiOrigin}/api/company-demand`;
  const searchTarget = query === null ? null : `${apiOrigin}/api/search?q=${encodeURIComponent(query)}`;
  const [demand, searchAnswer] = await Promise.all([
    waitAtMost(readDemand(env, demandTarget), EXPLORE_DEMAND_WAIT_MS),
    searchTarget === null ? Promise.resolve(null) : waitAtMost(readSearch(env, searchTarget), EXPLORE_SEARCH_WAIT_MS),
  ]);
  if (!demand) console.error("[explore-page] demand list unreadable; serving today's page");
  if (query !== null && searchAnswer === null) console.error("[explore-page] search answer unreadable; serving today's page for the query");
  const hasDemand = demand !== null && demandListMarkup(demand.companies) !== "";
  const hasQuery = query !== null && searchAnswer !== null && exploreQueryAnswerMarkup(searchAnswer) !== null;
  // PERF-explore-critical-css: every /explore document is rewritten, not only the ones with something to inject - the
  // shell carries the app stylesheet as a render-blocking link and this route's first paint is the loading frame, so
  // the rules that frame needs are inlined and the full sheet loads without blocking (28 Dec 2026: FCP 2268 ms cold
  // against home's 532 ms, sheet 41,957 bytes ending at 2189 ms).
  const base = await context.next();
  if (!base.ok || !/text\/html/i.test(base.headers.get("content-type") ?? "")) return base;
  const html = await base.text();
  let injected = html;
  if (hasDemand && demand !== null) {
    const withDemand = injectExploreDemandList(injected, demand.companies);
    if (withDemand === null) {
      console.error("[explore-page] fell back: app shell is not the expected explore template");
      return htmlResponse(base, withCriticalExploreStyles(html));
    }
    injected = withDemand;
  }
  if (hasQuery && query !== null && searchAnswer !== null) {
    const withQuery = injectExploreQueryAnswer(injected, searchAnswer, query);
    if (withQuery === null) {
      console.error("[explore-page] fell back: query answer or app shell is not the expected explore template");
      return htmlResponse(base, withCriticalExploreStyles(injected));
    }
    injected = withQuery;
  }
  return htmlResponse(base, withCriticalExploreStyles(injected));
};
