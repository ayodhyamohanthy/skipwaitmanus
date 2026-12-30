import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SITEMAP_CHILD_PATHS } from "../shared/sitemapChildren";

const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const worker = readFileSync(new URL("../src/worker.ts", import.meta.url), "utf8");
const sitemap = readFileSync(new URL("../functions/sitemap.xml.ts", import.meta.url), "utf8");

describe("Cloudflare API origin boundary", () => {
  it("disables workers.dev and exposes only the canonical API and company-door routes", () => {
    expect(config).toContain('"workers_dev": false');
    expect(config).toContain('"pattern": "skipwait.me/api/*"');
    expect(config).toContain('"zone_name": "skipwait.me"');
    // SEO-company-edge (D-430): bounded company families on the canonical host only.
    expect(config).toContain('"pattern": "skipwait.me/explore/*", "zone_name": "skipwait.me"');
    expect(config).toContain('"pattern": "skipwait.me/companies/*", "zone_name": "skipwait.me"');
    expect(config).not.toContain('"pattern": "skipwait.tech/explore/*"');
    expect(config).not.toContain('"pattern": "skipwait.tech/companies/*"');
    // skipwait.tech serves the product too, on its own zone (2026-12-16).
    expect(config).toContain('"pattern": "skipwait.tech/api/*"');
    expect(config).toContain('"pattern": "www.skipwait.tech/api/*"');
    expect(config).toContain('"zone_name": "skipwait.tech"');
    // SEARCH-job-pages-pages: the sitemap index and its page/job child sitemaps are container routes.
    // JOBS-sitemap-split (D-60000): every child in the shared list has a route on both zones, the overflow
    // jobs child included.
    for (const name of ["sitemap.xml", ...SITEMAP_CHILD_PATHS.map(path => path.slice(1))]) {
      expect(config, name).toContain(`"pattern": "skipwait.me/${name}", "zone_name": "skipwait.me"`);
      expect(config, name).toContain(`"pattern": "skipwait.tech/${name}", "zone_name": "skipwait.tech"`);
    }
  });

  it("rejects noncanonical host, plaintext, non-API and non-company dispatch before the container", () => {
    const guard = worker.slice(worker.indexOf("const url = new URL"), worker.indexOf("const release ="));
    expect(guard).toContain('url.protocol !== "https:"');
    expect(guard).toContain("isCompanySeoEdgePath(url.pathname)");
    expect(guard).toContain("!allowedHost || !allowedPath");
    expect(guard).toContain('url.hostname === "skipwait.me"');
    expect(guard).toContain("PUBLIC_API_HOSTS.has(url.hostname)");
    expect(guard).toContain('url.pathname === "/sitemap.xml" || isSitemapChildPath(url.pathname)');
    expect(worker).toContain('import { isSitemapChildPath } from "../shared/sitemapChildren"');
    expect(guard).not.toMatch(/forwarded-host|req\.headers/i);
    expect(guard).toContain("status: 404");
  });

  it("routes company doors through the edge handler using the container binding and ordinary origin fetch", () => {
    const fetchHandler = worker.slice(worker.indexOf("async fetch("), worker.indexOf("async scheduled("));
    expect(fetchHandler).toContain("handleCompanySeoEdge(request");
    expect(fetchHandler).toContain("containerFetch: next => container.fetch(next)");
    expect(fetchHandler).toContain("originFetch: next => fetch(next)");
    // The public API guard still runs after the company branch.
    expect(fetchHandler.indexOf("isInternalApiPath(url.pathname)")).toBeGreaterThan(0);
    expect(fetchHandler).toContain("fetchContainerWithStoppedRecovery(container, withEdgeClientIp(withoutJobsTickHeader(request)))");
  });

  it("answers only on the canonical hosts, never a caller-supplied host", () => {
    const hosts = worker.slice(worker.indexOf("const PUBLIC_API_HOSTS"), worker.indexOf("type WorkerEnv"));
    for (const host of ["skipwait.me", "www.skipwait.me", "skipwait.tech", "www.skipwait.tech"]) {
      expect(hosts).toContain(`"${host}"`);
    }
    // The list is fixed in source: no request header may widen it.
    expect(hosts).not.toMatch(/headers\.get\(["']host|x-forwarded-host/i);
  });

  it("does not leave internal callers coupled to the public workers.dev origin", () => {
    expect(sitemap).not.toContain("workers.dev");
    expect(sitemap).toContain('const DEFAULT_API_ORIGIN = "https://skipwait.me"');
  });
});
