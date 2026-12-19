// SEARCH-job-pages-pages (D-545): the Pages Function serves a role's real facts, canonical path,
// JobPosting data and a request link to plain fetches, and falls back to today's response on failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/jobs/[id]";
import { jobsResultsJobSchema } from "../shared/jobsResults";

const SHELL = `<!doctype html><html><head><title>Generic</title><meta name="description" content="generic" /><meta name="robots" content="index" /><link rel="canonical" href="https://skipwait.me/jobs" /><meta property="og:title" content="generic" /><meta property="og:description" content="generic" /><meta property="og:url" content="https://skipwait.me/jobs" /><meta name="twitter:title" content="generic" /><meta name="twitter:description" content="generic" /></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;
const JOB = jobsResultsJobSchema.parse({
  id: 91, companySlug: "acme", companyName: "Acme", title: "Senior Software Engineer",
  locations: ["Bengaluru", "Remote"], workMode: "hybrid", department: "Engineering", jobFunction: "Engineering",
  level: 4, applyUrl: "https://careers.example.test/jobs/91", snippet: "Build reliable systems </script><script>alert(1)</script>",
  publishedAt: "2026-12-10T08:00:00.000Z", referrerPresence: "none", employmentType: "full_time",
  postedSalary: { min: 1000, max: 2000, currency: "USD", period: "month" },
});
const OTHER_JOB = { ...JOB, id: 92, title: "Product Designer", snippet: "Design clear flows." };

function context(segment: string, options: { shell?: Response | "throw"; method?: string; api?: Response | "throw" } = {}) {
  const next = vi.fn(async () => new Response(LANDING, { status: 200, headers: { "content-type": "text/html" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    return options.shell ?? new Response(SHELL, { status: 200 });
  });
  const api = options.api ?? new Response(JSON.stringify({ job: JOB }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (api === "throw") throw new Error("network");
    return api;
  }));
  const ctx = {
    params: { id: segment }, request: new Request(`https://skipwait.me/jobs/${segment}`, { method: options.method ?? "GET" }),
    env: { ASSETS: { fetch: assets } }, next,
  };
  return { ctx, next, assets };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/jobs/[id]", () => {
  it("answers a canonical role path with server-rendered facts, self-canonical and JobPosting data", async () => {
    const { ctx, next, assets } = context("91-senior-software-engineer");
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/app-shell");
    expect(next).not.toHaveBeenCalled();
    expect(html).toContain("<title>Senior Software Engineer at Acme — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs/91-senior-software-engineer" />');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/jobs/91-senior-software-engineer" />');
    expect(html).toContain("<h1>Senior Software Engineer</h1>");
    expect(html).toContain('<a href="/explore/acme">Acme</a>');
    expect(html).toContain("Bengaluru · Remote");
    expect(html).toContain("Hybrid");
    expect(html).toContain("Full-time");
    expect(html).toContain('<time datetime="2026-12-10">2026-12-10</time>');
    expect(html).toContain("/ask?jobUrl=https%3A%2F%2Fcareers.example.test%2Fjobs%2F91");
    expect(html).toContain("&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="job-posting">(.*?)<\/script>/.exec(html);
    expect(ld).not.toBeNull();
    expect(ld?.[1]).not.toContain("<");
    const posting = JSON.parse(ld?.[1] ?? "null") as Record<string, unknown>;
    expect(posting["@type"]).toBe("JobPosting");
    expect(posting.title).toBe("Senior Software Engineer");
    expect(posting.description).toBe(JOB.snippet);
    expect(posting.datePosted).toBe("2026-12-10");
    expect(posting.employmentType).toBe("FULL_TIME");
    expect(posting.hiringOrganization).toMatchObject({ "@type": "Organization", name: "Acme", url: "https://skipwait.me/explore/acme" });
    expect(posting.jobLocation).toEqual([
      { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Bengaluru" } },
      { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Remote" } },
    ]);
    expect(posting.baseSalary).toMatchObject({ "@type": "MonetaryAmount", currency: "USD", value: { minValue: 1000, maxValue: 2000, unitText: "MONTH" } });
  });

  it("gives two roles their own title, description and canonical", async () => {
    const first = await (await run(context("91-senior-software-engineer").ctx)).text();
    vi.unstubAllGlobals();
    const { ctx } = context("92-product-designer", { api: new Response(JSON.stringify({ job: OTHER_JOB })) });
    const second = await (await run(ctx)).text();
    expect(first).toContain("<title>Senior Software Engineer at Acme — skipwait.me</title>");
    expect(second).toContain("<title>Product Designer at Acme — skipwait.me</title>");
    expect(first).not.toBe(second);
    expect(second).toContain('rel="canonical" href="https://skipwait.me/jobs/92-product-designer"');
  });

  it("301s a stale or missing slug to the canonical path and keeps unrelated query parameters", async () => {
    for (const segment of ["91-old-title", "91"]) {
      vi.unstubAllGlobals();
      const { ctx, next } = context(segment);
      const response = await run(ctx);
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe("/jobs/91-senior-software-engineer");
      expect(next).not.toHaveBeenCalled();
    }
    vi.unstubAllGlobals();
    const original = context("91-old-title");
    original.ctx.request = new Request("https://skipwait.me/jobs/91-old-title?utm_source=x", { method: "GET" });
    const response = await run(original.ctx);
    expect(response.headers.get("location")).toBe("/jobs/91-senior-software-engineer?utm_source=x");
  });

  it("404s an unknown or closed role without inventing one, and a malformed segment before any API read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = context("404-role", { api: new Response(JSON.stringify({ error: "Unknown job" }), { status: 404 }) });
    const response = await run(missing.ctx);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    const html = await response.text();
    expect(html).toContain("Job not found");
    expect(html).not.toContain('rel="canonical"');
    expect(missing.next).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    const malformed = context("not-a-job");
    const bad = await run(malformed.ctx);
    expect(bad.status).toBe(404);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("answers a role it cannot read with the job's own address, noindex and no-store, never the home canonical (D-645)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases = [
      () => context("91-senior-software-engineer", { api: new Response("{}", { status: 503 }) }),
      () => context("91-senior-software-engineer", { api: "throw" }),
      () => context("91-senior-software-engineer", { api: new Response(JSON.stringify({ job: { id: 91 } })) }),
      () => context("91-senior-software-engineer", { api: new Response(JSON.stringify({ job: { ...JOB, id: 92 } })) }),
    ];
    for (const arrange of cases) {
      vi.unstubAllGlobals();
      const { ctx, next } = arrange();
      const response = await run(ctx);
      const html = await response.text();
      expect(response.headers.get("x-skipwait-snapshot")).toBeNull();
      expect(response.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs/91-senior-software-engineer" />');
      expect(html).not.toContain('href="https://skipwait.me/jobs"');
      expect(html).toContain('<meta name="robots" content="noindex" />');
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("retries one slow or failing role read before it falls back (D-645)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const next = vi.fn(async () => new Response(LANDING, { status: 200 }));
    const assets = vi.fn(async () => new Response(SHELL, { status: 200 }));
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return calls === 1 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify({ job: JOB }), { status: 200 });
    }));
    const ctx = { params: { id: "91-senior-software-engineer" }, request: new Request("https://skipwait.me/jobs/91-senior-software-engineer"),
      env: { ASSETS: { fetch: assets } }, next };
    const response = await run(ctx);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    expect(calls).toBe(2);
    expect(next).not.toHaveBeenCalled();
  });

  it("keeps today's page when the shell itself is unreadable or is not the expected template", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const options of [{ shell: "throw" as const }, { shell: new Response(LANDING) }]) {
      vi.unstubAllGlobals();
      const { ctx, next } = context("91-senior-software-engineer", options);
      const response = await run(ctx);
      expect(next).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(LANDING);
    }
    vi.unstubAllGlobals();
    const post = context("91-senior-software-engineer", { method: "POST" });
    await run(post.ctx);
    expect(post.next).toHaveBeenCalledTimes(1);
  });

  it("reads the API through the service binding with the canonical URL, never a same-zone fetch", async () => {
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const binding = vi.fn(async () => new Response(JSON.stringify({ job: JOB }), { status: 200 }));
    const { ctx } = context("91-senior-software-engineer");
    const response = await run({ ...ctx, env: { ...ctx.env, API: { fetch: binding }, API_ORIGIN: "https://elsewhere.example" } });
    expect(response.status).toBe(200);
    expect(binding.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/jobs/91"]);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
