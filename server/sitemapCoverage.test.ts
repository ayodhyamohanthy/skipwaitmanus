import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STATIC_ROUTES } from "../functions/sitemap.xml";
import * as companySeoContract from "../shared/companySeo";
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
describe("sitemap.xml function at runtime", () => {
  const contextFor = (url: string, env: Record<string, string> = {}) => ({ request: new Request(url), env } as never);
  // The released switch is on; the rollback (off) keeps the legacy company list, so it is exercised here explicitly.
  async function loadOff() {
    vi.resetModules();
    vi.doMock("../shared/companySeo", () => ({ ...companySeoContract, COMPANY_SEO_ENABLED: false }));
    return await import("../functions/sitemap.xml");
  }
  afterEach(() => { vi.doUnmock("../shared/companySeo"); vi.resetModules(); });

  it("lists live jobs and companies, stamped with the read outcome", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/jobs/sitemap")) return new Response(JSON.stringify({ total: 1, page: 0, pageSize: 10000, jobs: [{ id: 7, lastmod: "2026-10-20" }] }), { status: 200 });
      if (url.endsWith("/api/companies")) return new Response(JSON.stringify({ companies: [{ slug: "wipro" }] }), { status: 200 });
      throw new Error(`unexpected fetch ${url}`);
    }));
    const { onRequest } = await loadOff();
    const body = await (await onRequest(contextFor("https://skipwait.me/sitemap.xml"))).text();
    expect(body).toContain("<loc>https://skipwait.me/jobs?job=7</loc>");
    expect(body).toContain("<lastmod>2026-10-20</lastmod>");
    expect(body).toContain("<loc>https://skipwait.me/explore/wipro</loc>");
    expect(body).toContain("<!-- live: jobs=1 (ok), companies=1 (ok), api=https://skipwait.me -->");
    vi.unstubAllGlobals();
  });

  it("a failed API read is loud: logged and stamped, never a silent drop", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("blocked", { status: 403 })));
    const { onRequest } = await loadOff();
    const body = await (await onRequest(contextFor("https://skipwait.me/sitemap.xml"))).text();
    expect(body).toContain("<!-- live: jobs=0 (http-403), companies=0 (http-403)");
    expect(body).not.toContain("/jobs?job=");
    expect(errorSpy).toHaveBeenCalled();
    vi.unstubAllGlobals();
    errorSpy.mockRestore();
  });
});

describe("sitemap.xml function with company SEO enabled", () => {
  const contextFor = (url: string, env: Record<string, string> = {}) => ({ request: new Request(url), env } as never);
  const NOW = Date.now();
  const CHECKED = new Date(NOW - 2 * 60 * 60 * 1000).toISOString();
  const GENERATED = new Date(NOW - 60 * 1000).toISOString();
  const EXPIRES = new Date(NOW + 60 * 60 * 1000).toISOString();
  const LASTMOD = new Date(NOW - 24 * 60 * 60 * 1000).toISOString();

  function publication(slug: string, domain: string, lastmod: string | null = LASTMOD) {
    return {
      version: 1 as const, lastmod,
      document: {
        version: 1 as const, state: "ready" as const,
        identity: { kind: "directory" as const, slug, domain }, canonicalPath: `/explore/${slug}`,
        name: slug === "acme" ? "Acme" : "Zeta", officialWebsite: `https://${domain}/`,
        jobs: [{
          id: "role-1", sourceKey: "careers", title: "Software Engineer", locations: ["Remote"],
          level: 2, jobFunction: null, publishedAt: null, applyUrl: `https://${domain}/careers/role-1`,
        }],
        sources: [{ key: "careers", provider: "greenhouse" as const, boardUrl: `https://${domain}/careers`, checkedAt: CHECKED }],
        checkedAt: CHECKED, total: 1, truncated: false,
        generatedAt: GENERATED, validUntil: EXPIRES, digest: "a".repeat(64),
        presence: "unknown" as const, indexable: true,
      },
    };
  }

  afterEach(() => {
    vi.doUnmock("../shared/companySeo");
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  async function loadEnabled() {
    vi.resetModules();
    vi.doMock("../shared/companySeo", () => ({ ...companySeoContract, COMPANY_SEO_ENABLED: true }));
    return await import("../functions/sitemap.xml");
  }

  it("consumes the paginated publication feed only, with content lastmod and no legacy company call", async () => {
    const requested: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes("/api/jobs/sitemap")) return new Response(JSON.stringify({ total: 0, jobs: [] }), { status: 200 });
      if (url === "https://skipwait.me/api/company-seo/publications") {
        return new Response(JSON.stringify({
          version: 1, publications: [publication("acme", "acme.com")], nextCursor: "acme.com",
        }), { status: 200 });
      }
      if (url === "https://skipwait.me/api/company-seo/publications?cursor=acme.com") {
        return new Response(JSON.stringify({
          version: 1, publications: [publication("zeta", "zeta.com", null)], nextCursor: null,
        }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    }));
    const { onRequest } = await loadEnabled();
    const body = await (await onRequest(contextFor("https://skipwait.me/sitemap.xml"))).text();
    expect(body).toContain("<!-- live: jobs=0 (ok), companies=2 (seo:ok), api=https://skipwait.me -->");
    expect(body).toContain("<loc>https://skipwait.me/explore/acme</loc>");
    expect(body).toContain(`<lastmod>${LASTMOD}</lastmod>`);
    expect(body).toContain("<loc>https://skipwait.me/explore/zeta</loc>");
    expect(body).not.toContain("zeta.com</loc>\n    <lastmod>");
    expect(body).toContain("<loc>https://skipwait.me/</loc>");
    expect(requested.some(url => url.endsWith("/api/companies"))).toBe(false);
    expect(requested.filter(url => url.includes("/api/company-seo/publications"))).toHaveLength(2);
  });

  it("omits failed, invalid, repeated-cursor and timed-out feeds loudly", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const cases: Array<[string, () => Promise<Response>, string]> = [
        ["http failure", async () => new Response("down", { status: 503 }), "seo:http-503"],
        ["invalid page", async () => new Response(JSON.stringify({ version: 1, publications: [{ ...publication("acme", "acme.com"), document: { ...publication("acme", "acme.com").document, validUntil: new Date(NOW - 1000).toISOString() } }], nextCursor: null }), { status: 200 }), "seo:invalid"],
        ["timeout", async () => { const error = new Error("timed out"); error.name = "TimeoutError"; throw error; }, "seo:timeout"],
      ];
      for (const [label, publicationFetch, note] of cases) {
        vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("/api/jobs/sitemap")) return new Response(JSON.stringify({ total: 0, jobs: [] }), { status: 200 });
          if (url.includes("/api/company-seo/publications")) return await publicationFetch();
          throw new Error(`unexpected fetch ${url} (${label})`);
        }));
        const { onRequest } = await loadEnabled();
        const body = await (await onRequest(contextFor("https://skipwait.me/sitemap.xml"))).text();
        expect(body, label).toContain(`companies=0 (${note})`);
        expect(body, label).not.toContain("/explore/acme");
        expect(body, label).toContain("<loc>https://skipwait.me/</loc>");
      }
      // A cursor that never advances is refused instead of looping forever.
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/jobs/sitemap")) return new Response(JSON.stringify({ total: 0, jobs: [] }), { status: 200 });
        if (url.includes("/api/company-seo/publications")) {
          return new Response(JSON.stringify({ version: 1, publications: [publication("acme", "acme.com")], nextCursor: "acme.com" }), { status: 200 });
        }
        throw new Error(`unexpected fetch ${url}`);
      }));
      const { onRequest } = await loadEnabled();
      const repeated = await (await onRequest(contextFor("https://skipwait.me/sitemap.xml"))).text();
      expect(repeated).toContain("companies=0 (seo:invalid)");
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
