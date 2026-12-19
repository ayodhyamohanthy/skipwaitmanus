// JOBS-numbered-pages (D-612, D-443): the /jobs Pages Function serves the same 50-role page, total and numbered
// page links as the app to plain fetches, clamps a page past the end to the last page, and falls back on failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/jobs/index";
import { EMPTY_JOBS_RESULTS_FACETS, type JobsResultsResponse } from "../shared/jobsResults";
import { jobPath } from "../shared/jobPath";

const SHELL = `<!doctype html><html><head><title>Generic</title><meta name="description" content="generic" /><meta name="robots" content="index" /><link rel="canonical" href="https://skipwait.me/jobs" /><meta property="og:title" content="generic" /><meta property="og:description" content="generic" /><meta property="og:url" content="https://skipwait.me/jobs" /><meta name="twitter:title" content="generic" /><meta name="twitter:description" content="generic" /></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;
const job = (id: number) => ({
  id, companySlug: "acme", companyName: "Acme", title: `Platform Engineer ${id}`, locations: ["London"], workMode: "hybrid" as const,
  department: "Platform", jobFunction: "Engineering" as const, level: 5, applyUrl: `https://careers.acme.example/jobs/${id}`,
  snippet: "Build reliable systems.", publishedAt: "2026-12-10T08:00:00.000Z", referrerPresence: "none" as const, employmentType: null, postedSalary: null,
});
const results = (changes: Partial<JobsResultsResponse> = {}): JobsResultsResponse => ({ jobs: [job(1)], total: 5000, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null, ...changes });

function context(search: string, options: { shell?: Response | "throw"; method?: string; api?: ((url: string) => Response | "throw") } = {}) {
  const next = vi.fn(async () => new Response(LANDING, { status: 200, headers: { "content-type": "text/html" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    return options.shell ?? new Response(SHELL, { status: 200 });
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const answer = options.api ? options.api(url) : new Response(JSON.stringify(results()), { status: 200 });
    if (answer === "throw") throw new Error("network");
    return answer;
  });
  vi.stubGlobal("fetch", fetchMock);
  const ctx = {
    params: {}, request: new Request(`https://skipwait.me/jobs${search}`, { method: options.method ?? "GET" }),
    env: { ASSETS: { fetch: assets } }, next,
  };
  return { ctx, next, assets, fetchMock };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/jobs (numbered pages)", () => {
  it("renders /jobs?page=2 from offset 50 with the same page links, total and job links as the app", async () => {
    const { ctx, next, assets, fetchMock } = context("?q=Engineer&page=2", {
      api: url => new Response(JSON.stringify(results({ jobs: [job(51), job(52)], total: 5000 })), { status: 200 }),
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(response.headers.get("cache-control")).toBe("public, max-age=30");
    expect(next).not.toHaveBeenCalled();
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/app-shell");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["https://skipwait.me/api/jobs/results?q=Engineer&offset=50"]);
    expect(html).toContain("<title>Browse roles worth a referral — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs?page=2" />');
    expect(html).toContain("<strong>5,000</strong> jobs match this search.");
    expect(html).toContain(`<a href="${jobPath(job(51))}">Platform Engineer 51</a>`);
    expect(html).toContain('<a href="/jobs?q=Engineer&amp;page=3" aria-label="Page 3">3</a>');
    expect(html).toContain('<a href="/jobs?q=Engineer&amp;page=2" aria-label="Page 2" aria-current="page">2</a>');
    expect(html).toContain('<a href="/jobs?q=Engineer&amp;page=100" aria-label="Page 100">100</a>');
    expect(html).toContain('rel="prev" aria-label="Previous page"');
    expect(html).toContain('rel="next" aria-label="Next page"');
  });

  it("shows the last page when the address asks for a page past the end", async () => {
    const { ctx, next, fetchMock } = context("?page=99", {
      api: url => {
        const offset = new URL(url).searchParams.get("offset");
        return new Response(JSON.stringify(offset === "100"
          ? results({ jobs: [job(101), job(102)], total: 120 })
          : results({ jobs: [], total: 120 })), { status: 200 });
      },
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      "https://skipwait.me/api/jobs/results?offset=4900",
      "https://skipwait.me/api/jobs/results?offset=100",
    ]);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs?page=3" />');
    expect(html).toContain(`<a href="${jobPath(job(101))}">Platform Engineer 101</a>`);
    expect(html).not.toContain("No jobs match this search.");
    expect(html).toContain('aria-label="Page 3" aria-current="page"');
  });

  it("passes malformed addresses and non-GET requests through to today's page without calling the API", async () => {
    for (const [search, method] of [["?page=0", "GET"], ["?workMode=office", "GET"], ["?page=2", "POST"]] as const) {
      const { ctx, next, fetchMock } = context(search, { method });
      const response = await run(ctx);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("landing");
      expect(next).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("answers an unreadable API with the marked, uncached shell instead of a 200 that claims a rendered page (D-645)", async () => {
    for (const options of [
      { api: () => new Response("nope", { status: 503 }) },
      { api: () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }) },
      { api: () => "throw" as const },
    ]) {
      const { ctx, next } = context("?page=2", options);
      const response = await run(ctx);
      expect(await response.text()).toContain("<div id=\"root\"></div>");
      expect(response.headers.get("x-skipwait-snapshot")).toBeNull();
      expect(response.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("retries one slow or failing read before it falls back (D-645)", async () => {
    for (const first of [() => "throw" as const, () => new Response("busy", { status: 503 })]) {
      let calls = 0;
      const { ctx, next, fetchMock } = context("?page=2", {
        api: () => (calls++ === 0 ? first() : new Response(JSON.stringify(results()), { status: 200 })),
      });
      const response = await run(ctx);
      expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
      expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("keeps today's response when the shell itself cannot be read", async () => {
    for (const options of [
      { shell: "throw" as const },
      { shell: new Response("<html>no root</html>", { status: 200 }) },
    ]) {
      const { ctx, next } = context("?page=2", options);
      const response = await run(ctx);
      expect(await response.text()).toContain("landing");
      expect(next).toHaveBeenCalledTimes(1);
    }
  });

  it("answers HEAD with the same headers and no body", async () => {
    const { ctx } = context("", { method: "HEAD" });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(await response.text()).toBe("");
  });
});
