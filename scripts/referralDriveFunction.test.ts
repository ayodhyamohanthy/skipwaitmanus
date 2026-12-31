// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): the /drive/<slug> Pages Function serves the
// drive's public facts to plain fetches and falls back to today's response on every miss or failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, REFERRAL_DRIVE_WAIT_MS } from "../functions/drive/[driveSlug]";
import { REFERRAL_DRIVE_TTL_MS } from "../shared/referralDrives";

const SHELL = `<!doctype html><html><head><title>Request a job referral — skipwait.me</title><meta name="description" content="home" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="home" /><meta name="twitter:description" content="home" /></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;

const SLUG = "Drive_Slug-1234567890abc";
const NOW = Date.now();
const publishedMs = NOW - 60_000;
const PUBLISHED = new Date(publishedMs).toISOString();
const EXPIRES = new Date(publishedMs + REFERRAL_DRIVE_TTL_MS).toISOString();

const DRIVE = {
  slug: SLUG,
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  employeeVerified: true,
  title: "Design and engineering roles at Acme",
  teamSummary: "We are hiring across product and platform teams.",
  roles: [
    { id: 1, position: 1, title: "Senior Product Designer", provenance: "career_portal_confirmed", roleUrl: "https://jobs.ashbyhq.com/acme/123" },
    { id: 2, position: 2, title: "Platform Engineer", provenance: "employee_shared", roleUrl: null },
  ],
  createdAt: PUBLISHED,
  publishedAt: PUBLISHED,
  expiresAt: EXPIRES,
};

type Answer = Response | "throw" | (() => Promise<Response>);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function context(slug: string, options: { drive?: Answer; shell?: Response | "throw"; page?: Response; method?: string } = {}) {
  const next = vi.fn(async () => options.page ?? new Response(LANDING, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    const shell = options.shell ?? new Response(SHELL, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return shell.clone();
  });
  const driveAnswer = options.drive ?? json(DRIVE);
  const api = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes("/api/drives/")) return json({}, 404);
    if (driveAnswer === "throw") throw Object.assign(new Error("network"), { name: "TimeoutError" });
    if (typeof driveAnswer === "function") return driveAnswer();
    return driveAnswer.clone();
  });
  const ctx = {
    params: { driveSlug: slug },
    request: new Request(`https://skipwait.me/drive/${slug}`, { method: options.method ?? "GET" }),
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

describe("functions/drive/[driveSlug]", () => {
  it("answers with the drive's facts, own canonical, JSON-LD and a short cache", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next, assets, api } = context(SLUG);
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("referral-drive");
    expect(html).toContain("Verified employee at Acme");
    expect(html).toContain("Design and engineering roles at Acme");
    expect(html).toContain("Senior Product Designer");
    expect(html).toContain(`<link rel="canonical" href="https://skipwait.me/drive/${SLUG}" />`);
    expect(html).toContain('data-skipwait-jsonld="prerender"');
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/app-shell");
    expect(api.mock.calls.map(call => String(call[0]))).toEqual([`https://skipwait.me/api/drives/${SLUG}`]);
    expect(next).not.toHaveBeenCalled();
  });

  it("reads the API through the service binding with the canonical URL, never a same-zone fetch", async () => {
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const binding = vi.fn(async () => new Response(JSON.stringify(DRIVE)));
    const { ctx, api } = context(SLUG);
    const response = await run({ ...ctx, env: { ...ctx.env, API: { fetch: binding }, API_ORIGIN: "https://elsewhere.example" } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Verified employee at Acme");
    expect(binding.mock.calls.map(call => String(call[0]))).toEqual([`https://skipwait.me/api/drives/${SLUG}`]);
    expect(globalFetch).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("escapes a hostile company name and title in the rendered HTML", async () => {
    const { ctx } = context(SLUG, { drive: json({ ...DRIVE, companyName: `A<b>"&'</script>`, title: "<img src=x onerror=alert(1)>" }) });
    const html = await (await run(ctx)).text();
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>");
    expect(html).toContain("A&lt;b&gt;&quot;&amp;&#39;&lt;/script&gt;");
  });

  const ended = (() => {
    const old = NOW - 40 * 24 * 60 * 60 * 1000;
    const start = new Date(old).toISOString();
    return { ...DRIVE, createdAt: start, publishedAt: start, expiresAt: new Date(old + REFERRAL_DRIVE_TTL_MS).toISOString() };
  })();

  it.each([
    ["an unknown drive (404)", () => json({ error: "not_available" }, 404)],
    ["a switched-off or unavailable drive", () => json({ error: "not_available" }, 404)],
    ["an ended drive", () => json(ended)],
    ["a malformed drive payload", () => json({ slug: SLUG, title: "Missing facts" })],
    ["a drive with an extra private field", () => json({ ...DRIVE, actorEmail: "never@example.test" })],
    ["another slug's drive", () => json({ ...DRIVE, slug: "Other_Drive-1234567890abc" })],
    ["a server error", () => json({}, 503)],
    ["a thrown read", () => "throw" as const],
  ])("serves today's page unchanged for %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next } = context(SLUG, { drive: answer() });
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    const html = await response.text();
    expect(html).toBe(LANDING);
    expect(html).not.toContain("Acme");
  });

  it("does not hold the document past REFERRAL_DRIVE_WAIT_MS on a slow drive read", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next } = context(SLUG, { drive: () => new Promise<Response>(() => {}) });
      const pending = run(ctx);
      await vi.advanceTimersByTimeAsync(REFERRAL_DRIVE_WAIT_MS);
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
    const { ctx, next } = context(SLUG, options);
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(await response.text()).toBe(LANDING);
  });

  it("does nothing for a malformed slug or a non-GET request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const [slug, method] of [["short", "GET"], ["bad slug!", "GET"], [SLUG, "POST"]] as const) {
      const { ctx, next, api } = context(slug, { method });
      await run(ctx);
      expect(next).toHaveBeenCalledTimes(1);
      expect(api).not.toHaveBeenCalled();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps a warm drive JSON answer at the edge for a short time", async () => {
    const store = new Map<string, Response>();
    (globalThis as unknown as { caches?: unknown }).caches = {
      default: {
        match: async (request: Request) => store.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => { store.set(request.url, response.clone()); },
      },
    };
    const first = context(SLUG);
    await run(first.ctx);
    expect(first.api).toHaveBeenCalledTimes(1);
    expect(store.has(`https://skipwait.me/api/drives/${SLUG}`)).toBe(true);
    const second = context(SLUG);
    const response = await run(second.ctx);
    expect(await response.text()).toContain("Verified employee at Acme");
    expect(second.api).not.toHaveBeenCalled();
  });
});
