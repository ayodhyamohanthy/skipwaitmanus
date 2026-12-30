import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STATIC_ROUTES } from "../functions/sitemap.xml";
import * as companySeoContract from "../shared/companySeo";
import { SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS } from "../shared/sitemapChildren";
// "/es" and "/pt-br" are prerendered by the landing snapshot step, like "/" (I18N-es-pt-landing waves B + C).
import { PUBLIC_PAGES, publicSnapshots } from "../scripts/prerender-public-pages";

const robots = readFileSync(new URL("../client/public/robots.txt", import.meta.url), "utf8");
const sitemapFunction = readFileSync(new URL("../functions/sitemap.xml.ts", import.meta.url), "utf8");

describe("public crawl coverage", () => {
  const advertised = STATIC_ROUTES.map(route => route.path);
  const prerendered = new Set(["/", "/es", "/pt-br", ...PUBLIC_PAGES.map(page => page.route), ...publicSnapshots().map(page => page.route)]);

  it("gives crawlers a static page for every public route the sitemap advertises", () => {
    for (const path of advertised) expect(prerendered.has(path), `${path} is advertised in the sitemap but has no prerendered HTML`).toBe(true);
  });

  it("advertises every prerendered public page exactly once", () => {
    for (const path of prerendered) expect(advertised).toContain(path);
    expect(new Set(advertised).size).toBe(advertised.length);
  });

  it("keeps the sitemap on the canonical origin and off the workers.dev fallback", () => {
    expect(sitemapFunction).toContain('const DEFAULT_API_ORIGIN = "https://skipwait.me"');
    expect(sitemapFunction).not.toContain("workers.dev");
    expect(STATIC_ROUTES[0]).toEqual({ path: "/", changefreq: "daily", priority: "1.0" });
  });

  it("keeps signed-in screens out of crawler reach", () => {
    for (const path of ["/admin/", "/api/", "/conversation/", "/inbox", "/messages", "/notifications", "/requests", "/settings"]) {
      expect(robots).toContain(`Disallow: ${path}`);
    }
    expect(robots).toContain("Sitemap: https://skipwait.me/sitemap.xml");
  });
});
describe("sitemap.xml function at runtime (D-545)", () => {
  const contextFor = (url: string, env: Record<string, string> = {}) => ({ request: new Request(url), env } as never);

  it("serves the sitemap index listing the page and job child sitemaps", async () => {
    const { onRequest } = await import("../functions/sitemap.xml");
    const response = await onRequest(contextFor("https://skipwait.me/sitemap.xml"));
    const body = await response.text();
    expect(response.headers.get("content-type")).toContain("application/xml");
    expect(body).toContain("<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">");
    expect(body).toContain("<loc>https://skipwait.me/sitemap-pages.xml</loc>");
    expect(body).toContain("<loc>https://skipwait.me/sitemap-jobs.xml</loc>");
    expect(body).toContain("<loc>https://skipwait.me/sitemap-jobs-2.xml</loc>");
    expect(body.match(/<sitemap>/g)).toHaveLength(SITEMAP_CHILD_PATHS.length);
    for (const child of SITEMAP_JOB_CHILD_PATHS) expect(body, child).toContain(`<loc>https://skipwait.me${child}</loc>`);
    expect(body).toContain(`<!-- live: pages=/sitemap-pages.xml, jobs=${SITEMAP_JOB_CHILD_PATHS.join(",")}, api=https://skipwait.me -->`);
    expect(body).not.toContain("/jobs?job=");
    expect(body).not.toContain("<url>");
  });

  it("keeps the configured API origin in the note and makes no live fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { onRequest } = await import("../functions/sitemap.xml");
      const response = await onRequest(contextFor("https://skipwait.me/sitemap.xml", { API_ORIGIN: "https://api.example.test" }));
      const body = await response.text();
      expect(body).toContain("api=https://api.example.test");
      expect(body).toContain("<loc>https://skipwait.me/sitemap-pages.xml</loc>");
      expect(body).toContain(`<loc>https://skipwait.me${SITEMAP_JOB_CHILD_PATHS[1]}</loc>`);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
