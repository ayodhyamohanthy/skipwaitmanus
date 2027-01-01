// AGENT-READ-demand-list (D-443, D-086): the /explore Pages Function serves the public demand list to plain
// fetches and serves today's page unchanged on every failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, EXPLORE_DEMAND_WAIT_MS } from "../functions/explore/index";
import { DEMAND_LIST_HEADING } from "../shared/companyDemand";

const PAGE = `<!doctype html><html><head><title>Find a referral — skipwait.me</title></head><body><div id="root"><main data-skipwait-snapshot="explore"><h1>Where would you love to work next?</h1><p>Start with a company. We’ll help you make a thoughtful ask.</p><ul><li><a href="/explore/sigmoid">Sigmoid</a> — A company.</li></ul><h2>Work at one of these companies?</h2><p>Open another door.</p></main></div></body></html>`;
const LIVE = { companies: [{ slug: "sigmoid", name: "Sigmoid", demand: { state: "few" } }] };
const COUNTED = { companies: [{ slug: "sigmoid", name: "Sigmoid", demand: { state: "few" } }, { slug: "acme", name: "Acme", demand: { state: "count", people: 4 } }] };

type Answer = Response | "throw" | (() => Promise<Response>);

function context(options: { api?: Answer; page?: Response; method?: string } = {}) {
  const next = vi.fn(async () => options.page ?? new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
  const answer = options.api ?? new Response(JSON.stringify(LIVE), { status: 200, headers: { "content-type": "application/json" } });
  const api = vi.fn(async (input: RequestInfo | URL) => {
    if (answer === "throw") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    if (typeof answer === "function") return answer();
    return answer.clone();
  });
  const ctx = {
    request: new Request("https://skipwait.me/explore", { method: options.method ?? "GET" }),
    env: { API: { fetch: api } },
    next,
  };
  return { ctx, next, api };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/explore/index", () => {
  it("injects the demand list into the /explore HTML for a live-shaped answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const { ctx, next } = context({ api: new Response(JSON.stringify(COUNTED)) });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain(DEMAND_LIST_HEADING);
    expect(html).toContain("A few people are asking for a referral at Sigmoid.");
    expect(html).toContain('<a href="/explore/sigmoid">A few people are asking for a referral at Sigmoid.</a>');
    expect(html).toContain('<a href="/explore/acme">4 people are asking for a referral at Acme.</a>');
    expect(html).toContain('href="/ask"');
    expect(html).toContain('href="/refer"');
    expect(html.indexOf(DEMAND_LIST_HEADING)).toBeGreaterThan(html.indexOf("</ul>"));
    expect(html.indexOf(DEMAND_LIST_HEADING)).toBeLessThan(html.indexOf("</main>"));
    expect(next).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("requests the canonical API URL through the service binding", async () => {
    const { ctx, api } = context({ api: new Response(JSON.stringify(LIVE)) });
    await run(ctx);
    expect(api).toHaveBeenCalledTimes(1);
    expect(String(api.mock.calls[0]?.[0])).toBe("https://skipwait.me/api/company-demand");
  });

  it("carries no number for a few entry in the injected section", async () => {
    const { ctx } = context({ api: new Response(JSON.stringify(LIVE)) });
    const html = await (await run(ctx)).text();
    const section = /<section[^>]*data-testid="company-demand-list"[\s\S]*?<\/section>/.exec(html);
    expect(section).not.toBeNull();
    const sectionText = (section?.[0] ?? "").replace(/&#\d+;/g, "").replace(/<[^>]*>/g, " ");
    expect(sectionText).toContain("A few people are asking for a referral at Sigmoid.");
    expect(sectionText).not.toMatch(/\d/);
  });

  it.each([
    ["an empty list", () => new Response(JSON.stringify({ companies: [] }), { status: 200 })],
    ["a 404 with the switch off", () => new Response("{}", { status: 404 })],
    ["a failed read", () => "throw" as const],
    ["a malformed payload", () => new Response(JSON.stringify({ companies: [{ slug: "sigmoid" }] }), { status: 200 })],
  ])("serves today's page with the same status and no demand text for %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next } = context({ api: answer() });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not hold the document past EXPLORE_DEMAND_WAIT_MS on a slow API", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next } = context({ api: () => new Promise<Response>(() => {}) });
      const pending = run(ctx);
      await vi.advanceTimersByTimeAsync(EXPLORE_DEMAND_WAIT_MS);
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
    const { ctx } = context({ page });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(404);
    expect(html).toBe(PAGE);
    expect(html).not.toContain(DEMAND_LIST_HEADING);
  });

  it("does nothing for a non-GET request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { ctx, next } = context({ method: "POST" });
    await run(ctx);
    expect(next).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
