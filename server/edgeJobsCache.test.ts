import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest, isDefaultJobsResultsRequest, isPersonalisedRequest, JOBS_CACHE_FRESH_MS } from "../functions/api/[[path]]";

const STORED_AT = "x-edge-stored-at";

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    async match(key: Request) { const hit = store.get(key.url); return hit ? hit.clone() : undefined; },
    async put(key: Request, response: Response) { store.set(key.url, response.clone()); },
  };
}

function context(url: string, init: { headers?: Record<string, string>; cache?: ReturnType<typeof memoryCache> } = {}) {
  const waits: Promise<unknown>[] = [];
  const request = new Request(url, { method: "GET", headers: init.headers });
  return {
    waits,
    value: {
      request,
      env: { API_ORIGIN: "https://api.example", CF_PAGES_COMMIT_SHA: "build-1" },
      waitUntil: (promise: Promise<unknown>) => { waits.push(promise); },
      next: async () => new Response("next"),
      params: {},
      data: {},
    },
  };
}

const jsonResponse = (body: string) => new Response(body, { status: 200, headers: { "content-type": "application/json" } });

describe("edge cache for the default jobs first page", () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    fetchSpy.mockImplementation(async () => jsonResponse('{"jobs":[1]}'));
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("only treats the default first page as cacheable", () => {
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results"))).toBe(true);
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results?offset=0"))).toBe(true);
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results?offset=50"))).toBe(false);
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results?location=India"))).toBe(false);
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results?q=engineer"))).toBe(false);
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/companies/stripe/jobs"))).toBe(false);
    expect(isPersonalisedRequest(new Request("https://skipwait.me/api/jobs/results", { headers: { authorization: "Bearer x" } }))).toBe(true);
  });

  it("serves a fresh hit without touching the container", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    const stored = jsonResponse('{"jobs":["cached"]}');
    const headers = new Headers(stored.headers); headers.set(STORED_AT, String(Date.now()));
    await cache.put(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1"), new Response('{"jobs":["cached"]}', { status: 200, headers }));
    const { value } = context("https://skipwait.me/api/jobs/results?offset=0", { cache });
    const response = await onRequest(value as never);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(response.headers.get("x-edge-cache")).toBe("hit");
    expect(await response.text()).toContain("cached");
  });

  it("serves a stale entry immediately and refreshes it in the background", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    const headers = new Headers({ "content-type": "application/json" });
    headers.set(STORED_AT, String(Date.now() - JOBS_CACHE_FRESH_MS - 1_000));
    await cache.put(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1"), new Response('{"jobs":["stale"]}', { status: 200, headers }));
    fetchSpy.mockImplementation(async () => jsonResponse('{"jobs":["fresh"]}'));
    const { value, waits } = context("https://skipwait.me/api/jobs/results", { cache });
    const response = await onRequest(value as never);
    expect(response.headers.get("x-edge-cache")).toBe("stale");
    expect(await response.text()).toContain("stale");
    expect(waits).toHaveLength(1);
    await Promise.all(waits);
    const refreshed = await cache.match(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1"));
    expect(await refreshed?.text()).toContain("fresh");
  });

  it("never caches a request that carries an Authorization header", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    const { value, waits } = context("https://skipwait.me/api/jobs/results", { headers: { authorization: "Bearer token" }, cache });
    await onRequest(value as never);
    await Promise.all(waits);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(cache.store.size).toBe(0);
  });

  it("never answers a filtered or paged request from the cached default", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    const headers = new Headers(); headers.set(STORED_AT, String(Date.now()));
    await cache.put(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1"), new Response('{"jobs":["default"]}', { status: 200, headers }));
    for (const search of ["?offset=50", "?location=India", "?q=engineer"]) {
      const { value } = context(`https://skipwait.me/api/jobs/results${search}`, { cache });
      const response = await onRequest(value as never);
      expect(response.headers.get("x-edge-cache")).toBeNull();
      expect(await response.text()).toContain("1");
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("rewrites only a redirect whose parsed origin is the API origin, never a lookalike host", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    fetchSpy.mockImplementationOnce(async () => new Response(null, { status: 302, headers: { location: "https://api.example/next?x=1" } }));
    const { value } = context("https://skipwait.me/api/jobs/results", { cache });
    const rewritten = await onRequest(value as never);
    expect(rewritten.headers.get("location")).toBe("https://skipwait.me/next?x=1");

    fetchSpy.mockImplementationOnce(async () => new Response(null, { status: 302, headers: { location: "https://api.example.evil.test/next" } }));
    const { value: lookalike } = context("https://skipwait.me/api/jobs/results", { cache });
    const kept = await onRequest(lookalike as never);
    expect(kept.headers.get("location")).toBe("https://api.example.evil.test/next");
  });
});
