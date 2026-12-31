// @vitest-environment node
// SEARCH-sitemap-children (owner, 28 Dec 2026): the index named two children and the edge answered both
// with a 404 and the app shell. These assertions are the ones that would have failed then: every path the
// index names must have an edge handler, and the index must be built from the same list the handlers use.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS, sitemapChildLocations } from "../shared/sitemapChildren";
import { proxySitemapChild, serveEdgeCachedSitemapChild, SITEMAP_CHILD_CACHE_SECONDS } from "../shared/sitemapChildProxy";
import { onRequest as sitemapIndex } from "../functions/sitemap.xml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const indexBody = async (origin = "https://skipwait.me") => {
  const response = await sitemapIndex({ request: new Request(`${origin}/sitemap.xml`), env: {} } as never);
  return { status: response.status, type: response.headers.get("content-type"), body: await response.text() };
};

describe("the sitemap index and the children it names", () => {
  it("has an edge handler for every child the index names", () => {
    for (const child of SITEMAP_CHILD_PATHS) {
      expect(existsSync(path.join(ROOT, "functions", `${child}.ts`)), `${child} has no Pages Function, so the edge answers it with the app shell`).toBe(true);
    }
  });

  it("names exactly the children in the shared list, and nothing else", async () => {
    const { status, type, body } = await indexBody();
    expect(status).toBe(200);
    expect(type).toContain("xml");
    const named = Array.from(body.matchAll(/<loc>([^<]+)<\/loc>/g)).map(match => match[1]);
    expect(named).toEqual(sitemapChildLocations("https://skipwait.me").map(entry => entry.loc));
  });

  // JOBS-sitemap-split (D-60000): the catalog passed the 50,000-URL limit of one sitemap file, so
  // the jobs sitemap is split across child files. The index must name every job child and every
  // job child the index names must have an edge handler.
  it("names every job sitemap child and gives each one an edge handler", async () => {
    const { body } = await indexBody();
    expect(SITEMAP_JOB_CHILD_PATHS).toContain("/sitemap-jobs.xml");
    expect(SITEMAP_JOB_CHILD_PATHS).toContain("/sitemap-jobs-2.xml");
    expect(SITEMAP_JOB_CHILD_PATHS.length).toBeGreaterThan(1);
    for (const child of SITEMAP_JOB_CHILD_PATHS) {
      expect(body).toContain(`<loc>https://skipwait.me${child}</loc>`);
      expect(existsSync(path.join(ROOT, "functions", `${child}.ts`)), `${child} has no Pages Function, so the edge answers it with the app shell`).toBe(true);
    }
    expect(SITEMAP_CHILD_PATHS).toEqual(["/sitemap-pages.xml", ...SITEMAP_JOB_CHILD_PATHS]);
  });

  it("serves each child through the binding, with XML and a cache header", async () => {
    for (const child of SITEMAP_CHILD_PATHS) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://skipwait.me/</loc></url></urlset>`;
      const seen: string[] = [];
      const response = await proxySitemapChild(new Request(`https://skipwait.me${child}`), {
        API: { fetch: async (request: Request) => { seen.push(request.url); return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } }); } },
      });
      expect(seen).toEqual([`https://skipwait.me${child}`]);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("xml");
      expect(response.headers.get("cache-control")).toContain("max-age=3600");
      expect(await response.text()).toBe(xml);
    }
  });

  it("JOBS-sitemap-latency: serves a repeat child fetch from the edge cache without rebuilding and keys it by deploy", async () => {
    const stored = new Map<string, Response>();
    const cache = {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => { stored.set(request.url, response.clone()); },
    };
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://skipwait.me/jobs/1-role</loc></url></urlset>`;
    let calls = 0;
    const env = {
      API: { fetch: async () => { calls += 1; return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } }); } },
      cache,
      CF_PAGES_COMMIT_SHA: "build-a",
    };
    const first = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), env);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("max-age=3600");
    expect(first.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(await first.text()).toBe(xml);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(calls).toBe(1);
    const second = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), env);
    expect(second.status).toBe(200);
    expect(second.headers.get("cache-control")).toContain("max-age=3600");
    expect(second.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(second.headers.get("etag")).toBe(etag);
    expect(await second.text()).toBe(xml);
    expect(calls).toBe(1);
    const conditional = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml", { headers: { "if-none-match": etag ?? "" } }), env);
    expect(conditional.status).toBe(304);
    expect(conditional.headers.get("etag")).toBe(etag);
    expect(await conditional.text()).toBe("");
    expect(calls).toBe(1);
    const nextBuild = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), { ...env, CF_PAGES_COMMIT_SHA: "build-b" });
    expect(nextBuild.status).toBe(200);
    expect(calls).toBe(2);
  });

  it("JOBS-sitemap-latency: keeps a cached child no staler than max-age and never caches a failed build note", async () => {
    const stored = new Map<string, Response>();
    const cache = {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => { stored.set(request.url, response.clone()); },
    };
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://skipwait.me/jobs/1-role</loc></url></urlset>`;
    let calls = 0;
    let clock = 1_000_000;
    const context = {
      cache,
      buildId: "release-a",
      now: () => clock,
      fetchUpstream: async () => { calls += 1; return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } }); },
    };
    const request = new Request("https://skipwait.me/sitemap-jobs.xml");
    const first = await serveEdgeCachedSitemapChild(request, context, context.fetchUpstream);
    expect(first.status).toBe(200);
    expect(await first.text()).toBe(xml);
    expect(calls).toBe(1);
    clock += SITEMAP_CHILD_CACHE_SECONDS * 1000 - 1;
    const fresh = await serveEdgeCachedSitemapChild(request, context, context.fetchUpstream);
    expect(fresh.status).toBe(200);
    expect(await fresh.text()).toBe(xml);
    expect(calls).toBe(1);
    clock += 2;
    const expired = await serveEdgeCachedSitemapChild(request, context, context.fetchUpstream);
    expect(expired.status).toBe(200);
    expect(await expired.text()).toBe(xml);
    expect(calls).toBe(2);

    const errorNote = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- live: jobs=0 (error), source=api-container -->\n<urlset></urlset>`;
    let errorCalls = 0;
    const errorContext = {
      cache,
      buildId: "release-b",
      now: () => clock,
      fetchUpstream: async () => { errorCalls += 1; return new Response(errorNote, { status: 200, headers: { "content-type": "application/xml" } }); },
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await serveEdgeCachedSitemapChild(request, errorContext, errorContext.fetchUpstream);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(errorNote);
    }
    expect(errorCalls).toBe(2);
  });

  it("answers 503 rather than an empty or a looping sitemap when the container does not answer", async () => {
    const failing = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), { API: { fetch: async () => { throw new Error("container down"); } } });
    expect(failing.status).toBe(503);
    expect(failing.headers.get("cache-control")).toBe("no-store");
    const notFound = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), { API: { fetch: async () => new Response("Not Found", { status: 404 }) } });
    expect(notFound.status).toBe(503);
  });
});
