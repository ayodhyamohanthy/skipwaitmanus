import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest, isDefaultJobsResultsRequest, isPersonalisedRequest, JOBS_CACHE_FRESH_MS } from "../functions/api/[[path]]";
import { cacheableJobsLocation, cacheableJobsView } from "../shared/edgeJobsCache";
import { COUNTRY_LABELS } from "../shared/countryLabels";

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
    // The page fills in the visitor's country before its first request, so that view is the default one.
    expect(isDefaultJobsResultsRequest(new URL("https://skipwait.me/api/jobs/results?location=India"))).toBe(true);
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
    for (const search of ["?offset=50", "?location=Bengaluru", "?q=engineer", "?location=India&q=engineer", "?location=India&offset=50"]) {
      const { value } = context(`https://skipwait.me/api/jobs/results${search}`, { cache });
      const response = await onRequest(value as never);
      expect(response.headers.get("x-edge-cache")).toBeNull();
      expect(await response.text()).toContain("1");
    }
    expect(fetchSpy).toHaveBeenCalledTimes(5);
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

describe("a country location joins the cache key, free text does not", () => {
  it("keys a country label, case- and space-insensitively", () => {
    const plain = cacheableJobsLocation(new URL("https://skipwait.me/api/jobs/results?offset=0"));
    expect(plain).toEqual({ cacheable: true, location: null });
    const us = cacheableJobsLocation(new URL("https://skipwait.me/api/jobs/results?location=United%20States&offset=0"));
    expect(us).toEqual({ cacheable: true, location: "United States" });
    const padded = cacheableJobsLocation(new URL("https://skipwait.me/api/jobs/results?location=%20united%20%20states%20"));
    expect(padded).toEqual({ cacheable: true, location: "United States" });
    expect(cacheableJobsLocation(new URL("https://skipwait.me/api/jobs/results?location=India"))).toEqual({ cacheable: true, location: "India" });
  });

  it("refuses anything that is not a country label, so free text cannot fragment the cache", () => {
    for (const location of ["Bengaluru", "94103", "united states of america", "USA", "India, Karnataka", "", "England"]) {
      const view = cacheableJobsLocation(new URL(`https://skipwait.me/api/jobs/results?location=${encodeURIComponent(location)}`));
      expect(view.cacheable).toBe(false);
    }
  });

  it("keeps two countries on separate entries and never serves one to the other", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    vi.stubGlobal("fetch", vi.fn(async (input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      return jsonResponse(JSON.stringify({ from: new URL(url).pathname + new URL(url).search }));
    }));
    const first = context("https://skipwait.me/api/jobs/results?location=India&offset=0", { cache });
    const firstResponse = await onRequest(first.value as never);
    expect(firstResponse.headers.get("x-edge-cache")).toBe("miss");
    await Promise.all(first.waits);
    const us = context("https://skipwait.me/api/jobs/results?location=United%20States&offset=0", { cache });
    const usResponse = await onRequest(us.value as never);
    expect(usResponse.headers.get("x-edge-cache")).toBe("miss");
    const again = context("https://skipwait.me/api/jobs/results?location=INDIA&offset=0", { cache });
    const againResponse = await onRequest(again.value as never);
    expect(againResponse.headers.get("x-edge-cache")).toBe("hit");
    expect([...cache.store.keys()].sort()).toEqual([
      "https://skipwait.me/__edge-cache/api/jobs/results?build=build-1&location=India",
      "https://skipwait.me/__edge-cache/api/jobs/results?build=build-1&location=United%20States",
    ]);
    vi.unstubAllGlobals();
  });

  it("lists every country the default-location lookup can return", async () => {
    const { readFile } = await import("node:fs/promises");
    const artifact = JSON.parse(await readFile(new URL("../server/data/gazetteer.json", import.meta.url), "utf8"));
    const fromArtifact = [...new Set(artifact.places.filter((p: { kind: string }) => p.kind === "country").map((p: { name: string }) => p.name))].sort();
    expect([...COUNTRY_LABELS].sort()).toEqual(fromArtifact);
  });
});

// PERF-jobs-cold (24 Dec 2026 live pass): a signed-out first visit to /jobs asks for the country-ranked default,
// `?loc=<country>&locDefault=1&offset=0`, and on a cold colo that request missed the cache twice (the Pages
// Function's seed read, then the browser). The ranked default is its own entry: `loc` ranks the whole catalog and
// returns `locationTotal`, `location` filters, so the two answers differ and must never share a key.
describe("the country-ranked default first page is cached as its own entry", () => {
  const ranked = (search: string) => cacheableJobsView(new URL(`https://skipwait.me/api/jobs/results${search}`));

  it("keys a ranked country label, case- and space-insensitively, apart from location", () => {
    expect(ranked("?loc=United+States&locDefault=1&offset=0")).toEqual({ cacheable: true, location: null, ranked: "United States" });
    expect(ranked("?loc=%20india%20&locDefault=1")).toEqual({ cacheable: true, location: null, ranked: "India" });
    expect(ranked("?location=India&offset=0")).toEqual({ cacheable: true, location: "India", ranked: null });
    expect(ranked("?offset=0")).toEqual({ cacheable: true, location: null, ranked: null });
  });

  it("refuses every other shape of loc or locDefault, so the ranked entries stay bounded by the country list", () => {
    for (const search of [
      "?loc=India", // a ranking place the seeker chose is not the connection default
      "?locDefault=1",
      "?location=India&locDefault=1",
      "?loc=Bengaluru&locDefault=1",
      "?loc=USA&locDefault=1",
      "?loc=India&locDefault=2",
      "?loc=India&location=India&locDefault=1",
      "?loc=India&loc=Germany&locDefault=1",
      "?loc=India&locDefault=1&offset=50",
      "?loc=India&locDefault=1&q=engineer",
    ]) {
      expect(ranked(search).cacheable, search).toBe(false);
    }
  });

  it("leaves the page-snapshot view of a ranked request uncacheable, so a snapshot of the plain page is never served for it", () => {
    // src/pageSnapshots.ts keys snapshots by `cacheableJobsLocation(url).location` alone.
    expect(cacheableJobsLocation(new URL("https://skipwait.me/api/jobs/results?loc=India&locDefault=1&offset=0")).cacheable).toBe(false);
  });

  it("serves a ranked default from its own entry: a miss, then a hit, never the plain or location copy", async () => {
    const cache = memoryCache();
    vi.stubGlobal("caches", { default: cache });
    const upstream = vi.fn(async (input: Request | string) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      return jsonResponse(JSON.stringify({ from: url.search }));
    });
    vi.stubGlobal("fetch", upstream);
    const headers = new Headers(); headers.set(STORED_AT, String(Date.now()));
    await cache.put(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1"), new Response('{"from":"plain"}', { status: 200, headers }));
    await cache.put(new Request("https://skipwait.me/__edge-cache/api/jobs/results?build=build-1&location=United%20States"), new Response('{"from":"location"}', { status: 200, headers }));

    const first = context("https://skipwait.me/api/jobs/results?loc=United+States&locDefault=1&offset=0", { cache });
    const firstResponse = await onRequest(first.value as never);
    expect(firstResponse.headers.get("x-edge-cache")).toBe("miss");
    expect(await firstResponse.text()).toContain("loc=United");
    await Promise.all(first.waits);

    const again = context("https://skipwait.me/api/jobs/results?loc=united%20states&locDefault=1&offset=0", { cache });
    const againResponse = await onRequest(again.value as never);
    expect(againResponse.headers.get("x-edge-cache")).toBe("hit");
    expect(await againResponse.text()).toContain("loc=United");
    expect(upstream).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()].sort()).toEqual([
      "https://skipwait.me/__edge-cache/api/jobs/results?build=build-1",
      "https://skipwait.me/__edge-cache/api/jobs/results?build=build-1&loc=United%20States&locDefault=1",
      "https://skipwait.me/__edge-cache/api/jobs/results?build=build-1&location=United%20States",
    ]);
    vi.unstubAllGlobals();
  });
});
