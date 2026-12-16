import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { MOBILE_LANDING_V2 } from "@shared/landingContent";
import { registerSitemapRoutes } from "./sitemapRoutes";

const appFor = (deps: Parameters<typeof registerSitemapRoutes>[1]) => { const app = express(); registerSitemapRoutes(app, deps); return app; };

describe("container sitemap (served from the DB, no cross-service fetch)", () => {
  it("lists real pages only: static routes and company pages, and no query-string job URLs", async () => {
    const app = appFor({ listCompanySlugs: async () => [{ slug: "wipro" }, { slug: "" }, {}] });
    const res = await request(app).get("/sitemap.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/xml");
    // SEARCH-job-pages: /jobs?job=<id> is the app shell with a canonical at /jobs, so it is not a page to index.
    expect(res.text).toContain("<!-- live: jobs=0 (not listed: query-string job URLs are alternates of /jobs), companies=1 (db), source=api-container -->");
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(res.text).toContain("<loc>https://skipwait.me/explore/wipro</loc>");
    expect(res.text).not.toContain("/jobs?job=");
    // 38 static routes (REFER-door adds /refer), plus /how-it-works while MOBILE_LANDING_V2 is on, plus one company page.
    // +1 for the /es landing twin (I18N-es-pt-landing wave B); wave C adds one more for /pt-br.
    expect(res.text.match(/<loc>/g)).toHaveLength((MOBILE_LANDING_V2 ? 41 : 39) + 1);
    expect(res.text.includes("<loc>https://skipwait.me/how-it-works</loc>")).toBe(MOBILE_LANDING_V2);
  });

  it("a failing read is loud: error log, stamped note, static routes still served", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appFor({ listCompanySlugs: async () => { throw new Error("db down"); } });
    const res = await request(app).get("/sitemap.xml").set("Host", "skipwait.me");
    expect(res.status).toBe(200);
    expect(res.text).toContain("<!-- live: jobs=0 (not listed: query-string job URLs are alternates of /jobs), companies=0 (error), source=api-container -->");
    expect(res.text).not.toContain("/jobs?job=");
    expect(res.text).toContain("<loc>https://skipwait.me/</loc>");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
