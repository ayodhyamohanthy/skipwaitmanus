// AGENT-READ-explore-query (D-443, D-1392): the /explore Pages Function answers a plain fetch of the landing's
// search URL (/explore?q=...) from the public /api/search answer, and serves today's page unchanged on every
// failure or when there is no query.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, EXPLORE_SEARCH_WAIT_MS } from "../functions/explore/index";
import { DEMAND_LIST_HEADING } from "../shared/companyDemand";

const PAGE = `<!doctype html><html><head><title>Find a referral — skipwait.me</title><meta name="description" content="Ask a verified employee for a referral. Search a job title, a company or paste a job link; your name and resume stay private until they accept." /><link rel="canonical" href="https://skipwait.me/explore" /></head><body><div id="root"><main data-skipwait-snapshot="explore"><h1>Get referred.</h1><p>Ask a verified employee. Your name and resume stay private until they accept.</p><ul><li><a href="/explore/sigmoid">Sigmoid</a> — A company.</li></ul><h2>Work at one of these companies?</h2><p>Open another door.</p></main></div></body></html>`;

const EMPTY_DEMAND = { companies: [] };
const LIVE_DEMAND = { companies: [{ slug: "sigmoid", name: "Sigmoid", demand: { state: "few" } }] };
const STRIPE = {
  kind: "company-name",
  query: "stripe",
  companies: [{
    slug: "stripe", name: "Stripe", initials: "S", industry: "Financial infrastructure", location: "Global",
    functions: ["Engineering", "Product"], blurb: "Find a warmer path into Stripe through verified employees.",
    domains: ["stripe.com"], referrerPresence: "none",
  }],
  discovered: [],
  jobLink: null,
  jobs: [],
  catalogState: "ok",
};
const DESIGNER = {
  kind: "job-title",
  query: "designer",
  companies: [],
  discovered: [],
  jobLink: null,
  catalogState: "ok",
  jobs: [
    { id: 1, companySlug: "chariot", companyName: "Chariot", title: "Designer", locations: ["Remote"], applyUrl: "https://jobs.ashbyhq.com/chariot/1", publishedAt: null, level: 4, referrerPresence: "none" },
    { id: 2, companySlug: "deliveroo", companyName: "Deliveroo", title: "Product Designer", locations: ["London"], applyUrl: "https://job-boards.greenhouse.io/deliveroo/jobs/2", publishedAt: null, level: 5, referrerPresence: "none" },
  ],
};

type Answer = Response | "throw" | (() => Promise<Response>);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function context(options: { demand?: Answer; search?: Answer; url?: string; page?: Response; method?: string } = {}) {
  const next = vi.fn(async () => options.page ?? new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
  const demandAnswer = options.demand ?? json(EMPTY_DEMAND);
  const searchAnswer = options.search ?? json(STRIPE);
  const api = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const answer = url.includes("/api/company-demand") ? demandAnswer : url.includes("/api/search") ? searchAnswer : json({}, 404);
    if (answer === "throw") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    if (typeof answer === "function") return answer();
    return answer.clone();
  });
  const ctx = {
    request: new Request(options.url ?? "https://skipwait.me/explore", { method: options.method ?? "GET" }),
    env: { API: { fetch: api } },
    next,
  };
  return { ctx, next, api };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/explore/index query answer (AGENT-READ-explore-query, D-1392)", () => {
  it("injects Stripe facts, /explore/stripe and a query-naming title for ?q=stripe", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, api } = context({ url: "https://skipwait.me/explore?q=stripe", search: json(STRIPE) });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("Stripe");
    expect(html).toContain('href="/explore/stripe"');
    expect(html).toContain("Find a warmer path into Stripe through verified employees.");
    expect(html).toContain("<title>Stripe referrals — skipwait.me</title>");
    expect(html).toMatch(/<meta name="description" content="[^"]*stripe[^"]*"/i);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/explore" />');
    expect(api.mock.calls.map(call => String(call[0]))).toContain("https://skipwait.me/api/search?q=stripe");
  });

  it("injects top role results and a /jobs?q=designer link for ?q=designer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, api } = context({ url: "https://skipwait.me/explore?q=designer", search: json(DESIGNER) });
    const html = await (await run(ctx)).text();
    expect(html).toContain('<a href="/explore/chariot">Designer at Chariot</a>');
    expect(html).toContain('<a href="/explore/deliveroo">Product Designer at Deliveroo</a>');
    expect(html).toContain('href="/jobs?q=designer"');
    expect(html).toContain("<title>designer jobs — skipwait.me</title>");
    expect(api.mock.calls.map(call => String(call[0]))).toContain("https://skipwait.me/api/search?q=designer");
  });

  it("keeps the demand list injection beside the query answer", async () => {
    const { ctx } = context({ url: "https://skipwait.me/explore?q=stripe", demand: json(LIVE_DEMAND), search: json(STRIPE) });
    const html = await (await run(ctx)).text();
    expect(html).toContain(DEMAND_LIST_HEADING);
    expect(html).toContain('data-testid="explore-query-answer"');
    expect(html).toContain("A few people are asking for a referral at Sigmoid.");
  });

  it.each([
    ["no q", "https://skipwait.me/explore"],
    ["an empty q", "https://skipwait.me/explore?q="],
    ["a whitespace q", "https://skipwait.me/explore?q=%20%20"],
    ["an over-long q", `https://skipwait.me/explore?q=${"x".repeat(201)}`],
  ])("returns today's HTML byte-for-byte and reads no search answer for %s", async (_label, url) => {
    const { ctx, next, api } = context({ url });
    const response = await run(ctx);
    expect(await response.text()).toBe(PAGE);
    expect(next).toHaveBeenCalledTimes(1);
    expect(api.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/company-demand"]);
  });

  it.each([
    ["a 404 search answer", () => json({}, 404)],
    ["a malformed search answer", () => json({ kind: "company-name" })],
    ["an empty search answer", () => json({ ...STRIPE, companies: [] })],
    ["a thrown search read", () => "throw" as const],
  ])("serves today's page unchanged for %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, api } = context({ url: "https://skipwait.me/explore?q=stripe", search: answer() });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(api.mock.calls.map(call => String(call[0]))).toContain("https://skipwait.me/api/search?q=stripe");
  });

  it("does not hold the document past EXPLORE_SEARCH_WAIT_MS on a slow search answer", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next } = context({ url: "https://skipwait.me/explore?q=stripe", search: () => new Promise<Response>(() => {}) });
      const pending = run(ctx);
      await vi.advanceTimersByTimeAsync(EXPLORE_SEARCH_WAIT_MS);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(PAGE);
      expect(next).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps today's page and its status when the page response itself is not ok", async () => {
    const page = new Response(PAGE, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
    const { ctx } = context({ url: "https://skipwait.me/explore?q=stripe", page });
    const response = await run(ctx);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(PAGE);
  });
});
