// COMPANY-SEO-stale-at-worker (30 Dec 2026): the container answers 503 on a company page when a swap emptied the
// memory its fallback lives in. The Worker fronts the route and does not swap, so it holds a copy. These pin the three
// constraints: bounded, says how old, falls through.
import { describe, expect, it, vi } from "vitest";
import { CACHE_HEADER, STORED_AT_HEADER } from "../shared/edgeJobsCache";
import { COMPANY_SEO_COPY_MAX_AGE_MS, companySeoCopyKey, serveCompanySeoStaleCopy } from "../shared/companySeoStaleCopy";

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

const document = (body = '{"ok":true}') => new Response(body, { status: 200, headers: { "content-type": "application/json" } });
const failure = () => new Response('{"error":"down"}', { status: 503, headers: { "content-type": "application/json" } });

function run(cache: Cache, upstream: () => Promise<Response>, now = NOW, init: RequestInit = {}) {
  const waitUntil = vi.fn();
  return {
    waitUntil,
    response: serveCompanySeoStaleCopy(new Request(`https://skipwait.me${DOCUMENT}`, init), { cache, waitUntil, now: () => now }, upstream),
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
