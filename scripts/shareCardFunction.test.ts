import { describe, expect, it, vi } from "vitest";
import { isWellFormedShareToken, onRequest } from "../functions/share-card/[token]";

const run = (token: string, env: Record<string, unknown> = {}) => (onRequest as unknown as (c: unknown) => Promise<Response>)({
  params: { token }, env,
  request: new Request(`https://skipwait.me/share-card/${token}`),
  next: async () => new Response("<html>app</html>", { status: 200, headers: { "content-type": "text/html" } }),
});

describe("share-card Pages function", () => {
  it("accepts API-shaped tokens", () => {
    expect(isWellFormedShareToken("abcdefgh-12345678")).toBe(true);
    expect(isWellFormedShareToken("bogus")).toBe(false);
    expect(isWellFormedShareToken("x".repeat(65))).toBe(false);
  });
  it("404s a malformed token but keeps the app body", async () => {
    const res = await run("bogus");
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(await res.text()).toContain("app");
  });
  it("hydrates a well-formed token's preview with the company the card names (#97)", async () => {
    const shell = '<!doctype html><html><head><title>Home</title><meta property="og:title" content="Home"></head><body><div id="root"></div></body></html>';
    const api = vi.fn(async () => new Response(JSON.stringify({ available: true, company: { name: "Acme" } }), { status: 200 }));
    const assets = vi.fn(async () => new Response(shell, { status: 200, headers: { "content-type": "text/html" } }));
    const res = await run("abcdefgh-12345678", { API: { fetch: api }, ASSETS: { fetch: assets } });
    const html = await res.text();
    expect(html).toContain("<title>Referral accepted at Acme — skipwait.me</title>");
    expect(html).toContain('property="og:title" content="Referral accepted at Acme — skipwait.me"');
    expect(html).toContain('property="og:url" content="https://skipwait.me/share-card/abcdefgh-12345678"');
    expect(String(api.mock.calls[0]?.[0])).toBe("https://skipwait.me/api/invite-unfurl?kind=share&token=abcdefgh-12345678");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
  });

  it("still serves the plain token shell when the metadata read fails", async () => {
    const shell = '<!doctype html><html><head><title>Home</title></head><body><div id="root"></div></body></html>';
    const res = await run("abcdefgh-12345678", { API: { fetch: async () => new Response("nope", { status: 500 }) }, ASSETS: { fetch: async () => new Response(shell, { status: 200 }) } });
    expect(await res.text()).toBe(shell);
  });

  it("passes a well-formed token through", async () => {
    expect((await run("abcdefgh-12345678")).status).toBe(200);
  });
  it("serves the preloaded token shell for a well-formed token when the asset binding is present", async () => {
    const assets = vi.fn(async () => new Response("<html>token shell</html>", { status: 200, headers: { "content-type": "text/html" } }));
    const res = await run("abcdefgh-12345678", { ASSETS: { fetch: assets } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("token shell");
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/token-share-card");
  });
  it("falls back to the app response when the shell asset is unavailable", async () => {
    const res = await run("abcdefgh-12345678", { ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("app");
  });
});
