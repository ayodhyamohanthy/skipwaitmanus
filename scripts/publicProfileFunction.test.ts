// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): the /p/<handle> Pages Function serves the
// profile's public facts to plain fetches and falls back to today's response on every miss or failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, PUBLIC_PROFILE_WAIT_MS } from "../functions/p/[handle]";

const SHELL = `<!doctype html><html><head><title>Request a job referral — skipwait.me</title><meta name="description" content="home" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="home" /><meta name="twitter:description" content="home" /></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;

const PROFILE = {
  visible: true,
  visibility: "public",
  isOwner: false,
  displayName: "Asha R.",
  headline: "Product designer",
  location: "Bengaluru",
  openTo: ["Product roles"],
  company: "Acme",
  verifiedWork: { domain: "acme.com", verifiedAt: "2026-12-01T10:00:00.000Z" },
  handle: "asha-r",
  workItems: [{ id: 1, title: "Portfolio", kind: "project", source: "GitHub", url: "https://github.com/asha/portfolio", pinned: true, visibleOnProfile: true }],
};

type Answer = Response | "throw" | (() => Promise<Response>);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function context(handle: string, options: { profile?: Answer; shell?: Response | "throw"; page?: Response; method?: string } = {}) {
  const next = vi.fn(async () => options.page ?? new Response(LANDING, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    const shell = options.shell ?? new Response(SHELL, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return shell.clone();
  });
  const profileAnswer = options.profile ?? json({ profile: PROFILE });
  const api = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes("/api/p/")) return json({}, 404);
    if (profileAnswer === "throw") throw Object.assign(new Error("network"), { name: "TimeoutError" });
    if (typeof profileAnswer === "function") return profileAnswer();
    return profileAnswer.clone();
  });
  const ctx = {
    params: { handle },
    request: new Request(`https://skipwait.me/p/${handle}`, { method: options.method ?? "GET" }),
    env: { ASSETS: { fetch: assets }, API: { fetch: api } },
    next,
  };
  return { ctx, next, assets, api };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as unknown as { caches?: unknown }).caches;
});

describe("functions/p/[handle]", () => {
  it("answers with the profile's facts, own canonical, JSON-LD and a short cache", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next, assets, api } = context("asha-r");
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("public-profile");
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(html).toContain("See Asha R.&#39;s work.");
    expect(html).toContain("Product designer");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/p/asha-r" />');
    expect(html).toContain('data-skipwait-jsonld="prerender"');
    expect(html).toContain("https://github.com/asha/portfolio");
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/app-shell");
    expect(api.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/p/asha-r"]);
    expect(next).not.toHaveBeenCalled();
  });

  it("normalises the handle for the API read and keeps the API canonical URL through the service binding", async () => {
    const binding = vi.fn(async () => new Response(JSON.stringify({ profile: PROFILE })));
    const { ctx, api } = context("Asha-R");
    const response = await run({ ...ctx, env: { ...ctx.env, API: { fetch: binding }, API_ORIGIN: "https://elsewhere.example" } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("See Asha R.&#39;s work.");
    expect(binding.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/p/asha-r"]);
    expect(api).not.toHaveBeenCalled();
  });

  it("sets X-Robots-Tag: noindex for a link-visibility profile and still renders its facts", async () => {
    const { ctx } = context("asha-r", { profile: json({ profile: { ...PROFILE, visibility: "link" } }) });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(await response.text()).toContain("See Asha R.&#39;s work.");
  });

  it.each([
    ["a private profile", () => json({ profile: { visible: false, visibility: "private" } })],
    ["an unknown handle", () => json({ error: "This profile isn't available" }, 404)],
    ["a malformed profile payload", () => json({ profile: { visible: true } })],
    ["another handle's profile", () => json({ profile: { ...PROFILE, handle: "someone-else" } })],
    ["a server error", () => json({}, 503)],
    ["a thrown read", () => "throw" as const],
  ])("serves today's page unchanged for %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next } = context("asha-r", { profile: answer() });
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(await response.text()).toBe(LANDING);
  });

  it("does not hold the document past PUBLIC_PROFILE_WAIT_MS on a slow profile read", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next } = context("asha-r", { profile: () => new Promise<Response>(() => {}) });
      const pending = run(ctx);
      await vi.advanceTimersByTimeAsync(PUBLIC_PROFILE_WAIT_MS);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(LANDING);
      expect(next).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["the shell asset is missing", { shell: new Response("nope", { status: 404 }) }],
    ["the shell fetch throws", { shell: "throw" as const }],
    ["the shell is the landing page", { shell: new Response(LANDING) }],
  ])("serves today's page unchanged when %s", async (_label, options) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next } = context("asha-r", options);
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(await response.text()).toBe(LANDING);
  });

  it("does nothing for a malformed handle or a non-GET request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const [handle, method] of [["Bad_Handle", "GET"], ["a", "GET"], ["a".repeat(41), "GET"], ["asha-r", "POST"]] as const) {
      const { ctx, next, api } = context(handle, { method });
      await run(ctx);
      expect(next).toHaveBeenCalledTimes(1);
      expect(api).not.toHaveBeenCalled();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps a warm profile JSON answer at the edge for a short time", async () => {
    const store = new Map<string, Response>();
    (globalThis as unknown as { caches?: unknown }).caches = {
      default: {
        match: async (request: Request) => store.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => { store.set(request.url, response.clone()); },
      },
    };
    const first = context("asha-r");
    await run(first.ctx);
    expect(first.api).toHaveBeenCalledTimes(1);
    expect(store.has("https://skipwait.me/api/p/asha-r")).toBe(true);
    const second = context("asha-r");
    const response = await run(second.ctx);
    expect(await response.text()).toContain("See Asha R.&#39;s work.");
    expect(second.api).not.toHaveBeenCalled();
  });
});
