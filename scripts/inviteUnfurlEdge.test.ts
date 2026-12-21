import { onRequest as middleware } from "../functions/_middleware";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInviteUnfurlPage, type InviteUnfurlPageContext } from "../shared/inviteUnfurlPage";
import { onRequest as refer } from "../functions/refer/[companySlug]/[vanityAlias]";
import { onRequest as fast } from "../functions/fast/[linkCode]";
import { onRequest as invite } from "../functions/r/[token]";

const TOKEN = "b".repeat(43);
const SHELL = '<!doctype html><html><head><title>Home</title><meta property="og:title" content="Home"></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
const LANDING = "the existing SPA response";
const COMPANY = { available: true, company: { slug: "example", name: "Example" } };

function setup(options: { metadata?: object; apiBody?: string; apiStatus?: number; shell?: string; shellStatus?: number; method?: string; apiThrows?: boolean } = {}) {
  const api = vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
    if (options.apiThrows) throw new Error(`private ${TOKEN}`);
    return new Response(options.apiBody ?? JSON.stringify(options.metadata ?? COMPANY), { status: options.apiStatus ?? 200 });
  });
  const assets = vi.fn(async (input: Request | URL | string, init?: RequestInit) => new Response(options.shell ?? SHELL, { status: options.shellStatus ?? 200 }));
  const next = vi.fn(async () => new Response(LANDING, { status: 200, headers: { "x-existing": "preserved" } }));
  const context: InviteUnfurlPageContext = {
    request: new Request(`https://skipwait.me/r/${TOKEN}?private_query=never-forward`, { method: options.method ?? "GET", headers: { cookie: "private=session", authorization: "Bearer secret", "cf-connecting-ip": "192.0.2.8" } }),
    params: { token: TOKEN }, env: { API: { fetch: api }, ASSETS: { fetch: assets } }, next,
  };
  return { context, api, assets, next };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("invite unfurl Pages handlers", () => {
  it.each([false, true])("keeps preview privacy headers through outer middleware (failure=%s)", async apiThrows => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { context } = setup({ apiThrows });
    const response = await middleware({
      ...context,
      next: () => createInviteUnfurlPage("invite", { enabled: true })(context),
    } as Parameters<typeof middleware>[0]);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(await response.text()).toContain(apiThrows ? LANDING : "at Example");
  });

  it("rejects metadata before downloading an unbounded body", async () => {
    const { context, next } = setup();
    const response = new Response("x".repeat(4097));
    context.env.API = { fetch: async () => response };
    expect(await (await createInviteUnfurlPage("invite", { enabled: true })(context)).text()).toBe(LANDING);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it.each(["API", "ASSETS"] as const)("falls back within 2.5 seconds when %s never settles", async target => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { context, next } = setup();
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    const pending = createInviteUnfurlPage("invite", { enabled: true })({ ...context, env: { ...context.env, [target]: { fetch } } });
    await vi.advanceTimersByTimeAsync(2500);
    expect(await (await pending).text()).toBe(LANDING);
    expect(next).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith("[invite-unfurl] dependency_timeout");
  });

  it.each(["not JSON", JSON.stringify(COMPANY) + " ".repeat(5000)])("refuses malformed or oversized API bodies", async apiBody => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { context, next } = setup({ apiBody });
    expect(await (await createInviteUnfurlPage("invite", { enabled: true })(context)).text()).toBe(LANDING);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("all three public entry points are live after release", async () => {
    const entries = [
      [refer, { companySlug: "example", vanityAlias: "helper" }],
      [fast, { linkCode: "public-code" }],
      [invite, { token: TOKEN }],
    ] as const;
    for (const [handler, params] of entries) {
      const { context, api, next } = setup();
      context.params = params as never;
      const response = await handler(context as never);
      const body = await response.text();
      expect(body).toContain("at Example");
      expect(body).toContain('content="noindex, nofollow, noarchive"');
      expect(response.headers.get("cache-control")).toContain("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(next).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ["refer", { companySlug: "example", vanityAlias: "helper" }, "/refer/example/helper"],
    ["fast", { linkCode: "link-code" }, "/fast/link-code"],
    ["invite", { token: TOKEN }, `/r/${TOKEN}`],
  ] as const)("renders %s through the service binding without forwarding identity", async (kind, params, path) => {
    const { context, api, assets, next } = setup();
    const response = await createInviteUnfurlPage(kind, { enabled: true })({ ...context, params, request: new Request(`https://skipwait.me${path}?untrusted=ignore`, { headers: context.request.headers }) });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(html).toContain("at Example");
    expect(html).toContain('<script src="/app.js"></script>');
    expect(next).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1);
    const [input, init] = api.mock.calls[0];
    const call = new Request(input, init);
    const url = new URL(call.url);
    expect(url.origin).toBe("https://skipwait.me");
    expect(url.pathname).toBe("/api/invite-unfurl");
    expect(url.searchParams.get("kind")).toBe(kind);
    expect(url.searchParams.has("untrusted")).toBe(false);
    expect(call.headers.has("cookie")).toBe(false);
    expect(call.headers.has("authorization")).toBe(false);
    expect(call.headers.has("referer")).toBe(false);
    expect(call.headers.get("x-forwarded-for")).toBe("192.0.2.8");
    expect(call.signal).toBeDefined();
    expect(String(assets.mock.calls[0]?.[0])).toBe(`https://skipwait.me${kind === "fast" ? "/token-fast" : kind === "refer" ? "/token-refer" : "/app-shell"}`);
  });

  it("renders a neutral unavailable preview without exposing a former company", async () => {
    const { context } = setup({ metadata: { available: false, company: null } });
    const response = await createInviteUnfurlPage("invite", { enabled: true })(context);
    expect(await response.text()).toContain("Private referral link");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
  });

  it.each([
    { apiStatus: 404 }, { apiStatus: 429 }, { apiStatus: 503 }, { apiThrows: true },
    { metadata: { ...COMPANY, privateNote: "do not disclose" } },
    { metadata: { available: true, company: { ...COMPANY.company, email: "never@example.test" } } },
    { shell: "unexpected shell" }, { shellStatus: 404 },
  ])("falls back safely when a dependency cannot prove the preview: %j", async options => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { context, next } = setup(options);
    const response = await createInviteUnfurlPage("invite", { enabled: true })(context);
    expect(await response.text()).toBe(LANDING);
    expect(response.headers.get("x-existing")).toBe("preserved");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(next).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(TOKEN);
  });

  it("does not read a descriptor containing malformed or repeated path parameters", async () => {
    for (const params of [{ token: "short" }, { token: [TOKEN, TOKEN] }]) {
      const { context, api, assets, next } = setup();
      await createInviteUnfurlPage("invite", { enabled: true })({ ...context, params });
      expect(next).toHaveBeenCalledTimes(1);
      expect(api).not.toHaveBeenCalled();
      expect(assets).not.toHaveBeenCalled();
    }
  });

  it("falls back without any network request when a binding is missing", async () => {
    const globalFetch = vi.spyOn(globalThis, "fetch");
    for (const env of [{}, { API: setup().context.env.API }, { ASSETS: setup().context.env.ASSETS }]) {
      const { context, next } = setup();
      await createInviteUnfurlPage("invite", { enabled: true })({ ...context, env });
      expect(next).toHaveBeenCalledTimes(1);
    }
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("does not intercept writes or HEAD requests", async () => {
    for (const method of ["POST", "HEAD"]) {
      const { context, api, assets, next } = setup({ method });
      await createInviteUnfurlPage("invite", { enabled: true })(context);
      expect(next).toHaveBeenCalledTimes(1);
      expect(api).not.toHaveBeenCalled();
      expect(assets).not.toHaveBeenCalled();
    }
  });
});
