// @vitest-environment node
// DEPLOY-asset-404-body (30 Dec 2026): a missing /assets/ file answered 404 with the 130 KB single-page
// shell as its body, so a module loader parsed the app document as JavaScript and the browser reported an
// export or MIME failure at a chunk the page had every right to ask for. Measured live: a chunk from the
// build replaced twenty minutes earlier answered 404, text/html, 130262 bytes. A missing asset must answer
// a missing file: no body, no HTML, no cache.
import { describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/_middleware";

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

  it("leaves a 404 for a page route alone, so the app can render its own not-found", async () => {
    const next = nextWith(404, SHELL, "text/html; charset=utf-8");
    const response = await onRequest({ request: new Request("https://skipwait.me/not-a-route"), next });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(SHELL);
  });
});
