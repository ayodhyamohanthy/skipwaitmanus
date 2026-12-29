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
