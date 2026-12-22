// AGENT-READ-company-pages (D-443): the Pages Function serves company facts to plain fetches and falls back
// to today's response on every failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/explore/[slug]";
import { companyDetailResponseSchema } from "../shared/companies";
import { companyPageCompanySchema, renderCompanyPage } from "../shared/companyPageHtml";

const SHELL = `<!doctype html><html><head><title>t</title></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;
const COMPANY = { company: { slug: "openai", name: "OpenAI", initials: "O", industry: "AI research", location: "Global", functions: [], blurb: "b", domains: ["openai.com"], referrerPresence: "none" } };
const JOBS = { jobs: [{ id: 1, title: "Engineer", locations: ["Remote"], applyUrl: "https://jobs.ashbyhq.com/openai/1", publishedAt: null }], nextCursor: null };
const OPENINGS = { opportunities: [{ id: 7, roleTitle: "Backend Engineer", rules: [{ kind: "check", text: "Meet every must-have in the job post" }] }] };
const BONUS = {
  company: { slug: "openai", name: "OpenAI", initials: "O" },
  state: "published",
  bonus: { amountMinor: 500000, currency: "USD", upTo: true, scopeNote: "for engineering roles", sourceUrl: "https://openai.com/careers/referrals", sourceHost: "openai.com", checkedAt: "2026-12-01T10:00:00.000Z" },
};
const NOT_PUBLISHED = { company: { slug: "openai", name: "OpenAI", initials: "O" }, state: "not_published", bonus: null };

function context(slug: string, options: { shell?: Response | "throw"; method?: string; headers?: Record<string, string> } = {}) {
  const next = vi.fn(async () => new Response(LANDING, { status: 200, headers: { "content-type": "text/html" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    const shell = options.shell ?? new Response(SHELL, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return shell.clone();
  });
  const ctx = { params: { slug }, request: new Request(`https://skipwait.me/explore/${slug}`, { method: options.method ?? "GET", headers: options.headers }), env: { ASSETS: { fetch: assets } }, next };
  return { ctx, next, assets };
}
function api(company: Response | "throw", jobs: Response | "throw" = new Response(JSON.stringify(JOBS)), openings: Response | "throw" = new Response(JSON.stringify(OPENINGS)), bonus: Response | "throw" = new Response(JSON.stringify(NOT_PUBLISHED))) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    const answer = url.endsWith("/jobs") ? jobs : url.endsWith("/opportunities") ? openings : url.includes("/api/company-bonuses/") ? bonus : company;
    if (answer === "throw") throw new Error("network");
    return answer;
  }));
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/explore/[slug]", () => {
  it("answers the edge's shell-only read from the shell asset without any company API reads (D-925)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { ctx, next, assets } = context("openai", { headers: { "x-skipwait-company-shell": "1" } });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("company");
    expect(await response.text()).toBe(SHELL);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(assets).toHaveBeenCalledTimes(1);
    expect(String(assets.mock.calls[0][0])).toBe("https://skipwait.me/app-shell");
    expect(next).not.toHaveBeenCalled();
  });

  it("falls back to the normal render when a shell-only read finds no pristine shell", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api(new Response(JSON.stringify(COMPANY)));
    const { ctx, next } = context("openai", { headers: { "x-skipwait-company-shell": "1" }, shell: new Response(LANDING, { status: 200, headers: { "content-type": "text/html" } }) });
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(await response.text()).toBe(LANDING);
  });

  it("answers with the company's facts, jobs and a short cache", async () => {
    api(new Response(JSON.stringify(COMPANY)));
    const { ctx, next, assets } = context("openai");
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(html).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(html).toContain("Engineer");
    expect(String(assets.mock.calls[0][0])).toBe("https://skipwait.me/app-shell");
    expect(next).not.toHaveBeenCalled();
  });

  it("renders employee-posted roles and their rules in the plain-fetch HTML (D-517)", async () => {
    api(new Response(JSON.stringify(COMPANY)));
    const html = await (await run(context("openai").ctx)).text();
    expect(html).toContain("<h2>Roles shared by verified employees</h2>");
    expect(html).toContain("<p>Backend Engineer</p>");
    expect(html).toContain("1 rule before you ask");
    expect(html).toContain("Meet every must-have in the job post (confirm)");
  });

  it("still renders the company when the opportunities read fails", async () => {
    api(new Response(JSON.stringify(COMPANY)), new Response(JSON.stringify(JOBS)), "throw");
    const html = await (await run(context("openai").ctx)).text();
    expect(html).toContain("How to get a referral at OpenAI.");
    expect(html).not.toContain("Roles shared by verified employees");
  });

  it("embeds only complete public company data and escapes script-breaking content", async () => {
    const name = "A </script><script>alert(1)</script> & company";
    api(new Response(JSON.stringify({ company: { ...COMPANY.company, name, privateEmail: "never@example.test" }, session: "private-session" })));
    const html = await (await run(context("openai").ctx)).text();
    const match = /<script type="application\/json" id="skipwait-company-data">(.*?)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    expect(match?.[1]).not.toContain("<");
    expect(JSON.parse(match?.[1] ?? "null")).toEqual({ company: { ...COMPANY.company, name } });
    expect(html).not.toContain("never@example.test");
    expect(html).not.toContain("private-session");
  });

  it("keeps readable metadata for an incomplete public detail but omits the client snapshot", async () => {
    api(new Response(JSON.stringify({ company: { slug: "openai", name: "OpenAI" } })));
    const html = await (await run(context("openai").ctx)).text();
    expect(html).toContain("How to get a referral at OpenAI.");
    expect(html).not.toContain('id="skipwait-company-data"');
  });

  it("never serves or embeds another slug's response as the requested company", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api(new Response(JSON.stringify({ company: { ...COMPANY.company, slug: "other" } })));
    const { ctx, next } = context("openai");
    expect(await (await run(ctx)).text()).toBe(LANDING);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("keeps the three-argument renderer compatible and accepts only matching optional detail", () => {
    const company = companyPageCompanySchema.parse(COMPANY.company);
    const detail = companyDetailResponseSchema.parse(COMPANY);
    expect(renderCompanyPage(SHELL, company, [])).not.toContain('id="skipwait-company-data"');
    expect(renderCompanyPage(SHELL, company, [], detail)).toContain('id="skipwait-company-data"');
    expect(renderCompanyPage(SHELL, company, [], { company: { ...detail.company, slug: "other" } })).not.toContain('id="skipwait-company-data"');
  });

  it("reads the API through the service binding with the canonical URL, never a same-zone fetch", async () => {
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const binding = vi.fn(async (input: string) => new Response(JSON.stringify(String(input).endsWith("/jobs") ? JOBS : String(input).includes("/api/company-bonuses/") ? NOT_PUBLISHED : COMPANY)));
    const { ctx } = context("openai");
    const response = await run({ ...ctx, env: { ...ctx.env, API: { fetch: binding }, API_ORIGIN: "https://elsewhere.example" } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(binding.mock.calls.map(call => String(call[0])).sort()).toEqual(["https://skipwait.me/api/companies/openai", "https://skipwait.me/api/companies/openai/jobs", "https://skipwait.me/api/companies/openai/opportunities", "https://skipwait.me/api/company-bonuses/openai"]);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  // AGENT-READ-company-bonus (D-443, D-374): the published, fresh, same-domain bonus fact is in the plain HTML.
  it("renders a published, fresh, same-domain referral-bonus fact in the plain-fetch HTML", async () => {
    api(new Response(JSON.stringify(COMPANY)), new Response(JSON.stringify(JOBS)), new Response(JSON.stringify(OPENINGS)), new Response(JSON.stringify(BONUS)));
    const html = await (await run(context("openai").ctx)).text();
    expect(html).toContain("OpenAI&#39;s own referral programme: Up to $5,000 (for engineering roles)");
    expect(html).toContain('source <a href="https://openai.com/careers/referrals" rel="nofollow noopener">openai.com</a>');
    expect(html).toContain("checked 1 Dec 2026");
    expect(html).toContain("skipwait.me never pays referrers");
  });

  it.each([
    ["stale", { ...BONUS, bonus: { ...BONUS.bonus, checkedAt: "2024-01-01T00:00:00.000Z" } }],
    ["another domain", { ...BONUS, bonus: { ...BONUS.bonus, sourceUrl: "https://other.example/referrals", sourceHost: "other.example" } }],
    ["not published", NOT_PUBLISHED],
  ])("serves the page without the bonus when the bonus is %s, with the same 200", async (_label, payload) => {
    api(new Response(JSON.stringify(COMPANY)), new Response(JSON.stringify(JOBS)), new Response(JSON.stringify(OPENINGS)), new Response(JSON.stringify(payload)));
    const response = await run(context("openai").ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(html).not.toContain("own referral programme");
    expect(html).not.toContain("skipwait.me never pays referrers");
  });

  it.each([
    ["a 404", () => new Response("{}", { status: 404 })],
    ["a 503", () => new Response("{}", { status: 503 })],
    ["a failed read", () => "throw" as const],
    ["a malformed payload", () => new Response(JSON.stringify({ state: "published", bonus: { amountMinor: -1 } }))],
  ])("serves the page without the bonus when the bonus read answers %s, with the same 200", async (_label, answer) => {
    api(new Response(JSON.stringify(COMPANY)), new Response(JSON.stringify(JOBS)), new Response(JSON.stringify(OPENINGS)), answer());
    const response = await run(context("openai").ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(html).not.toContain("own referral programme");
  });

  it("still renders the company when the jobs read fails", async () => {
    api(new Response(JSON.stringify(COMPANY)), "throw");
    const html = await (await run(context("openai").ctx)).text();
    expect(html).toContain("Open jobs load from OpenAI’s careers site on this page.");
  });

  it("never turns an API 404 into a page 404: it serves today's page unchanged (Dec 2 regression)", async () => {
    // On Dec 2 the function's API call answered 404 for every company, so every company page became a 404.
    vi.spyOn(console, "error").mockImplementation(() => {});
    api(new Response("{}", { status: 404 }));
    const { ctx, next } = context("openai");
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(await response.text()).toBe(LANDING);
  });

  it.each([
    ["the company API errors", () => api(new Response("{}", { status: 503 })), {}],
    ["the company API throws", () => api("throw"), {}],
    ["the company payload is malformed", () => api(new Response(JSON.stringify({ company: { slug: "openai" } }))), {}],
    ["the shell asset is missing", () => api(new Response(JSON.stringify(COMPANY))), { shell: new Response("nope", { status: 404 }) }],
    ["the shell fetch throws", () => api(new Response(JSON.stringify(COMPANY))), { shell: "throw" as const }],
    ["the shell is the landing page", () => api(new Response(JSON.stringify(COMPANY))), { shell: new Response(LANDING) }],
  ])("serves today's page unchanged when %s", async (_label, arrange, options) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    const { ctx, next } = context("openai", options);
    const response = await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(await response.text()).toBe(LANDING);
  });

  it("does nothing for a malformed slug or a non-GET request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const [slug, method] of [["Bad_Slug", "GET"], ["a".repeat(49), "GET"], ["openai", "POST"]] as const) {
      const { ctx, next } = context(slug, { method });
      await run(ctx);
      expect(next).toHaveBeenCalledTimes(1);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("retries a timed-out company read once with a longer bound and renders the company from the retry", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    let companyCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/jobs")) return new Response(JSON.stringify(JOBS));
      if (url.endsWith("/opportunities")) return new Response(JSON.stringify(OPENINGS));
      if (url.includes("/api/company-bonuses/")) return new Response(JSON.stringify(NOT_PUBLISHED));
      if (url.endsWith("/alias")) return new Response("{}", { status: 404 });
      companyCalls += 1;
      if (companyCalls === 1) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      return new Response(JSON.stringify(COMPANY));
    }));
    const { ctx, next } = context("openai");
    const response = await run(ctx);
    const html = await response.text();
    expect(next).not.toHaveBeenCalled();
    expect(companyCalls).toBe(2);
    expect(html).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(timeout.mock.calls.map(([ms]) => ms).filter(ms => ms === 6000)).toHaveLength(1);
    expect(timeout.mock.calls.map(([ms]) => ms).filter(ms => ms === 2500)).toHaveLength(4);
  });

  it("retries a 503 company read once and renders the company from the 200", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    let companyCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/jobs")) return new Response(JSON.stringify(JOBS));
      if (url.endsWith("/opportunities")) return new Response(JSON.stringify(OPENINGS));
      if (url.includes("/api/company-bonuses/")) return new Response(JSON.stringify(NOT_PUBLISHED));
      if (url.endsWith("/alias")) return new Response("{}", { status: 404 });
      companyCalls += 1;
      return companyCalls === 1 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify(COMPANY));
    }));
    const { ctx, next } = context("openai");
    const response = await run(ctx);
    expect(next).not.toHaveBeenCalled();
    expect(companyCalls).toBe(2);
    expect(await response.text()).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(timeout.mock.calls.map(([ms]) => ms).filter(ms => ms === 6000)).toHaveLength(1);
  });

  it("never retries a real 404 or a schema-invalid 200 from the company read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const answer of [new Response("none", { status: 404 }), new Response(JSON.stringify({ company: { slug: "openai" } }))]) {
      vi.restoreAllMocks();
      vi.spyOn(console, "error").mockImplementation(() => {});
      let companyCalls = 0;
      vi.stubGlobal("fetch", vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith("/jobs")) return new Response(JSON.stringify(JOBS));
        if (url.endsWith("/opportunities")) return new Response(JSON.stringify(OPENINGS));
        if (url.includes("/api/company-bonuses/")) return new Response(JSON.stringify(NOT_PUBLISHED));
        if (url.endsWith("/alias")) return new Response("{}", { status: 404 });
        companyCalls += 1;
        return companyCalls === 1 ? answer : new Response(JSON.stringify(COMPANY));
      }));
      const { ctx, next } = context("openai");
      await run(ctx);
      expect(next).toHaveBeenCalledTimes(1);
      expect(companyCalls).toBe(1);
    }
  });
});

// DEPLOY-window-stale-page (owner, 22 Dec 2026): a container swap answered 5xx for 45 of 316 company pages during
// a deploy. The 5xx-versus-404 distinction is the branch that matters, so it is the test.
describe("a company read that failed just now serves the last rendered copy, and a 404 never does", () => {
  const cache = new Map<string, string>();
  const installCache = () => {
    const store = {
      default: {
        put: async (request: Request, response: Response) => { cache.set(request.url, await response.text()); },
        match: async (request: Request) => (cache.has(request.url) ? new Response(cache.get(request.url), { headers: { "content-type": "text/html" } }) : undefined),
      },
    };
    (globalThis as unknown as { caches?: unknown }).caches = store;
    return store;
  };
  const ctx = (companyStatus: number | undefined, over: Record<string, unknown> = {}) => ({
    params: { slug: "razorpay" },
    request: new Request("https://skipwait.me/explore/razorpay"),
    env: {
      ASSETS: { fetch: async () => new Response(`<div id="root"></div>`, { status: 200 }) },
      API: { fetch: async (input: string) => {
        const url = String(input);
        if (url.endsWith("/jobs") || url.endsWith("/opportunities") || url.includes("company-bonuses")) return new Response(JSON.stringify({ jobs: [], openings: [] }), { status: 200 });
        if (companyStatus === undefined) throw new TypeError("network");
        return new Response(JSON.stringify({}), { status: companyStatus });
      } },
    },
    next: async () => new Response("shell", { status: 200, headers: { "x-fell-through": "1" } }),
    ...over,
  });

  afterEach(() => { cache.clear(); delete (globalThis as unknown as { caches?: unknown }).caches; });

  it("serves the stale copy with a marker when the company read answers 5xx, and falls through when there is none", async () => {
    installCache();
    cache.set("https://skipwait.invalid/company-page-stale/razorpay", "<html>last good page, Jobs checked 22 Dec</html>");
    const response = await run(ctx(503));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-stale")).toBe("1");
    expect(await response.text()).toContain("Jobs checked 22 Dec");
    cache.clear();
    const fellThrough = await run(ctx(503));
    expect(fellThrough.headers.get("x-fell-through")).toBe("1");
  });

  it("never serves a stale copy for a 404: a company that has gone says so", async () => {
    installCache();
    cache.set("https://skipwait.invalid/company-page-stale/razorpay", "<html>last good page</html>");
    const response = await run(ctx(404));
    expect(response.headers.get("x-skipwait-stale")).toBeNull();
    expect(response.headers.get("x-fell-through")).toBe("1");
  });
});
