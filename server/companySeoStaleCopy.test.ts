// COMPANY-SEO-stale-at-worker (30 Dec 2026): the container answers 503 on a company page when a swap emptied the
// memory its fallback lives in. The Worker fronts the route and does not swap, so it holds a copy. These pin the three
// constraints: bounded, says how old, falls through.
//
// COMPANY-SEO-cold-d1 (31 Dec 2026): an edge copy cannot answer a slug this colo has never served, so the tests that
// matter most here are the cold ones - an empty edge cache, a stored copy, a container answering 503 - and the proof
// is that a fresh process answers 200 from the store, not that a warm route still works.
import { describe, expect, it, vi } from "vitest";
import { CACHE_HEADER, STORED_AT_HEADER } from "../shared/edgeJobsCache";
import {
  COMPANY_SEO_COPY_MAX_AGE_MS,
  COMPANY_SEO_SNAPSHOT_MAX_AGE_MS,
  COMPANY_SEO_SNAPSHOT_READ_DEADLINE_MS,
  companySeoCopyKey,
  companySeoSnapshotKey,
  serveCompanySeoStaleCopy,
  type CompanySeoCopyStore,
} from "../shared/companySeoStaleCopy";

const NOW = Date.parse("2026-12-30T05:00:00Z");
const DOCUMENT = "/api/company-seo/directory/acme-labs";

function fakeCache() {
  const entries = new Map<string, Response>();
  const cache = {
    async match(request: Request) {
      const hit = entries.get(new URL(request.url).pathname);
      return hit ? hit.clone() : undefined;
    },
    async put(request: Request, response: Response) {
      entries.set(new URL(request.url).pathname, response.clone());
    },
    entries,
  };
  return cache as unknown as Cache & { entries: Map<string, Response> };
}

type StoredRow = { body: ArrayBuffer; storedAt: number; contentType: string | null };

function fakeStore(rows: StoredRow[] = []) {
  const entries = new Map<string, StoredRow>(rows);
  const writes: string[] = [];
  const store: CompanySeoCopyStore = {
    async read(key) {
      return entries.get(key) ?? null;
    },
    async write(key, body, contentType, storedAt) {
      writes.push(key);
      entries.set(key, { body, contentType, storedAt });
    },
  };
  return { store, entries, writes };
}

const bytesOf = (slug: string, state = "ready") =>
  new TextEncoder().encode(JSON.stringify({ version: 1, state, identity: { kind: "directory", slug } })).buffer as ArrayBuffer;

const storedCopy = (pathname: string, slug: string, storedAt: number): [string, StoredRow] => [
  companySeoSnapshotKey(pathname),
  { body: bytesOf(slug), storedAt, contentType: "application/json; charset=utf-8" },
];

const document = (body = '{"ok":true}') => new Response(body, { status: 200, headers: { "content-type": "application/json" } });
const failure = () => new Response('{"error":"down"}', { status: 503, headers: { "content-type": "application/json" } });

function run(
  cache: Cache,
  upstream: () => Promise<Response>,
  now = NOW,
  init: RequestInit = {},
  store: CompanySeoCopyStore | null = null,
  path = DOCUMENT,
) {
  const waitUntil = vi.fn();
  return {
    waitUntil,
    response: serveCompanySeoStaleCopy(new Request(`https://skipwait.me${path}`, init), { cache, waitUntil, now: () => now, store }, upstream),
  };
}

describe("a company page keeps a copy at the Worker, so a swap cannot empty it", () => {
  it("stores a copy of a good answer and serves it as it came", async () => {
    const cache = fakeCache();
    const { response, waitUntil } = run(cache, async () => document());
    const served = await response;
    expect(served.status).toBe(200);
    expect(await served.text()).toBe('{"ok":true}');
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const key = new URL(companySeoCopyKey(new Request(`https://skipwait.me${DOCUMENT}`)).url).pathname;
    expect(cache.entries.has(key)).toBe(true);
  });

  it("answers the page from the copy when the container fails, and says how old it is", async () => {
    const cache = fakeCache();
    await (await run(cache, async () => document())).response;
    const later = NOW + 90_000;
    const { response } = run(cache, async () => failure(), later);
    const served = await response;
    expect(served.status).toBe(200);
    expect(await served.text()).toBe('{"ok":true}');
    expect(served.headers.get(CACHE_HEADER)).toBe("stale");
    expect(served.headers.get("age")).toBe("90");
    // A stale page must not be cached as current.
    expect(served.headers.get("cache-control")).toBe("public, max-age=30");
    expect(served.headers.get(STORED_AT_HEADER)).toBeNull();
  });

  it("falls through to the container's own 503 when there is no copy", async () => {
    const { response } = run(fakeCache(), async () => failure());
    const served = await response;
    expect(served.status).toBe(503);
    expect(served.headers.get(CACHE_HEADER)).toBeNull();
    expect(await served.text()).toBe('{"error":"down"}');
  });

  it("falls through once the copy is older than the window", async () => {
    const cache = fakeCache();
    await (await run(cache, async () => document())).response;
    const tooLate = NOW + COMPANY_SEO_COPY_MAX_AGE_MS + 1;
    const { response } = run(cache, async () => failure(), tooLate);
    expect((await response).status).toBe(503);
  });

  it("never replaces a 404: the container is telling the truth about a company", async () => {
    const cache = fakeCache();
    await (await run(cache, async () => document())).response;
    const { response } = run(cache, async () => new Response("not found", { status: 404 }));
    expect((await response).status).toBe(404);
  });

  it("does not keep or serve a copy for a personalised request", async () => {
    const cache = fakeCache();
    const { response, waitUntil } = run(cache, async () => document(), NOW, { headers: { authorization: "Bearer x" } });
    await response;
    expect(waitUntil).not.toHaveBeenCalled();
    expect(cache.entries.size).toBe(0);
  });

  it("leaves every other API route untouched", async () => {
    const cache = fakeCache();
    const upstream = vi.fn(async () => document());
    const waitUntil = vi.fn();
    const served = await serveCompanySeoStaleCopy(new Request("https://skipwait.me/api/jobs/results?q=x"), { cache, waitUntil, now: () => NOW }, upstream);
    expect(served.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(cache.entries.size).toBe(0);
  });
});

describe("a fresh Worker with an empty edge cache answers from the stored copy", () => {
  it("serves the cold case from D1: no edge copy, a stored copy, a container 503", async () => {
    // The cold case, built rather than assumed: this cache has never seen the page, exactly as a fresh colo has not.
    const cache = fakeCache();
    const { store } = fakeStore([storedCopy(DOCUMENT, "acme-labs", NOW - 90_000)]);
    const { response } = run(cache, async () => failure(), NOW, {}, store);
    const served = await response;
    expect(served.status).toBe(200);
    expect(served.headers.get(CACHE_HEADER)).toBe("stale");
    expect(served.headers.get("age")).toBe("90");
    expect(served.headers.get("cache-control")).toBe("public, max-age=30");
    expect(JSON.parse(await served.text())).toMatchObject({ version: 1, state: "ready", identity: { slug: "acme-labs" } });
  });

  it("stores a good answer so the next fresh process can answer from it", async () => {
    const cache = fakeCache();
    const { store, entries } = fakeStore();
    const { response } = run(cache, async () => new Response(JSON.stringify({ version: 1, state: "ready", identity: { kind: "directory", slug: "store-me" } }), { status: 200, headers: { "content-type": "application/json" } }), NOW, {}, store, "/api/company-seo/directory/store-me");
    await response;
    // waitUntil holds the write; the fake runs it as a real promise, so give it a turn.
    await new Promise(resolve => setTimeout(resolve, 0));
    const row = entries.get(companySeoSnapshotKey("/api/company-seo/directory/store-me"));
    expect(row?.storedAt).toBe(NOW);
    expect(row?.contentType).toBe("application/json");
  });

  it("ignores a stored copy older than the window", async () => {
    const { store } = fakeStore([storedCopy(DOCUMENT, "acme-labs", NOW - COMPANY_SEO_SNAPSHOT_MAX_AGE_MS - 1)]);
    const { response } = run(fakeCache(), async () => failure(), NOW, {}, store);
    expect((await response).status).toBe(503);
  });

  it("never serves another company's stored document", async () => {
    const { store } = fakeStore([storedCopy(DOCUMENT, "some-other-company", NOW - 1_000)]);
    const { response } = run(fakeCache(), async () => failure(), NOW, {}, store);
    expect((await response).status).toBe(503);
  });

  it("refuses a stored body that is not a company document", async () => {
    const { store } = fakeStore([[companySeoSnapshotKey(DOCUMENT), { body: new TextEncoder().encode('{"error":"down"}').buffer as ArrayBuffer, storedAt: NOW - 1_000, contentType: "application/json" }]]);
    const { response } = run(fakeCache(), async () => failure(), NOW, {}, store);
    expect((await response).status).toBe(503);
  });

  it("stays bounded: a stored read that never lands does not hold the answer", async () => {
    const store: CompanySeoCopyStore = { read: () => new Promise(() => {}), write: async () => {} };
    const started = Date.now();
    const { response } = run(fakeCache(), async () => failure(), NOW, {}, store);
    const served = await response;
    const elapsed = Date.now() - started;
    expect(served.status).toBe(503);
    expect(elapsed).toBeLessThan(COMPANY_SEO_SNAPSHOT_READ_DEADLINE_MS + 500);
  });

  it("answers from the edge copy when it has one, without waiting on the stored read", async () => {
    const cache = fakeCache();
    await (await run(cache, async () => document())).response;
    // The store holds a different body on purpose: the answer proves which tier answered.
    const store = fakeStore([storedCopy(DOCUMENT, "acme-labs", NOW - 90_000)]);
    const read = vi.spyOn(store.store, "read");
    const { response } = run(cache, async () => failure(), NOW + 60_000, {}, store.store);
    const served = await response;
    expect(served.status).toBe(200);
    expect(await served.text()).toBe('{"ok":true}');
    // The stored read starts with the fetch, so it is never on the success path's clock; it just does not answer here.
    expect(read).toHaveBeenCalledTimes(1);
    expect(served.headers.get("age")).toBe("60");
  });
});
