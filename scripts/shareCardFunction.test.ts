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
