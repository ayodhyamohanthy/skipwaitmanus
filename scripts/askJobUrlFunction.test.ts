// AGENT-READ-ask-joburl-html (D-443, D-153): the /ask Pages Function answers a plain fetch of
// /ask?jobUrl=<job link> from the public POST /api/job-link/preview answer, and serves today's page
// unchanged on every invalid link, failure, unusable preview or missing anchor.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, ASK_JOBURL_EDGE_CACHE_SECONDS, ASK_JOBURL_PREVIEW_WAIT_MS } from "../functions/ask/index";

const LINK = "https://stripe.com/jobs/search?gh_jid=8486682";
const ASK_URL = `https://skipwait.me/ask?jobUrl=${encodeURIComponent(LINK)}`;
const PAGE = `<!doctype html><html><head><title>Ask for a referral — skipwait.me</title>
    <meta name="description" content="Ask a verified employee for a referral. Your name and resume stay private until one accepts." />
    <link rel="canonical" href="https://skipwait.me/ask" />
    <meta name="robots" content="noindex, follow" /></head><body><div id="root"><main data-skipwait-snapshot="ask"><h1>Get referred.</h1><p>Ask a verified employee for a referral. Your name and resume stay private until one accepts.</p></main></div></body></html>`;

const FRESH = {
  canonicalUrl: LINK,
  status: "fresh",
  employerConfidence: "verified",
  companyDomain: "stripe.com",
  companyName: "Stripe",
  roleTitle: "Program Manager, Strategic Support",
  fetched: false,
  catalogListed: true,
  reason: "This role is listed in our job catalog.",
  recoveryAction: "Continue to your resume.",
};
const CLOSED = { ...FRESH, status: "unreachable", reason: "This role is no longer listed." };

type Answer = Response | "throw" | (() => Promise<Response>);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function context(options: { preview?: Answer; url?: string; page?: Response; method?: string } = {}) {
  const next = vi.fn(async () => options.page ?? new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
  const previewAnswer = options.preview ?? json(FRESH);
  const api = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    if (previewAnswer === "throw") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    if (typeof previewAnswer === "function") return previewAnswer();
    return previewAnswer.clone();
  });
  const ctx = {
    request: new Request(options.url ?? ASK_URL, { method: options.method ?? "GET" }),
    env: { API: { fetch: api } },
    next,
  };
  return { ctx, next, api };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

function fakeCache() {
  const store = new Map<string, Response>();
  return {
    store,
    async match(request: Request) {
      const hit = store.get(request.url);
      return hit ? hit.clone() : undefined;
    },
    async put(request: Request, response: Response) {
      store.set(request.url, response.clone());
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("functions/ask/index job-link answer (AGENT-READ-ask-joburl-html)", () => {
  it("injects company, role, posting link and a rewritten title and description from the public preview", async () => {
    const { ctx, api, next } = context();
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("Stripe");
    expect(html).toContain("Program Manager, Strategic Support");
    expect(html).toContain(`<a href="${LINK}" rel="nofollow noopener">`);
    expect(html).toContain('<a href="/sign-in">');
    expect(html).toContain("<title>Program Manager, Strategic Support at Stripe — ask for a referral — skipwait.me</title>");
    expect(html).toMatch(/<meta name="description" content="[^"]*Program Manager, Strategic Support[^"]*Stripe[^"]*"/);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/ask" />');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
    expect(next).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledTimes(1);
    const [target, init] = api.mock.calls[0];
    expect(String(target)).toBe("https://skipwait.me/api/job-link/preview");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      "content-type": "application/json",
      "user-agent": "skipwait-ask-page/1.0 (+https://skipwait.me/llms.txt)",
    });
    expect(JSON.parse(String(init?.body))).toEqual({ url: LINK });
  });

  it("renders a catalog-listed unreachable preview with its reason and the still-send sentence", async () => {
    const { ctx } = context({ preview: json(CLOSED) });
    const html = await (await run(ctx)).text();
    expect(html).toContain("Stripe");
    expect(html).toContain("SkipWait job catalog");
    expect(html).toContain("This role is no longer listed.");
    expect(html).toMatch(/still send/i);
  });

  it.each([
    ["no jobUrl", "https://skipwait.me/ask"],
    ["an empty jobUrl", "https://skipwait.me/ask?jobUrl="],
    ["a duplicated jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent(LINK)}&jobUrl=${encodeURIComponent("https://boards.greenhouse.io/wipro/jobs/42")}`],
    ["a non-HTTPS jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent("http://stripe.com/jobs/1")}`],
    ["a localhost jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent("https://localhost/jobs/1")}`],
    ["a private-address jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent("https://127.0.0.1/jobs/1")}`],
    ["a credential-bearing jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent("https://user:pass@stripe.com/jobs/1")}`],
    ["an over-long jobUrl", `https://skipwait.me/ask?jobUrl=${encodeURIComponent(`https://stripe.com/jobs/${"a".repeat(2048)}`)}`],
  ])("serves today's page byte-for-byte and calls no preview for %s", async (_label, url) => {
    const { ctx, next, api } = context({ url });
    const response = await run(ctx);
    expect(await response.text()).toBe(PAGE);
    expect(next).toHaveBeenCalledTimes(1);
    expect(api).not.toHaveBeenCalled();
  });

  it.each([
    ["a 400 preview answer", () => json({ error: "bad" }, 400)],
    ["a 429 preview answer", () => json({ error: "slow down" }, 429)],
    ["a 500 preview answer", () => json({ error: "down" }, 500)],
    ["a thrown preview read", () => "throw" as const],
    ["an unreachable preview that is not catalog-listed", () => json({ ...FRESH, status: "unreachable", catalogListed: false })],
    ["an unknown preview shape", () => json({ foo: "bar" })],
  ])("serves today's page unchanged for %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, api } = context({ preview: answer() });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("serves today's page unchanged when the ask snapshot anchor is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const noAnchor = PAGE.replace('<main data-skipwait-snapshot="ask">', '<main data-skipwait-snapshot="other">');
    const { ctx } = context({ page: new Response(noAnchor, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) });
    const response = await run(ctx);
    expect(await response.text()).toBe(noAnchor);
  });

  it("caches a fresh answer at the edge per link for 30 s and does not call the preview again", async () => {
    const cache = fakeCache();
    vi.stubGlobal("caches", { default: cache });
    const { ctx, api } = context();
    const first = await (await run(ctx)).text();
    expect(first).toContain("From the posting: Program Manager, Strategic Support at Stripe");
    expect(api).toHaveBeenCalledTimes(1);
    expect(cache.store.size).toBe(1);
    const key = [...cache.store.keys()][0];
    expect(key).toContain(encodeURIComponent(LINK));
    expect(ASK_JOBURL_EDGE_CACHE_SECONDS).toBe(30);

    const { ctx: again, api: apiAgain } = context();
    const second = await (await run(again)).text();
    expect(second).toContain("From the posting: Program Manager, Strategic Support at Stripe");
    expect(apiAgain).not.toHaveBeenCalled();

    const otherLink = "https://boards.greenhouse.io/wipro/jobs/42";
    const { ctx: other, api: apiOther } = context({ url: `https://skipwait.me/ask?jobUrl=${encodeURIComponent(otherLink)}` });
    await run(other);
    expect(apiOther).toHaveBeenCalledTimes(1);
  });

  it("does not cache an unusable preview answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cache = fakeCache();
    vi.stubGlobal("caches", { default: cache });
    const { ctx } = context({ preview: json({ ...FRESH, status: "unreachable", catalogListed: false }) });
    const response = await run(ctx);
    expect(await response.text()).toBe(PAGE);
    expect(cache.store.size).toBe(0);
  });

  it("falls through for a non-GET request", async () => {
    const { ctx, next, api } = context({ method: "POST" });
    const response = await run(ctx);
    expect(await response.text()).toBe(PAGE);
    expect(next).toHaveBeenCalledTimes(1);
    expect(api).not.toHaveBeenCalled();
  });

  it("does not hold the document past ASK_JOBURL_PREVIEW_WAIT_MS on a slow preview answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    const { ctx, next } = context({ preview: () => new Promise<Response>(() => {}) });
    const pending = run(ctx);
    await vi.advanceTimersByTimeAsync(ASK_JOBURL_PREVIEW_WAIT_MS);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
