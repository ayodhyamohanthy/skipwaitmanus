// PERF-jobs-cold-snapshot: keep a country-keyed copy of the real default first page in D1, written by the hourly
// cron, and answer a first visitor from it instead of making them wait out the container's cold start.
//
// This is the free half of the cold-start problem. A warm container is paid and rejected; the edge cache cannot
// help a visitor who arrives before anyone else in their country; but the bytes of the page they would get can be
// rendered once an hour and stored. Nothing here is invented content: every stored byte came from the container's
// own answer to the same URL, and a copy is used only while it is younger than the freshness window, with its age
// on the response.

import {
  DIRECTORY_PATH,
  SNAPSHOT_MAX_AGE_MS,
  SNAPSHOT_PATH,
  SNAPSHOT_STORED_AT_HEADER,
  directoryEdgeCacheKey,
  directorySnapshotKey,
  isDirectorySnapshotRequest,
  parseSnapshotCountries,
  snapshotBodyBytes,
  snapshotHeaders,
  snapshotKey,
  snapshotUsable,
} from "../shared/pageSnapshots";
import { CACHE_HEADER, cacheableJobsLocation, edgeCacheKey, isPersonalisedRequest } from "../shared/edgeJobsCache";
import { jobsResultsResponseSchema } from "../shared/jobsResults";
import { companyDirectoryResponseSchema } from "../shared/companies";

/**
 * Why stored bytes cannot be kept or served, or null when they are a real jobs results page.
 * The hourly warm used to keep any 200, so on 20 Dec 2026 a 0-byte container answer was stored
 * for every country and served as the default first page. Parsing the body against the jobs
 * results contract keeps an empty, truncated or error body out of the store and off a visitor's screen.
 */
function snapshotBodyProblem(raw: unknown): string | null {
  const body = snapshotBodyBytes(raw);
  if (body === null) return "unreadable body";
  if (body.byteLength === 0) return "empty body";
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return "invalid body";
  }
  return jobsResultsResponseSchema.safeParse(value).success ? null : "invalid body";
}

/** The same guard for the directory copy: only a real company directory answer is stored or served. */
function directoryBodyProblem(raw: unknown): string | null {
  const body = snapshotBodyBytes(raw);
  if (body === null) return "unreadable body";
  if (body.byteLength === 0) return "empty body";
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return "invalid body";
  }
  return companyDirectoryResponseSchema.safeParse(value).success ? null : "invalid body";
}

/** The D1 row for one country's copy. `body` is the page's bytes exactly as the container returned them. */
export type SnapshotRow = { body: ArrayBuffer; storedAt: number; contentType: string | null };

export type SnapshotStore = {
  read(key: string): Promise<SnapshotRow | null>;
  write(key: string, body: ArrayBuffer, contentType: string | null, storedAt: number): Promise<void>;
};

const SCHEMA = `CREATE TABLE IF NOT EXISTS page_snapshots (
  key TEXT PRIMARY KEY,
  body BLOB NOT NULL,
  content_type TEXT,
  stored_at INTEGER NOT NULL
)`;

/** D1-backed store. The table is created by the cron's own first write, so no manual SQL step exists to forget. */
export function d1SnapshotStore(db: D1Database): SnapshotStore {
  return {
    async read(key) {
      const row = await db.prepare("SELECT body, content_type, stored_at FROM page_snapshots WHERE key = ?").bind(key).first<{ body: unknown; content_type: string | null; stored_at: number }>();
      if (!row || row.body === null || row.body === undefined) return null;
      // PERF-snapshot-format-key: D1 promises an ArrayBuffer for a BLOB, and a driver that hands back a string or a
      // byte array instead must not turn every stored copy into "invalid body" on the read side only.
      const body = snapshotBodyBytes(row.body);
      if (body === null) return null;
      return { body, storedAt: Number(row.stored_at), contentType: row.content_type ?? null };
    },
    async write(key, body, contentType, storedAt) {
      await db.prepare(SCHEMA).run();
      await db.prepare("INSERT INTO page_snapshots (key, body, content_type, stored_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, content_type = excluded.content_type, stored_at = excluded.stored_at")
        .bind(key, body, contentType, storedAt)
        .run();
    },
  };
}

export type SnapshotContext = {
  readonly store: SnapshotStore | null;
  readonly buildId: string;
  readonly now: () => number;
  /** Lets a copy served from D1 also land in the edge cache, so the next visitor does not pay the read again. */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
};

/**
 * Answer from a stored copy when this request is the default first page and the copy is fresh enough. Returns
 * null for anything else - a filtered view, a signed-in request, a missing row, an old row - so the caller falls
 * through to the edge cache and the container unchanged.
 */
export async function servePageSnapshot(request: Request, context: SnapshotContext): Promise<Response | null> {
  if (!context.store || request.method !== "GET" || isPersonalisedRequest(request)) return null;
  const url = new URL(request.url);
  if (isDirectorySnapshotRequest(url)) return serveDirectorySnapshot(context.store, context);
  const view = cacheableJobsLocation(url);
  if (!view.cacheable) return null;
  const now = context.now();
  // The edge cache answers the second visitor in a country for a few tens of milliseconds; a D1 read on every
  // request answered them in 3-5 s on 20 Dec 2026, which made a country with a copy slower than one without.
  // Same key as the jobs edge cache, so the build is still in it and two builds never share an entry.
  const edgeCaches = typeof caches !== "undefined" ? (caches as CacheStorage & { default?: Cache }) : undefined;
  const cache = edgeCaches?.default;
  const key = edgeCacheKey(context.buildId, view.location);
  if (cache) {
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) {
      const storedAt = Number(hit.headers.get(SNAPSHOT_STORED_AT_HEADER) || 0);
      if (Number.isFinite(storedAt) && storedAt > 0 && snapshotUsable(storedAt, now)) {
        const body = await hit.clone().arrayBuffer().catch(() => null);
        if (body && snapshotBodyProblem(body) === null) {
          const served = new Response(body, { status: 200, headers: snapshotHeaders(storedAt, now, hit.headers.get("content-type")) });
          served.headers.set(CACHE_HEADER, "snapshot-edge");
          return served;
        }
      }
    }
  }
  const storedKey = snapshotKey(context.buildId, view.location);
  const row = await context.store.read(storedKey);
  if (!row) return null;
  // PERF-snapshot-format-key: a store that is being read and rejected must not be indistinguishable from one that is
  // empty. The miss this line replaces was silent for days: every copy was stored, fresh and keyed to the serving
  // build, and every request fell through to the container with nothing in the logs to say why.
  if (!snapshotUsable(row.storedAt, now)) {
    console.log(`[snapshot] stale copy for ${storedKey}: stored ${new Date(row.storedAt).toISOString()}, window ${SNAPSHOT_MAX_AGE_MS}ms`);
    return null;
  }
  const problem = snapshotBodyProblem(row.body);
  if (problem !== null) {
    console.log(`[snapshot] rejected stored copy for ${storedKey}: ${problem}`);
    return null;
  }
  const response = new Response(row.body, { status: 200, headers: snapshotHeaders(row.storedAt, now, row.contentType) });
  if (cache && context.waitUntil) {
    const stored = new Headers(response.headers);
    stored.set(SNAPSHOT_STORED_AT_HEADER, String(row.storedAt));
    context.waitUntil(cache.put(key, new Response(row.body, { status: 200, headers: stored })).catch(() => undefined));
  }
  return response;
}

/**
 * PERF-first-api-cold-start (D-1024): answer the /explore directory read from the stored copy, so the first paint
 * does not wait out the container's cold start. Same edge-cache-then-D1 order and freshness window as the jobs copy;
 * a missing, old or invalid copy returns null and the request falls through to the container unchanged.
 */
async function serveDirectorySnapshot(store: SnapshotStore, context: SnapshotContext): Promise<Response | null> {
  const now = context.now();
  const edgeCaches = typeof caches !== "undefined" ? (caches as CacheStorage & { default?: Cache }) : undefined;
  const cache = edgeCaches?.default;
  const key = directoryEdgeCacheKey(context.buildId);
  if (cache) {
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) {
      const storedAt = Number(hit.headers.get(SNAPSHOT_STORED_AT_HEADER) || 0);
      if (Number.isFinite(storedAt) && storedAt > 0 && snapshotUsable(storedAt, now)) {
        const body = await hit.clone().arrayBuffer().catch(() => null);
        if (body && directoryBodyProblem(body) === null) {
          const served = new Response(body, { status: 200, headers: snapshotHeaders(storedAt, now, hit.headers.get("content-type")) });
          served.headers.set(CACHE_HEADER, "snapshot-edge");
          return served;
        }
      }
    }
  }
  const row = await store.read(directorySnapshotKey(context.buildId));
  if (!row || !snapshotUsable(row.storedAt, now) || directoryBodyProblem(row.body) !== null) return null;
  const response = new Response(row.body, { status: 200, headers: snapshotHeaders(row.storedAt, now, row.contentType) });
  if (cache && context.waitUntil) {
    const stored = new Headers(response.headers);
    stored.set(SNAPSHOT_STORED_AT_HEADER, String(row.storedAt));
    context.waitUntil(cache.put(key, new Response(row.body, { status: 200, headers: stored })).catch(() => undefined));
  }
  return response;
}

/**
 * Store the page a visitor just received, so the next visitor in that country reads bytes.
 *
 * The hourly cron alone leaves the copy cold for up to an hour after every deploy, because the key carries the
 * build and each deploy changes it: on 20 Dec 2026 the snapshot was deployed, wired and never served, with
 * `x-edge-cache: miss` and no snapshot headers on the exact India request, because the current build had no row
 * yet. This is the background half - the first visitor still pays the render, and the copy exists for the second.
 *
 * It stores only what the container itself answered for this URL: status 200, no `set-cookie`, not a signed-in
 * request, not a filtered view. A failure here is swallowed: a visitor's page is never held up by a cache write.
 */
export async function storePageSnapshot(request: Request, response: Response, context: SnapshotContext): Promise<boolean> {
  try {
    const target = context.store;
    if (!target || request.method !== "GET") return false;
    if (isPersonalisedRequest(request)) return false;
    const url = new URL(request.url);
    const directory = isDirectorySnapshotRequest(url);
    const view = directory ? null : cacheableJobsLocation(url);
    if (!directory && !view?.cacheable) return false;
    if (response.status !== 200 || response.headers.has("set-cookie")) return false;
    const key = directory ? directorySnapshotKey(context.buildId) : snapshotKey(context.buildId, view?.location ?? null);
    return await coalesceSnapshotWrite(key, async () => {
      const body = await response.clone().arrayBuffer();
      if (directory ? directoryBodyProblem(body) !== null : snapshotBodyProblem(body) !== null) return false;
      await target.write(key, body, response.headers.get("content-type"), context.now());
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * JOBS-read-write-coalescing (owner, 1 Jan 2027): a read must not be able to start an unbounded number of writes.
 *
 * Every read of the default first page stores that page's snapshot, from `src/worker.ts` inside `ctx.waitUntil`. A
 * burst of reads was therefore a burst of writes, and on 31 Dec 2026 the container answered nothing for eighty
 * minutes while reads queued behind their own writes. The lease already in place bounds how often a refresh STARTS,
 * which is not the same as bounding how many RUN AT ONCE.
 *
 * One write in flight per key, and a read that arrives while one is running joins that one instead of starting a
 * second. Nothing here makes a read wait on a refresh that has not started - the write is still in `waitUntil` - and a
 * source nobody reads still gets no write, so freshness and the unread-page case are exactly as they were.
 *
 * The map lives in the isolate, so the bound is per isolate: two isolates may each hold one write in flight for the
 * same key. That bounds the burst one edge instance produces, which is the burst that wedged the container, and it
 * costs nothing per request. A durable cross-isolate lease would need a D1 round trip on every read - the cost this
 * exists to avoid.
 */
export function coalesceSnapshotWrite(
  key: string,
  start: () => Promise<boolean>,
  inFlight: Map<string, Promise<boolean>> = snapshotWritesInFlight,
): Promise<boolean> {
  const running = inFlight.get(key);
  if (running) return running;
  const started = Promise.resolve().then(start).finally(() => { if (inFlight.get(key) === started) inFlight.delete(key); });
  inFlight.set(key, started);
  return started;
}

/** In-flight snapshot writes, one per key. Exported so a test can prove the map is per key and that it empties. */
export const snapshotWritesInFlight = new Map<string, Promise<boolean>>();

export type WarmResult = { country: string | null; stored: boolean; status?: number; reason?: string };

/**
 * Render and store one copy per configured country. Called from the hourly cron, after the jobs tick, so the
 * container has just been woken by the tick and the renders cost little.
 */
export async function warmPageSnapshots(options: {
  readonly store: SnapshotStore | null;
  readonly countries: string[];
  readonly buildId: string;
  readonly origin: string;
  readonly fetchPage: (url: string) => Promise<Response>;
  readonly now: () => number;
}): Promise<WarmResult[]> {
  if (!options.store || options.countries.length === 0) return [];
  const results: WarmResult[] = [];
  for (const country of [null, ...options.countries]) {
    const url = `${options.origin}${SNAPSHOT_PATH}?offset=0${country === null ? "" : `&location=${encodeURIComponent(country)}`}`;
    try {
      const response = await options.fetchPage(url);
      if (response.status !== 200 || response.headers.has("set-cookie")) {
        results.push({ country, stored: false, status: response.status, reason: "not a shareable page" });
        continue;
      }
      const body = await response.arrayBuffer();
      const problem = snapshotBodyProblem(body);
      if (problem !== null) {
        results.push({ country, stored: false, status: response.status, reason: problem });
        continue;
      }
      await options.store.write(snapshotKey(options.buildId, country), body, response.headers.get("content-type"), options.now());
      results.push({ country, stored: true, status: response.status });
    } catch (error) {
      results.push({ country, stored: false, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

/** The countries worth keeping, from the Worker's own var; empty means the feature is off. */
export function snapshotCountriesOf(env: Record<string, unknown>): string[] {
  const value = env.SNAPSHOT_COUNTRIES;
  return parseSnapshotCountries(typeof value === "string" ? value : undefined);
}

export type DirectoryWarmResult = { stored: boolean; status?: number; reason?: string };

/**
 * PERF-first-api-cold-start (D-1024): render and store the directory copy once. Called from the hourly cron after
 * the jobs tick, so the container has just been woken and the render costs little. A refusal or a bad body is
 * reported without storing, and never overwrites a good copy.
 */
export async function warmDirectorySnapshot(options: {
  readonly store: SnapshotStore | null;
  readonly buildId: string;
  readonly origin: string;
  readonly fetchPage: (url: string) => Promise<Response>;
  readonly now: () => number;
}): Promise<DirectoryWarmResult> {
  if (!options.store) return { stored: false, reason: "feature off" };
  try {
    const response = await options.fetchPage(`${options.origin}${DIRECTORY_PATH}`);
    if (response.status !== 200 || response.headers.has("set-cookie")) return { stored: false, status: response.status, reason: "not a shareable page" };
    const body = await response.arrayBuffer();
    const problem = directoryBodyProblem(body);
    if (problem !== null) return { stored: false, status: response.status, reason: problem };
    await options.store.write(directorySnapshotKey(options.buildId), body, response.headers.get("content-type"), options.now());
    return { stored: true, status: response.status };
  } catch (error) {
    return { stored: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export { SNAPSHOT_MAX_AGE_MS };
