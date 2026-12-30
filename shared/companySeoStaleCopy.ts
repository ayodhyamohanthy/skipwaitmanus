// COMPANY-SEO-stale-at-worker (30 Dec 2026): the container answers 503 on a company page when its lookup runs past the
// deadline with nothing in memory to serve, and a container swap empties that memory. The Worker already sits in front
// of the route, so a copy held here outlives a swap by construction - the layer that does not swap holds it.
//
// The three constraints, because a fallback that becomes the slow path is worse than the error it replaces:
//  * bounded: a cache read is local to the colo, so the fallback costs no fetch and no round trip;
//  * says how old it is: every served copy carries `x-edge-cache: stale` and an `age`, and is never cached as current;
//  * falls through: no copy, an expired copy, a 4xx or a personalised request all get the container's own answer.
import { CACHE_HEADER, STORED_AT_HEADER, isPersonalisedRequest } from "./edgeJobsCache";

/** The two document routes this covers: a directory company page and a worldwide company page. */
export const COMPANY_SEO_DOCUMENT_PATH = /^\/api\/company-seo\/(?:directory|worldwide)\/[^/]+$/;

/** How stale a copy may be. Long enough to cover a swap and the first lookup after it, short enough that a page is
 *  never served from an old working day. */
export const COMPANY_SEO_COPY_MAX_AGE_MS = 30 * 60_000;

/** A copy is a degraded answer, so it is cached by the browser for seconds, not for a day. */
export const COMPANY_SEO_STALE_MAX_AGE_SECONDS = 30;

export function isCompanySeoDocumentRequest(request: Request): boolean {
  if (request.method !== "GET") return false;
  if (isPersonalisedRequest(request)) return false;
  return COMPANY_SEO_DOCUMENT_PATH.test(new URL(request.url).pathname);
}

/** One copy per document route, never per query string: the route has no meaningful query. */
export function companySeoCopyKey(request: Request): Request {
  return new Request(`https://skipwait.me/__edge-copy${new URL(request.url).pathname}`, { method: "GET" });
}

export type CompanySeoStaleCopyContext = {
  readonly cache: Cache | undefined;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly now?: () => number;
  readonly maxAgeMs?: number;
};

/**
 * Answers a company-seo document from the container, keeping a copy of every good answer and serving that copy when
 * the container fails. `fetchUpstream` is the container fetch, so the Worker and a test share one contract.
 */
export async function serveCompanySeoStaleCopy(
  request: Request,
  context: CompanySeoStaleCopyContext,
  fetchUpstream: () => Promise<Response>,
): Promise<Response> {
  const cache = context.cache;
  if (!cache || !isCompanySeoDocumentRequest(request)) return fetchUpstream();
  const now = context.now ?? (() => Date.now());
  const key = companySeoCopyKey(request);
  const response = await fetchUpstream();
  if (response.ok) {
    // A copy is only worth keeping when the answer is the document and not a session: a set-cookie would make the
    // stored copy a different person's answer to the next visitor.
    if (!response.headers.has("set-cookie")) {
      const headers = new Headers(response.headers);
      headers.set(STORED_AT_HEADER, String(now()));
      const body = response.clone().body;
      context.waitUntil(cache.put(key, new Response(body, { status: response.status, headers })).catch(() => undefined));
    }
    return response;
  }
  // Only a server-side failure is worth replacing: a 404 is the container telling the truth about a company.
  if (response.status < 500) return response;
  const copy = await cache.match(key);
  if (!copy) return response;
  const storedAt = Number(copy.headers.get(STORED_AT_HEADER) || 0);
  const age = now() - storedAt;
  const maxAge = context.maxAgeMs ?? COMPANY_SEO_COPY_MAX_AGE_MS;
  if (!Number.isFinite(storedAt) || storedAt <= 0 || !Number.isFinite(age) || age < 0 || age > maxAge) return response;
  const headers = new Headers(copy.headers);
  headers.delete(STORED_AT_HEADER);
  headers.set(CACHE_HEADER, "stale");
  headers.set("age", String(Math.round(age / 1000)));
  headers.set("cache-control", `public, max-age=${COMPANY_SEO_STALE_MAX_AGE_SECONDS}`);
  return new Response(copy.body, { status: copy.status, headers });
}
