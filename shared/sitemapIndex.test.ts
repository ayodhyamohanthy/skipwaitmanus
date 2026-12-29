import { describe, expect, it } from "vitest";
import { buildSitemapIndexXml, jobPageSitemapEntries } from "./sitemap";
import {
  SITEMAP_CHILD_PATHS, SITEMAP_JOB_CHILD_PATHS, SITEMAP_PAGES_CHILD_PATH,
  sitemapChildLocations, sitemapIndexNote, sitemapJobChildIndex,
} from "./sitemapChildren";

describe("sitemap index and job pages (D-545)", () => {
  it("builds a sitemap index from the child sitemap locations and escapes them", () => {
    const xml = buildSitemapIndexXml([
      { loc: "https://skipwait.me/sitemap-pages.xml" },
      { loc: "https://skipwait.me/sitemap-jobs.xml?a=1&b=<x>", lastmod: "2026-12-17" },
    ], "pages=1, jobs=1");
    expect(xml).toContain("<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">");
    expect(xml).toContain("<loc>https://skipwait.me/sitemap-pages.xml</loc>");
    expect(xml).toContain("<loc>https://skipwait.me/sitemap-jobs.xml?a=1&amp;b=&lt;x&gt;</loc>");
    expect(xml).toContain("<lastmod>2026-12-17</lastmod>");
    expect(xml).toContain("<!-- live: pages=1, jobs=1 -->");
    expect(xml.match(/<sitemap>/g)).toHaveLength(2);
    expect(xml).not.toContain("<url>");
  });

  it("lists each open role at /jobs/<id>-<slug>, never the old query URL, with honest lastmod", () => {
    const entries = jobPageSitemapEntries("https://skipwait.me", [
      { id: 91, title: "Senior Software Engineer", lastmod: "2026-12-11T08:00:00.000Z" },
      { id: 7, title: "Data Analyst", updatedAt: new Date("2026-12-10T00:00:00.000Z") },
      { id: 8, title: "Designer", lastmod: "not-a-date" },
    ]);
    expect(entries).toEqual([
      { loc: "https://skipwait.me/jobs/91-senior-software-engineer", changefreq: "weekly", priority: "0.6", lastmod: "2026-12-11" },
      { loc: "https://skipwait.me/jobs/7-data-analyst", changefreq: "weekly", priority: "0.6", lastmod: "2026-12-10" },
      { loc: "https://skipwait.me/jobs/8-designer", changefreq: "weekly", priority: "0.6" },
    ]);
    expect(JSON.stringify(entries)).not.toContain("/jobs?job=");
  });

  it("skips rows without a usable id or title instead of inventing a URL", () => {
    const entries = jobPageSitemapEntries("https://skipwait.me", [
      { id: 0, title: "Zero" }, { id: -2, title: "Negative" }, { id: 1.5, title: "Fraction" }, { title: "No id" },
      { id: 5, title: "   " }, { id: 6, title: "Valid Role" },
    ]);
    expect(entries.map(entry => entry.loc)).toEqual(["https://skipwait.me/jobs/6-valid-role"]);
  });
});

// JOBS-sitemap-split (D-60000): the jobs sitemap is split into child files under the index.
// The shared list is the single source both the index and the edge handlers read.
describe("jobs sitemap child files (JOBS-sitemap-split, D-60000)", () => {
  it("lists the pages child and every jobs child under the index from the shared list", () => {
    const locations = sitemapChildLocations("https://skipwait.me");
    expect(locations.map(entry => entry.loc)).toEqual([
      `https://skipwait.me${SITEMAP_PAGES_CHILD_PATH}`,
      ...SITEMAP_JOB_CHILD_PATHS.map(path => `https://skipwait.me${path}`),
    ]);
    expect(SITEMAP_CHILD_PATHS).toEqual([SITEMAP_PAGES_CHILD_PATH, ...SITEMAP_JOB_CHILD_PATHS]);
    expect(SITEMAP_JOB_CHILD_PATHS).toContain("/sitemap-jobs.xml");
    expect(SITEMAP_JOB_CHILD_PATHS).toContain("/sitemap-jobs-2.xml");
    const xml = buildSitemapIndexXml(locations, sitemapIndexNote());
    for (const path of SITEMAP_JOB_CHILD_PATHS) expect(xml, path).toContain(`<loc>https://skipwait.me${path}</loc>`);
    expect(xml).toContain(`<!-- live: ${sitemapIndexNote()} -->`);
    expect(sitemapIndexNote()).toBe(`pages=${SITEMAP_PAGES_CHILD_PATH}, jobs=${SITEMAP_JOB_CHILD_PATHS.join(",")}`);
  });

  it("maps each job child path to its 0-based page and leaves the pages child unmapped", () => {
    expect(sitemapJobChildIndex("/sitemap-jobs.xml")).toBe(0);
    expect(sitemapJobChildIndex("/sitemap-jobs-2.xml")).toBe(1);
    expect(sitemapJobChildIndex("/sitemap-pages.xml")).toBeUndefined();
    expect(sitemapJobChildIndex("/sitemap-jobs-3.xml")).toBeUndefined();
  });
});
