// COMPANY-SEO-stale-at-worker (30 Dec 2026): the container answers 503 on a company page when its lookup runs past the
// deadline with nothing in memory to serve, and a container swap empties that memory. The Worker already sits in front
// of the route, so a copy held here outlives a swap by construction - the layer that does not swap holds it.
//
// The three constraints, because a fallback that becomes the slow path is worse than the error it replaces:
//  * bounded: a cache read is local to the colo, so the fallback costs no fetch and no round trip;
//  * says how old it is: every served copy carries `x-edge-cache: stale` and an `age`, and is never cached as current;
//  * falls through: no copy, an expired copy, a 4xx or a personalised request all get the container's own answer.
//
// COMPANY-SEO-cold-d1 (31 Dec 2026): the edge copy cannot answer a slug this colo has never served, and
// caches.default may evict a copy at any time. Measured after this file's first fix was live: three more 503s on
// /api/company-seo/directory/:slug on 30 Dec 2026 at 15:51, 17:09 and 17:48 IST, lasting 3.1s, 6.8s and 4.5s. So a
// copy that survives both a container swap and an edge eviction lives in D1 - the store the directory snapshot
// already uses (src/pageSnapshots.ts, page_snapshots) - and the three tiers are: the in-process document map in the
// container, then the edge copy, then this stored copy, then the container's own 503.
import { CACHE_HEADER, STORED_AT_HEADER, isPersonalisedRequest } from "./edgeJobsCache";

/** The two document routes this covers: a directory company page and a worldwide company page. */
export const COMPANY_SEO_DOCUMENT_PATH = /^\/api\/company-seo\/(?:directory|worldwide)\/[^/]+$/;

/** How stale a copy may be. Long enough to cover a swap and the first lookup after it, short enough that a page is
 *  never served from an old working day. */
export const COMPANY_SEO_COPY_MAX_AGE_MS = 30 * 60_000;

/** A copy is a degraded answer, so it is cached by the browser for seconds, not for a day. */
export const COMPANY_SEO_STALE_MAX_AGE_SECONDS = 30;

/**
 * How long the stored copy may take once the container has already failed.
 *
 * The read is not on the success path: it starts alongside the container fetch and is only awaited when the
 * container has answered 5xx, which takes the container's own 2.5s deadline (4.5s cold) to happen. This is the
 * allowance for a read that has still not landed by then, and it is small on purpose - a D1 read that took seconds
 * would replace a fast 503 with a slow one, which is the failure this tier exists to avoid.
 */
export const COMPANY_SEO_SNAPSHOT_READ_DEADLINE_MS = 250;

/** How old a stored copy may be. The same window as the edge copy, for the same reason. */
export const COMPANY_SEO_SNAPSHOT_MAX_AGE_MS = 30 * 60_000;

/** How long one isolate waits before storing the same page again, so a burst does not become a burst of D1 writes. */
export const COMPANY_SEO_SNAPSHOT_WRITE_INTERVAL_MS = 60_000;

/** The stored copy's key space. A format version, not a release, so an ordinary deploy does not orphan every copy. */
export const COMPANY_SEO_SNAPSHOT_FORMAT = "company-seo-v1";

/** The D1 row shape src/pageSnapshots.ts already reads and writes; typed here so shared/ need not import src/. */
export type CompanySeoCopyStore = {
  read(key: string): Promise<{ body: ArrayBuffer; storedAt: number; contentType: string | null } | null>;
  write(key: string, body: ArrayBuffer, contentType: string | null, storedAt: number): Promise<void>;
};

export function companySeoSnapshotKey(pathname: string): string {
  return `${COMPANY_SEO_SNAPSHOT_FORMAT}|${pathname}`;
}

export function isCompanySeoDocumentRequest(request: Request): boolean {
  if (request.method !== "GET") return false;
  if (isPersonalisedRequest(request)) return false;
  return COMPANY_SEO_DOCUMENT_PATH.test(new URL(request.url).pathname);
}

/** One copy per document route, never per query string: the route has no meaningful query. */
export function companySeoCopyKey(request: Request): Request {
  return new Request(`https://skipwait.me/__edge-copy${new URL(request.url).pathname}`, { method: "GET" });
}

/** The last segment of the document route: the slug for a directory page, the domain for a worldwide one. */
function documentSegment(pathname: string): string {
  const last = pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * Why stored bytes are not this page's document, or null when they are. The stored copy is written from a real 200
 * for the same path, so this guards against the ways it could still mislead: an empty or truncated body, a body that
 * is not a company document, and - the one an age check cannot catch - a document for a different company.
 */
export function companySeoStoredBodyProblem(body: ArrayBuffer, pathname: string): string | null {
  if (body.byteLength === 0) return "empty body";
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return "invalid body";
  }
  if (typeof value !== "object" || value === null) return "invalid body";
  const document = value as { version?: unknown; state?: unknown; identity?: { slug?: unknown; domain?: unknown } };
  if (document.version !== 1) return "invalid body";
  if (document.state !== "ready" && document.state !== "empty") return "invalid body";
  const segment = documentSegment(pathname);
  const identity = document.identity;
  if (!identity || (identity.slug !== segment && identity.domain !== segment)) return "another document's copy";
  return null;
}

/** Waits for `promise`, but never longer than `deadlineMs`; a read that is still running is abandoned. */
function withinDeadline<T>(promise: Promise<T | null> | null, deadlineMs: number): Promise<T | null> {
  if (!promise) return Promise.resolve(null);
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>(resolve => {
      setTimeout(() => resolve(null), deadlineMs);
    }),
  ]);
}

export type CompanySeoStaleCopyContext = {
  readonly cache: Cache | undefined;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** The D1-backed store, absent when the binding is off; the edge copy alone is then the only fallback. */
  readonly store?: CompanySeoCopyStore | null;
  readonly now?: () => number;
  readonly maxAgeMs?: number;
  readonly storeMaxAgeMs?: number;
  readonly storeDeadlineMs?: number;
};

/**
 * Answers a company-seo document from the container, keeping a copy of every good answer at the edge and in the
 * store, and serving the newest usable copy when the container fails. `fetchUpstream` is the container fetch, so the
 * Worker and a test share one contract.
 */
export async function serveCompanySeoStaleCopy(
  request: Request,
  context: CompanySeoStaleCopyContext,
  fetchUpstream: () => Promise<Response>,
): Promise<Response> {
  const cache = context.cache;
  const store = context.store ?? null;
  if (!isCompanySeoDocumentRequest(request)) return fetchUpstream();
  const now = context.now ?? (() => Date.now());
  const pathname = new URL(request.url).pathname;
  const key = companySeoCopyKey(request);
  // The stored copy is read now, alongside the container fetch, so it costs nothing when the container answers.
  const storedRead = store ? store.read(companySeoSnapshotKey(pathname)).catch(() => null) : null;
  const response = await fetchUpstream();
  if (response.ok) {
    // A copy is only worth keeping when the answer is the document and not a session: a set-cookie would make the
    // stored copy a different person's answer to the next visitor.
    if (!response.headers.has("set-cookie")) {
      const storedAt = now();
      if (cache) {
        const headers = new Headers(response.headers);
        headers.set(STORED_AT_HEADER, String(storedAt));
        context.waitUntil(cache.put(key, new Response(response.clone().body, { status: response.status, headers })).catch(() => undefined));
      }
      if (store) {
        const copy = response.clone();
        context.waitUntil(
          (async () => {
            if (!mayStore(pathname, storedAt)) return;
            const body = await copy.arrayBuffer();
            await store.write(companySeoSnapshotKey(pathname), body, copy.headers.get("content-type"), storedAt);
          })().catch(() => undefined),
        );
      }
    }
    return response;
  }
  // Only a server-side failure is worth replacing: a 404 is the container telling the truth about a company.
  if (response.status < 500) return response;
  const maxAge = context.maxAgeMs ?? COMPANY_SEO_COPY_MAX_AGE_MS;
  if (cache) {
    const copy = await cache.match(key);
    if (copy) {
      const storedAt = Number(copy.headers.get(STORED_AT_HEADER) || 0);
      const age = now() - storedAt;
      if (Number.isFinite(storedAt) && storedAt > 0 && Number.isFinite(age) && age >= 0 && age <= maxAge) {
        const headers = new Headers(copy.headers);
        headers.delete(STORED_AT_HEADER);
        headers.set(CACHE_HEADER, "stale");
        headers.set("age", String(Math.round(age / 1000)));
        headers.set("cache-control", `public, max-age=${COMPANY_SEO_STALE_MAX_AGE_SECONDS}`);
        return new Response(copy.body, { status: copy.status, headers });
      }
    }
  }
  const stored = await withinDeadline(storedRead, context.storeDeadlineMs ?? COMPANY_SEO_SNAPSHOT_READ_DEADLINE_MS);
  if (stored) {
    const age = now() - stored.storedAt;
    const storeMaxAge = context.storeMaxAgeMs ?? COMPANY_SEO_SNAPSHOT_MAX_AGE_MS;
    if (Number.isFinite(age) && age >= 0 && age <= storeMaxAge && companySeoStoredBodyProblem(stored.body, pathname) === null) {
      const headers = new Headers({
        "content-type": stored.contentType ?? "application/json; charset=utf-8",
        "cache-control": `public, max-age=${COMPANY_SEO_STALE_MAX_AGE_SECONDS}`,
        [CACHE_HEADER]: "stale",
        "age": String(Math.round(age / 1000)),
      });
      return new Response(stored.body, { status: 200, headers });
    }
  }
  return response;
}

/**
 * Per-isolate throttle for the store write. A company page served many times in a minute is one row, not one write
 * per view; a fresh isolate - which is exactly the process a deploy leaves behind - always writes its first answer.
 */
const recentStores = new Map<string, number>();
function mayStore(pathname: string, nowMs: number): boolean {
  const last = recentStores.get(pathname);
  if (last !== undefined && nowMs - last < COMPANY_SEO_SNAPSHOT_WRITE_INTERVAL_MS) return false;
  if (recentStores.size > 5000) recentStores.clear();
  recentStores.set(pathname, nowMs);
  return true;
}
