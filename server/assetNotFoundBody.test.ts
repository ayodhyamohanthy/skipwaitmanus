// @vitest-environment node
// DEPLOY-asset-404-body (30 Dec 2026): a missing /assets/ file answered 404 with the 130 KB single-page
// shell as its body, so a module loader parsed the app document as JavaScript and the browser reported an
// export or MIME failure at a chunk the page had every right to ask for. Measured live: a chunk from the
// build replaced twenty minutes earlier answered 404, text/html, 130262 bytes. A missing asset must answer
// a missing file: no body, no HTML, no cache.
import { describe, expect, it, vi } from "vitest";
import { onRequest, PREVIOUS_ASSET_HEADER, resetPreviousAssetOriginForTests } from "../functions/_middleware";

const SHELL = `<!doctype html><html lang="en"><head><title>skipwait.me</title></head><body><div id="root"></div></body></html>`;

const nextWith = (status: number, body: string, type: string) =>
  vi.fn(async () => new Response(body, { status, headers: { "content-type": type } }));

describe("a missing built asset answers a missing file, not the app shell", () => {
  it("drops the HTML body of a 404 under /assets/", async () => {
    const next = nextWith(404, SHELL, "text/html; charset=utf-8");
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/CompanyDemandList-DFm11IIm.js"), next });
    expect(next).toHaveBeenCalledOnce();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("still serves a real asset with its own headers", async () => {
    const next = vi.fn(async () => new Response("export{}", { status: 200, headers: { "content-type": "application/javascript", "cache-control": "public, max-age=31536000, immutable" } }));
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/Explore-B2K4WM2h.js"), next });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("export{}");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("drops the HTML body of a 404 under /brand/ too", async () => {
    const next = nextWith(404, SHELL, "text/html; charset=utf-8");
    const response = await onRequest({ request: new Request("https://skipwait.me/brand/icon-192.png"), next });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });

  it("leaves a 404 for a page route alone, so the app can render its own not-found", async () => {
    const next = nextWith(404, SHELL, "text/html; charset=utf-8");
    const response = await onRequest({ request: new Request("https://skipwait.me/not-a-route"), next });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(SHELL);
  });
});

// DEPLOY-asset-previous-build (30 Dec 2026): a chunk the page never fetched is in no cache, so the previous
// deployment's origin answers it. Every failure falls through to the plain 404 - a broken fallback must never
// be slower than no fallback.
const PREVIOUS = "https://6a5cb1a6.skipwait.pages.dev";
const pointer = (origin: string, until: number) => ({ ASSETS: { fetch: async () => new Response(JSON.stringify({ origin, until }), { status: 200, headers: { "content-type": "application/json" } }) } });

describe("a missing chunk is answered from the build this deploy replaced", () => {
  it("returns the previous build's chunk with a marker header", async () => {
    resetPreviousAssetOriginForTests();
    const stub = vi.fn(async () => new Response("export{I as CompanyDemandList}", { status: 200, headers: { "content-type": "application/javascript" } }));
    vi.stubGlobal("fetch", stub);
    const next = nextWith(404, SHELL, "text/html; charset=utf-8");
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/CompanyDemandList-DFm11IIm.js"), next, env: pointer(PREVIOUS, Date.now() + 60_000) });
    expect(stub).toHaveBeenCalledOnce();
    expect(String(stub.mock.calls[0][0])).toBe(`${PREVIOUS}/assets/CompanyDemandList-DFm11IIm.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get(PREVIOUS_ASSET_HEADER)).toBe("1");
    expect(await response.text()).toBe("export{I as CompanyDemandList}");
    vi.unstubAllGlobals();
  });

  it("falls through to the plain 404 when the pointer has expired", async () => {
    resetPreviousAssetOriginForTests();
    const stub = vi.fn();
    vi.stubGlobal("fetch", stub);
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/old.js"), next: nextWith(404, SHELL, "text/html; charset=utf-8"), env: pointer(PREVIOUS, Date.now() - 1) });
    expect(stub).not.toHaveBeenCalled();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    vi.unstubAllGlobals();
  });

  it("falls through to the plain 404 when the previous origin refuses", async () => {
    resetPreviousAssetOriginForTests();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/old.js"), next: nextWith(404, SHELL, "text/html; charset=utf-8"), env: pointer(PREVIOUS, Date.now() + 60_000) });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    vi.unstubAllGlobals();
  });

  it("falls through to the plain 404 when the previous fetch throws", async () => {
    resetPreviousAssetOriginForTests();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/old.js"), next: nextWith(404, SHELL, "text/html; charset=utf-8"), env: pointer(PREVIOUS, Date.now() + 60_000) });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    vi.unstubAllGlobals();
  });

  it("rejects a pointer that is not a deployment origin", async () => {
    resetPreviousAssetOriginForTests();
    const stub = vi.fn();
    vi.stubGlobal("fetch", stub);
    const response = await onRequest({ request: new Request("https://skipwait.me/assets/old.js"), next: nextWith(404, SHELL, "text/html; charset=utf-8"), env: pointer("https://evil.example.com", Date.now() + 60_000) });
    expect(stub).not.toHaveBeenCalled();
    expect(response.status).toBe(404);
    vi.unstubAllGlobals();
  });
});

// DEPLOY-asset-previous-generations (30 Dec 2026): one previous build is a five-minute window when the site
// deploys every five minutes. Measured: 18 successful web deploys between 23:57Z and 01:32Z, and a chunk from
// two generations back answered 404 while the fallback held only the build immediately before. The pointer now
// keeps the last N generations, and the middleware tries them newest first inside one fetch budget.
const listPointer = (entries: { origin: string; until: number }[]) => ({
  ASSETS: { fetch: async () => new Response(JSON.stringify({ origins: entries }), { status: 200, headers: { "content-type": "application/json" } }) },
});
const ORIGIN_NEW = "https://aaaa1111.skipwait.pages.dev";
const ORIGIN_MID = "https://bbbb2222.skipwait.pages.dev";
const ORIGIN_OLD = "https://cccc3333.skipwait.pages.dev";

describe("a missing chunk is answered from the newest kept build that still has it", () => {
  it("answers from the second generation when the newest build has dropped the chunk", async () => {
    resetPreviousAssetOriginForTests();
    const tried: string[] = [];
    // Compare the parsed host, never a string prefix: CodeQL's incomplete-URL-substring rule is right that
    // `startsWith` on a URL can be satisfied by an attacker's host, and a test is where that habit should not start.
    const newestHost = new URL(ORIGIN_NEW).host;
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = new URL(String(input));
      tried.push(url.href);
      if (url.host === newestHost) return new Response("", { status: 404 });
      return new Response("export{I as CompanyDemandList}", { status: 200, headers: { "content-type": "application/javascript" } });
    }));
    const until = Date.now() + 60_000;
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/CompanyDemandList-DFm11IIm.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: listPointer([{ origin: ORIGIN_NEW, until }, { origin: ORIGIN_MID, until: until - 1000 }, { origin: ORIGIN_OLD, until: until - 2000 }]),
    });
    expect(tried).toEqual([
      `${ORIGIN_NEW}/assets/CompanyDemandList-DFm11IIm.js`,
      `${ORIGIN_MID}/assets/CompanyDemandList-DFm11IIm.js`,
    ]);
    expect(response.status).toBe(200);
    expect(response.headers.get(PREVIOUS_ASSET_HEADER)).toBe("1");
    expect(await response.text()).toBe("export{I as CompanyDemandList}");
    vi.unstubAllGlobals();
  });

  it("answers the plain 404 with no marker when every kept build has dropped the chunk", async () => {
    resetPreviousAssetOriginForTests();
    const stub = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", stub);
    const until = Date.now() + 60_000;
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/GoalMoreMenu-CXzTumzq.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: listPointer([{ origin: ORIGIN_NEW, until }, { origin: ORIGIN_MID, until }, { origin: ORIGIN_OLD, until }]),
    });
    expect(stub).toHaveBeenCalledTimes(3);
    expect(response.status).toBe(404);
    expect(response.headers.get(PREVIOUS_ASSET_HEADER)).toBeNull();
    expect(await response.text()).toBe("");
    vi.unstubAllGlobals();
  });

  it("skips an expired entry and still answers from the next one", async () => {
    resetPreviousAssetOriginForTests();
    const tried: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      tried.push(String(input));
      return new Response("export{}", { status: 200, headers: { "content-type": "application/javascript" } });
    }));
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/old.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: listPointer([{ origin: ORIGIN_NEW, until: Date.now() - 1 }, { origin: ORIGIN_MID, until: Date.now() + 60_000 }]),
    });
    expect(tried).toEqual([`${ORIGIN_MID}/assets/old.js`]);
    expect(response.status).toBe(200);
    vi.unstubAllGlobals();
  });

  // OPS-asset-retention-window (30 Dec 2026): the kept list is bounded by the window, not by a count, so a file from
  // a generation older than the old eighteen-entry cap still resolves while its origin is inside the window. This is
  // the case the cap broke: on a fast day the cap was reached in about 95 minutes.
  it("answers from a generation older than the old eighteen-entry cap, while it is inside the window", async () => {
    resetPreviousAssetOriginForTests();
    const until = Date.now() + 60_000;
    const entries = Array.from({ length: 25 }, (_, index) => ({
      origin: `https://gen${String(index).padStart(4, "0")}.skipwait.pages.dev`,
      until: until - index * 1000,
    }));
    const oldest = entries[entries.length - 1].origin;
    const tried: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = new URL(String(input));
      tried.push(url.href);
      if (url.host === new URL(oldest).host) return new Response("export{I as DeviceAutoPrompt}", { status: 200, headers: { "content-type": "application/javascript" } });
      return new Response("", { status: 404 });
    }));
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/DeviceAutoPrompt-BpMkk48r.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: listPointer(entries),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get(PREVIOUS_ASSET_HEADER)).toBe("1");
    expect(await response.text()).toBe("export{I as DeviceAutoPrompt}");
    // The walk reached the twenty-fifth generation, which an eighteen-entry cap would have sliced away.
    expect(tried).toHaveLength(25);
    expect(tried[24]).toBe(`${oldest}/assets/DeviceAutoPrompt-BpMkk48r.js`);
    vi.unstubAllGlobals();
  });

  it("still stops at the walk budget rather than trading a fast 404 for a slow one", async () => {
    resetPreviousAssetOriginForTests();
    const until = Date.now() + 60_000;
    const entries = Array.from({ length: 120 }, (_, index) => ({ origin: `https://bud${String(index).padStart(4, "0")}.skipwait.pages.dev`, until }));
    // Every origin hangs: the budget, not the list length, has to end the walk.
    vi.stubGlobal("fetch", vi.fn((input: unknown, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })));
    const started = Date.now();
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/DeviceAutoPrompt-BpMkk48r.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: listPointer(entries),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(Date.now() - started).toBeLessThan(3000);
    vi.unstubAllGlobals();
  });

  it("still reads the single-entry pointer a build in flight was written with", async () => {
    resetPreviousAssetOriginForTests();
    const stub = vi.fn(async () => new Response("export{}", { status: 200, headers: { "content-type": "application/javascript" } }));
    vi.stubGlobal("fetch", stub);
    const response = await onRequest({
      request: new Request("https://skipwait.me/assets/old.js"),
      next: nextWith(404, SHELL, "text/html; charset=utf-8"),
      env: pointer(PREVIOUS, Date.now() + 60_000),
    });
    expect(String(stub.mock.calls[0][0])).toBe(`${PREVIOUS}/assets/old.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get(PREVIOUS_ASSET_HEADER)).toBe("1");
    vi.unstubAllGlobals();
  });
});
