// JOBS-numbered-pages (D-612, D-443): the /jobs Pages Function serves the same 50-role page, total and numbered
// page links as the app to plain fetches, clamps a page past the end to the last page, and falls back on failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest, STREAMED_LIST_WAIT_MS } from "../functions/jobs/index";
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

type Answer = Response | "throw" | Error | Promise<Response>;
function context(search: string, options: { shell?: Response | "throw" | Promise<Response>; method?: string; api?: Answer | Answer[] | ((url: string, call: number) => Answer) } = {}) {
  const next = vi.fn(async () => new Response(LANDING, { status: 200, headers: { "content-type": "text/html" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    return options.shell ?? new Response(SHELL, { status: 200 });
  });
  let call = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    const index = call;
    call += 1;
    const answer = typeof options.api === "function" ? options.api(url, index) : Array.isArray(options.api) ? options.api[index] : options.api ?? new Response(JSON.stringify(results()), { status: 200 });
    if (answer === "throw") throw new Error("network");
    if (answer instanceof Error) throw answer;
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
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/jobs-shell");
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

  it("falls back to today's response when the API, the shell or the parsed results fail", async () => {
    for (const options of [
      { api: () => new Response("nope", { status: 503 }) },
      { api: () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }) },
      { api: () => "throw" as const },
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

  it("retries a timed-out first read once with a longer bound and renders the page from the retry", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { ctx, next, fetchMock } = context("?q=Engineer&page=2", {
      api: [Object.assign(new Error("timeout"), { name: "TimeoutError" }), new Response(JSON.stringify(results({ jobs: [job(51), job(52)], total: 5000 })), { status: 200 })],
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("public, max-age=30");
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 6000]);
    expect(html).toContain("Platform Engineer 51");
    expect(html).toContain("<strong>5,000</strong> jobs match this search.");
  });

  it("retries a 503 first answer once and renders the page instead of the shell", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { ctx, next, fetchMock } = context("?q=Engineer&page=2", {
      api: [new Response("busy", { status: 503 }), new Response(JSON.stringify(results({ jobs: [job(51)], total: 5000 })), { status: 200 })],
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 6000]);
    expect(html).toContain("Platform Engineer 51");
  });

  it("retries the clamped last-page read once and renders the last page", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { ctx, next, fetchMock } = context("?page=99", {
      api: [
        new Response(JSON.stringify(results({ jobs: [], total: 120 })), { status: 200 }),
        "throw",
        new Response(JSON.stringify(results({ jobs: [job(101), job(102)], total: 120 })), { status: 200 }),
      ],
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 2500, 6000]);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs?page=3" />');
    expect(html).toContain("Platform Engineer 101");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
  });

  it("streams the /jobs shell before the API answers and injects the whole no-JS list in a later chunk", async () => {
    let resolveApi!: (value: Response) => void;
    const apiPromise = new Promise<Response>(resolve => { resolveApi = resolve; });
    const { ctx, next, fetchMock } = context("", { api: () => apiPromise });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(response.headers.get("cache-control")).toBe("public, max-age=30");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    const firstText = decoder.decode(first.value, { stream: true });
    expect(firstText).toContain("<title>Browse roles worth a referral — skipwait.me</title>");
    expect(firstText).toContain('<link rel="canonical" href="https://skipwait.me/jobs" />');
    expect(firstText.endsWith('<div id="root">')).toBe(true);
    expect(firstText).not.toContain("Platform Engineer 1");
    expect(firstText).not.toContain("Job results");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveApi(new Response(JSON.stringify(results({ jobs: [job(1), job(2)], total: 5000 })), { status: 200 }));
    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value, { stream: true });
    }
    rest += decoder.decode();
    const html = firstText + rest;
    expect(html).toContain(`<a href="${jobPath(job(1))}">Platform Engineer 1</a>`);
    expect(html).toContain(`<a href="${jobPath(job(2))}">Platform Engineer 2</a>`);
    expect(html).toContain("<strong>5,000</strong> jobs match this search.");
    expect(html).toContain('aria-label="Page 1" aria-current="page"');
    expect(html).toContain('aria-label="Page 100"');
    expect(html).toContain('data-skipwait-jsonld="jobs-list"');
    expect(html).toContain("</div>");
    expect(html).toContain("</body></html>");
    expect(next).not.toHaveBeenCalled();
  });

  it("D-925: starts the app entry in the streamed first chunk while the API is still pending", async () => {
    const MODULE_SHELL = SHELL.replace("<head>", '<head><script type="module" crossorigin src="/assets/index-AbC123.js"></script>');
    let resolveApi!: (value: Response) => void;
    const apiPromise = new Promise<Response>(resolve => { resolveApi = resolve; });
    const { ctx } = context("", { shell: new Response(MODULE_SHELL, { status: 200 }), api: () => apiPromise });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    const firstText = decoder.decode(first.value, { stream: true });
    const start = '<script>import("/assets/index-AbC123.js");</script>';
    expect(firstText).toContain(start);
    expect(firstText.indexOf(start)).toBeLessThan(firstText.indexOf('<div id="root">'));
    expect(firstText.endsWith('<div id="root">')).toBe(true);
    expect(firstText).not.toContain("Platform Engineer 1");
    resolveApi(new Response(JSON.stringify(results({ jobs: [job(1)], total: 5000 })), { status: 200 }));
    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value, { stream: true });
    }
    rest += decoder.decode();
    expect(`${firstText}${rest}`).toContain(`<a href="${jobPath(job(1))}">Platform Engineer 1</a>`);
  });

  // JOBS-page-seed (23 Dec 2026): the document carries the answer it rendered, keyed by the exact request
  // the app would make, so the app paints those rows instead of fetching the same page again.
  const seedOf = (html: string) => {
    const raw = /<script type="application\/json" data-skipwait-jobs-seed="1">([\s\S]*?)<\/script>/.exec(html)?.[1];
    return raw === undefined ? null : JSON.parse(raw) as { key: string; response: { jobs: { title: string }[] } };
  };

  it("JOBS-page-seed: the streamed page carries the page-1 answer under the app's own request key", async () => {
    const { ctx } = context("", { api: () => new Response(JSON.stringify(results({ jobs: [job(1)], total: 1 })), { status: 200 }) });
    const seed = seedOf(await (await run(ctx)).text());
    expect(seed?.key).toBe("/api/jobs/results?offset=0");
    expect(seed?.response.jobs[0].title).toBe("Platform Engineer 1");
  });

  it("JOBS-page-seed: a query's page carries that query's key, so a different search never reuses it", async () => {
    const { ctx } = context("?q=dev", { api: () => new Response(JSON.stringify(results({ jobs: [job(1)], total: 1 })), { status: 200 }) });
    expect(seedOf(await (await run(ctx)).text())?.key).toBe("/api/jobs/results?q=dev&offset=0");
  });

  it("D-925: closes the streamed shell after the bounded list wait when the API is still pending", async () => {
    vi.useFakeTimers();
    try {
      const { ctx, next } = context("", { shell: new Response(SHELL, { status: 200 }), api: () => new Promise<Response>(() => {}) });
      const pending = run(ctx);
      await vi.advanceTimersByTimeAsync(0);
      const response = await pending;
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      const first = await reader.read();
      expect(decoder.decode(first.value, { stream: true })).toContain('<div id="root">');
      let second: ReadableStreamReadResult<Uint8Array> | null = null;
      void reader.read().then(chunk => { second = chunk; });
      await vi.advanceTimersByTimeAsync(STREAMED_LIST_WAIT_MS - 1);
      expect(second).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(second).not.toBeNull();
      const rest = decoder.decode(second!.value, { stream: true }) + decoder.decode();
      expect(rest).toBe("</div></body></html>");
      expect(next).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("D-1029: renders /jobs?q=dev&loc=Bengaluru as the ranked place page", async () => {
    const inPlace = { ...job(1), locations: ["Bengaluru"], locationMatch: true };
    const elsewhere = { ...job(2), locations: ["London"], locationMatch: false };
    const { ctx, next, fetchMock } = context("?q=dev&loc=Bengaluru", {
      api: () => new Response(JSON.stringify(results({ jobs: [inPlace, elsewhere], total: 11800, locationTotal: 324 })), { status: 200 }),
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["https://skipwait.me/api/jobs/results?q=dev&loc=Bengaluru&offset=0"]);
    expect(html).toContain("<strong>324</strong> in Bengaluru · <strong>11,800</strong> across all locations");
    expect(html).toContain("<h2>Matching jobs in Bengaluru</h2>");
    expect(html).toContain("<h2>Matching jobs in other locations</h2>");
    expect(html).toContain('href="/jobs?q=dev&amp;loc=Bengaluru&amp;page=2"');
    expect(html).toContain(`<a href="${jobPath(inPlace)}">Platform Engineer 1</a>`);
  });

  it("D-1029: keeps a strict location filter over loc on the server-rendered /jobs", async () => {
    const { ctx, next, fetchMock } = context("?q=dev&location=Bengaluru&loc=India", {
      api: () => new Response(JSON.stringify(results({ total: 324 })), { status: 200 }),
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["https://skipwait.me/api/jobs/results?q=dev&location=Bengaluru&offset=0"]);
    expect(html).toContain("<strong>324</strong> jobs match this search.");
    expect(html).not.toContain("<h2>Matching jobs in ");
  });

  it("closes the streamed shell without a list when the API fails after the shell is sent", async () => {
    let resolveApi!: (value: Response) => void;
    const apiPromise = new Promise<Response>(resolve => { resolveApi = resolve; });
    const { ctx, next } = context("", { api: () => apiPromise });
    const response = await run(ctx);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    const firstText = decoder.decode(first.value, { stream: true });
    expect(firstText).toContain('<div id="root">');
    resolveApi(new Response("none", { status: 404 }));
    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value, { stream: true });
    }
    rest += decoder.decode();
    const html = firstText + rest;
    expect(html).toContain("</div></body></html>");
    expect(html).not.toContain("Platform Engineer 1");
    expect(html).not.toContain("Job results");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("jobs");
    expect(next).not.toHaveBeenCalled();
  });

  it("falls back when the page-1 shell is unreadable or the API fails before the shell is ready", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = context("", { shell: "throw" });
    const brokenResponse = await run(broken.ctx);
    expect(brokenResponse.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
    expect(broken.next).toHaveBeenCalledTimes(1);
    expect(await brokenResponse.text()).toBe(LANDING);

    let resolveShell!: (value: Response) => void;
    const shellPromise = new Promise<Response>(resolve => { resolveShell = resolve; });
    const earlyFailure = context("", { shell: shellPromise, api: () => new Response("none", { status: 404 }) });
    const pending = run(earlyFailure.ctx);
    await new Promise(resolve => setTimeout(resolve, 0));
    resolveShell(new Response(SHELL, { status: 200 }));
    const failedResponse = await pending;
    expect(failedResponse.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
    expect(failedResponse.headers.get("cache-control")).toBe("no-store");
    expect(earlyFailure.next).toHaveBeenCalledTimes(1);
    expect(await failedResponse.text()).toBe(LANDING);
  });

  it("marks a real fallback with the fallback header and no-store after a 4xx, an invalid 200, a failed retry or a broken shell", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: Array<[string, { api?: Answer | Answer[]; shell?: Response | "throw" }]> = [
      ["a 404 answer", { api: [new Response("none", { status: 404 }), new Response(JSON.stringify(results()), { status: 200 })] }],
      ["a 400 answer", { api: [new Response("bad", { status: 400 }), new Response(JSON.stringify(results()), { status: 200 })] }],
      ["a schema-invalid 200", { api: [new Response(JSON.stringify({ jobs: [] }), { status: 200 }), new Response(JSON.stringify(results()), { status: 200 })] }],
      ["a 503 twice", { api: [new Response("down", { status: 503 }), new Response("down", { status: 503 })] }],
      ["a timeout twice", { api: [Object.assign(new Error("t"), { name: "TimeoutError" }), Object.assign(new Error("t"), { name: "TimeoutError" })] }],
      ["a trial shell that throws", { shell: "throw" }],
    ];
    for (const [label, options] of cases) {
      vi.restoreAllMocks();
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next, fetchMock } = context("?page=2", options);
      const response = await run(ctx);
      expect(response.headers.get("x-skipwait-snapshot-fallback"), label).toBe("1");
      expect(response.headers.get("x-skipwait-snapshot"), label).toBeNull();
      expect(response.headers.get("cache-control"), label).toBe("no-store");
      expect(next, label).toHaveBeenCalledTimes(1);
      expect(await response.text(), label).toBe(LANDING);
      if (label === "a 404 answer" || label === "a 400 answer" || label === "a schema-invalid 200") expect(fetchMock, label).toHaveBeenCalledTimes(1);
    }
  });
});
