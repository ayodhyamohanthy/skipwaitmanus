// @vitest-environment node
// SEARCH-sitemap-children (owner, 28 Dec 2026): the index named two children and the edge answered both
// with a 404 and the app shell. These assertions are the ones that would have failed then: every path the
// index names must have an edge handler, and the index must be built from the same list the handlers use.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS, sitemapChildLocations } from "../shared/sitemapChildren";
import { proxySitemapChild } from "../shared/sitemapChildProxy";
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

  it("answers 503 rather than an empty or a looping sitemap when the container does not answer", async () => {
    const failing = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), { API: { fetch: async () => { throw new Error("container down"); } } });
    expect(failing.status).toBe(503);
    expect(failing.headers.get("cache-control")).toBe("no-store");
    const notFound = await proxySitemapChild(new Request("https://skipwait.me/sitemap-jobs.xml"), { API: { fetch: async () => new Response("Not Found", { status: 404 }) } });
    expect(notFound.status).toBe(503);
  });
});
