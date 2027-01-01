// SEARCH-universal (D-394): one search box takes a job title, a job link, a
// company name or a company website. These tests pin the classification, the
// title ranking (exact phrase first, open jobs only), the URL/website
// resolution (directory first, work-domain rules), the presence label and the
// public route (signed out, length cap, rate limit).
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminCompany, DiscoveredCompany } from "../shared/companies";
import { SEARCH_JOB_LIMIT, SEARCH_QUERY_MAX, searchListUpdatedLabel, searchQuerySchema, searchResponseSchema } from "../shared/search";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql, type SQL } from "drizzle-orm";
import { classifySearchInput, companiesNamedBy, createUniversalSearchDeps, mixedCompanyTermGroups, mixedCompanyTermMatchSql, rankJobTitle, rankedSearchJobs, runUniversalSearch, searchCatalogJobPage, searchCatalogJobRows, searchCatalogJobs, searchRankSql, sqlErrorCode, titleTermsSql, withPlainFallback, type CatalogJobRow, type DirectorySnapshot, type UniversalSearchDeps } from "./search";
import { SEARCH_EMPLOYER_PAGE_CAP } from "./jobExplorerStore";
import type { JobLinkCatalogJobRow } from "./jobLinkCatalogLookup";
import { registerSearchRoutes } from "./searchRoutes";
import { createReachSigner, createReachWitnessIssuer } from "./reachTelemetry";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import type { DiscoveryOutcome } from "./companyDiscovery";
import type { JobLinkPreview } from "./jobLinkPreview";
import * as jobPlaces from "./jobPlaces";
import * as locationSearch from "./locationSearch";
import * as database from "./db";
import { careerIo } from "./jobSources/careerRead";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

beforeEach(() => {
  vi.mocked(captureServerError).mockClear();
});

const company = (over: Partial<AdminCompany> & Pick<AdminCompany, "id" | "slug" | "name">): AdminCompany => ({
  initials: over.name.slice(0, 2).toUpperCase(),
  industry: "Technology",
  location: "Global",
  functions: ["Engineering"],
  blurb: "A company.",
  domains: [`${over.slug}.com`],
  openToReferrals: false,
  status: "listed",
  sortOrder: 0,
  primaryDomain: `${over.slug}.com`,
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

const acme = company({ id: 1, slug: "acme", name: "Acme", domains: ["acme.com"] });
const stripe = company({ id: 2, slug: "stripe", name: "Stripe", domains: ["stripe.com"] });
const google = company({ id: 3, slug: "google", name: "Google", domains: ["google.com"] });
const neutrinos = company({ id: 4, slug: "neutrinos", name: "Neutrinos", domains: ["neutrinos.ai"] });

const snapshot = (present: number[] = []): DirectorySnapshot => ({
  companies: [acme, stripe, google, neutrinos],
  presentIds: new Set(present),
});

const job = (over: Partial<CatalogJobRow> & Pick<CatalogJobRow, "id" | "title">): CatalogJobRow => ({
  companyId: acme.id,
  companySlug: "acme",
  companyName: "Acme",
  locations: ["Remote"],
  applyUrl: `https://acme.com/careers/${over.id}`,
  publishedAt: "2026-11-20T00:00:00.000Z",
  level: 5,
  closedAt: null,
  ...over,
});

const preview = (over: Partial<JobLinkPreview> = {}): JobLinkPreview => ({
  canonicalUrl: "https://boards.greenhouse.io/acme/jobs/123",
  status: "fresh",
  employerConfidence: "direct-domain",
  companyDomain: "acme.com",
  roleTitle: "Product Designer",
  fetched: true,
  reason: "Company identified from the job link.",
  recoveryAction: "Continue to your resume.",
  ...over,
});

function deps(over: Partial<UniversalSearchDeps> = {}): UniversalSearchDeps {
  return {
    loadDirectory: async () => snapshot([acme.id]),
    discover: async () => ({ companies: [], degraded: false }),
    preview: async () => preview(),
    searchJobs: async () => [],
    catalogEnabled: () => true,
    ...over,
  };
}

describe("classifySearchInput", () => {
  it.each([
    ["https://boards.greenhouse.io/acme/jobs/123", "job-link"],
    ["https://jobs.lever.co/acme/1234", "job-link"],
    ["https://stripe.com/careers/123", "job-link"],
    ["https://www.stripe.com", "company-website"],
    ["stripe.com", "company-website"],
    ["www.stripe.com/careers", "job-link"],
    ["Neutrinos", "text"],
    ["product designer", "text"],
    ["  ", "text"],
  ] as const)("classifies %j as %s", (input, kind) => {
    expect(classifySearchInput(input)).toBe(kind);
  });
});

describe("rankJobTitle and searchCatalogJobs", () => {
  it("ranks the exact phrase first, then a title prefix, then a title match, then every-word/synonym matches, then a location match", () => {
    const exact = rankJobTitle("Product Designer", ["Remote"], "product designer");
    const prefix = rankJobTitle("Product Designer II", ["Remote"], "product designer");
    const contains = rankJobTitle("Senior Product Designer", ["Remote"], "product designer");
    const inOrderWords = rankJobTitle("Product Experience Designer", ["Remote"], "product designer");
    const anyOrderWords = rankJobTitle("Designer, Core Product", ["Remote"], "product designer");
    const location = rankJobTitle("Designer", ["Product Designer Hub"], "product designer");
    expect(exact).toBe(0);
    expect(prefix).toBe(1);
    expect(contains).toBe(2);
    expect(inOrderWords).toBe(3);
    expect(anyOrderWords).toBe(4);
    expect(location).toBe(5);
    expect(rankJobTitle("Accountant", ["Remote"], "product designer")).toBeUndefined();
  });

  it("returns open jobs only, exact phrase first, newest first inside a rank", () => {
    const rows = [
      job({ id: 1, title: "Senior Product Designer", publishedAt: "2026-11-22T00:00:00.000Z" }),
      job({ id: 2, title: "Product Designer", publishedAt: "2026-11-10T00:00:00.000Z" }),
      job({ id: 3, title: "Product Designer", publishedAt: "2026-11-21T00:00:00.000Z" }),
      job({ id: 4, title: "Product Designer", closedAt: "2026-11-01T00:00:00.000Z" }),
      job({ id: 5, title: "Accountant" }),
    ];
    expect(searchCatalogJobs(rows, "product designer", SEARCH_JOB_LIMIT).map(row => row.id)).toEqual([3, 2, 1]);
  });

  it("matches a location and caps the answer", () => {
    const rows = [job({ id: 1, title: "Engineer", locations: ["Bengaluru"] }), job({ id: 2, title: "Engineer", locations: ["Remote"] })];
    expect(searchCatalogJobs(rows, "bengaluru", SEARCH_JOB_LIMIT).map(row => row.id)).toEqual([1]);
    expect(searchCatalogJobs(rows, "engineer", 1)).toHaveLength(1);
  });
});

describe("SEARCH-employer-diversity (D-1270): one employer cannot fill a page", () => {
  const employer = (id: number) => ({ companyId: id, companySlug: `company-${id}`, companyName: `Company ${id}` });
  // One employer owns 20 consecutive exact-title rows; four other employers have 20 exact-title rows each.
  const dominant = Array.from({ length: 20 }, (_, index) => job({
    id: 1000 + index, title: "Software Engineer", ...employer(1),
    publishedAt: new Date(Date.UTC(2026, 11, 20, 0, index)).toISOString(),
  }));
  const others = [2, 3, 4, 5].flatMap(companyId => Array.from({ length: 20 }, (_, index) => job({
    id: companyId * 100 + index, title: "Software Engineer", ...employer(companyId),
    publishedAt: new Date(Date.UTC(2026, 11, 10, 0, index)).toISOString(),
  })));
  const catalog = [...dominant, ...others];
  const countsOf = (rows: readonly CatalogJobRow[]) => {
    const counts = new Map<number, number>();
    for (const row of rows) counts.set(row.companyId, (counts.get(row.companyId) ?? 0) + 1);
    return counts;
  };

  it("page 1 of 20 has at most 4 from one employer, at least 5 employers, and the first row is the exact-title match", () => {
    const page = searchCatalogJobs(catalog, "software engineer", 20);
    expect(page).toHaveLength(20);
    expect(page[0]?.title).toBe("Software Engineer");
    expect(Math.max(...countsOf(page).values())).toBeLessThanOrEqual(Math.floor(20 * SEARCH_EMPLOYER_PAGE_CAP));
    expect(countsOf(page).size).toBeGreaterThanOrEqual(5);
  });

  it("paging to the end returns every matching row exactly once, each page capped", () => {
    const all = searchCatalogJobs(catalog, "software engineer", catalog.length);
    expect(all).toHaveLength(catalog.length);
    expect(new Set(all.map(row => row.id)).size).toBe(catalog.length);
    for (let offset = 0; offset < all.length; offset += 20) {
      const page = all.slice(offset, offset + 20);
      expect(Math.max(...countsOf(page).values())).toBeLessThanOrEqual(Math.floor(20 * SEARCH_EMPLOYER_PAGE_CAP));
    }
  });

  it("a diverse result keeps its order", () => {
    const diverse = [1, 2, 3, 4, 5].map((companyId, index) => job({
      id: 500 + index, title: "Software Engineer", ...employer(companyId),
      publishedAt: new Date(Date.UTC(2026, 11, 20 - index)).toISOString(),
    }));
    expect(searchCatalogJobs(diverse, "software engineer", 20).map(row => row.id)).toEqual([500, 501, 502, 503, 504]);
  });

  it("a named company's own jobs stay first", () => {
    const own = job({ id: 601, title: "Accountant", ...employer(9), publishedAt: "2026-10-01T00:00:00.000Z" });
    const mention = job({ id: 602, title: "Coinbase Partnerships Lead", ...employer(1), publishedAt: "2026-12-01T00:00:00.000Z" });
    expect(searchCatalogJobs([mention, own], "coinbase", SEARCH_JOB_LIMIT, new Set([9])).map(row => row.id)).toEqual([601, 602]);
  });
});

describe("issue #3397: a short role word ranks its role above words it only starts", () => {
  // Newest first, so the unrelated titles below are the newest matches and only the ranking can keep them out.
  const catalogFor = (titles: readonly string[]): CatalogJobRow[] =>
    titles.map((title, index) => job({ id: index + 1, title, publishedAt: new Date(Date.UTC(2026, 11, 18 - index)).toISOString() }));
  const topTitles = (query: string, titles: readonly string[]) => searchCatalogJobs(catalogFor(titles), query, 10).map(row => row.title);

  it("dev ranks Developer, Software Engineer and DevOps Engineer first; Development and Device roles are gone", () => {
    const titles = [
      "Sales Development Representative",
      "Business Development Representative",
      "Device Safety & Risk Operations Fraud Specialist - Toronto",
      "Developer Advocate",
      "DevOps Engineer",
      "Software Engineer",
      "Engineering Manager",
      "Developer Experience Engineer",
      "Software Development Engineer",
      "DevSecOps Engineer",
      "Senior Backend Engineer",
      "Frontend Developer",
      "Staff Software Engineer",
    ];
    const top = topTitles("dev", titles);
    expect(top).toHaveLength(10);
    expect(top).toContain("Software Engineer");
    expect(top).toContain("DevOps Engineer");
    expect(top).toContain("Developer Advocate");
    for (const unrelated of ["Sales Development Representative", "Business Development Representative", "Device Safety & Risk Operations Fraud Specialist - Toronto"]) {
      expect(top).not.toContain(unrelated);
    }
    expect(rankJobTitle("Sales Development Representative", [], "dev")).toBeUndefined();
    expect(rankJobTitle("Software Engineer", [], "dev")).toBe(3);
  });

  it("developer and engineer keep sales development and device roles out; the reviewed synonyms stay equivalent", () => {
    const titles = [
      "Sales Development Representative",
      "Business Development Representative",
      "Device Safety & Risk Operations Fraud Specialist - Toronto",
      "Developer Advocate",
      "Developer Support Engineer",
      "Software Engineer",
      "Developer Relations Engineer",
      "Engineering Manager",
      "Senior Developer",
      "Backend Developer",
      "Staff Software Engineer",
      "Security Engineer",
      "Platform Engineer",
    ];
    for (const query of ["developer", "engineer"]) {
      const top = topTitles(query, titles);
      expect(top, query).toHaveLength(10);
      for (const unrelated of ["Sales Development Representative", "Business Development Representative", "Device Safety & Risk Operations Fraud Specialist - Toronto"]) {
        expect(top, query).not.toContain(unrelated);
      }
    }
    expect(rankJobTitle("Sales Development Representative", [], "developer")).toBeUndefined();
    expect(rankJobTitle("Software Engineer", [], "developer")).toBe(3);
    expect(rankJobTitle("Software Engineer", [], "engineer")).toBe(2);
  });

  it("design ranks Design Engineer and Designer first; Designated support roles are gone", () => {
    const titles = [
      "Senior Designated Support Engineer",
      "Designated Driver",
      "Design Engineer",
      "Designer",
      "Product Designer",
      "Brand Designer",
      "Design Manager",
      "UX Designer",
      "Graphic Designer",
      "Design Ops",
      "Design Systems Designer",
      "Senior Product Designer",
      "Design Director",
    ];
    const top = topTitles("design", titles);
    expect(top).toHaveLength(10);
    expect(top).toContain("Design Engineer");
    expect(top).toContain("Designer");
    expect(top).toContain("Product Designer");
    expect(top).not.toContain("Senior Designated Support Engineer");
    expect(top).not.toContain("Designated Driver");
    expect(rankJobTitle("Senior Designated Support Engineer", [], "design")).toBeUndefined();
  });

  it("product design keeps Product Designer and Product Design Manager first; unrelated titles stay out", () => {
    const titles = [
      "Product Manager, Design Systems",
      "Production Designer",
      "Technical Program Manager, AI for Chip Design",
      "Product Designer",
      "Product Design Manager",
      "Product Design Lead",
      "Product Design Intern",
      "Staff Product Designer",
      "Senior Product Designer",
      "Product Designer, Core Product",
      "Product Design Director",
      "Product Designer, Growth",
      "Product Designer, Supply Chain",
    ];
    const top = topTitles("product design", titles);
    expect(top).toHaveLength(10);
    expect(top).toContain("Product Designer");
    expect(top).toContain("Product Design Manager");
    expect(top).not.toContain("Product Manager, Design Systems");
    expect(top).not.toContain("Production Designer");
    expect(top).not.toContain("Technical Program Manager, AI for Chip Design");
    expect(rankJobTitle("Product Designer", [], "product design")).toBe(1);
    expect(rankJobTitle("Product Design Manager", [], "product design")).toBe(1);
  });
});

describe("runUniversalSearch", () => {
  it("resolves a job link to its directory company and role", async () => {
    const result = await runUniversalSearch("https://boards.greenhouse.io/acme/jobs/123", deps());
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(result.kind).toBe("job-link");
    expect(result.jobLink).toEqual({
      url: "https://boards.greenhouse.io/acme/jobs/123",
      companySlug: "acme",
      companyName: "Acme",
      roleTitle: "Product Designer",
      employerConfidence: "direct-domain",
      status: "fresh",
    });
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(result.companies[0]?.referrerPresence).toBe("present");
  });

  it("resolves a company website through the directory", async () => {
    const result = await runUniversalSearch("https://www.stripe.com", deps());
    expect(result.kind).toBe("company-website");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.jobLink).toBeNull();
  });

  it("D-768: answers a company website with the company's own open jobs, total and nextOffset", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => job({
      id: 300 + index, title: `Stripe Role ${index + 1}`, companyId: stripe.id, companySlug: "stripe", companyName: "Stripe",
      applyUrl: `https://stripe.com/jobs/${300 + index}`,
    }));
    const searchJobsPage = vi.fn(async (q: string, _limit: number, offset: number, _loc?: string, own?: readonly number[]) => {
      expect(q).toBe("Stripe");
      expect(own).toEqual([stripe.id]);
      return { jobs: rows.slice(offset, offset + 20), total: rows.length };
    });
    const first = await runUniversalSearch("stripe.com", deps({ searchJobsPage }), undefined, undefined, false, false, false, 0);
    expect(first.kind).toBe("company-website");
    expect(first.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(first.jobs).toHaveLength(20);
    expect(first.jobs[0]?.companySlug).toBe("stripe");
    expect(first.total).toBe(25);
    expect(first.nextOffset).toBe(20);
    const second = await runUniversalSearch("stripe.com", deps({ searchJobsPage }), undefined, undefined, false, false, false, 20);
    expect(second.jobs).toHaveLength(5);
    expect(second.total).toBe(25);
    expect(second.nextOffset).toBeNull();
  });

  it("D-768: keeps location ranking and locationResult on a company website page", async () => {
    const local = job({ id: 401, title: "Stripe Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Bengaluru"] });
    const elsewhere = job({ id: 402, title: "Stripe Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["London"] });
    const searchJobsPage = vi.fn(async () => ({ jobs: [local, elsewhere], total: 2, localTotal: 1 }));
    const result = await runUniversalSearch("stripe.com", deps({ searchJobsPage }), undefined, "Bengaluru", true, false, false, 0);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "matched" });
    expect(searchJobsPage).toHaveBeenCalledWith("Stripe", SEARCH_JOB_LIMIT, 0, "Bengaluru", [stripe.id]);
  });

  it("D-768: an unresolved company website keeps empty jobs and companies", async () => {
    const result = await runUniversalSearch("unknown.example", deps({ discover: async () => ({ companies: [], degraded: false }) }), undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("company-website");
    expect(result.companies).toEqual([]);
    expect(result.jobs).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.nextOffset).toBeNull();
  });

  it("applies the work-domain rules to a discovered website (about.google -> google.com)", async () => {
    const result = await runUniversalSearch("about.google", deps());
    expect(result.kind).toBe("company-website");
    expect(result.companies.map(hit => hit.slug)).toEqual(["google"]);
  });

  it("SEARCH-careers-page-url (D-819): a pasted careers page URL answers the company's own jobs like a typed company name", async () => {
    const notion = company({ id: 6, slug: "notion", name: "Notion", domains: ["notion.so"] });
    const rows = [
      job({ id: 601, title: "Stripe Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", applyUrl: "https://stripe.com/jobs/601" }),
      job({ id: 602, title: "Stripe Designer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", applyUrl: "https://stripe.com/jobs/602" }),
      job({ id: 603, title: "Google Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google", applyUrl: "https://google.com/jobs/603" }),
      job({ id: 604, title: "Notion Product Engineer", companyId: notion.id, companySlug: "notion", companyName: "Notion", applyUrl: "https://notion.so/jobs/604" }),
    ];
    const searchJobs = vi.fn(async (_q: string, _limit: number, _loc?: string, own?: readonly number[]) => rows.filter(row => own?.includes(row.companyId)));
    const readJobPosting = vi.fn(async () => undefined);
    const source = deps({
      loadDirectory: async () => ({ companies: [acme, stripe, google, neutrinos, notion], presentIds: new Set<number>() }),
      searchJobs,
      readJobPosting,
    });
    for (const [typed, slug, ownId, expected] of [
      ["https://stripe.com/careers", "stripe", stripe.id, [601, 602]],
      ["https://www.google.com/careers", "google", google.id, [603]],
      ["https://notion.so/careers", "notion", notion.id, [604]],
      ["https://stripe.com/jobs", "stripe", stripe.id, [601, 602]],
      ["https://stripe.com/about", "stripe", stripe.id, [601, 602]],
    ] as const) {
      const result = await runUniversalSearch(typed, source);
      expect(result.kind).toBe("company-website");
      expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
      expect(result.jobLink).toBeNull();
      expect(result.jobs.map(hit => hit.id).sort()).toEqual([...expected].sort());
      expect(result.catalogState).toBe("ok");
      expect(searchResponseSchema.parse(result)).toEqual(result);
      expect(searchJobs.mock.calls.some(([, , , own]) => JSON.stringify(own) === JSON.stringify([ownId]))).toBe(true);
    }
  });

  it("SEARCH-careers-page-url (D-819): keeps total, nextOffset and location ranking on a careers page URL", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => job({
      id: 700 + index, title: `Stripe Role ${index + 1}`, companyId: stripe.id, companySlug: "stripe", companyName: "Stripe",
      applyUrl: `https://stripe.com/jobs/${700 + index}`, locations: [index === 0 ? "Bengaluru" : "London"],
    }));
    const searchJobsPage = vi.fn(async (q: string, _limit: number, offset: number, _loc?: string, own?: readonly number[]) => {
      expect(q).toBe("Stripe");
      expect(own).toEqual([stripe.id]);
      return { jobs: rows.slice(offset, offset + 20), total: rows.length, localTotal: offset === 0 ? 1 : 0 };
    });
    const readJobPosting = vi.fn(async () => undefined);
    const first = await runUniversalSearch("https://stripe.com/careers", deps({ searchJobsPage, readJobPosting }), undefined, "Bengaluru", true, false, false, 0);
    expect(first.kind).toBe("company-website");
    expect(first.jobs).toHaveLength(20);
    expect(first.total).toBe(25);
    expect(first.nextOffset).toBe(20);
    expect(first.jobs[0]?.locationMatch).toBe(true);
    expect(first.locationResult).toEqual({ location: "Bengaluru", state: "matched" });
    const second = await runUniversalSearch("https://stripe.com/careers", deps({ searchJobsPage, readJobPosting }), undefined, undefined, false, false, false, 20);
    expect(second.jobs).toHaveLength(5);
    expect(second.total).toBe(25);
    expect(second.nextOffset).toBeNull();
  });

  it("SEARCH-careers-page-url (D-819): a specific job URL the posting read resolves stays a job-link", async () => {
    const readJobPosting = vi.fn(async () => ({
      job: { externalId: "1", title: "Payments Engineer", rawLocation: "Bengaluru", locations: ["Bengaluru"], workMode: "onsite" as const, department: null, applyUrl: "https://stripe.com/jobs/123", snippet: "", publishedAt: null },
      companyName: "Stripe", companyDomain: "stripe.com", canonicalUrl: "https://stripe.com/jobs/123",
    }));
    const result = await runUniversalSearch("https://stripe.com/jobs/123", deps({ readJobPosting }));
    expect(result.kind).toBe("job-link");
    expect(result.jobLink?.roleTitle).toBe("Payments Engineer");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
  });

  it("SEARCH-careers-page-url (D-819): an unknown domain, a forbidden host and a board job URL stay unchanged", async () => {
    const readJobPosting = vi.fn(async () => undefined);
    const unknown = await runUniversalSearch("https://unknown.example/careers", deps({ readJobPosting, discover: async () => ({ companies: [], degraded: false }) }));
    expect(unknown.kind).toBe("job-link");
    expect(unknown.companies).toEqual([]);
    expect(unknown.jobs).toEqual([]);
    const forbidden = await runUniversalSearch("https://www.linkedin.com/jobs/view/123", deps({ readJobPosting }));
    expect(forbidden.kind).toBe("job-link");
    expect(forbidden.jobs).toEqual([]);
    const board = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", deps({ readJobPosting, findCatalogJobByBoard: async () => null }));
    expect(board.kind).toBe("job-link");
    expect(board.jobs).toEqual([]);
  });

  it("D-1211: a pasted careers link on a refused host makes no request, robots.txt included", async () => {
    const text = vi.spyOn(careerIo, "text").mockResolvedValue({ ok: false, reason: "network_error" });
    const json = vi.spyOn(careerIo, "json").mockResolvedValue({ ok: false, reason: "network_error" });
    try {
      const live = createUniversalSearchDeps(async () => undefined);
      const result = await runUniversalSearch("https://careers.wipro.com/jobs/123", deps({ readJobPosting: live.readJobPosting }));
      expect(text).not.toHaveBeenCalled();
      expect(json).not.toHaveBeenCalled();
      expect(result.kind).toBe("job-link");
      expect(result.jobs).toEqual([]);
    } finally {
      text.mockRestore();
      json.mockRestore();
    }
  });

  it("answers a company name from the directory, presence included", async () => {
    const result = await runUniversalSearch("Neutrinos", deps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["neutrinos"]);
    expect(result.companies[0]?.referrerPresence).toBe("none");
  });

  it("answers a job title with open catalog jobs and the same presence label", async () => {
    const rows = [job({ id: 7, title: "Product Designer", companyId: acme.id, companySlug: "acme", companyName: "Acme" })];
    const result = await runUniversalSearch("product designer", deps({ searchJobs: async () => rows }));
    expect(result.kind).toBe("job-title");
    expect(result.jobs).toEqual([{
      id: 7,
      companySlug: "acme",
      companyName: "Acme",
      title: "Product Designer",
      locations: ["Remote"],
      applyUrl: "https://acme.com/careers/7",
      publishedAt: "2026-11-20T00:00:00.000Z",
      level: 5,
      referrerPresence: "present",
    }]);
    expect(result.catalogState).toBe("ok");
  });

  it("says the catalog is unavailable rather than claiming no such job", async () => {
    const result = await runUniversalSearch("product designer", deps({ catalogEnabled: () => false, searchJobs: async () => { throw new Error("must not read"); } }));
    expect(result.jobs).toEqual([]);
    expect(result.catalogState).toBe("unavailable");
  });

  it("P0-search-500: a failed preview returns no job link, keeps the host's company and reports one closed reason", async () => {
    const failure = new Error("preview failed");
    const result = await runUniversalSearch("https://acme.com/careers/123", deps({
      preview: async () => { throw failure; },
    }));
    expect(result.kind).toBe("job-link");
    expect(result.jobLink).toBeNull();
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(result.companies[0]?.referrerPresence).toBe("present");
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      route: "/api/search", failure: expect.stringMatching(/^[a-z_]{1,48}$/),
    });
    expect(vi.mocked(captureServerError).mock.calls[0]?.[0]).not.toBe(failure);
  });

  it("P0-search-500: drops one malformed catalog row while retaining the valid job and company", async () => {
    const valid = job({ id: 71, title: "Product Designer" });
    const malformed = job({ id: 72, title: "Product Designer", locations: [""] });
    const result = await runUniversalSearch("Acme", deps({ searchJobs: async () => [malformed, valid] }));
    expect(result.catalogState).toBe("ok");
    expect(result.jobs.map(hit => hit.id)).toEqual([valid.id]);
    expect(result.jobs[0]).toMatchObject({ title: valid.title, locations: valid.locations });
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it.each([
    { canonicalUrl: "invalid private URL" },
    { roleTitle: "private title ".repeat(40) },
    { companyDomain: undefined, companyName: "private company ".repeat(20) },
  ])("P0-search-500: a malformed preview degrades before the final response schema (%j)", async malformed => {
    const result = await runUniversalSearch("https://acme.com/careers/123", deps({
      preview: async () => preview(malformed),
    }));
    expect(result.jobLink).toBeNull();
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "job_link_preview" });
    const event = vi.mocked(captureServerError).mock.calls[0];
    expect(String(event?.[0])).not.toContain("private");
    expect(JSON.stringify(event?.[1])).not.toContain("private");
  });

  it.each([
    { locations: [7] }, { locations: null }, { title: null },
    { applyUrl: "private invalid link" }, { publishedAt: "private invalid date" },
  ])("P0-search-500: validates catalog fields before ranking or place matching (%j)", async malformed => {
    const valid = job({ id: 73, title: "Product Designer", locations: ["Bengaluru"] });
    const invalid = { ...job({ id: 74, title: "Product Designer" }), ...malformed } as CatalogJobRow;
    const reads = vi.fn(async () => [invalid, valid]);
    const result = await runUniversalSearch("Acme", deps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(result.catalogState).toBe("ok");
    expect(result.jobs.map(hit => hit.id)).toEqual([valid.id]);
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "matched" });
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "catalog_row", id: 74 });
    expect(String(vi.mocked(captureServerError).mock.calls[0]?.[0])).not.toContain("private");
  });

  it("P0-search-500: all invalid rows mean unavailable, while a real empty read remains ok", async () => {
    const invalid = job({ id: 75, title: "", locations: ["Bengaluru"] });
    const result = await runUniversalSearch("Acme", deps({ searchJobs: async () => [invalid] }), undefined, "Bengaluru", true);
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "unavailable" });
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it("P0-search-500: a missing database is unavailable instead of a successful empty catalog", async () => {
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(null);
    try {
      const live = createUniversalSearchDeps(async () => undefined);
      const result = await runUniversalSearch("Acme", deps({ searchJobs: live.searchJobs }));
      expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
      expect(result.catalogState).toBe("unavailable");
      expect(result.jobs).toEqual([]);
      expect(getDb).toHaveBeenCalledTimes(1);
      expect(captureServerError).toHaveBeenCalledTimes(1);
    } finally {
      getDb.mockRestore();
    }
  });

  it("keeps a degraded discovery portion out of a public cache and never calls it a no-match", async () => {
    const discover = vi.fn(async (): Promise<DiscoveryOutcome> => ({ companies: [], degraded: true, reason: "rate_limited" }));
    const result = await runUniversalSearch("zeta", deps({ discover }));
    expect(result.discoveryState).toBe("degraded");
    expect(result.companies).toEqual([]);
    expect(result.discovered).toEqual([]);
  });

  it("merges worldwide discovery candidates the directory does not hold", async () => {
    const candidate: DiscoveredCompany = { name: "Zeta", domain: "zeta.example", source: "wikidata" };
    const discover = vi.fn(async (): Promise<DiscoveryOutcome> => ({ companies: [candidate], degraded: false }));
    const result = await runUniversalSearch("zeta", deps({ discover }));
    expect(result.kind).toBe("company-name");
    expect(result.discovered).toEqual([candidate]);
    expect(result.discoveryState).toBe("ok");
  });

  it("never waits on worldwide discovery for a job-title search (JOBS-search-scale section 4.4)", async () => {
    const discover = vi.fn(async (): Promise<DiscoveryOutcome> => ({ companies: [{ name: "SOFEL", domain: "sofel.example", source: "wikidata" }], degraded: false }));
    const result = await runUniversalSearch("software engineer", deps({ discover, searchJobs: async () => [job({ id: 7, title: "Software Engineer II" })] }));
    expect(discover).not.toHaveBeenCalled();
    expect(result.kind).toBe("job-title");
    expect(result.discovered).toEqual([]);
    expect(result.discoveryState).toBeUndefined();
    expect(result.jobs.map(hit => hit.id)).toEqual([7]);
  });

  it.each([["Notion", "notion.so"], ["Rippling", "rippling.com"], ["Square", "squareup.com"], ["Box", "box.com"]])("keeps %s alongside matching catalog jobs", async (name, domain) => {
    const candidate: DiscoveredCompany = { name, domain, source: "wikidata" };
    const result = await runUniversalSearch(name, deps({
      discover: async () => ({ companies: [candidate], degraded: false }),
      searchJobs: async () => [job({ id: 88, title: `${name} Administrator` })],
    }));
    expect(result.kind).toBe("company-name");
    expect(result.discovered).toEqual([candidate]);
    expect(result.jobs.map(hit => hit.title)).toEqual([`${name} Administrator`]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("falls back to the website's own company when a posting preview cannot name one", async () => {
    const result = await runUniversalSearch("https://stripe.com/careers/123", deps({
      preview: async () => preview({ employerConfidence: "ambiguous", companyDomain: undefined, roleTitle: undefined }),
    }));
    expect(result.kind).toBe("job-link");
    expect(result.jobLink?.companySlug).toBeNull();
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
  });

  it("P0-title-search (D-500): matches 'frontend developer', 'sde 2', 'sr product manager', and 'data analyst bengaluru', and keeps 'software engineer' (SOFEL) and 'sales' (Salesforce) as job-title while 'Stripe' stays company-name", async () => {
    const catalog = [
      job({ id: 201, title: "Staff Frontend Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
      job({ id: 202, title: "Software Engineer II", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
      job({ id: 203, title: "Senior Product Manager", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
      job({ id: 204, title: "Data Analyst", locations: ["Bengaluru, India"], companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
      job({ id: 205, title: "Account Executive, Sales", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    ];

    const fe = await runUniversalSearch("frontend developer", deps({ searchJobs: async () => catalog }));
    expect(fe.kind).toBe("job-title");
    expect(fe.jobs.map(hit => hit.id)).toEqual([201]);

    const sde2 = await runUniversalSearch("sde 2", deps({ searchJobs: async () => catalog }));
    expect(sde2.kind).toBe("job-title");
    expect(sde2.jobs.map(hit => hit.id)).toEqual([202]);

    const srPm = await runUniversalSearch("sr product manager", deps({ searchJobs: async () => catalog }));
    expect(srPm.kind).toBe("job-title");
    expect(srPm.jobs.map(hit => hit.id)).toEqual([203]);

    const daBlr = await runUniversalSearch(
      "data analyst bengaluru",
      deps({ searchJobs: async (_q, _l, loc) => (loc ? catalog.filter(r => r.id === 204) : catalog) }),
    );
    expect(daBlr.kind).toBe("job-title");
    expect(daBlr.jobs[0]?.id).toBe(204);

    // Loose Wikidata hit "SOFEL" must NOT flip "software engineer" into company-name
    const swe = await runUniversalSearch(
      "software engineer",
      deps({
        discover: async () => ({ companies: [{ name: "SOFEL", domain: "sofel.example", source: "wikidata" }], degraded: false }),
        searchJobs: async () => catalog,
      }),
    );
    expect(swe.kind).toBe("job-title");
    expect(swe.jobs.map(hit => hit.id)).toContain(202);

    // Prefix Wikidata hit "Salesforce" must NOT flip "sales" into company-name
    const sales = await runUniversalSearch(
      "sales",
      deps({
        discover: async () => ({ companies: [{ name: "Salesforce", domain: "salesforce.com", source: "wikidata" }], degraded: false }),
        searchJobs: async () => catalog,
      }),
    );
    expect(sales.kind).toBe("job-title");
    expect(sales.jobs.map(hit => hit.id)).toEqual([205]);

    // Directory company "Stripe" still returns company-name
    const stripeRes = await runUniversalSearch("Stripe", deps({ searchJobs: async () => catalog }));
    expect(stripeRes.kind).toBe("company-name");
    expect(stripeRes.companies.map(c => c.slug)).toEqual(["stripe"]);
  });

  it("SEARCH-job-title-word-company (D-802): keeps 'sales', 'data' and 'intern' as job-title when a directory suggestion only starts with or contains the word, while exact Stripe and Salesloft stay company-name", async () => {
    const salesloft = company({ id: 31, slug: "salesloft", name: "Salesloft", domains: ["salesloft.com"] });
    const databricks = company({ id: 32, slug: "databricks", name: "Databricks", domains: ["databricks.com"] });
    const ibm = company({ id: 33, slug: "ibm", name: "IBM", domains: ["ibm.com"] });
    const catalog = [
      job({ id: 901, title: "Account Executive, Sales", companyId: stripe.id, companySlug: stripe.slug, companyName: stripe.name }),
      job({ id: 902, title: "Data Analyst", companyId: stripe.id, companySlug: stripe.slug, companyName: stripe.name }),
      job({ id: 903, title: "Software Engineering Intern", companyId: stripe.id, companySlug: stripe.slug, companyName: stripe.name }),
    ];
    const withDirectory = (companies: AdminCompany[]) => deps({
      loadDirectory: async () => ({ companies, presentIds: new Set() }),
      searchJobs: async () => catalog,
    });

    const sales = await runUniversalSearch("sales", withDirectory([salesloft]));
    expect(sales.kind).toBe("job-title");
    expect(sales.companies.map(c => c.slug)).toEqual(["salesloft"]);
    expect(sales.jobs.map(hit => hit.id)).toEqual([901]);

    const data = await runUniversalSearch("data", withDirectory([databricks]));
    expect(data.kind).toBe("job-title");
    expect(data.companies.map(c => c.slug)).toEqual(["databricks"]);
    expect(data.jobs.map(hit => hit.id)).toEqual([902]);

    const intern = await runUniversalSearch("intern", withDirectory([ibm]));
    expect(intern.kind).toBe("job-title");
    expect(intern.companies.map(c => c.slug)).toEqual(["ibm"]);
    expect(intern.jobs.map(hit => hit.id)).toEqual([903]);

    const exactSalesloft = await runUniversalSearch("Salesloft", withDirectory([salesloft]));
    expect(exactSalesloft.kind).toBe("company-name");
    expect(exactSalesloft.companies.map(c => c.slug)).toEqual(["salesloft"]);
    const exactStripe = await runUniversalSearch("Stripe", withDirectory([stripe]));
    expect(exactStripe.kind).toBe("company-name");
  });
});

describe("SEARCH-company-careers-query (D-765): a company name plus careers or jobs", () => {
  const amazon = company({ id: 5, slug: "amazon", name: "Amazon", domains: ["amazon.com"] });
  const companies = [acme, stripe, google, neutrinos, amazon];
  const catalog = [
    job({ id: 301, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 302, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 303, title: "Operations Manager", companyId: amazon.id, companySlug: "amazon", companyName: "Amazon" }),
    job({ id: 304, title: "Designer", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["stripe careers", "stripe", 301],
    ["stripe jobs", "stripe", 301],
    ["stripe openings", "stripe", 301],
    ["stripe hiring", "stripe", 301],
    ["stripe vacancies", "stripe", 301],
    ["stripe positions", "stripe", 301],
    ["jobs at stripe", "stripe", 301],
    ["careers at stripe", "stripe", 301],
    ["google careers", "google", 302],
    ["google jobs", "google", 302],
    ["amazon jobs", "amazon", 303],
  ] as const)("%j finds the company and its own jobs first", async (query, slug, ownJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.jobs[0]?.id).toBe(ownJobId);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["stripe job", "stripe", 301],
    ["stripe job openings", "stripe", 301],
    ["google job", "google", 302],
    ["google job openings", "google", 302],
    ["jobs for stripe", "stripe", 301],
    ["work at stripe", "stripe", 301],
    ["working at stripe", "stripe", 301],
  ] as const)("D-870: %j finds the company and its own jobs first", async (query, slug, ownJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.jobs[0]?.id).toBe(ownJobId);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("stripe careers india strips the word and lets the trailing-location split handle the place", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location
      ? [job({ id: 311, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Bengaluru, India"] })]
      : catalog);
    const result = await runUniversalSearch("stripe careers india", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched", query: "stripe" });
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "india", [stripe.id]);
    expect(result.jobs[0]?.id).toBe(311);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("stripe jobs in bengaluru strips the word and keeps the place", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location
      ? [job({ id: 312, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Bengaluru"] })]
      : catalog);
    const result = await runUniversalSearch("stripe jobs in bengaluru", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched", query: "stripe" });
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "bengaluru", [stripe.id]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("finds the company with an explicit location and keeps that location", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location
      ? [job({ id: 313, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Bengaluru"] })]
      : catalog);
    const result = await runUniversalSearch("stripe careers", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "Bengaluru", [stripe.id]);
  });

  it("a company whose own name contains jobs or careers still matches the whole query", async () => {
    const stripeJobs = company({ id: 6, slug: "stripe-jobs", name: "Stripe Jobs", domains: ["stripejobs.example"] });
    const careers = company({ id: 7, slug: "careers", name: "Careers", domains: ["careers.example"] });
    const local = deps({
      loadDirectory: async () => ({ companies: [stripe, stripeJobs, careers], presentIds: new Set<number>() }),
      searchJobs: async () => [],
    });
    expect((await runUniversalSearch("stripe jobs", local)).companies.map(hit => hit.slug)).toEqual(["stripe-jobs"]);
    expect((await runUniversalSearch("careers", local)).companies.map(hit => hit.slug)).toEqual(["careers"]);
  });

  it("keeps a job-title query that contains jobs or careers unchanged", async () => {
    const jobsCatalog = [job({ id: 321, title: "Jobs Coordinator", companyId: acme.id, companySlug: "acme", companyName: "Acme" })];
    const result = await runUniversalSearch("jobs", searchDeps({ searchJobs: async () => jobsCatalog }));
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.id)).toEqual([321]);
    const title = await runUniversalSearch("software engineer careers", searchDeps());
    expect(title.kind).toBe("job-title");
    expect(title.companies).toEqual([]);
  });

  it("leaves a query with no company match unchanged", async () => {
    const result = await runUniversalSearch("unknownco careers", searchDeps());
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs).toEqual([]);
  });

  it("answers Remote roles as the Remote work-mode list (D-777; the D-758 preset is unchanged)", async () => {
    const result = await runUniversalSearch("Remote roles", searchDeps());
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "Remote", state: "matched" });
  });
});

describe("SEARCH-jobs-at-company-place-alias (D-843): jobs at <company> when the name is also a place alias", () => {
  const sofi = company({ id: 21, slug: "sofi", name: "SoFi", domains: ["sofi.com"] });
  const snyk = company({ id: 22, slug: "snyk", name: "Snyk", domains: ["snyk.io"] });
  const vanta = company({ id: 23, slug: "vanta", name: "Vanta", domains: ["vanta.com"] });
  const zeta = company({ id: 24, slug: "zeta", name: "Zeta", domains: ["zeta.tech"] });
  const phoenix = company({ id: 25, slug: "phoenix", name: "Phoenix", domains: ["phoenix.example"] });
  const companies = [acme, stripe, google, sofi, snyk, vanta, zeta, phoenix];
  const catalog = [
    job({ id: 401, title: "Member Services Specialist", companyId: sofi.id, companySlug: "sofi", companyName: "SoFi" }),
    job({ id: 402, title: "Security Engineer", companyId: snyk.id, companySlug: "snyk", companyName: "Snyk" }),
    job({ id: 403, title: "Compliance Lead", companyId: vanta.id, companySlug: "vanta", companyName: "Vanta" }),
    job({ id: 404, title: "Platform Engineer", companyId: zeta.id, companySlug: "zeta", companyName: "Zeta" }),
    job({ id: 405, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 406, title: "Product Designer", companyId: phoenix.id, companySlug: "phoenix", companyName: "Phoenix" }),
    job({ id: 407, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["jobs at sofi", "sofi", 401],
    ["careers at sofi", "sofi", 401],
    ["jobs at snyk", "snyk", 402],
    ["jobs at vanta", "vanta", 403],
    ["jobs at zeta", "zeta", 404],
    ["jobs at google", "google", 405],
  ] as const)("%j answers the listed company and its own jobs first, not the place alias", async (query, slug, ownJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.jobs[0]?.id).toBe(ownJobId);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["jobs for sofi", "sofi", 401],
    ["work at sofi", "sofi", 401],
    ["working at sofi", "sofi", 401],
    ["jobs for google", "google", 405],
    ["work at google", "google", 405],
    ["working at google", "google", 405],
  ] as const)("D-870: %j answers the listed company and its own jobs first, not the place alias", async (query, slug, ownJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.jobs[0]?.id).toBe(ownJobId);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("searches the company's name with its own company id, matching <company> jobs", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, own?: readonly number[]) => catalog.filter(row => own?.includes(row.companyId)));
    const result = await runUniversalSearch("jobs at sofi", searchDeps({ searchJobs: reads }));
    expect(reads).toHaveBeenCalledWith("sofi", SEARCH_JOB_LIMIT * 5, undefined, [sofi.id]);
    expect(result.jobs.map(hit => hit.id)).toEqual([401]);
  });

  it("keeps jobs in phoenix as the Phoenix place, not the Phoenix company", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [job({ id: 406, title: "Product Designer", companyId: phoenix.id, companySlug: "phoenix", companyName: "Phoenix", locations: ["Phoenix"] })] : catalog);
    const result = await runUniversalSearch("jobs in phoenix", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result).toHaveProperty("locationResult", { location: "phoenix", state: "matched" });
  });

  it("keeps jobs at stripe, stripe careers, sofi jobs, remote jobs and engineer in bengaluru unchanged", async () => {
    const jobsAtStripe = await runUniversalSearch("jobs at stripe", searchDeps());
    expect(jobsAtStripe.kind).toBe("company-name");
    expect(jobsAtStripe.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(jobsAtStripe.jobs[0]?.id).toBe(407);
    const stripeCareers = await runUniversalSearch("stripe careers", searchDeps());
    expect(stripeCareers.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    const sofiJobs = await runUniversalSearch("sofi jobs", searchDeps());
    expect(sofiJobs.kind).toBe("company-name");
    expect(sofiJobs.companies.map(hit => hit.slug)).toEqual(["sofi"]);
    const remote = await runUniversalSearch("remote jobs", searchDeps());
    expect(remote.kind).toBe("job-title");
    expect(remote).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    const engineer = await runUniversalSearch("engineer in bengaluru", searchDeps(), undefined, undefined, true);
    expect(engineer.kind).toBe("job-title");
    expect(engineer.locationResult).toMatchObject({ location: "bengaluru", query: "engineer" });
  });
});

describe("SEARCH-role-company-place-alias (D-868): role + company when the name is also a place alias", () => {
  const sofi = company({ id: 21, slug: "sofi", name: "SoFi", domains: ["sofi.com"] });
  const snyk = company({ id: 22, slug: "snyk", name: "Snyk", domains: ["snyk.io"] });
  const vanta = company({ id: 23, slug: "vanta", name: "Vanta", domains: ["vanta.com"] });
  const zeta = company({ id: 24, slug: "zeta", name: "Zeta", domains: ["zeta.tech"] });
  const phoenix = company({ id: 25, slug: "phoenix", name: "Phoenix", domains: ["phoenix.example"] });
  const companies = [acme, stripe, google, sofi, snyk, vanta, zeta, phoenix];
  const catalog = [
    job({ id: 501, title: "Software Engineer", companyId: sofi.id, companySlug: "sofi", companyName: "SoFi" }),
    job({ id: 502, title: "Member Services Specialist", companyId: sofi.id, companySlug: "sofi", companyName: "SoFi" }),
    job({ id: 503, title: "Security Engineer", companyId: snyk.id, companySlug: "snyk", companyName: "Snyk" }),
    job({ id: 504, title: "Security Engineer", companyId: vanta.id, companySlug: "vanta", companyName: "Vanta" }),
    job({ id: 505, title: "Platform Engineer", companyId: zeta.id, companySlug: "zeta", companyName: "Zeta" }),
    job({ id: 506, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 507, title: "Product Designer", companyId: phoenix.id, companySlug: "phoenix", companyName: "Phoenix" }),
    job({ id: 508, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["sofi engineer", "sofi", 501],
    ["engineer sofi", "sofi", 501],
    ["sofi software engineer", "sofi", 501],
    ["software engineer sofi", "sofi", 501],
    ["engineer at sofi", "sofi", 501],
    ["software engineer at sofi", "sofi", 501],
    ["engineer in sofi", "sofi", 501],
    ["engineer at snyk", "snyk", 503],
    ["engineer at vanta", "vanta", 504],
    ["engineer at zeta", "zeta", 505],
    ["engineer at google", "google", 506],
  ] as const)("%j answers %j's matching jobs, not the place alias", async (query, slug, jobId) => {
    const result = await runUniversalSearch(query, searchDeps(), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.id)).toEqual([jobId]);
    expect(result).not.toHaveProperty("locationResult");
    expect(result).not.toHaveProperty("splitLocation");
    expect(result).not.toHaveProperty("splitQuery");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("searches the company reading for engineer in sofi (drops the in connector)", async () => {
    const reads = vi.fn(async (q: string) => catalog.filter(row => q.toLowerCase().includes("sofi") ? row.companySlug === "sofi" : false));
    const result = await runUniversalSearch("engineer in sofi", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("engineer sofi", SEARCH_JOB_LIMIT * 5);
    expect(result.jobs.map(hit => hit.id)).toEqual([501]);
  });

  it("keeps engineer in phoenix as the Phoenix place, not the Phoenix company", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [job({ id: 507, title: "Software Engineer", companyId: phoenix.id, companySlug: "phoenix", companyName: "Phoenix", locations: ["Phoenix"] })] : catalog);
    const result = await runUniversalSearch("engineer in phoenix", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "phoenix", state: "matched", query: "engineer" });
  });

  it("keeps jobs in phoenix, phoenix jobs, jobs at sofi, stripe engineer, engineer at stripe, remote jobs and jobs in bengaluru unchanged", async () => {
    const jobsInPhoenix = await runUniversalSearch("jobs in phoenix", searchDeps(), undefined, undefined, true);
    expect(jobsInPhoenix.splitPlaceOnly).toBe(true);
    expect(jobsInPhoenix).toHaveProperty("locationResult", { location: "phoenix", state: "matched" });
    const phoenixJobs = await runUniversalSearch("phoenix jobs", searchDeps());
    expect(phoenixJobs.kind).toBe("company-name");
    expect(phoenixJobs.companies.map(hit => hit.slug)).toEqual(["phoenix"]);
    const jobsAtSofi = await runUniversalSearch("jobs at sofi", searchDeps());
    expect(jobsAtSofi.kind).toBe("company-name");
    expect(jobsAtSofi.companies.map(hit => hit.slug)).toEqual(["sofi"]);
    const stripeEngineer = await runUniversalSearch("stripe engineer", searchDeps());
    expect(stripeEngineer.jobs.map(hit => hit.id)).toEqual([508]);
    expect(stripeEngineer).not.toHaveProperty("splitLocation");
    const engineerAtStripe = await runUniversalSearch("engineer at stripe", searchDeps());
    expect(engineerAtStripe.jobs.map(hit => hit.id)).toEqual([508]);
    const remote = await runUniversalSearch("remote jobs", searchDeps());
    expect(remote.kind).toBe("job-title");
    expect(remote).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    const bengaluru = await runUniversalSearch("jobs in bengaluru", searchDeps(), undefined, undefined, true);
    expect(bengaluru.splitPlaceOnly).toBe(true);
    expect(bengaluru).toHaveProperty("locationResult", { location: "bengaluru", state: "matched" });
  });
});

describe("SEARCH-in-company-query (D-896): 'jobs/engineer in <listed company>' uses the company reader", () => {
  const microsoft = company({ id: 31, slug: "microsoft", name: "Microsoft", domains: ["microsoft.com"] });
  const amazon = company({ id: 32, slug: "amazon", name: "Amazon", domains: ["amazon.com"] });
  const openai = company({ id: 33, slug: "openai", name: "OpenAI", domains: ["openai.com"] });
  const sofi = company({ id: 34, slug: "sofi", name: "SoFi", domains: ["sofi.com"] });
  const phoenix = company({ id: 35, slug: "phoenix", name: "Phoenix", domains: ["phoenix.example"] });
  const companies = [acme, stripe, google, microsoft, amazon, openai, sofi, phoenix];
  const catalog = [
    job({ id: 601, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 602, title: "Software Engineer", companyId: microsoft.id, companySlug: "microsoft", companyName: "Microsoft" }),
    job({ id: 603, title: "Operations Manager", companyId: amazon.id, companySlug: "amazon", companyName: "Amazon" }),
    job({ id: 604, title: "Research Engineer", companyId: openai.id, companySlug: "openai", companyName: "OpenAI" }),
    job({ id: 605, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 606, title: "Software Engineer", companyId: sofi.id, companySlug: "sofi", companyName: "SoFi" }),
    job({ id: 607, title: "Product Designer", companyId: phoenix.id, companySlug: "phoenix", companyName: "Phoenix" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["jobs in stripe", "stripe", 601],
    ["jobs in microsoft", "microsoft", 602],
    ["jobs in amazon", "amazon", 603],
    ["jobs in openai", "openai", 604],
    ["jobs in google", "google", 605],
    ["jobs in sofi", "sofi", 606],
  ] as const)("%j answers the listed company and its own jobs first", async (query, slug, ownJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.jobs[0]?.id).toBe(ownJobId);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("engineer in stripe searches the same company reading as engineer at stripe", async () => {
    const inStripe = await runUniversalSearch("engineer in stripe", searchDeps());
    const atStripe = await runUniversalSearch("engineer at stripe", searchDeps());
    expect(inStripe.kind).toBe("job-title");
    expect(inStripe.companies).toEqual([]);
    expect(inStripe.jobs.map(hit => hit.id)).toEqual([601]);
    expect(inStripe.jobs.map(hit => hit.id)).toEqual(atStripe.jobs.map(hit => hit.id));
    expect(inStripe).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(inStripe)).toEqual(inStripe);
  });

  it("keeps jobs in phoenix, bengaluru and london and engineer in phoenix as places", async () => {
    const phoenix = await runUniversalSearch("jobs in phoenix", searchDeps(), undefined, undefined, true);
    expect(phoenix.splitPlaceOnly).toBe(true);
    expect(phoenix).toHaveProperty("locationResult", { location: "phoenix", state: "matched" });
    for (const place of ["bengaluru", "london"]) {
      const result = await runUniversalSearch(`jobs in ${place}`, searchDeps(), undefined, undefined, true);
      expect(result.splitPlaceOnly, place).toBe(true);
      expect(result).toHaveProperty("locationResult", { location: place, state: "matched" });
    }
    const engineer = await runUniversalSearch("engineer in phoenix", searchDeps(), undefined, undefined, true);
    expect(engineer.kind).toBe("job-title");
    expect(engineer.companies).toEqual([]);
    expect(engineer.locationResult).toMatchObject({ location: "phoenix", query: "engineer" });
  });

  it("keeps D-868's engineer in sofi as the company", async () => {
    const result = await runUniversalSearch("engineer in sofi", searchDeps(), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.id)).toEqual([606]);
    expect(result).not.toHaveProperty("locationResult");
  });

  it("keeps the jobs at and engineer at forms unchanged", async () => {
    const jobsAtStripe = await runUniversalSearch("jobs at stripe", searchDeps());
    expect(jobsAtStripe.kind).toBe("company-name");
    expect(jobsAtStripe.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(jobsAtStripe.jobs[0]?.id).toBe(601);
    const engineerAtStripe = await runUniversalSearch("engineer at stripe", searchDeps());
    expect(engineerAtStripe.kind).toBe("job-title");
    expect(engineerAtStripe.jobs[0]?.id).toBe(601);
  });
});

describe("SEARCH-role-at-company (D-790): engineer at stripe searches engineer + stripe", () => {
  const companies = [acme, stripe, google, neutrinos];
  const catalog = [
    job({ id: 501, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 502, title: "Data Analyst", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 503, title: "Product Designer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 504, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 505, title: "Operations Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["engineer at stripe", 501],
    ["designer at stripe", 503],
  ] as const)("%j finds the company's matching role jobs", async (query, firstJobId) => {
    const result = await runUniversalSearch(query, searchDeps());
    expect(result.kind).toBe("job-title");
    expect(result.jobs[0]?.id).toBe(firstJobId);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("matches the same jobs as the query without at and never matches at inside another word", async () => {
    const withAt = await runUniversalSearch("engineer at stripe", searchDeps());
    const plain = await runUniversalSearch("engineer stripe", searchDeps());
    expect(withAt.jobs.map(hit => hit.id)).toEqual(plain.jobs.map(hit => hit.id));
    expect(withAt.jobs.map(hit => hit.id)).toContain(501);
    expect(withAt.jobs.map(hit => hit.id)).not.toContain(502);
  });

  it("keeps jobs at stripe as the company search (D-765) and a query without at unchanged", async () => {
    const jobsAt = await runUniversalSearch("jobs at stripe", searchDeps());
    expect(jobsAt.kind).toBe("company-name");
    expect(jobsAt.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    const plain = await runUniversalSearch("engineer stripe", searchDeps());
    expect(plain.kind).toBe("job-title");
    expect(plain.jobs[0]?.id).toBe(501);
  });

  it("ranks a title that literally contains the phrase first", async () => {
    const literal = job({ id: 506, title: "Engineer at Stripe", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const result = await runUniversalSearch("engineer at stripe", searchDeps({ searchJobs: async () => [literal, ...catalog] }));
    expect(result.jobs[0]?.id).toBe(506);
  });
});

describe("SEARCH-for-connector-query (D-964): for is not a place and does not break a role-company query", () => {
  const companies = [acme, stripe, google, neutrinos];
  const catalog = [
    job({ id: 501, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 502, title: "Data Analyst", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 503, title: "Product Designer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
    job({ id: 504, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google" }),
    job({ id: 505, title: "Operations Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 507, title: "Software Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["remote jobs for software engineer", "software engineer", 504],
    ["remote work for data analyst", "data analyst", 502],
  ] as const)("%j searches %j with the place Remote", async (query, words, firstJobId) => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads.mock.calls.map(call => call[0])).toEqual([words, words]);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, "remote");
    expect(result.jobs.some(hit => hit.id === firstJobId)).toBe(true);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each(["for software engineer", "for engineer"] as const)("%j has no Fortaleza split and searches the typed title", async query => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result).not.toHaveProperty("locationResult");
    expect(reads.mock.calls.every(call => call[0] === query && call[2] === undefined)).toBe(true);
    expect(result.kind).toBe("job-title");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["engineer for stripe", "engineer stripe", 501],
    ["designer for stripe", "designer stripe", 503],
    ["software engineer for stripe", "software engineer stripe", 507],
  ] as const)("%j finds the same role jobs as %j", async (withFor, withoutFor, firstJobId) => {
    const connector = await runUniversalSearch(withFor, searchDeps());
    const plain = await runUniversalSearch(withoutFor, searchDeps());
    expect(connector.kind).toBe("job-title");
    expect(connector.jobs.map(hit => hit.id)).toContain(firstJobId);
    expect(connector.jobs[0]?.id).toBe(plain.jobs[0]?.id);
    expect(connector.jobs.map(hit => hit.id)).toEqual(plain.jobs.map(hit => hit.id));
    expect(searchResponseSchema.parse(connector)).toEqual(connector);
  });

  it("ranks a title that literally contains for first", async () => {
    const literal = job({ id: 506, title: "Engineer for Stripe", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const result = await runUniversalSearch("engineer for stripe", searchDeps({ searchJobs: async () => [literal, ...catalog] }));
    expect(result.jobs[0]?.id).toBe(506);
  });

  it("keeps the jobs-for control unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const jobsFor = await runUniversalSearch("jobs for software engineer", searchDeps({ searchJobs: reads }));
    expect(jobsFor.kind).toBe("job-title");
    expect(reads.mock.calls.every(call => call[0] === "software engineer" && call[2] === undefined)).toBe(true);
    expect(jobsFor.jobs.some(hit => hit.id === 504)).toBe(true);
  });
});

describe("SEARCH-remote-prefix-query (D-772): a leading remote is the place Remote", () => {
  const remoteJob = job({ id: 401, title: "Data Analyst", locations: ["Remote"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const localJob = job({ id: 402, title: "Data Analyst", locations: ["Bengaluru"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteEngineer = job({ id: 403, title: "Software Engineer", locations: ["Remote"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const localEngineer = job({ id: 404, title: "Software Engineer", locations: ["Bengaluru"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteJob, localJob, remoteEngineer, localEngineer];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["remote data analyst", "data analyst", "remote", 401],
    ["remote software engineer", "software engineer", "remote", 403],
    ["remote jobs data analyst", "data analyst", "remote", 401],
    ["remote roles data analyst", "data analyst", "remote", 401],
    ["Remote data analyst", "data analyst", "Remote", 401],
  ] as const)("%j searches %j with the place %j", async (query, words, place, firstId) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place);
    expect(result.jobs[0]?.id).toBe(firstId);
    expect(result).toHaveProperty("locationResult", { location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets a typed remote win over the connection's country default (D-514)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch("remote data analyst", searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(reads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5, "remote");
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "data analyst" });
  });

  it("lets the typed remote work phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch("remote data analyst", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5, "remote");
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "data analyst" });
    expect(result.jobs[0]?.id).toBe(401);
  });

  it("keeps a company named Remote whole for remote alone", async () => {
    const remoteCo = company({ id: 8, slug: "remote", name: "Remote", domains: ["remote.com"] });
    const local = deps({ loadDirectory: async () => ({ companies: [remoteCo, acme], presentIds: new Set<number>() }), searchJobs: async () => [] });
    expect((await runUniversalSearch("remote", local)).companies.map(hit => hit.slug)).toEqual(["remote"]);
  });

  it("leaves a query with no leading remote unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("data analyst", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5);
    expect(result).not.toHaveProperty("locationResult");
  });
});

describe("SEARCH-remote-jobs-query (D-777): bare remote-job phrases answer the Remote work mode list", () => {
  const remoteFirst = job({ id: 501, title: "Backend Engineer", locations: ["Remote"], workMode: "remote", publishedAt: "2026-12-02T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const office = job({ id: 502, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite", publishedAt: "2026-12-03T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteSecond = job({ id: 503, title: "Product Designer", locations: ["Remote"], workMode: "remote", publishedAt: "2026-12-01T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteFirst, office, remoteSecond];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog,
    ...over,
  });

  it.each(["remote jobs", "remote roles", "remote work", "Remote roles"])("%j answers only the remote jobs newest first with the Remote location result", async query => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([501, 503]);
    const place = query.startsWith("Remote") ? "Remote" : "remote";
    expect(result).toHaveProperty("locationResult", { location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("reads one remote page and counts the matching remote jobs when offset is sent", async () => {
    const firstPage = Array.from({ length: SEARCH_JOB_LIMIT }, (_, index) => job({ id: 600 + index, title: "Remote Role", locations: ["Remote"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" }));
    const searchJobsPage = vi.fn(async () => ({ jobs: firstPage, total: 4708 }));
    const result = await runUniversalSearch("remote jobs", searchDeps({ searchJobsPage }), undefined, undefined, false, false, false, 0);
    expect(searchJobsPage).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT, 0, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual(firstPage.map(row => row.id));
    expect(result.total).toBe(4708);
    expect(result.nextOffset).toBe(SEARCH_JOB_LIMIT);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the remote jobs phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const result = await runUniversalSearch("remote jobs", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([501, 503]);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
  });

  it("keeps plain title queries and remote alone unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const plain = await runUniversalSearch("data analyst", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5);
    expect(plain).not.toHaveProperty("locationResult");
    const remoteCo = company({ id: 8, slug: "remote", name: "Remote", domains: ["remote.com"] });
    const local = deps({ loadDirectory: async () => ({ companies: [remoteCo, acme], presentIds: new Set<number>() }), searchJobs: async () => [] });
    expect((await runUniversalSearch("remote", local)).companies.map(hit => hit.slug)).toEqual(["remote"]);
  });
});

describe("SEARCH-work-from-home-query (D-796): work-from-home phrases answer the Remote work mode list", () => {
  const remoteFirst = job({ id: 601, title: "Backend Engineer", locations: ["Remote"], workMode: "remote", publishedAt: "2026-12-02T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const office = job({ id: 602, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite", publishedAt: "2026-12-03T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteSecond = job({ id: 603, title: "Product Designer", locations: ["Remote"], workMode: "remote", publishedAt: "2026-12-01T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteFirst, office, remoteSecond];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog,
    ...over,
  });

  it.each(["work from home", "wfh", "work from anywhere", "work from home jobs", "wfh jobs", "remote work from home"])("%j answers only the remote jobs with the Remote location result", async query => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([601, 603]);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["work from home engineer", "engineer"],
    ["wfh engineer", "engineer"],
    ["work from home designer", "designer"],
  ] as const)("%j searches %j with the Remote place", async (query, words) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, "remote");
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the work-from-home phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const result = await runUniversalSearch("work from home", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([601, 603]);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched" });
  });

  it("keeps plain title queries and remote alone unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const plain = await runUniversalSearch("data analyst", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5);
    expect(plain).not.toHaveProperty("locationResult");
  });
});


describe("SEARCH-work-mode-phrases (D-811): hybrid and onsite phrases answer the Hybrid and On-site work mode lists", () => {
  const hybridFirst = job({ id: 701, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "hybrid", publishedAt: "2026-12-02T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remote = job({ id: 702, title: "Backend Engineer", locations: ["Remote"], workMode: "remote", publishedAt: "2026-12-03T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const hybridSecond = job({ id: 703, title: "Product Designer", locations: ["London"], workMode: "hybrid", publishedAt: "2026-12-01T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsite = job({ id: 704, title: "Data Analyst", locations: ["Bengaluru"], workMode: "onsite", publishedAt: "2026-12-02T00:00:00.000Z", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [hybridFirst, remote, hybridSecond, onsite];
  type Mode = "remote" | "hybrid" | "onsite" | "place";
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" || workMode === "onsite" ? catalog.filter(row => row.workMode === workMode) : catalog,
    ...over,
  });

  it.each([
    ["hybrid jobs", "hybrid", [701, 703]],
    ["hybrid roles", "hybrid", [701, 703]],
    ["hybrid work", "hybrid", [701, 703]],
    ["onsite jobs", "onsite", [704]],
    ["on-site jobs", "onsite", [704]],
    ["on site jobs", "onsite", [704]],
    ["work from office", "onsite", [704]],
    ["work from office jobs", "onsite", [704]],
    ["in office jobs", "onsite", [704]],
    ["in-office jobs", "onsite", [704]],
  ] as const)("%j answers only the %s jobs newest first with splitWorkMode and no locationResult", async (query, mode, ids) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" || workMode === "onsite" ? catalog.filter(row => row.workMode === workMode) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], mode);
    expect(result.jobs.map(hit => hit.id)).toEqual(ids);
    expect(result.splitWorkMode).toBe(mode);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["hybrid engineer", "engineer", "hybrid"],
    ["hybrid data analyst", "data analyst", "hybrid"],
    ["onsite engineer", "engineer", "onsite"],
    ["on-site engineer", "engineer", "onsite"],
    ["work from office engineer", "engineer", "onsite"],
  ] as const)("%j searches %j in the %s work mode with splitQuery and splitWorkMode", async (query, words, mode) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" || workMode === "onsite" ? catalog.filter(row => row.workMode === workMode) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, undefined, [], mode);
    expect(result.splitQuery).toBe(words);
    expect(result.splitWorkMode).toBe(mode);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the work-mode phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" || workMode === "onsite" ? catalog.filter(row => row.workMode === workMode) : catalog);
    const result = await runUniversalSearch("hybrid engineer", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, undefined, [], "hybrid");
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitWorkMode).toBe("hybrid");
    expect(result).not.toHaveProperty("locationResult");
  });

  it("lets the phrase win over the connection default (locDefault=1)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" ? catalog.filter(row => row.workMode === "hybrid") : catalog);
    const result = await runUniversalSearch("hybrid jobs", searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "hybrid");
    expect(result.splitWorkMode).toBe("hybrid");
  });

  it("keeps single-word hybrid/onsite and remote phrases unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const single = await runUniversalSearch("hybrid", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("hybrid", SEARCH_JOB_LIMIT * 5);
    expect(single.splitWorkMode).toBeUndefined();
    const remoteResult = await runUniversalSearch("remote jobs", searchDeps({ searchJobs: async (_q, _l, _loc, _own, workMode) => workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog }), undefined, undefined, true);
    expect(remoteResult).toHaveProperty("locationResult", { location: "remote", state: "matched" });
  });

  it.each([
    ["bengaluru hybrid jobs", "hybrid", [701, 703]],
    ["bengaluru hybrid roles", "hybrid", [701, 703]],
    ["bengaluru hybrid openings", "hybrid", [701, 703]],
    ["bengaluru onsite jobs", "onsite", [704]],
  ] as const)("%j answers the %s work mode in Bengaluru with a matched locationResult", async (query, mode, ids) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" || workMode === "onsite" ? catalog.filter(row => row.workMode === workMode) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "bengaluru", [], mode);
    expect(result.jobs.map(hit => hit.id)).toEqual(ids);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe("bengaluru");
    expect(result).not.toHaveProperty("splitQuery");
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps a trailing place in the phrase's role words as the Location filter (hybrid engineer in bengaluru)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" && location === "bengaluru" && q === "engineer" ? catalog.filter(row => row.workMode === "hybrid" && row.locations.includes("Bengaluru")) : catalog);
    const result = await runUniversalSearch("hybrid engineer in bengaluru", searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "hybrid");
    expect(result.jobs.map(hit => hit.id)).toEqual([701]);
    expect(result.splitWorkMode).toBe("hybrid");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.splitQuery).toBe("engineer");
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched", query: "engineer" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["bengaluru hybrid engineer", "engineer", "hybrid", [701]],
    ["bengaluru onsite engineer", "engineer", "onsite", [704]],
  ] as const)("%j reads the leading place and searches %j in the %s work mode", async (query, role, mode, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === mode && location === "bengaluru" && q === role
        ? catalog.filter(row => row.workMode === mode && row.locations.includes("Bengaluru"))
        : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(role, SEARCH_JOB_LIMIT * 5, "bengaluru", [], mode);
    expect(result.jobs.map(hit => hit.id)).toEqual(ids);
    expect(result.splitQuery).toBe(role);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe("bengaluru");
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched", query: role });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps a non-place word and a bare phrase, and lets a typed place win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode) =>
      workMode === "hybrid" ? catalog.filter(row => row.workMode === "hybrid") : catalog);
    const gaming = await runUniversalSearch("gaming hybrid jobs", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("gaming", SEARCH_JOB_LIMIT * 5, undefined, [], "hybrid");
    expect(gaming).not.toHaveProperty("locationResult");
    expect(gaming.splitQuery).toBe("gaming");
    // "hybrid jobs in bengaluru" keeps today's D-798 reading.
    const trailing = await runUniversalSearch("hybrid jobs in bengaluru", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(trailing.splitWorkMode).toBe("hybrid");
    expect(trailing).toHaveProperty("locationResult", { location: "bengaluru", state: "matched" });
    const chosen = await runUniversalSearch("bengaluru hybrid jobs", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "hybrid");
    expect(chosen.splitWorkMode).toBe("hybrid");
    expect(chosen.splitLocation).toBe("bengaluru");
    expect(chosen).not.toHaveProperty("splitQuery");
    expect(chosen).toHaveProperty("locationResult", { location: "bengaluru", state: "matched" });
  });
});

describe("SEARCH-company-title-query (D-786): a company word and a role word find that company's jobs", () => {
  const openai = company({ id: 31, slug: "openai", name: "OpenAI", domains: ["openai.com"] });
  const coinbase = company({ id: 32, slug: "coinbase", name: "Coinbase", domains: ["coinbase.com"] });
  const microsoft = company({ id: 33, slug: "microsoft", name: "Microsoft", domains: ["microsoft.com"] });
  const openaire = company({ id: 34, slug: "openaire", name: "OpenAIRE", domains: ["openaire.eu"] });
  const directory = [acme, stripe, google, neutrinos, openai, coinbase, microsoft, openaire];
  const at = (owner: AdminCompany, over: Partial<CatalogJobRow> & Pick<CatalogJobRow, "id" | "title">): CatalogJobRow =>
    job({ companyId: owner.id, companySlug: owner.slug, companyName: owner.name, ...over });
  const catalog: CatalogJobRow[] = [
    at(openai, { id: 1, title: "Sustaining Test Engineer" }),
    at(openai, { id: 2, title: "AI Support Engineer, Ads" }),
    at(openai, { id: 3, title: "Executive Recruiter, AMER" }),
    at(coinbase, { id: 4, title: "Staff Software Engineer, Native Mobile" }),
    at(coinbase, { id: 5, title: "Complaints Analyst III" }),
    at(stripe, { id: 6, title: "Frontend Engineer, Payments & Risk" }),
    at(microsoft, { id: 7, title: "Software Engineer II" }),
    at(google, { id: 8, title: "Software Engineer III" }),
    at(acme, { id: 9, title: "Software Engineer" }),
    at(openaire, { id: 10, title: "Data Engineer" }),
  ];
  const render = (statement: Parameters<MySqlDialect["sqlToQuery"]>[0]) => new MySqlDialect().sqlToQuery(statement);
  const asJavaScript = (pattern: string) => new RegExp(pattern.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");
  const matchesAll = (patterns: readonly string[], value: string) => patterns.length > 0 && patterns.every(pattern => asJavaScript(pattern).test(value));
  const idsFor = (patterns: readonly string[]) => directory.filter(owner => matchesAll(patterns, owner.name)).map(owner => owner.id);
  const columns = { title: sql`j.title`, companyId: sql`j.companyId` };
  const mixedIds = (query: string) => catalog.filter(row => mixedCompanyTermGroups(query).some(group =>
    matchesAll(group.companyPatterns, row.companyName)
    && group.titleGroups.every(patterns => patterns.some(pattern => asJavaScript(pattern).test(row.title))))).map(row => row.id);

  it("matches openai, coinbase, stripe, microsoft and google engineer to that company's engineer jobs", () => {
    expect(mixedIds("openai engineer")).toEqual([1, 2]);
    expect(mixedIds("coinbase engineer")).toEqual([4]);
    expect(mixedIds("stripe engineer")).toEqual([6]);
    expect(mixedIds("microsoft engineer")).toEqual([7]);
    expect(mixedIds("google engineer")).toEqual([8]);
    expect(mixedIds("stripe frontend engineer")).toEqual([6]);
    // Whole words only: OpenAIRE is not OpenAI, and another company's engineer role is not admitted.
    expect(mixedIds("openai engineer")).not.toContain(10);
    expect(mixedIds("openai engineer")).not.toContain(3);
    expect(mixedIds("openai engineer")).not.toContain(9);
  });

  it("builds the full-text match from the directory's company ids and the LIKE branch's own patterns", async () => {
    const statement = await mixedCompanyTermMatchSql("openai engineer", columns, idsFor);
    if (!statement) throw new Error("expected a mixed predicate");
    const rendered = render(statement);
    expect(rendered.sql).toContain("REGEXP_LIKE");
    expect(rendered.sql).not.toContain("openai");
    expect(rendered.params).toContain(openai.id);
    const params = rendered.params.filter((value): value is string => typeof value === "string");
    expect(params.some(pattern => asJavaScript(pattern).test("Software Engineer"))).toBe(true);
    expect(params.some(pattern => asJavaScript(pattern).test("Executive Recruiter, AMER"))).toBe(false);
    const openaiGroup = mixedCompanyTermGroups("openai engineer").find(group => matchesAll(group.companyPatterns, "OpenAI"));
    expect(openaiGroup).toBeDefined();
    expect(openaiGroup!.companyPatterns.some(pattern => asJavaScript(pattern).test("OpenAIRE"))).toBe(false);
    const like = render(titleTermsSql("openai engineer", sql`j.title`, sql`j.companyName`)!);
    for (const pattern of params) expect(like.params).toContain(pattern);
  });

  it("keeps company-only, role-only and no-company queries out of the mixed reading", async () => {
    expect(mixedCompanyTermGroups("openai")).toEqual([]);
    expect(mixedCompanyTermGroups("engineer")).toEqual([]);
    expect(mixedCompanyTermGroups("stirpe")).toEqual([]);
    expect(await mixedCompanyTermMatchSql("software engineer", columns, idsFor)).toBeUndefined();
    expect(await mixedCompanyTermMatchSql("engineer jobs", columns, idsFor)).toBeUndefined();
    expect(await mixedCompanyTermMatchSql("remote data analyst", columns, idsFor)).toBeUndefined();
    expect(await mixedCompanyTermMatchSql("engineer in bengaluru", columns, idsFor)).toBeUndefined();
    expect(await mixedCompanyTermMatchSql("openai engineer", columns, () => [])).toBeUndefined();
  });

  it("keeps the company's own jobs first and the ranking by title and company name unchanged", () => {
    const ownJob = at(openai, { id: 101, title: "Software Engineer", publishedAt: "2026-10-01T00:00:00.000Z" });
    const mention = at(stripe, { id: 102, title: "OpenAI Engineer Partnerships", publishedAt: "2026-12-01T00:00:00.000Z" });
    expect(searchCatalogJobs([mention, ownJob], "openai engineer", SEARCH_JOB_LIMIT, new Set([openai.id])).map(row => row.id)).toEqual([101, 102]);
    expect(rankJobTitle("Software Engineer", [], "openai engineer", "OpenAI")).toBeDefined();
    expect(rankJobTitle("Software Engineer", [], "openai engineer", "Acme")).toBeUndefined();
    expect(rankJobTitle("Senior C++ Developer", [], "C++ developer")).toBeDefined();
  });

  it("adds the mixed company-and-title match to the full-text page read", async () => {
    const whereStatements: unknown[] = [];
    const fakeDb = {
      select(fields: Record<string, unknown>) {
        const isCompanyLookup = Object.keys(fields).length === 1 && "id" in fields;
        const isCount = "total" in fields;
        const chain = {
          from: () => chain,
          innerJoin: () => chain,
          orderBy: () => chain,
          where(condition: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
            if (isCompanyLookup) {
              const patterns = render(condition).params.filter((value): value is string => typeof value === "string" && value.startsWith("(?<!"));
              const rows = directory.some(owner => patterns.length > 0 && patterns.every(pattern => asJavaScript(pattern).test(owner.name)))
                ? [{ id: openai.id }] : [];
              return { limit: async () => rows };
            }
            whereStatements.push(condition);
            return chain;
          },
          limit: () => chain,
          offset: async () => [catalog[0], catalog[1]],
          then(resolve: (value: unknown) => void) {
            resolve(isCount ? [{ total: 2, updatedAt: null }] : []);
          },
        };
        return chain;
      },
    };
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(fakeDb as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      const page = await searchCatalogJobPage("openai engineer", 20, 0);
      expect(page.total).toBe(2);
      const where = render(whereStatements[0] as Parameters<MySqlDialect["sqlToQuery"]>[0]);
      expect(where.sql).toContain("REGEXP_LIKE");
      expect(where.params).toContain(openai.id);
    } finally {
      getDb.mockRestore();
    }
  });

  it("answers openai engineer through the one search box with that company's engineer jobs", async () => {
    const reads = vi.fn(async (query: string, _limit: number, _location?: string, own: readonly number[] = []) =>
      catalog.filter(row => own.includes(row.companyId) || rankJobTitle(row.title, row.locations, query, row.companyName) !== undefined));
    const world = deps({
      loadDirectory: async () => ({ companies: directory, presentIds: new Set<number>() }),
      searchJobs: reads,
    });
    const result = await runUniversalSearch("openai engineer", world, undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.id).sort()).toEqual([1, 2]);
    expect(result.total).toBe(2);
    expect(searchResponseSchema.parse(result)).toEqual(result);
    const companyOnly = await runUniversalSearch("openai", world);
    expect(companyOnly.kind).toBe("company-name");
    expect(companyOnly.companies.map(hit => hit.slug)).toContain("openai");
  });

  it("builds every mixed pattern from the search's own letters and digits, never typed SQL", async () => {
    for (const query of ["50%_\\' OR 1=1 --", "x'); DROP TABLE jobs;--", "openai || engineer"]) {
      for (const group of mixedCompanyTermGroups(query)) {
        for (const pattern of [...group.companyPatterns, ...group.titleGroups.flat()]) {
          expect(() => new RegExp(pattern.replaceAll("[:alnum:]", "a-z0-9"))).not.toThrow();
          expect(pattern
            .replace(/\(\?<!\[\[:alnum:\]\]\)|\(\?!\[\[:alnum:\]\]\)|\[\^\[:alnum:\]\][*+]|\[[a-zà-ÿ]+\]/g, "")
            .replace(/\(\?:[a-z0-9\[\].+#|*]+\)/g, ""))
            .toMatch(/^[a-z0-9]*$/);
        }
      }
      const statement = await mixedCompanyTermMatchSql(query, columns, idsFor);
      if (!statement) continue;
      const rendered = render(statement);
      expect(rendered.sql).not.toContain(query);
      expect(rendered.sql).not.toContain("DROP TABLE");
    }
  });
});

describe("SEARCH-role-jobs-query (D-783): a role plus jobs or roles finds the role's jobs", () => {
  const engineerJob = job({ id: 501, title: "Software Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const engineerLead = job({ id: 504, title: "Senior Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const nurseJob = job({ id: 502, title: "Nurse", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const analystJob = job({ id: 503, title: "Data Analyst", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [engineerJob, engineerLead, nurseJob, analystJob];
  const matchingJobs = (query: string) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word)));
  };
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async (query: string) => matchingJobs(query),
    ...over,
  });

  it.each([
    ["engineer jobs", "engineer"],
    ["software engineer jobs", "software engineer"],
    ["jobs for software engineer", "software engineer"],
    ["data analyst jobs", "data analyst"],
    ["nurse jobs", "nurse"],
    ["engineer roles", "engineer"],
    ["engineer job", "engineer"],
    ["engineer positions", "engineer"],
    ["engineer vacancies", "engineer"],
  ] as const)("%j searches %j and carries splitQuery", async (query, words) => {
    const reads = vi.fn(async (q: string) => matchingJobs(q));
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(reads.mock.calls[0]?.[0]).toBe(words);
    expect(result.splitQuery).toBe(words);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("engineer jobs answers the engineer jobs with the role total and rows", async () => {
    const result = await runUniversalSearch("engineer jobs", searchDeps(), undefined, undefined, false, false, false, 0);
    expect(result.splitQuery).toBe("engineer");
    expect(result.total).toBe(2);
    expect(result.jobs.map(hit => hit.id).sort()).toEqual([501, 504]);
  });

  it("engineer jobs in india strips the job word and lets the inline place split handle India", async () => {
    const reads = vi.fn(async (q: string, _limit: number, place?: string) => matchingJobs(q));
    const result = await runUniversalSearch("engineer jobs in india", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitQuery).toBe("engineer");
    expect(result.locationResult).toMatchObject({ location: "india", query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "india");
    expect(result.query).toBe("engineer jobs in india");
  });

  it("keeps company-word queries, Remote roles and inline places unchanged", async () => {
    for (const [query, slug] of [["stripe careers", "stripe"], ["google jobs", "google"], ["jobs at stripe", "stripe"]] as const) {
      const result = await runUniversalSearch(query, searchDeps());
      expect(result.companies.map(hit => hit.slug), query).toEqual([slug]);
      expect(result.splitQuery, query).toBeUndefined();
    }
    const roles = await runUniversalSearch("Remote roles", searchDeps());
    expect(roles.kind).toBe("job-title");
    expect(roles.splitQuery).toBeUndefined();
    const placeReads = vi.fn(async (q: string, _limit: number, place?: string) => matchingJobs(q));
    const place = await runUniversalSearch("Engineer in Bengaluru", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(place.splitQuery).toBeUndefined();
    expect(place.locationResult).toMatchObject({ location: "Bengaluru", query: "Engineer" });
    expect(placeReads).toHaveBeenCalledWith("Engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");
  });

  it.each([
    ["engineer in uk", "uk"],
    ["engineer in uae", "uae"],
    ["engineer in korea", "korea"],
    ["engineer in great britain", "great britain"],
    ["engineer in czech republic", "czech republic"],
    ["engineer in united states of america", "united states of america"],
    ["engineer in united kingdom", "united kingdom"],
  ] as const)("D-804: %j splits the everyday country name as the inline place", async (query, place) => {
    const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitQuery).toBeUndefined();
    expect(result.locationResult).toMatchObject({ location: place, query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
  });

  it("D-804: leaves a country prefix with no full alias unsplit", async () => {
    const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
    const result = await runUniversalSearch("engineer in czech", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.locationResult).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("engineer in czech", SEARCH_JOB_LIMIT * 5);
  });

  it.each([
    ["engineer in San Francisco, CA", "San Francisco, CA"],
    ["engineer in London, UK", "London, UK"],
    ["engineer in New York, NY", "New York, NY"],
    ["engineer in Austin, TX", "Austin, TX"],
    ["engineer in Toronto, ON", "Toronto, ON"],
    ["engineer in Sydney, NSW", "Sydney, NSW"],
  ] as const)("D-850: %j splits the comma-qualified place as the inline place", async (query, place) => {
    const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitQuery).toBeUndefined();
    expect(result.locationResult).toMatchObject({ location: place, query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
  });

  it("D-850: keeps a comma-qualified tail that resolves to no place unsplit", async () => {
    const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
    const result = await runUniversalSearch("engineer in San Francisco, ZZ", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.locationResult).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("engineer in San Francisco, ZZ", SEARCH_JOB_LIMIT * 5);
  });

  describe("SEARCH-in-the-place-query (D-837): 'in the' is the connector before a trailing place", () => {
    const ukJob = job({ id: 821, title: "Backend Engineer", locations: ["London, UK"], workMode: "onsite", locationMatch: true });
    const usJob = job({ id: 822, title: "Backend Engineer", locations: ["New York"], workMode: "onsite", locationMatch: true });
    const byPlace: Record<string, typeof ukJob> = { uk: ukJob, "united states": usJob };
    const readsFor = () => vi.fn(async (q: string, _limit: number, place?: string) =>
      q === "engineer" && place && byPlace[place] ? [byPlace[place]] : []);

    it.each([
      ["engineer in the uk", "uk", 821],
      ["engineer in the united states", "united states", 822],
    ] as const)("%j has the explicit %j location and the same jobs", async (query, place, id) => {
      const reads = readsFor();
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      const explicitReads = readsFor();
      const explicit = await runUniversalSearch("engineer", searchDeps({ searchJobs: explicitReads }), undefined, place, true);
      expect(result.kind).toBe("job-title");
      expect(result.splitQuery).toBeUndefined();
      expect(result.locationResult).toMatchObject({ location: place, state: "matched" });
      expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result.jobs).toEqual(explicit.jobs);
      expect(result.total).toBe(explicit.total);
      expect(explicit.locationResult).toMatchObject({ location: place, state: "matched" });
      expect(explicitReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
    });  });

  describe("SEARCH-region-phrase-query (D-958): a trailing region phrase is the inline place", () => {
    const northAmericaJob = job({ id: 831, title: "Backend Engineer", locations: ["North America"], workMode: "remote", locationMatch: true });
    const middleEastJob = job({ id: 832, title: "Backend Engineer", locations: ["Middle East"], workMode: "onsite", locationMatch: true });
    const byPlace: Record<string, typeof northAmericaJob> = { "north america": northAmericaJob, "middle east": middleEastJob };
    const readsFor = () => vi.fn(async (q: string, _limit: number, place?: string) =>
      q === "engineer" && place && byPlace[place] ? [byPlace[place]] : []);

    it.each([
      ["engineer in north america", "north america", 831],
      ["engineer in middle east", "middle east", 832],
    ] as const)("%j has the explicit %j location and the same jobs", async (query, place, id) => {
      const reads = readsFor();
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      const explicitReads = readsFor();
      const explicit = await runUniversalSearch("engineer", searchDeps({ searchJobs: explicitReads }), undefined, place, true);
      expect(result.kind).toBe("job-title");
      expect(result.splitQuery).toBeUndefined();
      expect(result.locationResult).toEqual({ location: place, state: "matched", query: "engineer" });
      expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result.jobs).toEqual(explicit.jobs);
      expect(result.total).toBe(explicit.total);
      expect(explicit.locationResult).toMatchObject({ location: place, state: "matched" });
      expect(explicitReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
    });
  });

  describe("SEARCH-common-word-place-split (D-829): common job-search words are never a trailing place", () => {
    const socialJob = job({ id: 701, title: "Social Media Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const dataJob = job({ id: 702, title: "Data Center Technician", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const devOpsJob = job({ id: 703, title: "DevOps Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const catalog = [socialJob, dataJob, devOpsJob];
    const matchingJobs = (query: string) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word)));
    };
    const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
      searchJobs: async (query: string) => matchingJobs(query),
      ...over,
    });

    it.each([
      ["social media", 701],
      ["data center", 702],
      ["dev ops", 703],
    ] as const)("%j answers kind job-title with the catalog's job and no place split", async (query, id) => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result).not.toHaveProperty("locationResult");
      expect(result.splitQuery).toBeUndefined();
      expect(reads).toHaveBeenCalledWith(query, SEARCH_JOB_LIMIT * 5);
    });

    it("q=social media&loc=India keeps the explicit location", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("social media", searchDeps({ searchJobs: reads }), undefined, "India", true);
      expect(reads).toHaveBeenCalledWith("social media", SEARCH_JOB_LIMIT * 5, "India");
      expect(result.locationResult).toMatchObject({ location: "India" });
      expect(result.splitQuery).toBeUndefined();
    });

    it("q=social media in india still splits India", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("social media in india", searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.locationResult).toMatchObject({ location: "india", query: "social media" });
      expect(reads).toHaveBeenCalledWith("social media", SEARCH_JOB_LIMIT * 5, "india");
    });
  });

  describe("SEARCH-abbreviation-place-alias (D-876): two-letter job-title abbreviations are never a leading or trailing place", () => {
    const qaJob = job({ id: 711, title: "QA Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const aiJob = job({ id: 712, title: "AI Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const hrJob = job({ id: 713, title: "HR Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const biJob = job({ id: 714, title: "BI Analyst", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const prJob = job({ id: 715, title: "PR Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const sdeJob = job({ id: 716, title: "SDE Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const catalog = [qaJob, aiJob, hrJob, biJob, prJob, sdeJob];
    const matchingJobs = (query: string) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word)));
    };
    const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
      searchJobs: async (query: string) => matchingJobs(query),
      ...over,
    });

    it.each([
      ["qa engineer", 711],
      ["ai engineer", 712],
      ["hr manager", 713],
      ["bi analyst", 714],
      ["pr manager", 715],
      ["sde engineer", 716],
    ] as const)("%j answers kind job-title with the catalog's job and no place split", async (query, id) => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result).not.toHaveProperty("locationResult");
      expect(result.splitQuery).toBeUndefined();
      expect(reads).toHaveBeenCalledWith(query, SEARCH_JOB_LIMIT * 5);
    });

    it("q=qa engineer&loc=India keeps the explicit location", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("qa engineer", searchDeps({ searchJobs: reads }), undefined, "India", true);
      expect(reads).toHaveBeenCalledWith("qa engineer", SEARCH_JOB_LIMIT * 5, "India");
      expect(result.locationResult).toMatchObject({ location: "India" });
      expect(result.splitQuery).toBeUndefined();
    });

    it("q=qa engineer in london still splits London", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("qa engineer in london", searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.locationResult).toMatchObject({ location: "london", query: "qa engineer" });
      expect(reads).toHaveBeenCalledWith("qa engineer", SEARCH_JOB_LIMIT * 5, "london");
    });
  });

  describe("SEARCH-abbreviation-place-alias-more (D-906): sr and ba job-title abbreviations are never a leading or trailing place", () => {
    const srJob = job({ id: 731, title: "Senior Software Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const srEngineerJob = job({ id: 732, title: "Senior Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const baAnalystJob = job({ id: 733, title: "Business Analyst", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const baManagerJob = job({ id: 734, title: "Business Analyst Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const byQuery: Record<string, (typeof srJob)[]> = {
      "sr software engineer": [srJob],
      "sr engineer": [srEngineerJob],
      "ba analyst": [baAnalystJob],
      "ba manager": [baManagerJob],
      "business analyst": [baAnalystJob],
      "business manager": [baManagerJob],
      "software engineer": [srJob],
      "engineer": [srEngineerJob],
      "analyst": [baAnalystJob],
      "manager": [baManagerJob],
    };
    const matchingJobs = (query: string) => byQuery[query.toLowerCase()] ?? [];
    const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
      searchJobs: async (query: string) => matchingJobs(query),
      ...over,
    });

    it.each([
      ["sr software engineer", 731],
      ["sr engineer", 732],
      ["ba analyst", 733],
      ["ba manager", 734],
    ] as const)("%j answers kind job-title with the catalog's job and no place split", async (query, id) => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result).not.toHaveProperty("locationResult");
      expect(result.splitQuery).toBeUndefined();
      expect(reads).toHaveBeenCalledWith(query, SEARCH_JOB_LIMIT * 5);
    });

    it("q=sr software engineer&loc=India keeps the explicit location", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("sr software engineer", searchDeps({ searchJobs: reads }), undefined, "India", true);
      expect(reads).toHaveBeenCalledWith("sr software engineer", SEARCH_JOB_LIMIT * 5, "India");
      expect(result.locationResult).toMatchObject({ location: "India" });
      expect(result.splitQuery).toBeUndefined();
    });

    it("q=sr engineer in london still splits London", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("sr engineer in london", searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.locationResult).toMatchObject({ location: "london", query: "sr engineer" });
      expect(reads).toHaveBeenCalledWith("sr engineer", SEARCH_JOB_LIMIT * 5, "london");
    });
  });

  describe("SEARCH-tech-word-place-alias (D-931): tech-skill and role words are never a leading or trailing place", () => {
    const rustJob = job({ id: 721, title: "Rust Developer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const springJob = job({ id: 722, title: "Spring Boot Developer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const seoJob = job({ id: 723, title: "SEO Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const crmJob = job({ id: 724, title: "CRM Developer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const sreJob = job({ id: 725, title: "SRE Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const dbaJob = job({ id: 726, title: "SQL DBA", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const mbaJob = job({ id: 727, title: "MBA Intern", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const catalog = [rustJob, springJob, seoJob, crmJob, sreJob, dbaJob, mbaJob];
    const matchingJobs = (query: string) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word)));
    };
    const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
      searchJobs: async (query: string) => matchingJobs(query),
      ...over,
    });

    it.each([
      ["rust developer", 721],
      ["spring boot developer", 722],
      ["seo manager", 723],
      ["crm developer", 724],
      ["sre engineer", 725],
      ["sql dba", 726],
      ["mba intern", 727],
    ] as const)("%j answers kind job-title with the catalog's job and no place split", async (query, id) => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.jobs.map(hit => hit.id)).toEqual([id]);
      expect(result).not.toHaveProperty("locationResult");
      expect(result.splitQuery).toBeUndefined();
      expect(reads).toHaveBeenCalledWith(query, SEARCH_JOB_LIMIT * 5);
    });

    it("q=rust developer&loc=India keeps the explicit location", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("rust developer", searchDeps({ searchJobs: reads }), undefined, "India", true);
      expect(reads).toHaveBeenCalledWith("rust developer", SEARCH_JOB_LIMIT * 5, "India");
      expect(result.locationResult).toMatchObject({ location: "India" });
      expect(result.splitQuery).toBeUndefined();
    });

    it("q=rust developer in london still splits London", async () => {
      const reads = vi.fn(async (q: string, _limit: number, _place?: string) => matchingJobs(q));
      const result = await runUniversalSearch("rust developer in london", searchDeps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.kind).toBe("job-title");
      expect(result.locationResult).toMatchObject({ location: "london", query: "rust developer" });
      expect(reads).toHaveBeenCalledWith("rust developer", SEARCH_JOB_LIMIT * 5, "london");
    });
  });

  it("exact=1 (Search instead) skips the strip and searches the typed words", async () => {
    const reads = vi.fn(async (q: string) => matchingJobs(q));
    const result = await runUniversalSearch("engineer jobs", searchDeps({ searchJobs: reads }), undefined, undefined, false, false, false, 0, true);
    expect(result.splitQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("engineer jobs");
    expect(result.total).toBe(0);
  });

  it("exact=1 skips the strip through GET /api/search", async () => {
    const app = express();
    const search = vi.fn((q: string, key?: string, location?: string, details?: boolean, typos?: boolean, locationDefault?: boolean, offset?: number, exact?: boolean) =>
      runUniversalSearch(q, searchDeps(), key, location, details, typos, locationDefault, offset, exact));
    registerSearchRoutes(app, { search });
    const stripped = await request(app).get("/api/search").query({ q: "engineer jobs", offset: "0" });
    expect(stripped.status).toBe(200);
    expect(stripped.body.splitQuery).toBe("engineer");
    expect(stripped.body.total).toBe(2);
    const exact = await request(app).get("/api/search").query({ q: "engineer jobs", offset: "0", exact: "1" });
    expect(exact.status).toBe(200);
    expect(exact.body.splitQuery).toBeUndefined();
    expect(exact.body.total).toBe(0);
  });
});

describe("SEARCH-bare-jobs-query (D-955): a bare job-search phrase answers the unfiltered jobs list", () => {
  const catalog = [
    job({ id: 601, title: "Software Engineer" }),
    job({ id: 602, title: "Nurse" }),
    job({ id: 603, title: "Data Analyst" }),
  ];
  const unfilteredReads = () => vi.fn(async (text: string, _limit: number, _place?: string, _own?: readonly number[], workMode?: string) =>
    text === "" && workMode === "place" ? catalog : []);

  it.each(["jobs", "vacancies", "openings", "positions", "roles", "hiring", "job openings", "open positions", "job vacancies"])("%j answers the unfiltered jobs list as job-title", async q => {
    const reads = unfilteredReads();
    const result = await runUniversalSearch(q, deps({ searchJobs: reads }), undefined, undefined, true, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.splitBareJobQuery).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(3);
    expect(result.jobs.map(hit => hit.id).sort()).toEqual([601, 602, 603]);
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[4]).toBe("place");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps the chosen loc and locationDetails on the unfiltered list", async () => {
    const reads = unfilteredReads();
    const result = await runUniversalSearch("jobs", deps({ searchJobs: reads }), undefined, "India", true, false, false, 0);
    expect(result.splitBareJobQuery).toBe(true);
    expect(result.locationResult).toMatchObject({ location: "India" });
    expect(reads.mock.calls[0]?.[2]).toBe("India");
    expect(reads.mock.calls[0]?.[4]).toBe("place");
  });

  it("keeps a listed company named Jobs whole", async () => {
    const jobsCompany = company({ id: 9, slug: "jobs", name: "Jobs", domains: ["jobs.example"] });
    const snap: DirectorySnapshot = { companies: [acme, stripe, google, neutrinos, jobsCompany], presentIds: new Set<number>() };
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("Jobs", deps({ loadDirectory: async () => snap, searchJobs: reads }), undefined, undefined, true, false, false, 0);
    expect(result.splitBareJobQuery).toBeUndefined();
    expect(result.companies.map(hit => hit.slug)).toEqual(["jobs"]);
  });

  it("keeps exact=1 searching the typed words", async () => {
    const reads = vi.fn(async (text: string) => catalog.filter(row => row.title.toLowerCase().includes(text.toLowerCase())));
    const result = await runUniversalSearch("jobs", deps({ searchJobs: reads }), undefined, undefined, true, false, false, 0, true);
    expect(result.splitBareJobQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("jobs");
    expect(result.total).toBe(0);
  });
});

describe("SEARCH-jobs-word-place-query (D-845): a leading jobs word before a remote phrase", () => {
  const remoteEngineer = job({ id: 601, title: "Software Engineer", locations: ["Remote"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteAnalyst = job({ id: 602, title: "Data Analyst", locations: ["Remote"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteEngineer, remoteAnalyst];
  const matchingRemote = (query: string, location?: string) => catalog.filter(row =>
    (!location || row.locations.includes("Remote")) && query.toLowerCase().split(/\s+/).filter(Boolean).every(word => row.title.toLowerCase().includes(word)));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ searchJobs: async (query: string, _limit: number, location?: string) => matchingRemote(query, location), ...over });

  it.each([
    ["jobs remote software engineer", "software engineer", 601],
    ["jobs remote data analyst", "data analyst", 602],
  ] as const)("%j strips the leading job word and answers the Remote location result", async (query, words, firstId) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string) => matchingRemote(q, location));
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, "remote");
    expect(result.jobs[0]?.id).toBe(firstId);
    expect(result.splitQuery).toBe(words);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the leading jobs remote phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string) => matchingRemote(q, location));
    const result = await runUniversalSearch("jobs remote software engineer", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("software engineer", SEARCH_JOB_LIMIT * 5, "remote");
    expect(result.splitQuery).toBe("software engineer");
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "software engineer" });
    expect(result.jobs[0]?.id).toBe(601);
  });
});

describe("SEARCH-role-jobs-company-substring (D-852): a role word that is part of a company name still strips the job word", () => {
  const databricks = company({ id: 21, slug: "databricks", name: "Databricks", domains: ["databricks.com"] });
  const cloudflare = company({ id: 22, slug: "cloudflare", name: "Cloudflare", domains: ["cloudflare.com"] });
  const salesloft = company({ id: 23, slug: "salesloft", name: "Salesloft", domains: ["salesloft.com"] });
  const asm = company({ id: 24, slug: "asm-international", name: "ASM International", domains: ["asm.com"] });
  const anthropic = company({ id: 25, slug: "anthropic", name: "Anthropic", domains: ["anthropic.com"] });
  const timeDoctor = company({ id: 26, slug: "time-doctor", name: "Time Doctor", domains: ["timedoctor.com"] });
  const airbnb = company({ id: 27, slug: "airbnb", name: "Airbnb", domains: ["airbnb.com"] });
  const sofi = company({ id: 28, slug: "sofi", name: "SoFi", domains: ["sofi.com"] });
  const legalist = company({ id: 29, slug: "legalist", name: "Legalist", domains: ["legalist.com"] });
  const jobandtalent = company({ id: 30, slug: "jobandtalent", name: "Jobandtalent", domains: ["jobandtalent.com"] });
  const influxdata = company({ id: 31, slug: "influxdata", name: "InfluxData", domains: ["influxdata.com"] });
  const uipath = company({ id: 32, slug: "uipath", name: "UiPath", domains: ["uipath.com"] });
  const companies = [acme, stripe, google, databricks, cloudflare, salesloft, asm, anthropic, timeDoctor, airbnb, sofi, legalist, jobandtalent, influxdata, uipath];
  const catalog = [
    job({ id: 601, title: "Data Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 602, title: "Cloud Architect", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 603, title: "Sales Manager", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 604, title: "Software Intern", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 605, title: "HR Partner", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 606, title: "Doctor", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
  ];
  const matchingJobs = (query: string) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word)));
  };
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async (query: string) => matchingJobs(query),
    ...over,
  });

  it.each([
    ["data jobs", "data", 601],
    ["cloud jobs", "cloud", 602],
    ["sales jobs", "sales", 603],
    ["intern jobs", "intern", 604],
    ["hr jobs", "hr", 605],
    ["doctor jobs", "doctor", 606],
  ] as const)("%j strips the job word and searches %j", async (query, words, jobId) => {
    const reads = vi.fn(async (q: string) => matchingJobs(q));
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(reads.mock.calls[0]?.[0]).toBe(words);
    expect(result.splitQuery).toBe(words);
    expect(result.jobs.map(hit => hit.id)).toContain(jobId);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps stripe careers, google jobs and jobs at stripe as the company", async () => {
    for (const [query, slug] of [["stripe careers", "stripe"], ["google jobs", "google"], ["jobs at stripe", "stripe"]] as const) {
      const result = await runUniversalSearch(query, searchDeps());
      expect(result.companies.map(hit => hit.slug), query).toEqual([slug]);
      expect(result.splitQuery, query).toBeUndefined();
    }
  });
});

describe("SEARCH-jobs-in-place-query (D-795): a place-only job query answers that place's jobs", () => {
  const remoteJob = job({ id: 701, title: "Backend Engineer", locations: ["Remote"], workMode: "remote" });
  const bengaluruJob = job({ id: 702, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite" });
  const catalog = [remoteJob, bengaluruJob];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["jobs in bengaluru", "bengaluru"],
    ["bengaluru jobs", "bengaluru"],
    ["jobs bengaluru", "bengaluru"],
    ["openings in bengaluru", "bengaluru"],
    ["careers in india", "india"],
    ["new york jobs", "new york"],
    ["jobs in usa", "usa"],
    ["jobs in the uk", "uk"],
    ["jobs in the united states", "united states"],
    ["careers in the uk", "uk"],
  ] as const)("%j reads %j's jobs with no title words and splitPlaceOnly", async (query, place) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "place" ? [bengaluruJob] : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "place");
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("reads one place page and counts the place's jobs when offset is sent", async () => {
    const firstPage = Array.from({ length: SEARCH_JOB_LIMIT }, (_, index) => job({ id: 800 + index, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite" }));
    const searchJobsPage = vi.fn(async () => ({ jobs: firstPage, total: 908 }));
    const result = await runUniversalSearch("jobs in bengaluru", searchDeps({ searchJobsPage }), undefined, undefined, true, false, false, 0);
    expect(searchJobsPage).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT, 0, "bengaluru", [], "place");
    expect(result.total).toBe(908);
    expect(result.nextOffset).toBe(SEARCH_JOB_LIMIT);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.locationResult).toEqual({ location: "bengaluru", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each(["jobs in remote", "roles in remote"])("%j answers the Remote work mode list with splitPlaceOnly", async query => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? [remoteJob] : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitPlaceOnly).toBe(true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([701]);
    expect(result.locationResult).toEqual({ location: "remote", state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("answers jobs alone as the unfiltered list and keeps engineer in bengaluru and stripe careers unchanged", async () => {
    const aloneReads = vi.fn(async (text: string, _limit: number, _place?: string, _own?: readonly number[], workMode?: string) => text === "" && workMode === "place" ? catalog : []);
    const alone = await runUniversalSearch("jobs", searchDeps({ searchJobs: aloneReads }), undefined, undefined, true);
    expect(alone.kind).toBe("job-title");
    expect(alone.splitBareJobQuery).toBe(true);
    expect(alone.splitPlaceOnly).toBeUndefined();
    expect(aloneReads.mock.calls[0]?.[0]).toBe("");
    expect(aloneReads.mock.calls[0]?.[4]).toBe("place");

    const roleReads = vi.fn(async () => catalog);
    const role = await runUniversalSearch("Engineer in Bengaluru", searchDeps({ searchJobs: roleReads }), undefined, undefined, true);
    expect(role.splitPlaceOnly).toBeUndefined();
    expect(role.splitQuery).toBeUndefined();
    expect(role.locationResult).toMatchObject({ location: "Bengaluru", query: "Engineer" });
    expect(roleReads).toHaveBeenCalledWith("Engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");

    const stripe = await runUniversalSearch("stripe careers", searchDeps());
    expect(stripe.kind).toBe("company-name");
    expect(stripe.splitPlaceOnly).toBeUndefined();
  });

  it("exact=1 skips the place-only reading and searches the typed words", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("jobs in bengaluru", searchDeps({ searchJobs: reads }), undefined, undefined, true, false, false, 0, true);
    expect(result.splitPlaceOnly).toBeUndefined();
    // D-770's inline place split still runs; only the place-only reading is skipped.
    expect(result.locationResult).toMatchObject({ location: "bengaluru", query: "jobs" });
    expect(reads.mock.calls[0]?.[0]).toBe("jobs");
  });
});

describe("SEARCH-short-country-jobs-query (D-888): a leading two-letter country alias before a job-search word", () => {
  const ukJob = job({ id: 951, title: "Backend Engineer", locations: ["UK"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const usJob = job({ id: 952, title: "Product Designer", locations: ["US"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUk = job({ id: 953, title: "Software Engineer", locations: ["UK"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [ukJob, usJob, remoteUk];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["uk jobs", "uk", [951, 953]],
    ["us jobs", "us", [952]],
    ["uk roles", "uk", [951, 953]],
    ["uk openings", "uk", [951, 953]],
    ["uk careers", "uk", [951, 953]],
    ["uk vacancies", "uk", [951, 953]],
    ["us roles", "us", [952]],
    ["us openings", "us", [952]],
  ] as const)("%j reads %j's jobs with no title words and splitPlaceOnly", async (query, place, ids) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "place" ? catalog.filter(row => row.locations.some(entry => entry.toLowerCase() === location)) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "place");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("remote jobs uk reads the Remote work mode in the UK with splitLocation uk", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote" && row.locations.some(entry => entry.toLowerCase() === location)) : catalog);
    const result = await runUniversalSearch("remote jobs uk", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("uk");
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "uk", [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([953]);
    expect(result.locationResult).toEqual({ location: "uk", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["jobs in uk", "uk", "", true],
    ["uk engineer", "uk", "engineer", false],
    ["london jobs", "london", "", true],
    ["uae jobs", "uae", "", true],
    ["engineer in uk", "uk", "engineer", false],
  ] as const)("%j keeps its place split %j", async (query, place, words, placeOnly) => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.locationResult).toMatchObject({ location: place });
    expect(Boolean(result.splitPlaceOnly)).toBe(placeOnly);
    expect(reads.mock.calls[0]?.[0]).toBe(words);
  });

  it.each(["qa engineer", "ai engineer"])("%j stays a title search with no place split (D-876)", async query => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.locationResult).toBeUndefined();
    expect(result.splitPlaceOnly).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe(query);
  });
});

describe("SEARCH-remote-in-place-query (D-813): a leading remote plus a place is the Remote work mode in that place", () => {
  const remoteIndia = job({ id: 901, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteBengaluru = job({ id: 902, title: "Product Designer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaAnalyst = job({ id: 903, title: "Data Analyst", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUs = job({ id: 904, title: "Software Engineer", locations: ["USA"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteLondon = job({ id: 905, title: "Software Engineer", locations: ["London"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsiteIndia = job({ id: 906, title: "Backend Engineer", locations: ["India"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUk = job({ id: 907, title: "Software Engineer", locations: ["UK"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUnitedStates = job({ id: 908, title: "Data Analyst", locations: ["United States"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteIndia, remoteBengaluru, remoteIndiaAnalyst, remoteUs, remoteLondon, onsiteIndia, remoteUk, remoteUnitedStates];
  const remoteInPlace = (query: string, location?: string) => catalog.filter(row =>
    row.workMode === "remote"
    && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase()))
    && (!query || query.toLowerCase().split(/\s+/).every(word => row.title.toLowerCase().includes(word))));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs: async (query: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(query, location) : catalog,
    ...over,
  });

  it.each([
    ["remote in india", "india", [901, 903]],
    ["remote in bengaluru", "bengaluru", [902]],
    ["remote jobs in india", "india", [901, 903]],
    ["remote roles in india", "india", [901, 903]],
    ["remote india", "india", [901, 903]],
    ["remote jobs india", "india", [901, 903]],
    ["remote work in india", "india", [901, 903]],
    ["remote in usa", "usa", [904]],
    ["remote in london", "london", [905]],
    ["remote in the uk", "uk", [907]],
    ["remote jobs in the uk", "uk", [907]],
    ["remote in the united states", "united states", [908]],
    ["remote jobs in the united states", "united states", [908]],
  ] as const)("%j reads the Remote work mode in %j with no title words", async (query, place, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["remote engineer in india", "engineer", "india", 901],
    ["remote data analyst in india", "data analyst", "india", 903],
    ["remote jobs engineer in india", "engineer", "india", 901],
  ] as const)("%j keeps %j as the title words in the Remote work mode in %j", async (query, words, place, firstId) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([firstId]);
    expect(result.locationResult).toEqual({ location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("reads one remote-in-place page and counts the matching remote jobs when offset is sent", async () => {
    const firstPage = Array.from({ length: SEARCH_JOB_LIMIT }, (_, index) => job({ id: 1000 + index, title: "Remote Role", locations: ["India"], workMode: "remote" }));
    const searchJobsPage = vi.fn(async () => ({ jobs: firstPage, total: 205 }));
    const result = await runUniversalSearch("remote in india", searchDeps({ searchJobsPage }), undefined, undefined, true, false, false, 0);
    expect(searchJobsPage).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT, 0, "india", [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual(firstPage.map(row => row.id));
    expect(result.total).toBe(205);
    expect(result.nextOffset).toBe(SEARCH_JOB_LIMIT);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.locationResult).toEqual({ location: "india", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the typed remote-in-place phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("remote in india", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBeUndefined();
    expect(result.jobs.map(hit => hit.id)).toEqual([901, 903]);
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched" });
  });

  it("lets the typed place win over the connection's country default (D-514)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("remote in india", searchDeps({ searchJobs: reads }), undefined, "United States", true, false, true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched" });
  });

  it("answers remote in india as the Remote work mode in India even when a company is named Remote", async () => {
    const remoteCo = company({ id: 8, slug: "remote", name: "Remote", domains: ["remote.com"] });
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const local = deps({ loadDirectory: async () => ({ companies: [remoteCo, acme], presentIds: new Set<number>() }), searchJobs: reads });
    const result = await runUniversalSearch("remote in india", local, undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect((await runUniversalSearch("remote", local)).companies.map(hit => hit.slug)).toEqual(["remote"]);
  });

  it("keeps remote data analyst, remote jobs, engineer in bengaluru, jobs in bengaluru and remote in sales unchanged", async () => {
    const dataReads = vi.fn(async () => catalog);
    const data = await runUniversalSearch("remote data analyst", searchDeps({ searchJobs: dataReads }), undefined, undefined, true);
    expect(dataReads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5, "remote");
    expect(data.splitWorkMode).toBeUndefined();
    expect(data.splitLocation).toBeUndefined();
    expect(data).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "data analyst" });

    const jobsReads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const jobs = await runUniversalSearch("remote jobs", searchDeps({ searchJobs: jobsReads }), undefined, undefined, true);
    expect(jobsReads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(jobs.splitWorkMode).toBeUndefined();
    expect(jobs.splitLocation).toBeUndefined();
    expect(jobs).toHaveProperty("locationResult", { location: "remote", state: "matched" });

    const engineerReads = vi.fn(async () => catalog);
    const engineer = await runUniversalSearch("engineer in bengaluru", searchDeps({ searchJobs: engineerReads }), undefined, undefined, true);
    expect(engineerReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(engineer.splitWorkMode).toBeUndefined();
    expect(engineer.locationResult).toMatchObject({ location: "bengaluru", query: "engineer" });

    const placeReads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "place" ? [onsiteIndia] : catalog);
    const place = await runUniversalSearch("jobs in bengaluru", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(placeReads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "place");
    expect(place.splitPlaceOnly).toBe(true);
    expect(place.splitWorkMode).toBeUndefined();

    const salesReads = vi.fn(async () => catalog);
    const sales = await runUniversalSearch("remote in sales", searchDeps({ searchJobs: salesReads }), undefined, undefined, true);
    expect(salesReads).toHaveBeenCalledWith("in sales", SEARCH_JOB_LIMIT * 5, "remote");
    expect(sales.splitWorkMode).toBeUndefined();
    expect(sales.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-work-from-home-in-place-query (D-861): a work-from-home phrase plus a place is the Remote work mode in that place", () => {
  const remoteIndia = job({ id: 911, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteBengaluru = job({ id: 912, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaAnalyst = job({ id: 913, title: "Data Analyst", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUs = job({ id: 914, title: "Software Engineer", locations: ["USA"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteLondon = job({ id: 915, title: "Software Engineer", locations: ["London"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsiteIndia = job({ id: 916, title: "Backend Engineer", locations: ["India"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteIndia, remoteBengaluru, remoteIndiaAnalyst, remoteUs, remoteLondon, onsiteIndia];
  const remoteInPlace = (query: string, location?: string) => catalog.filter(row =>
    row.workMode === "remote"
    && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase()))
    && (!query || query.toLowerCase().split(/\s+/).every(word => row.title.toLowerCase().includes(word))));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs: async (query: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(query, location) : catalog,
    ...over,
  });

  it.each([
    ["work from home jobs in india", "india", [911, 913]],
    ["wfh jobs in india", "india", [911, 913]],
    ["work from home in india", "india", [911, 913]],
    ["work from anywhere jobs in india", "india", [911, 913]],
    ["work from home jobs in bengaluru", "bengaluru", [912]],
    ["wfh jobs in bengaluru", "bengaluru", [912]],
    ["work from home jobs in usa", "usa", [914]],
    ["wfh jobs india", "india", [911, 913]],
    ["wfh bengaluru", "bengaluru", [912]],
    ["work from home bengaluru", "bengaluru", [912]],
  ] as const)("%j reads the Remote work mode in %j with no title words", async (query, place, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["work from home engineer in india", "engineer", "india", 911],
    ["wfh engineer in india", "engineer", "india", 911],
    ["work from home jobs engineer in india", "engineer", "india", 911],
    ["work from anywhere data analyst in india", "data analyst", "india", 913],
    ["work from home engineer bengaluru", "engineer", "bengaluru", 912],
  ] as const)("%j keeps %j as the title words in the Remote work mode in %j", async (query, words, place, firstId) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([firstId]);
    expect(result.locationResult).toEqual({ location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the typed place win over the connection's country default (D-514)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("work from home jobs in india", searchDeps({ searchJobs: reads }), undefined, "United States", true, false, true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched" });
  });

  it("lets the typed work-from-home-in-place phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("work from home jobs in india", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.jobs.map(hit => hit.id)).toEqual([911, 913]);
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched" });
  });

  it("keeps work from home in sales, work from home engineer and engineer in india unchanged", async () => {
    const salesReads = vi.fn(async () => catalog);
    const sales = await runUniversalSearch("work from home in sales", searchDeps({ searchJobs: salesReads }), undefined, undefined, true);
    expect(salesReads).toHaveBeenCalledWith("in sales", SEARCH_JOB_LIMIT * 5, "remote");
    expect(sales.splitWorkMode).toBeUndefined();
    expect(sales.splitLocation).toBeUndefined();
    expect(sales.locationResult).toMatchObject({ location: "remote", query: "in sales" });

    const remoteReads = vi.fn(async () => catalog);
    const remote = await runUniversalSearch("work from home engineer", searchDeps({ searchJobs: remoteReads }), undefined, undefined, true);
    expect(remoteReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "remote");
    expect(remote.splitWorkMode).toBeUndefined();
    expect(remote.splitLocation).toBeUndefined();

    const engineerReads = vi.fn(async () => catalog);
    const engineer = await runUniversalSearch("engineer in india", searchDeps({ searchJobs: engineerReads }), undefined, undefined, true);
    expect(engineerReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "india");
    expect(engineer.splitWorkMode).toBeUndefined();
    expect(engineer.splitLocation).toBeUndefined();
  });
});

describe("D-441 location ranking", () => {
  const rows = [
    job({ id: 1, title: "Engineer", locations: ["London, UK"], publishedAt: "2026-11-30T00:00:00.000Z" }),
    job({ id: 2, title: "Engineer", locations: ["Bengaluru"], publishedAt: "2026-11-01T00:00:00.000Z" }),
    job({ id: 3, title: "Senior Engineer", locations: ["Bangalore, India"] }),
    job({ id: 4, title: "Engineer", locations: ["Remote"] }),
  ];
  const searchJobs = vi.fn(async (_q: string, _limit: number, location?: string) => (location ? rows.filter(row => row.locations.some(place => /bengaluru|bangalore/i.test(place))) : rows));

  it("lists jobs in the location first, ranked as usual, then jobs elsewhere", async () => {
    const ranked = await rankedSearchJobs({ searchJobs }, "engineer", "Bengaluru");
    expect(ranked.map(row => row.id)).toEqual([2, 3, 1, 4]);
    expect(searchJobs).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");
  });

  it("with no job there, answers with the other locations instead of nothing", async () => {
    const ranked = await rankedSearchJobs({ searchJobs: async (_q, _l, location) => (location ? [] : rows) }, "engineer", "Tokyo");
    expect(ranked.map(row => row.id)).toEqual([1, 4, 2, 3]);
  });

  it("without a location keeps the existing order and makes one read", async () => {
    const reads = vi.fn(async () => rows);
    expect((await rankedSearchJobs({ searchJobs: reads }, "engineer")).map(row => row.id)).toEqual([1, 4, 2, 3]);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it.each(["India", "Karnataka"])("ranks city-only source strings under their %s ancestor", async location => {
    const reads = async () => rows;
    const result = await runUniversalSearch("engineer", deps({ searchJobs: reads }), undefined, location, true);
    expect(result.jobs.map(hit => hit.id)).toEqual([2, 3, 1, 4]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, true, false, false]);
    expect(result.jobs[0]?.locations).toEqual(["Bengaluru"]);
    const legacy = await runUniversalSearch("engineer", deps({ searchJobs: reads }), undefined, location);
    expect(legacy.jobs.every(hit => !("locationMatch" in hit))).toBe(true);
  });

  it("a phrase ending with a place searches the rest with that place first (\"engineer bengaluru\")", async () => {
    const reads = vi.fn(searchJobs);
    const result = await runUniversalSearch("engineer bengaluru", deps({ searchJobs: reads }));
    expect(result.jobs.map(hit => hit.title)).toEqual(["Engineer", "Senior Engineer", "Engineer", "Engineer"]);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(result.query).toBe("engineer bengaluru");
  });

  it("a company named with a place still finds the company, and a typed place wins over a saved one (D-1057)", async () => {
    expect((await runUniversalSearch("Google Bengaluru", deps())).companies.map(hit => hit.slug)).toEqual(["google"]);
    const reads = vi.fn(searchJobs);
    await runUniversalSearch("engineer london", deps({ searchJobs: reads }), undefined, "Bengaluru");
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
  });

  it("the route passes loc through and refuses an over-long one", async () => {
    const search = vi.fn(async (q: string, clientKey?: string, location?: string) => runUniversalSearch(q, deps(), clientKey, location));
    const app = express();
    registerSearchRoutes(app, { search });
    expect((await request(app).get("/api/search?q=engineer&loc=Pune")).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), "Pune");
    for (const length of [81, 200]) {
      const location = "x".repeat(length);
      expect((await request(app).get("/api/search").query({ q: "engineer", loc: location })).status).toBe(200);
      expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), location);
    }
    expect((await request(app).get(`/api/search?q=engineer&loc=${"x".repeat(201)}`)).status).toBe(400);
    expect((await request(app).get("/api/search?q=engineer&city=Pune")).status).toBe(400);
  });

  it("negotiates hierarchy verdicts explicitly and refuses invalid representations", async () => {
    const app = express();
    registerSearchRoutes(app, { search: (q, key, location, details) => runUniversalSearch(q, deps({ searchJobs: async () => rows }), key, location, details) });
    const detailed = await request(app).get("/api/search").query({ q: "engineer", loc: "Karnataka", locationDetails: "1" });
    expect(detailed.status).toBe(200);
    expect(detailed.body.jobs[0]).toMatchObject({ id: 2, locationMatch: true });
    const legacy = await request(app).get("/api/search").query({ q: "engineer", loc: "Karnataka" });
    expect(legacy.body.jobs.every((hit: object) => !("locationMatch" in hit))).toBe(true);
    expect((await request(app).get("/api/search?q=engineer&locationDetails=all")).status).toBe(400);
  });
});

describe("D-463 location result contract", () => {
  const elsewhere = job({ id: 101, title: "Product Manager", locations: ["London, UK"] });
  const local = job({ id: 102, title: "Product Manager", locations: ["Bengaluru"] });

  it("reports no inline-city match while retaining jobs in other cities", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [] : [elsewhere]);
    const result = await runUniversalSearch("product manager bengaluru", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "none", query: "product manager" });
    expect(result.query).toBe("product manager bengaluru");
    expect(result.jobs.map(hit => hit.id)).toEqual([elsewhere.id]);
    expect(result.jobs[0]?.locationMatch).toBe(false);
    expect(reads).toHaveBeenCalledWith("product manager", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("reports matches from the separate local read even when the general candidates have none", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [local] : [elsewhere]);
    const result = await runUniversalSearch("product manager bengaluru", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched", query: "product manager" });
    expect(result.jobs.map(hit => hit.id)).toEqual([local.id, elsewhere.id]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("lets the inline city win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async () => [
      { ...elsewhere, title: "Product Manager London" },
      { ...local, title: "Product Manager London" },
    ]);
    const result = await runUniversalSearch("product manager london", deps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(result).toHaveProperty("locationResult", { location: "london", state: "matched", query: "product manager" });
    expect(result.jobs.map(hit => hit.id)).toEqual([elsewhere.id, local.id]);
    expect(reads).toHaveBeenCalledWith("product manager", SEARCH_JOB_LIMIT * 5, "london");
  });

  it("keeps a whole company name ending in a place and only uses a separately supplied location", async () => {
    const named = company({ id: 5, slug: "acme-london", name: "Acme London" });
    const reads = vi.fn(async () => [{ ...local, title: "Acme London Engineer" }]);
    const source = deps({ loadDirectory: async () => ({ ...snapshot(), companies: [...snapshot().companies, named] }), searchJobs: reads });
    const result = await runUniversalSearch("Acme London", source, undefined, undefined, true);
    expect(result.companies.map(hit => hit.slug)).toEqual([named.slug]);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs[0]).not.toHaveProperty("locationMatch");
    // The name is searched whole, with no location; the named company travels with it, so its own jobs lead (D-500 follow-up).
    expect(reads).toHaveBeenCalledExactlyOnceWith("Acme London", SEARCH_JOB_LIMIT * 5, undefined, [named.id]);
    const explicit = await runUniversalSearch("Acme London", source, undefined, "Bengaluru", true);
    expect(explicit).toHaveProperty("locationResult", { location: "Bengaluru", state: "matched" });
  });

  it("reports none for a successful enabled catalog search even when every job list is empty", async () => {
    const result = await runUniversalSearch("product manager bengaluru", deps(), undefined, undefined, true);
    expect(result.catalogState).toBe("ok");
    expect(result.jobs).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "none", query: "product manager" });
  });

  it("reports unavailable with the catalog off and never reads jobs", async () => {
    const reads = vi.fn(async () => [local]);
    const result = await runUniversalSearch("product manager bengaluru", deps({ catalogEnabled: () => false, searchJobs: reads }), undefined, undefined, true);
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "unavailable", query: "product manager" });
    expect(reads).not.toHaveBeenCalled();
  });

  it.each([true, false])("uses the request's single catalog verdict when enabled initially is %s", async enabled => {
    const catalogEnabled = vi.fn<UniversalSearchDeps["catalogEnabled"]>().mockReturnValueOnce(enabled).mockReturnValue(!enabled);
    const reads = vi.fn(async () => []);
    const result = await runUniversalSearch("product manager bengaluru", deps({ catalogEnabled, searchJobs: reads }), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: enabled ? "none" : "unavailable", query: "product manager" });
    expect(result.catalogState).toBe(enabled ? "ok" : "unavailable");
    expect(catalogEnabled).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledTimes(enabled ? 2 : 0);
  });

  // Transient retry policy belongs to the catalog-read helper; these reads stay failed through every attempt.
  it.each(["general", "local"])("P0-search-500: a failed %s catalog read returns unavailable catalog and location verdicts", async failingRead => {
    const source = deps({ searchJobs: async (_q, _limit, location) => {
      if (Boolean(location) === (failingRead === "local")) throw new Error("catalog read failed");
      return [elsewhere];
    } });
    const result = await runUniversalSearch("product manager bengaluru", source, undefined, undefined, true);
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "unavailable", query: "product manager" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("P0-search-500: a failed place resolver preserves companies with unavailable catalog and location verdicts", async () => {
    const resolver = vi.spyOn(jobPlaces, "loadJobPlaceResolver").mockRejectedValue(new Error("place resolver failed"));
    try {
      const result = await runUniversalSearch("Acme", deps({ searchJobs: async () => [local] }), undefined, "Bengaluru", true);
      expect(resolver).toHaveBeenCalled();
      expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
      expect(result.catalogState).toBe("unavailable");
      expect(result.jobs).toEqual([]);
      expect(result).toHaveProperty("locationResult", { location: "Bengaluru", state: "unavailable" });
      expect(searchResponseSchema.parse(result)).toEqual(result);
    } finally {
      resolver.mockRestore();
    }
  });

  it("P0-search-500: trailing-place failure preserves directory results without inventing a location verdict", async () => {
    const failure = new Error("private query in gazetteer failure");
    const split = vi.spyOn(locationSearch, "splitTrailingLocation").mockRejectedValue(failure);
    const reads = vi.fn(async () => [local]);
    try {
      const result = await runUniversalSearch("missing employer", deps({ searchJobs: reads }), undefined, undefined, true);
      expect(result.catalogState).toBe("unavailable");
      expect(result.jobs).toEqual([]);
      expect(result).not.toHaveProperty("locationResult");
      expect(reads).not.toHaveBeenCalled();
      expect(split).toHaveBeenCalledTimes(1);
      expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "location_split" });
      expect(vi.mocked(captureServerError).mock.calls[0]?.[0]).not.toBe(failure);
    } finally {
      split.mockRestore();
    }
  });

  it("omits location metadata for text without a location even when details are requested", async () => {
    const result = await runUniversalSearch("product manager", deps({ searchJobs: async () => [local] }), undefined, undefined, true);
    expect(result.jobs).toHaveLength(1);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs[0]).not.toHaveProperty("locationMatch");
  });

  it("omits a location verdict for a job-link URL input", async () => {
    const reads = vi.fn(async () => [local]);
    const result = await runUniversalSearch("https://boards.greenhouse.io/acme/jobs/123", deps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs).toEqual([]);
    expect(reads).not.toHaveBeenCalled();
  });

  it.each([
    ["product manager bengaluru", undefined], ["product manager", "Bengaluru"],
  ] as const)("omits new fields from legacy no-opt-in responses for %s with location %s", async (query, location) => {
    const result = await runUniversalSearch(query, deps({ searchJobs: async () => [local] }), undefined, location);
    expect(result.jobs).toHaveLength(1);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs.every(hit => !("locationMatch" in hit))).toBe(true);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("strictly validates the metadata's location, states and allowed fields", async () => {
    const result = await runUniversalSearch("product manager", deps());
    for (const state of ["matched", "none", "unavailable"]) {
      const response = { ...result, locationResult: { location: "Bengaluru", state } };
      expect(searchResponseSchema.safeParse(response).success).toBe(true);
    }
    for (const length of [81, 200]) {
      const response = { ...result, locationResult: { location: "x".repeat(length), state: "none" } };
      expect(searchResponseSchema.parse(response)).toEqual(response);
    }
    for (const locationResult of [
      {}, { location: "Bengaluru" }, { state: "none" },
      { location: "", state: "none" }, { location: "  ", state: "none" },
      { location: "x".repeat(201), state: "none" }, { location: 7, state: "none" },
      { location: "Bengaluru", state: "unknown" }, { location: "Bengaluru", state: true },
      { location: "Bengaluru", state: "none", count: 0 },
      { location: "Bengaluru", state: "none", query: "" }, { location: "Bengaluru", state: "none", query: "  " },
      { location: "Bengaluru", state: "none", query: "x".repeat(201) }, { location: "Bengaluru", state: "none", query: 7 },
      { location: "Bengaluru", state: "none", query: null }, null,
    ]) {
      expect(searchResponseSchema.safeParse({ ...result, locationResult }).success).toBe(false);
    }
    expect(searchResponseSchema.safeParse({ ...result, unexpected: true }).success).toBe(false);
  });

  it("the route opts into an inline verdict without a loc and keeps legacy responses unchanged", async () => {
    const search = vi.fn((q: string, key?: string, location?: string, details?: boolean) => runUniversalSearch(q, deps({ searchJobs: async () => [elsewhere] }), key, location, details));
    const app = express();
    registerSearchRoutes(app, { search });
    const detailed = await request(app).get("/api/search").query({ q: "product manager bengaluru", locationDetails: "1" });
    expect(detailed.status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("product manager bengaluru", expect.anything(), undefined, true);
    expect(detailed.body).toHaveProperty("locationResult", { location: "bengaluru", state: "none", query: "product manager" });
    expect(detailed.body.jobs[0]).toMatchObject({ id: elsewhere.id, locationMatch: false });
    const legacy = await request(app).get("/api/search").query({ q: "product manager bengaluru" });
    expect(legacy.status).toBe(200);
    expect(legacy.body).not.toHaveProperty("locationResult");
    expect(legacy.body.jobs[0]).not.toHaveProperty("locationMatch");
    expect(search).toHaveBeenLastCalledWith("product manager bengaluru", expect.anything(), undefined);
  });

  it("P0-search-500: the route returns 200 with company data when an opted-in catalog read fails", async () => {
    const app = express();
    registerSearchRoutes(app, { search: (q, key, location, details) => runUniversalSearch(q, deps({ searchJobs: async () => { throw new Error("catalog read failed"); } }), key, location, details) });
    const result = await request(app).get("/api/search").query({ q: "Acme", loc: "Bengaluru", locationDetails: "1" });
    expect(result.status).toBe(200);
    const body = searchResponseSchema.parse(result.body);
    expect(body.kind).toBe("company-name");
    expect(body.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(body.companies[0]?.referrerPresence).toBe("present");
    expect(body.catalogState).toBe("unavailable");
    expect(body.jobs).toEqual([]);
    expect(body).toHaveProperty("locationResult", { location: "Bengaluru", state: "unavailable" });
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });
});

describe("D-514 country default keeps the D-441 inline-city search (BUG-2671)", () => {
  const local = job({ id: 201, title: "Engineering Manager", locations: ["Bengaluru"] });
  const elsewhere = job({ id: 202, title: "Engineering Manager", locations: ["London, UK"] });
  const reads = () => vi.fn(async (_q: string, _limit: number, location?: string) => location ? [local] : [elsewhere]);

  it("splits a place typed in the one box when loc is only the connection's country default", async () => {
    const searchJobs = reads();
    const result = await runUniversalSearch("Engineer in Bengaluru", deps({ searchJobs }), undefined, "United States", true, false, true);
    expect(result).toHaveProperty("locationResult", { location: "Bengaluru", state: "matched", query: "Engineer" });
    expect(result.query).toBe("Engineer in Bengaluru");
    expect(result.kind).toBe("job-title");
    expect(result.jobs.map(hit => hit.id)).toEqual([local.id, elsewhere.id]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
    expect(searchJobs).toHaveBeenCalledWith("Engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");
    expect(searchJobs).not.toHaveBeenCalledWith("Engineer in Bengaluru", expect.anything(), expect.anything());
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps the connection's country first when no place is typed, and a typed place wins over a saved one (D-1057)", async () => {
    const country = reads();
    const kept = await runUniversalSearch("engineer", deps({ searchJobs: country }), undefined, "India", true, false, true);
    expect(kept).toHaveProperty("locationResult", { location: "India", state: "matched" });
    expect(country).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "India");
    const explicit = vi.fn(async () => [{ ...local, title: "Engineer London", locations: ["London, UK"] }]);
    const chosen = await runUniversalSearch("engineer london", deps({ searchJobs: explicit }), undefined, "Bengaluru", true);
    expect(chosen).toHaveProperty("locationResult", { location: "london", state: "matched", query: "engineer" });
    expect(explicit).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
  });

  it("the route passes locDefault only when a loc says where, and refuses other values", async () => {
    const search = vi.fn((q: string, key?: string, location?: string, details?: boolean, typos?: boolean, locationDefault?: boolean) => runUniversalSearch(q, deps({ searchJobs: async () => [local] }), key, location, details, typos, locationDefault));
    const app = express();
    registerSearchRoutes(app, { search });
    const defaulted = await request(app).get("/api/search").query({ q: "Engineer in Bengaluru", loc: "United States", locationDetails: "1", locDefault: "1" });
    expect(defaulted.status).toBe(200);
    expect(defaulted.body).toMatchObject({ query: "Engineer in Bengaluru", locationResult: { location: "Bengaluru", state: "matched", query: "Engineer" } });
    expect(search).toHaveBeenLastCalledWith("Engineer in Bengaluru", expect.anything(), "United States", true, false, true);
    expect((await request(app).get("/api/search").query({ q: "Engineer in Bengaluru", loc: "United States", locationDetails: "1" })).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("Engineer in Bengaluru", expect.anything(), "United States", true);
    expect((await request(app).get("/api/search").query({ q: "engineer", locDefault: "1" })).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), undefined);
    expect((await request(app).get("/api/search").query({ q: "engineer", loc: "India", locDefault: "0" })).status).toBe(400);
  });
});

describe("D-500 follow-up: a company search lists that company's jobs, and a term is a word", () => {
  const coinbase = company({ id: 6, slug: "coinbase", name: "Coinbase" });
  const tcs = company({ id: 7, slug: "tcs", name: "TCS" });
  const salesforce = company({ id: 8, slug: "salesforce", name: "Salesforce" });
  const at = (owner: AdminCompany, over: Partial<CatalogJobRow> & Pick<CatalogJobRow, "id" | "title">): CatalogJobRow =>
    job({ companyId: owner.id, companySlug: owner.slug, companyName: owner.name, ...over });
  // Titles and companies as the live catalog holds them (read Dec 9 2026).
  const catalog: CatalogJobRow[] = [
    at(stripe, { id: 1, title: "Frontend Engineer, Payments & Risk", publishedAt: "2026-11-28T00:00:00.000Z" }),
    at(coinbase, { id: 2, title: "Staff Software Engineer, Frontend (Consumer - Advanced Trading)", publishedAt: "2026-11-30T00:00:00.000Z" }),
    at(coinbase, { id: 5, title: "Software Engineer II, Android" }),
    at(coinbase, { id: 7, title: "Senior Product Manager, Atlas Agent Engine" }),
    at(stripe, { id: 8, title: "Product Manager, Payment Methods, EMEA" }),
    at(coinbase, { id: 11, title: "Complaints Analyst III", locations: ["Singapore"] }),
    at(stripe, { id: 12, title: "Manager, Sales Development - GCP" }),
    at(stripe, { id: 14, title: "Threat Investigator Team Lead" }),
    at(stripe, { id: 15, title: "Backend Engineer, Link" }),
    at(stripe, { id: 16, title: "Senior HR Business Partner" }),
    at(acme, { id: 13, title: "Frontend Developer", closedAt: "2026-11-01T00:00:00.000Z" }),
  ];
  /** The database's side of the contract: the rows the candidate predicate admits, before any ranking. */
  const reads = vi.fn(async (query: string, _limit: number, location?: string, own: readonly number[] = []) => catalog.filter(row =>
    (own.includes(row.companyId) || rankJobTitle(row.title, row.locations, query, row.companyName) !== undefined)
    && (!location || row.locations.some(place => place.toLowerCase().includes(location.toLowerCase())))));
  const world = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies: [acme, stripe, google, neutrinos, coinbase, tcs], presentIds: new Set<number>() }),
    searchJobs: reads, ...over,
  });
  const titles = async (query: string) => (await runUniversalSearch(query, world())).jobs.map(hit => hit.title);
  const render = (statement: Parameters<MySqlDialect["sqlToQuery"]>[0]) => new MySqlDialect().sqlToQuery(statement);

  it("lists a named company's own open jobs first, newest first, whatever their titles say", async () => {
    reads.mockClear();
    const result = await runUniversalSearch("Coinbase", world());
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["coinbase"]);
    expect(reads).toHaveBeenCalledExactlyOnceWith("Coinbase", SEARCH_JOB_LIMIT * 5, undefined, [coinbase.id]);
    expect(result.jobs.map(hit => hit.companySlug)).toEqual(Array(4).fill("coinbase"));
    expect(result.jobs[0]?.title).toBe("Staff Software Engineer, Frontend (Consumer - Advanced Trading)");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("puts a named company's jobs ahead of another company's job that only mentions the name", () => {
    const mention = at(stripe, { id: 50, title: "Coinbase Partnerships Lead", publishedAt: "2026-12-01T00:00:00.000Z" });
    const own = at(coinbase, { id: 51, title: "Accountant", publishedAt: "2026-10-01T00:00:00.000Z" });
    expect(searchCatalogJobs([mention, own], "coinbase", SEARCH_JOB_LIMIT, new Set([coinbase.id])).map(row => row.id)).toEqual([51, 50]);
    expect(searchCatalogJobs([mention, own], "coinbase", SEARCH_JOB_LIMIT).map(row => row.id)).toEqual([50, 51]);
  });

  it("never lists a closed job, even a named company's", () => {
    const closed = at(coinbase, { id: 52, title: "Accountant", closedAt: "2026-11-01T00:00:00.000Z" });
    expect(searchCatalogJobs([closed], "coinbase", SEARCH_JOB_LIMIT, new Set([coinbase.id]))).toEqual([]);
  });

  it("names a company by its exact name or listed other name, or as the only name the typing can still become", () => {
    expect(companiesNamedBy([stripe], "Stripe").map(hit => hit.slug)).toEqual(["stripe"]);
    expect(companiesNamedBy([tcs], "Tata Consultancy Services").map(hit => hit.slug)).toEqual(["tcs"]);
    expect(companiesNamedBy([stripe], "strip").map(hit => hit.slug)).toEqual(["stripe"]);
    expect(companiesNamedBy([stripe], "st")).toEqual([]);
    expect(companiesNamedBy([stripe, salesforce], "s")).toEqual([]);
    expect(companiesNamedBy([acme, stripe, coinbase, tcs, salesforce], "co")).toEqual([]);
    // A job-title word names no company by its first letters.
    expect(companiesNamedBy([salesforce], "sales")).toEqual([]);
    expect(companiesNamedBy([salesforce], "Salesforce").map(hit => hit.slug)).toEqual(["salesforce"]);
  });

  it("keeps the other reads exactly as they were when the search names no company", async () => {
    reads.mockClear();
    await runUniversalSearch("frontend developer", world());
    expect(reads).toHaveBeenCalledExactlyOnceWith("frontend developer", SEARCH_JOB_LIMIT * 5);
  });

  it("reads a company and a title together: 'stripe frontend engineer'", async () => {
    expect(await titles("stripe frontend engineer")).toEqual(["Frontend Engineer, Payments & Risk"]);
    expect(await titles("frontend engineer stripe")).toEqual(["Frontend Engineer, Payments & Risk"]);
    // A company's name counts as whole words only, and only for the terms it says.
    expect(rankJobTitle("Complaints Analyst III", [], "coin analyst", "Coinbase")).toBeUndefined();
    expect(rankJobTitle("Frontend Engineer, Link", [], "stripe designer", "Stripe")).toBeUndefined();
    expect(rankJobTitle("Frontend Engineer, Link", [], "stripe frontend engineer", "Coinbase")).toBeUndefined();
  });

  it("reads a short term as a word: 'pm' is a product manager, never 'Development'", async () => {
    expect((await titles("pm")).sort()).toEqual(["Product Manager, Payment Methods, EMEA", "Senior Product Manager, Atlas Agent Engine"]);
    expect(await titles("hr")).toEqual(["Senior HR Business Partner"]);
    expect(rankJobTitle("Manager, Sales Development - GCP", [], "pm")).toBeUndefined();
    expect(rankJobTitle("Threat Investigator Team Lead", [], "hr")).toBeUndefined();
    expect(rankJobTitle("Backend Engineer, Link", [], "ba")).toBeUndefined();
    expect(rankJobTitle("Maintenance Technician", [], "ai")).toBeUndefined();
    expect(rankJobTitle("Sr. PM, Payments", [], "pm")).toBe(2);
    expect(rankJobTitle("PM", [], "pm")).toBe(0);
    // A longer word still matches from its start, and a phrase in another script keeps its plain match.
    expect(rankJobTitle("Engineering Manager", [], "engineer")).toBe(1);
    expect(rankJobTitle("Latest Offers Manager", [], "test")).toBeUndefined();
    expect(rankJobTitle("सॉफ्टवेयर इंजीनियर", [], "इंजीनियर")).toBe(2);
  });

  it("gives the database the same reading: bound patterns for the title, whole words for the company's name", () => {
    const statement = titleTermsSql("sr pm", sql`j.title`, sql`c.name`);
    if (!statement) throw new Error("expected a predicate");
    const rendered = render(statement);
    expect(rendered.sql.replace(/\s+/g, " ")).toBe(
      "(((REGEXP_LIKE(j.title, ?, 'i') OR REGEXP_LIKE(j.title, ?, 'i') OR (REGEXP_LIKE(c.name, ?, 'i')))"
      + " AND (REGEXP_LIKE(j.title, ?, 'i') OR REGEXP_LIKE(j.title, ?, 'i') OR (REGEXP_LIKE(c.name, ?, 'i')))))");
    const whole = (body: string) => `(?<![[:alnum:]])${body}(?![[:alnum:]])`;
    expect(rendered.params).toEqual([
      whole("sr"), "(?<![[:alnum:]])s[eèéêë][nñ][iìíîï][oòóôõöø]r", whole("sr"),
      whole("pm"), whole("pr[oòóôõöø]d[uùúûü][cç]t[^[:alnum:]]+m[aàáâãäå][nñ][aàáâãäå]g[eèéêë]r"), whole("pm"),
    ]);
    expect(titleTermsSql("  ---  ", sql`j.title`, sql`c.name`)).toBeUndefined();
    expect(titleTermsSql("इंजीनियर", sql`j.title`, sql`c.name`)).toBeUndefined();
  });

  it("builds every pattern from the search's own letters and digits, whatever is typed", () => {
    for (const query of ["50%_\\' OR 1=1 --", "a|b(c)[d]{e}^f$g*h?", "x'); DROP TABLE jobs;--", "\\\\b.*", "c++ .net node.js"]) {
      const statement = titleTermsSql(query, sql`j.title`, sql`c.name`);
      if (!statement) throw new Error("expected a predicate");
      const rendered = render(statement);
      expect(rendered.sql).not.toContain(query);
      for (const pattern of rendered.params) {
        // Letters, digits, the fixed boundary/separator classes and the reviewed technical-skill families only:
        // no quote, wildcard, comment or typed operator.
        expect(String(pattern)
          .replace(/\(\?<!\[\[:alnum:\]\]\)|\(\?!\[\[:alnum:\]\]\)|\[\^\[:alnum:\]\][*+]|\[[a-zà-ÿ]+\]/g, "")
          .replace(/\(\?:[a-z0-9\[\].+#|*]+\)/g, ""))
          .toMatch(/^[a-z0-9]*$/);
        expect(() => new RegExp(String(pattern).replaceAll("[:alnum:]", "a-z0-9"))).not.toThrow();
      }
    }
    // A very long search is read up to its first eight words, so the statement cannot grow without bound.
    const long = titleTermsSql(Array.from({ length: 40 }, (_, index) => `word${index}x`).join(" "), sql`j.title`, sql`c.name`);
    if (!long) throw new Error("expected a predicate");
    expect(render(long).params).toHaveLength(16);
  });
});

describe("D-500 follow-up: the term patterns never take search down with them", () => {
  it("reads once with the patterns when that works", async () => {
    const read = vi.fn(async (withPatterns: boolean) => (withPatterns ? "patterns" : "plain"));
    const report = vi.fn();
    expect(await withPlainFallback(read, true, report)).toBe("patterns");
    expect(read.mock.calls).toEqual([[true]]);
    expect(report).not.toHaveBeenCalled();
  });

  it("reports once and answers with the plain reading when the pattern statement fails", async () => {
    const refused = new Error("regex refused");
    const read = vi.fn(async (withPatterns: boolean) => { if (withPatterns) throw refused; return "plain"; });
    const report = vi.fn();
    expect(await withPlainFallback(read, true, report)).toBe("plain");
    expect(read.mock.calls).toEqual([[true], [false]]);
    expect(report).toHaveBeenCalledExactlyOnceWith(refused);
  });

  it("goes straight to the plain reading for a search with no term, and never retries it", async () => {
    const read = vi.fn(async (_withPatterns: boolean): Promise<string> => { throw new Error("SQL unavailable"); });
    const report = vi.fn();
    await expect(withPlainFallback(read, false, report)).rejects.toThrow("SQL unavailable");
    expect(read.mock.calls).toEqual([[false]]);
    expect(report).not.toHaveBeenCalled();
  });

  it("still fails when the database is down for both readings", async () => {
    const read = vi.fn(async (withPatterns: boolean): Promise<string> => { throw new Error(withPatterns ? "first" : "second"); });
    await expect(withPlainFallback(read, true, vi.fn())).rejects.toThrow("second");
  });

  it("P0-search-500: does not run the compatibility fallback for a transient connection failure", async () => {
    const failure = Object.assign(new Error("private query"), { code: "ECONNRESET" });
    const read = vi.fn(async (_withPatterns: boolean) => { throw failure; });
    const report = vi.fn();
    await expect(withPlainFallback(read, true, report)).rejects.toBe(failure);
    expect(read.mock.calls).toEqual([[true]]);
    expect(report).not.toHaveBeenCalled();
  });

  it("P0-search-500: reports no compatibility recovery when both readings fail", async () => {
    const read = vi.fn(async (withPatterns: boolean) => { throw new Error(withPatterns ? "first" : "second"); });
    const report = vi.fn();
    await expect(withPlainFallback(read, true, report)).rejects.toThrow("second");
    expect(read.mock.calls).toEqual([[true], [false]]);
    expect(report).not.toHaveBeenCalled();
  });

  it("reports the database's error code, never its message", () => {
    expect(sqlErrorCode(Object.assign(new Error("Timeout exceeded for 'frontend developer'"), { code: "ER_REGEXP_TIME_OUT" }))).toBe("ER_REGEXP_TIME_OUT");
    expect(sqlErrorCode(new Error("Failed query: select ... params: frontend developer", { cause: Object.assign(new Error("inner"), { code: "ER_REGEXP_ILLEGAL_ARGUMENT" }) }))).toBe("ER_REGEXP_ILLEGAL_ARGUMENT");
    expect(sqlErrorCode(Object.assign(new Error("x"), { code: "frontend developer'; --" }))).toBe("unknown");
    expect(sqlErrorCode(new Error("plain"))).toBe("unknown");
    expect(sqlErrorCode("text")).toBe("unknown");
  });
});

describe("GET /api/search", () => {
  function appWith(over: Partial<Parameters<typeof registerSearchRoutes>[1]> = {}) {
    const app = express();
    registerSearchRoutes(app, {
      search: (q, clientKey) => runUniversalSearch(q, deps(), clientKey),
      ...over,
    });
    return app;
  }

  it("answers signed out with the public cache", async () => {
    const response = await request(appWith()).get("/api/search?q=Neutrinos");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("public, max-age=30");
    expect(searchResponseSchema.parse(response.body).companies[0]?.slug).toBe("neutrinos");
  });

  it("refuses a missing, unknown or over-long query", async () => {
    const app = appWith();
    expect((await request(app).get("/api/search")).status).toBe(400);
    expect((await request(app).get("/api/search?q=acme&kind=job")).status).toBe(400);
    expect((await request(app).get(`/api/search?q=${"a".repeat(SEARCH_QUERY_MAX + 1)}`)).status).toBe(400);
  });

  describe("D-1142 posting link boundaries", () => {
    function posting(length: number) {
      const prefix = "https://boards.greenhouse.io/acme/jobs/123?source=";
      const suffix = "&ref=design%2Fux+team";
      return prefix.padEnd(length - suffix.length, "x") + suffix;
    }

    it.each([200, 201, 300, 2048])("preserves a %i-character HTTPS posting through preview and the strict response", async length => {
      const link = posting(length);
      const resolve = vi.fn(async (url: string) => preview({ canonicalUrl: url }));
      const app = appWith({ search: q => runUniversalSearch(q, deps({ preview: resolve })) });
      const response = await request(app).get("/api/search").query({ q: `  ${link}  ` });
      expect(response.status).toBe(200);
      expect(resolve).toHaveBeenCalledExactlyOnceWith(link);
      expect(searchResponseSchema.parse(response.body)).toMatchObject({
        kind: "job-link", query: link, companies: [{ slug: "acme" }],
        jobLink: { url: link, companySlug: "acme", companyName: "Acme", roleTitle: "Product Designer" },
      });
    });

    it("echoes a 2048-character tracked Greenhouse link but returns the board job's catalog apply URL without a posting read", async () => {
      const link = posting(2048);
      expect(link).toHaveLength(2048);
      const row = job({ id: 7, title: "Design Engineer", applyUrl: "https://acme.com/careers/design-engineer?gh_jid=123" });
      const findCatalogJobByBoard = vi.fn(async () => row);
      const readJobPosting = vi.fn(async () => undefined);
      const source = deps({ findCatalogJobByUrl: async () => undefined, findCatalogJobByBoard, readJobPosting });
      const app = appWith({ search: q => runUniversalSearch(q, source) });
      const response = await request(app).get("/api/search").query({ q: link });
      expect(response.status).toBe(200);
      expect(findCatalogJobByBoard).toHaveBeenCalledExactlyOnceWith({ provider: "greenhouse", boardToken: "acme", externalId: "123" });
      expect(readJobPosting).not.toHaveBeenCalled();
      expect(searchResponseSchema.parse(response.body)).toMatchObject({
        kind: "job-link", query: link, companies: [{ slug: "acme", name: "Acme" }], jobLink: null,
        jobs: [{ id: row.id, companySlug: "acme", companyName: "Acme", title: row.title, applyUrl: row.applyUrl }],
      });
    });

    it("still accepts 200 characters of ordinary text", async () => {
      const q = "a".repeat(200);
      const response = await request(appWith()).get("/api/search").query({ q });
      expect(response.status).toBe(200);
      expect(searchResponseSchema.parse(response.body).query).toBe(q);
    });

    it.each([
      ["2,049-character posting", posting(2049)],
      ["201-character text", "a".repeat(201)],
      ["HTTP", "http://acme.com/jobs/123?x="],
      ["bare host", "acme.com/jobs/123?x="],
      ["root path", "https://acme.com/?x="],
      ["slash-only path", "https://acme.com///?x="],
      ["missing host", "https:///acme.com/jobs/123?x="],
      ["invalid port", "https://acme.com:bad/jobs/123?x="],
      ["credentials", "https://user:pass@acme.com/jobs/123?x="],
      ["space", "https://acme.com/jobs/one two?x="],
      ["control character", "https://acme.com/jobs/1\u00002?x="],
    ])("rejects long %s before dispatch and in the strict response", async (_reason, input) => {
      const q = input.padEnd(201, "x");
      const search = vi.fn((query: string) => runUniversalSearch(query, deps()));
      const response = await request(appWith({ search })).get("/api/search").query({ q });
      expect(response.status).toBe(400);
      expect(search).not.toHaveBeenCalled();
      expect(searchResponseSchema.safeParse({
        kind: "job-link", query: q, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok",
      }).success).toBe(false);
    });
  });

  it("rate limits one client and says when to retry", async () => {
    const app = appWith();
    let last = 0;
    for (let index = 0; index < 61; index += 1) last = (await request(app).get("/api/search?q=acme")).status;
    expect(last).toBe(429);
    const limited = await request(app).get("/api/search?q=acme");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("answers 503 when the directory is unavailable", async () => {
    const app = appWith({ search: async () => { throw new CompanyDirectoryUnavailableError(); } });
    const response = await request(app).get("/api/search?q=acme");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  describe("REACH-backend discovery witnesses (D-429)", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const candidate: DiscoveredCompany = { name: "Zeta", domain: "zeta.com", source: "wikidata" };
    const search = (q: string, clientKey?: string) => runUniversalSearch(q, deps({ discover: async () => ({ companies: [candidate], degraded: false }) }), clientKey);

    it("leaves the answer byte-identical while collection is off or no issuer is wired", async () => {
      const plain = await request(appWith({ search })).get("/api/search?q=zeta");
      const off = await request(appWith({ search, reachWitness: createReachWitnessIssuer({ enabled: () => false, root: () => "root", now: () => now }) })).get("/api/search?q=zeta");
      expect(plain.status).toBe(200);
      expect(off.text).toBe(plain.text);
      expect(searchResponseSchema.parse(plain.body).discovered).toEqual([candidate]);
    });

    it("signs each server-returned discovered candidate, and only those, while collection is on", async () => {
      const on = await request(appWith({ search, reachWitness: createReachWitnessIssuer({ enabled: () => true, root: () => "root", now: () => now }) })).get("/api/search?q=zeta");
      const body = searchResponseSchema.parse(on.body);
      expect(body.discovered).toHaveLength(1);
      expect(createReachSigner("root").verifyWitness(body.discovered[0]?.reachWitness ?? "", "zeta.com", now)).toBe("valid");
      expect(JSON.stringify(body.companies)).not.toContain("reachWitness");
    });
  });
});

describe("company-name typos in the universal search (SEARCH-company-typos, D-498)", () => {
  const stripeJob = job({ id: 41, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });

  it("answers a clear typo as a search for that company, its own jobs first, only when asked", async () => {
    const discover = vi.fn(async () => ({ companies: [], degraded: false }));
    const searchJobs = vi.fn(async (_q: string, _limit: number, _loc?: string, own?: readonly number[]) => own?.includes(stripe.id) ? [stripeJob] : []);
    const result = await runUniversalSearch("stirpe", deps({ discover, searchJobs }), "client", undefined, false, true);
    expect(result.correctedQuery).toBe("Stripe");
    expect(result.suggestions).toBeUndefined();
    expect(result.query).toBe("stirpe");
    expect(result.kind).toBe("company-name");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.jobs.map(hit => hit.id)).toEqual([41]);
    expect(discover).toHaveBeenLastCalledWith("Stripe", "client");
  });

  it("never corrects a real company's own name into a different listed company (#3328)", async () => {
    const zscaler = { name: "Zscaler", domain: "zscaler.com", source: "wikidata" as const };
    const discover = vi.fn(async (query: string) => ({ companies: query.toLowerCase() === "zscaler" ? [zscaler] : [], degraded: false }));
    const result = await runUniversalSearch("zscaler", deps({ discover, loadDirectory: async () => ({ companies: [company({ id: 9, slug: "scaler", name: "Scaler", domains: ["scaler.com"] })], presentIds: new Set<number>() }) }), "client", undefined, false, true);
    expect(result.correctedQuery).toBeUndefined();
    expect(result.companies).toEqual([]);
    expect(result.discovered.map(hit => hit.name)).toEqual(["Zscaler"]);
    expect(discover).toHaveBeenCalledTimes(1);
  });

  it.each(["initial", "corrected", "local"])("P0-search-500: the %s typo catalog failure degrades once without a repeated failed read", async phase => {
    const failure = new Error("private query and database details");
    const searchJobs = vi.fn(async (_q: string, _limit: number, location?: string, own?: readonly number[]) => {
      if (phase === "initial" || (phase === "corrected" && own?.includes(stripe.id)) || (phase === "local" && location)) throw failure;
      return [];
    });
    const result = await runUniversalSearch("stirpe", deps({ searchJobs }), undefined, "Bengaluru", true, true);
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "unavailable" });
    expect(result.correctedQuery).toBe("Stripe");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(searchJobs).toHaveBeenCalledTimes(phase === "initial" ? 1 : phase === "local" ? 2 : 3);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "catalog_read" });
    const event = vi.mocked(captureServerError).mock.calls[0];
    expect(event?.[0]).not.toBe(failure);
    expect(String(event?.[0])).not.toContain("private");
  });

  it("leaves the answer byte-identical when the caller did not ask, or asked for the exact words", async () => {
    for (const run of [() => runUniversalSearch("stirpe", deps()), () => runUniversalSearch("stirpe", deps(), undefined, undefined, false, false)]) {
      const result = await run();
      expect(result.companies).toEqual([]);
      expect("correctedQuery" in result || "suggestions" in result).toBe(false);
    }
  });

  it("offers up to three names when no one company is clearly meant, results unchanged", async () => {
    const acmd = company({ id: 5, slug: "acmd", name: "Acmd" });
    const acmf = company({ id: 6, slug: "acmf", name: "Acmf" });
    const result = await runUniversalSearch("acmz", deps({ loadDirectory: async () => ({ companies: [acmd, acmf], presentIds: new Set() }) }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBeUndefined();
    expect(result.suggestions).toEqual([{ slug: "acmd", name: "Acmd" }, { slug: "acmf", name: "Acmf" }]);
    expect(result.companies).toEqual([]);
  });

  it("never corrects a search whose words find jobs", async () => {
    const titled = job({ id: 7, title: "Stirpe Analyst" });
    const withJobs = await runUniversalSearch("stirpe", deps({ searchJobs: async () => [titled] }), undefined, undefined, false, true);
    expect(withJobs.correctedQuery).toBeUndefined();
    expect(withJobs.jobs.map(hit => hit.id)).toEqual([7]);
  });

  it("D-835: forgives a company typo beside role words and searches the corrected words", async () => {
    const stripeJob = job({ id: 51, title: "Software Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const searchJobs = vi.fn(async (q: string) => q === "Stripe software engineer" ? [stripeJob] : []);
    const result = await runUniversalSearch("stirpe software engineer", deps({ searchJobs }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("Stripe software engineer");
    // The typed query is still what the seeker sees and can undo.
    expect(result.query).toBe("stirpe software engineer");
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.id)).toEqual([51]);
    expect(searchJobs.mock.calls.at(-1)?.[0]).toBe("Stripe software engineer");
    // exact=1 ("Search instead") searches the typed words and never corrects.
    const exact = await runUniversalSearch("stirpe software engineer", deps({ searchJobs }), undefined, undefined, false, true, false, 0, true);
    expect(exact.correctedQuery).toBeUndefined();
    expect(exact.jobs).toEqual([]);
    // A search that names a listed company keeps its own literal answer (D-773).
    const named = await runUniversalSearch("stripe accountant", deps({ searchJobs }), undefined, undefined, false, true);
    expect(named.correctedQuery).toBeUndefined();
  });

  it("never replaces a real company match", async () => {
    const result = await runUniversalSearch("Stripe", deps(), undefined, undefined, false, true);
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.correctedQuery).toBeUndefined();
  });

  it("is asked for with typos=1 and switched off again with exact=1 on GET /api/search", async () => {
    const app = express();
    const search = vi.fn(async (q: string, key?: string, location?: string, details?: boolean, typos?: boolean) => runUniversalSearch(q, deps(), key, location, details, typos));
    registerSearchRoutes(app, { search });
    const corrected = await request(app).get("/api/search").query({ q: "stirpe", typos: "1" });
    expect(corrected.status).toBe(200);
    expect(corrected.body.correctedQuery).toBe("Stripe");
    const exact = await request(app).get("/api/search").query({ q: "stirpe", typos: "1", exact: "1" });
    expect(exact.body.correctedQuery).toBeUndefined();
    expect(exact.body.companies).toEqual([]);
    await request(app).get("/api/search").query({ q: "stirpe" });
    expect(search).toHaveBeenLastCalledWith("stirpe", expect.anything(), undefined);
    expect((await request(app).get("/api/search").query({ q: "stirpe", typos: "yes" })).status).toBe(400);
    expect((await request(app).get("/api/search").query({ q: "stirpe", exact: "0" })).status).toBe(400);
  });
});

describe("role-word typos in the universal search (SEARCH-role-typos)", () => {
  const softwareJob = job({ id: 61, title: "Software Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });

  it("answers a clear role-word typo as the corrected words and returns correctedQuery", async () => {
    const searchJobs = vi.fn(async (q: string) => q === "software engineer" ? [softwareJob] : []);
    const result = await runUniversalSearch("sofware engineer", deps({ searchJobs }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("software engineer");
    expect(result.query).toBe("sofware engineer");
    expect(result.kind).toBe("job-title");
    expect(result.jobs.map(hit => hit.id)).toEqual([61]);
    expect(searchJobs.mock.calls.at(-1)?.[0]).toBe("software engineer");
  });

  it("corrects a bare role-word typo and keeps exact=1 literal", async () => {
    const searchJobs = vi.fn(async (q: string) => q === "engineer" ? [softwareJob] : []);
    const result = await runUniversalSearch("enginer", deps({ searchJobs }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("engineer");
    expect(result.jobs.map(hit => hit.id)).toEqual([61]);
    const exact = await runUniversalSearch("enginer", deps({ searchJobs }), undefined, undefined, false, true, false, 0, true);
    expect(exact.correctedQuery).toBeUndefined();
    expect(exact.jobs).toEqual([]);
  });

  it("corrects a role typo beside a company typo and keeps the existing company correction", async () => {
    const searchJobs = vi.fn(async (q: string) => q === "Stripe engineer" ? [softwareJob] : []);
    const result = await runUniversalSearch("stirpe enginer", deps({ searchJobs }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("Stripe engineer");
    expect(result.jobs.map(hit => hit.id)).toEqual([61]);
    expect(searchJobs.mock.calls.at(-1)?.[0]).toBe("Stripe engineer");
    const existing = await runUniversalSearch("stirpe engineer", deps({ searchJobs }), undefined, undefined, false, true);
    expect(existing.correctedQuery).toBe("Stripe engineer");
  });

  it("leaves a non-typo query, a company name and a query that finds jobs unchanged", async () => {
    const plain = await runUniversalSearch("software engineer", deps({ searchJobs: async () => [softwareJob] }), undefined, undefined, false, true);
    expect(plain.correctedQuery).toBeUndefined();
    const named = await runUniversalSearch("stripe", deps(), undefined, undefined, false, true);
    expect(named.correctedQuery).toBeUndefined();
    const noJobs = await runUniversalSearch("sofware engineer", deps({ searchJobs: async () => [] }), undefined, undefined, false, true);
    expect(noJobs.correctedQuery).toBe("software engineer");
    expect(noJobs.suggestions).toBeUndefined();
  });

  it("is asked for with typos=1 and switched off again with exact=1 on GET /api/search", async () => {
    const app = express();
    const search = vi.fn(async (q: string, key?: string, location?: string, details?: boolean, typos?: boolean) => runUniversalSearch(q, deps({ searchJobs: async (text: string) => text === "software engineer" ? [softwareJob] : [] }), key, location, details, typos));
    registerSearchRoutes(app, { search });
    const corrected = await request(app).get("/api/search").query({ q: "sofware engineer", typos: "1" });
    expect(corrected.status).toBe(200);
    expect(corrected.body.correctedQuery).toBe("software engineer");
    expect(corrected.body.jobs).toHaveLength(1);
    const exact = await request(app).get("/api/search").query({ q: "sofware engineer", typos: "1", exact: "1" });
    expect(exact.body.correctedQuery).toBeUndefined();
    expect(exact.body.jobs).toEqual([]);
  });
});

describe("SEARCH-manger-typo: manger is a role-word typo, not the place Manger (universal search)", () => {
  const looseJob = job({ id: 62, title: "Product Marketing Lead", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
  const managerJob = job({ id: 63, title: "Product Manager", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });

  it.each([
    ["product manger", "product manager"],
    ["sales manger", "sales manager"],
    ["marketing manger", "marketing manager"],
    ["program manger", "program manager"],
    ["project manger", "project manager"],
    ["project managr", "project manager"],
  ])("answers %j as %j with no Manger locationResult", async (typed, corrected) => {
    const matchingJob = job({ id: 63, title: corrected.replace(/\b\w/g, letter => letter.toUpperCase()), companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const searchJobs = vi.fn(async (q: string) => q === corrected ? [matchingJob] : []);
    const result = await runUniversalSearch(typed, deps({ searchJobs }), undefined, undefined, true, true);
    expect(result.correctedQuery).toBe(corrected);
    expect(result.jobs.map(hit => hit.id)).toEqual([63]);
    expect(result.locationResult?.location).not.toBe("manger");
    expect(searchJobs.mock.calls.some(([q]) => q === corrected)).toBe(true);
  });

  it("forgives a clear role-word typo over a loose literal answer (jobs that match only part of the words)", async () => {
    const searchJobs = vi.fn(async (q: string) => q === "product manager" ? [managerJob] : q === "product manger" ? [looseJob] : []);
    const result = await runUniversalSearch("product manger", deps({ searchJobs }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("product manager");
    expect(result.jobs.map(hit => hit.id)).toEqual([63]);
    expect(searchJobs.mock.calls.some(([q]) => q === "product manager")).toBe(true);
  });

  it("keeps exact=1 literal and leaves the controls unchanged", async () => {
    const exact = await runUniversalSearch("product manger", deps({ searchJobs: async () => [] }), undefined, undefined, true, true, false, 0, true);
    expect(exact.correctedQuery).toBeUndefined();
    expect(exact.jobs).toEqual([]);
    expect(exact.locationResult?.location).not.toBe("manger");
    const sofware = await runUniversalSearch("sofware engineer", deps({ searchJobs: async () => [] }), undefined, undefined, false, true);
    expect(sofware.correctedQuery).toBe("software engineer");
    const bareManager = await runUniversalSearch("managr", deps({ searchJobs: async () => [] }), undefined, undefined, false, true);
    expect(bareManager.correctedQuery).toBe("manager");
  });
});

describe("issue #7865: a bare role-word typo is corrected before a company-name prefix typo (universal search)", () => {
  const deliveroo = company({ id: 7, slug: "deliveroo", name: "Deliveroo", domains: ["deliveroo.com"] });
  const withDeliveroo = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies: [acme, stripe, google, neutrinos, deliveroo], presentIds: new Set([acme.id]) }),
    ...over,
  });
  const designerJob = job({ id: 71, title: "Product Designer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
  const deliverooJob = job({ id: 72, title: "Senior Account Manager", companyId: deliveroo.id, companySlug: "deliveroo", companyName: "Deliveroo" });
  const catalog = (q: string) => q === "designer" || q === "ux designer" ? [designerJob] : q === "Deliveroo" ? [deliverooJob] : [];

  it.each([["desiner"], ["desiger"]])("answers %j as designer jobs, not Deliveroo's", async typed => {
    const searchJobs = vi.fn(async (q: string) => catalog(q));
    const result = await runUniversalSearch(typed, withDeliveroo({ searchJobs }), undefined, undefined, true, true);
    expect(result.correctedQuery).toBe("designer");
    expect(result.jobs.map(hit => hit.id)).toEqual([71]);
    expect(result.companies.map(hit => hit.slug)).not.toContain("deliveroo");
  });

  it("keeps the company correction for a real company typo and the controls", async () => {
    const searchJobs = vi.fn(async (q: string) => catalog(q));
    const deliverooTypo = await runUniversalSearch("delievroo", withDeliveroo({ searchJobs }), undefined, undefined, true, true);
    expect(deliverooTypo.correctedQuery).toBe("Deliveroo");
    const stirpe = await runUniversalSearch("stirpe", withDeliveroo(), undefined, undefined, true, true);
    expect(stirpe.correctedQuery).toBe("Stripe");
    const ux = await runUniversalSearch("ux desiner", withDeliveroo({ searchJobs }), undefined, undefined, true, true);
    expect(ux.correctedQuery).toBe("ux designer");
    const exact = await runUniversalSearch("desiner", withDeliveroo({ searchJobs }), undefined, undefined, true, true, false, 0, true);
    expect(exact.correctedQuery).toBeUndefined();
  });
});

describe("issue #3054: a pasted Ashby or Lever link finds its catalog job as the posting page or the application form", () => {
  const ashbyPosting = "https://jobs.ashbyhq.com/openai/0b7c2d5e-1f3a-4c8e-9d2b-6a1e5f4c3b2a";
  const leverPosting = "https://jobs.lever.co/palantir/5d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6";

  /** The production lookup over a fake catalog: the `inArray` spellings it sends are the only rows it can read. */
  async function lookup(stored: readonly CatalogJobRow[], pasted: string) {
    const sent: unknown[][] = [];
    const chain = {
      from: () => chain, innerJoin: () => chain, orderBy: () => chain,
      where(condition: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
        const params = new MySqlDialect().sqlToQuery(condition).params;
        sent.push(params);
        rows = stored.filter(row => params.includes(row.applyUrl));
        return chain;
      },
      limit: async () => rows,
    };
    let rows: readonly CatalogJobRow[] = [];
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue({ select: () => chain } as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      const result = await runUniversalSearch(pasted, deps({ findCatalogJobByUrl: createUniversalSearchDeps(async () => undefined).findCatalogJobByUrl }));
      return { ids: result.jobs.map(hit => hit.id), sent };
    } finally {
      getDb.mockRestore();
    }
  }

  it.each([
    ["an Ashby posting URL finds a row that still holds the old form URL", `${ashbyPosting}/application`, ashbyPosting],
    ["an Ashby form URL finds a row that now holds the posting URL", ashbyPosting, `${ashbyPosting}/application`],
    ["an Ashby posting URL finds a row holding the posting URL", ashbyPosting, ashbyPosting],
    ["a Lever posting URL finds a row that still holds the old /apply URL", `${leverPosting}/apply`, leverPosting],
    ["a Lever /apply URL finds a row that now holds the posting URL", leverPosting, `${leverPosting}/apply`],
  ])("%s", async (_name, storedUrl, pasted) => {
    const { ids } = await lookup([job({ id: 3054, title: "Research Engineer", applyUrl: storedUrl })], pasted);
    expect(ids).toEqual([3054]);
  });

  it("prefers the row that holds the exact pasted link over its counterpart", async () => {
    const { ids } = await lookup([
      job({ id: 1, title: "Research Engineer", applyUrl: `${ashbyPosting}/application`, publishedAt: "2026-12-10T00:00:00.000Z" }),
      job({ id: 2, title: "Research Engineer", applyUrl: ashbyPosting, publishedAt: "2026-11-10T00:00:00.000Z" }),
    ], ashbyPosting);
    expect(ids).toEqual([2]);
  });

  it("sends every www and trailing-slash spelling of both links, none cut off", async () => {
    const { sent } = await lookup([], ashbyPosting);
    expect(sent).toHaveLength(1);
    for (const base of [ashbyPosting, `${ashbyPosting}/application`]) {
      const www = base.replace("https://", "https://www.");
      for (const form of [base, `${base}/`, www, `${www}/`]) expect(sent[0]).toContain(form);
    }
  });

  it("never matches another job's form, nor a Greenhouse link's made-up counterpart", async () => {
    expect((await lookup([job({ id: 9, title: "Engineer", applyUrl: "https://jobs.ashbyhq.com/openai/other/application" })], ashbyPosting)).ids).toEqual([]);
    const greenhouse = "https://boards.greenhouse.io/acme/jobs/123";
    const { ids, sent } = await lookup([job({ id: 10, title: "Engineer", applyUrl: `${greenhouse}/application` })], greenhouse);
    expect(ids).toEqual([]);
    expect(sent[0]).not.toContain(`${greenhouse}/application`);
  });
});

describe("SEARCH-job-link-location: a pasted job link carries the location verdict", () => {
  const pasted = "https://stripe.com/jobs/search?gh_jid=8447237";
  const bengaluruJob = job({
    id: 8447237,
    title: "People Support Associate (Talent Mobility)",
    companyId: stripe.id,
    companySlug: "stripe",
    companyName: "Stripe",
    locations: ["Bengaluru"],
    applyUrl: pasted,
  });
  const usJob = job({
    id: 8447238,
    title: "People Support Associate (Talent Mobility)",
    companyId: stripe.id,
    companySlug: "stripe",
    companyName: "Stripe",
    locations: ["New York, NY"],
    applyUrl: pasted,
  });

  it("labels a pasted Bengaluru job link as matching India when location details are requested", async () => {
    const result = await runUniversalSearch(pasted, deps({ findCatalogJobByUrl: async () => bengaluruJob }), undefined, "India", true);
    expect(result.kind).toBe("job-link");
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]?.locationMatch).toBe(true);
    expect(result.locationResult).toEqual({ location: "India", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("labels a pasted US job link as outside India when location details are requested", async () => {
    const result = await runUniversalSearch(pasted, deps({ findCatalogJobByUrl: async () => usJob }), undefined, "India", true);
    expect(result.kind).toBe("job-link");
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]?.locationMatch).toBe(false);
    expect(result.locationResult).toEqual({ location: "India", state: "none" });
  });

  it("keeps the legacy shape without locationDetails or without a location", async () => {
    const source = deps({ findCatalogJobByUrl: async () => bengaluruJob });
    const withoutDetails = await runUniversalSearch(pasted, source, undefined, "India");
    expect(withoutDetails.jobs[0]).not.toHaveProperty("locationMatch");
    expect(withoutDetails).not.toHaveProperty("locationResult");
    const withoutLocation = await runUniversalSearch(pasted, source, undefined, undefined, true);
    expect(withoutLocation.jobs[0]).not.toHaveProperty("locationMatch");
    expect(withoutLocation).not.toHaveProperty("locationResult");
  });

  it("P0-search-500: a failed place resolver reports unavailable without a 500", async () => {
    const resolver = vi.spyOn(jobPlaces, "loadJobPlaceResolver").mockRejectedValue(new Error("place resolver failed"));
    try {
      const result = await runUniversalSearch(pasted, deps({ findCatalogJobByUrl: async () => bengaluruJob }), undefined, "India", true);
      expect(result.catalogState).toBe("unavailable");
      expect(result.locationResult).toEqual({ location: "India", state: "unavailable" });
      expect(searchResponseSchema.parse(result)).toEqual(result);
    } finally {
      resolver.mockRestore();
    }
  });
});

describe("SEARCH-description-words (D-597): a description can find the open jobs its words match", () => {
  const catalog = [
    job({ id: 1, title: "Payments Infrastructure" }),
    job({ id: 2, title: "Payments Analyst" }),
    job({ id: 3, title: "Infrastructure Engineer" }),
    job({ id: 4, title: "Product Designer" }),
    job({ id: 5, title: "Senior Product Designer" }),
    job({ id: 6, title: "AI Engineer" }),
    job({ id: 7, title: "Staff AI Engineer" }),
    job({ id: 8, title: "Cloud Security Engineer" }),
    job({ id: 9, title: "Accountant", companyId: stripe.id, companySlug: stripe.slug, companyName: stripe.name }),
    job({ id: 10, title: "Build Payments Infrastructure", closedAt: "2026-12-01T00:00:00.000Z" }),
    job({ id: 11, title: "Senior Payments Infrastructure Engineer" }),
  ];

  function fromCatalog(rows = catalog) {
    const ranked = (q: string, own?: readonly number[]) => searchCatalogJobs(rows, q, rows.length, new Set(own));
    const searchJobs = vi.fn(async (q: string, limit: number, location?: string, own?: readonly number[]) =>
      ranked(q, own).filter(row => !location || row.locations.includes(location)).slice(0, limit));
    const searchJobsPage = vi.fn(async (q: string, limit: number, offset: number, location?: string, own?: readonly number[]) => {
      const hits = ranked(q, own);
      const local = (row: CatalogJobRow) => location !== undefined && row.locations.includes(location);
      const nearby = hits.filter(local);
      const ordered = [...nearby, ...hits.filter(row => !local(row))];
      return { jobs: ordered.slice(offset, offset + limit), total: hits.length, ...(location ? { localTotal: nearby.length } : {}) };
    });
    const discover = vi.fn<UniversalSearchDeps["discover"]>(async () => ({ companies: [], degraded: false }));
    return { ...deps(), searchJobs, searchJobsPage, discover };
  }

  function api(source: UniversalSearchDeps) {
    const app = express();
    registerSearchRoutes(app, { search: (q, ...args) => runUniversalSearch(q, source, ...args) });
    return request(app).get("/api/search");
  }

  it.each([
    ["build payments infrastructure", "Payments Infrastructure", [1, 2, 3, 11]],
    ["build payments", "Payments", [1, 2, 11]],
    ["improve cloud security", "Cloud Security", [8]],
  ] as const)("%j leads with the strongest match without discovering a different phrase", async (query, strongest, eligible) => {
    const source = fromCatalog();
    const result = await runUniversalSearch(query, source);
    expect(result).toMatchObject({ query, kind: "job-title", catalogState: "ok", companies: [], discovered: [], jobLink: null });
    expect(result.jobs).not.toEqual([]);
    expect(result.jobs[0]?.title).toContain(strongest);
    for (const hit of result.jobs) expect(eligible).toContain(hit.id);
    expect(source.discover.mock.calls.length).toBeLessThanOrEqual(1);
    for (const [text] of source.discover.mock.calls) expect(text).toBe(query);
    expect(source.searchJobs.mock.calls.length).toBeLessThanOrEqual(2);
    for (const [, limit] of source.searchJobs.mock.calls) expect(limit).toBeLessThanOrEqual(SEARCH_JOB_LIMIT * 5);
    expect(source.searchJobsPage).not.toHaveBeenCalled();
  });

  it.each([
    ["payments infrastructure", [1, 11]],
    ["payments", [2, 1, 11]],
    ["infrastructure", [3, 11, 1]],
    ["product design", [4, 5]],
    ["ai engineer", [6, 7]],
    ["satellites", []],
  ] as const)("%j keeps the original order and needs no extra read", async (query, ids) => {
    const source = fromCatalog();
    const result = await runUniversalSearch(query, source);
    expect(result.jobs.map(hit => hit.id)).toEqual(ids);
    expect(source.searchJobs).toHaveBeenCalledTimes(1);
    expect(source.searchJobsPage).not.toHaveBeenCalled();
  });

  it.each(["build satellites", "improve cloud security at Stripe"])("keeps %j empty rather than dropping a required employer or inventing a match", async query => {
    expect(await runUniversalSearch(query, fromCatalog())).toMatchObject({ query, jobs: [], catalogState: "ok" });
  });

  it("keeps exact=1 literal on the public route", async () => {
    const source = fromCatalog();
    const query = "build payments";
    const response = await api(source).query({ q: query, exact: "1" }).expect(200);
    expect(searchResponseSchema.parse(response.body)).toMatchObject({ query, jobs: [], catalogState: "ok" });
    expect(source.searchJobs).toHaveBeenCalledTimes(1);
  });

  it("does not treat a catalog outage as a zero-match search", async () => {
    const source = fromCatalog();
    source.searchJobs.mockRejectedValue(new Error("catalog unavailable"));
    expect(await runUniversalSearch("build payments", source)).toMatchObject({ jobs: [], catalogState: "unavailable" });
    expect(source.searchJobs).toHaveBeenCalledTimes(1);
  });

  it("does not broaden an empty page past the last strict match", async () => {
    const source = fromCatalog();
    const result = await runUniversalSearch("payments infrastructure", source, undefined, undefined, false, false, false, 2);
    expect(result).toMatchObject({ jobs: [], total: 2, nextOffset: null });
    expect(source.searchJobsPage).toHaveBeenCalledTimes(1);
    expect(source.searchJobs).not.toHaveBeenCalled();
  });

  it("pages the recovered jobs in place-first order with the full counts and the original query", async () => {
    const source = fromCatalog(Array.from({ length: 45 }, (_, index) => job({
      id: index + 1, title: "Payments Engineer", locations: [index < 22 ? "Bengaluru" : "London"],
    })));
    const query = "build payments";
    const response = await api(source).query({ q: query, loc: "Bengaluru", locationDetails: "1", offset: 20 }).expect(200);
    const result = searchResponseSchema.parse(response.body);
    expect(result).toMatchObject({ query, total: 45, locationTotal: 22, nextOffset: 40, locationResult: { location: "Bengaluru", state: "matched" } });
    expect(result.jobs.map(hit => hit.id)).toEqual([2, 1, ...Array.from({ length: 18 }, (_, i) => 45 - i)]);
    expect(source.searchJobsPage.mock.calls.length).toBeLessThanOrEqual(2);
    for (const [, limit] of source.searchJobsPage.mock.calls) expect(limit).toBeLessThanOrEqual(SEARCH_JOB_LIMIT);
    expect(source.searchJobs).not.toHaveBeenCalled();
  });
});

describe("SEARCH-api-paging: opt-in offset, total and nextOffset on GET /api/search", () => {
  // 45 open jobs that all match "engineer", newest first by id (45 … 1).
  const catalog: CatalogJobRow[] = Array.from({ length: 45 }, (_, index) => job({
    id: index + 1,
    title: `Engineer ${index + 1}`,
    publishedAt: new Date(Date.UTC(2026, 10, 1 + index)).toISOString(),
  }));
  const ranked = catalog.slice().sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? "") || b.id - a.id);
  const ids = (rows: readonly CatalogJobRow[]) => rows.map(row => row.id);
  const paged = (over: Partial<UniversalSearchDeps> = {}) => deps({ searchJobs: async () => ranked, ...over });

  it("accepts offset as an integer or numeric string and refuses every other value with 400", async () => {
    expect(searchQuerySchema.safeParse({ q: "engineer", offset: 20 }).success).toBe(true);
    expect(searchQuerySchema.safeParse({ q: "engineer", offset: "20" }).success).toBe(true);
    for (const offset of [-1, 1.5, 1_000_001, "abc", "01", "1e3", null]) {
      expect(searchQuerySchema.safeParse({ q: "engineer", offset }).success).toBe(false);
    }
    expect(searchQuerySchema.safeParse({ q: "engineer", page: 2 }).success).toBe(false);
    const search = vi.fn(async (q: string, key?: string, location?: string, details?: boolean, typos?: boolean, locationDefault?: boolean, offset?: number) => runUniversalSearch(q, paged(), key, location, details, typos, locationDefault, offset));
    const app = express();
    registerSearchRoutes(app, { search });
    for (const offset of ["0", "20", "1000000"]) {
      const response = await request(app).get("/api/search").query({ q: "engineer", offset });
      expect(response.status).toBe(200);
      expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), undefined, false, false, false, Number(offset));
    }
    for (const offset of ["-1", "1.5", "abc", "01", "1000001", "1e3"]) {
      expect((await request(app).get("/api/search").query({ q: "engineer", offset })).status).toBe(400);
    }
    expect((await request(app).get("/api/search").query({ q: "engineer", page: "2" })).status).toBe(400);
    expect((await request(app).get("/api/search").query({ q: "engineer", typos: "1", offset: "20" })).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), undefined, false, true, false, 20);
  });

  it("offset=0 returns the same 20 jobs as the plain answer plus total and nextOffset", async () => {
    const plain = await runUniversalSearch("engineer", paged());
    expect(ids(plain.jobs)).toEqual(ids(ranked.slice(0, 20)));
    expect("total" in plain || "nextOffset" in plain).toBe(false);
    const first = await runUniversalSearch("engineer", paged(), undefined, undefined, false, false, false, 0);
    expect(ids(first.jobs)).toEqual(ids(plain.jobs));
    expect(first.total).toBe(45);
    expect(first.nextOffset).toBe(20);
    expect(searchResponseSchema.parse(first)).toEqual(first);
  });

  it("offset=20 returns the next 20 and a short last page has nextOffset null", async () => {
    const second = await runUniversalSearch("engineer", paged(), undefined, undefined, false, false, false, 20);
    expect(ids(second.jobs)).toEqual(ids(ranked.slice(20, 40)));
    expect(second.total).toBe(45);
    expect(second.nextOffset).toBe(40);
    const last = await runUniversalSearch("engineer", paged(), undefined, undefined, false, false, false, 40);
    expect(ids(last.jobs)).toEqual(ids(ranked.slice(40)));
    expect(last.jobs).toHaveLength(5);
    expect(last.total).toBe(45);
    expect(last.nextOffset).toBeNull();
    const past = await runUniversalSearch("engineer", paged(), undefined, undefined, false, false, false, 45);
    expect(past.jobs).toEqual([]);
    expect(past.total).toBe(45);
    expect(past.nextOffset).toBeNull();
    expect(searchResponseSchema.parse(last)).toEqual(last);
  });

  it("reads one bounded page through searchJobsPage and counts the eligible matches", async () => {
    const searchJobsPage = vi.fn(async (_q: string, _limit: number, offset: number) => ({ jobs: ranked.slice(offset, offset + 20), total: 45 }));
    const result = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, undefined, false, false, false, 20);
    expect(searchJobsPage).toHaveBeenCalledExactlyOnceWith("engineer", SEARCH_JOB_LIMIT, 20, undefined, []);
    expect(ids(result.jobs)).toEqual(ids(ranked.slice(20, 40)));
    expect(result.total).toBe(45);
    expect(result.nextOffset).toBe(40);
  });

  it("keeps place-first order and locationMatch on a page with a location", async () => {
    const local = job({ id: 101, title: "Engineer", locations: ["Bengaluru"], publishedAt: "2026-11-01T00:00:00.000Z" });
    const elsewhere = job({ id: 102, title: "Engineer", locations: ["London"], publishedAt: "2026-11-30T00:00:00.000Z" });
    const searchJobsPage = vi.fn(async () => ({ jobs: [local, elsewhere], total: 2, localTotal: 1 }));
    const result = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, "Bengaluru", true, false, false, 0);
    expect(ids(result.jobs)).toEqual([101, 102]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "matched" });
    expect(result.total).toBe(2);
    expect(result.nextOffset).toBeNull();
  });

  it("keeps a named company's own jobs first across pages", async () => {
    const coinbase = company({ id: 6, slug: "coinbase", name: "Coinbase" });
    const own = job({ id: 201, title: "Accountant", companyId: coinbase.id, companySlug: "coinbase", companyName: "Coinbase", publishedAt: "2026-10-01T00:00:00.000Z" });
    const mention = job({ id: 202, title: "Coinbase Partnerships Lead", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", publishedAt: "2026-12-01T00:00:00.000Z" });
    const searchJobsPage = vi.fn(async () => ({ jobs: [own, mention], total: 2 }));
    const result = await runUniversalSearch("Coinbase", deps({
      loadDirectory: async () => ({ companies: [acme, stripe, google, neutrinos, coinbase], presentIds: new Set<number>() }),
      searchJobsPage,
    }), undefined, undefined, false, false, false, 0);
    expect(ids(result.jobs)).toEqual([201, 202]);
    expect(searchJobsPage).toHaveBeenCalledWith("Coinbase", SEARCH_JOB_LIMIT, 0, undefined, [coinbase.id]);
  });

  it("pages a corrected typo search and keeps total and nextOffset", async () => {
    const stripeJob = job({ id: 41, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const searchJobs = vi.fn(async (_q: string, _limit: number, _loc?: string, own?: readonly number[]) => own?.includes(stripe.id) ? [stripeJob] : []);
    const result = await runUniversalSearch("stirpe", deps({ searchJobs }), undefined, undefined, false, true, false, 0);
    expect(result.correctedQuery).toBe("Stripe");
    expect(ids(result.jobs)).toEqual([41]);
    expect(result.total).toBe(1);
    expect(result.nextOffset).toBeNull();
  });

  it("keeps the URL answer's job and reports total and nextOffset when offset is sent", async () => {
    const exact = job({ id: 8447237, title: "People Support Associate", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", applyUrl: "https://stripe.com/jobs/search?gh_jid=8447237" });
    const source = deps({ findCatalogJobByUrl: async () => exact });
    const plain = await runUniversalSearch("https://stripe.com/jobs/search?gh_jid=8447237", source);
    expect(ids(plain.jobs)).toEqual([8447237]);
    expect("total" in plain || "nextOffset" in plain).toBe(false);
    const first = await runUniversalSearch("https://stripe.com/jobs/search?gh_jid=8447237", source, undefined, undefined, false, false, false, 0);
    expect(ids(first.jobs)).toEqual([8447237]);
    expect(first.total).toBe(1);
    expect(first.nextOffset).toBeNull();
    const past = await runUniversalSearch("https://stripe.com/jobs/search?gh_jid=8447237", source, undefined, undefined, false, false, false, 1);
    expect(past.jobs).toEqual([]);
    expect(past.total).toBe(1);
    expect(past.nextOffset).toBeNull();
  });

  it("builds the SQL rank expression from bound parameters, never typed SQL text", () => {
    const render = (query: string) => new MySqlDialect().sqlToQuery(searchRankSql(query, {
      title: sql`j.title`, locations: sql`j.locations`, companyName: sql`c.name`, companyId: sql`j.companyId`,
    }, [7]));
    const rendered = render("engineer");
    expect(rendered.sql).toContain("CASE");
    expect(rendered.sql).not.toContain("engineer");
    expect(rendered.params).toContain("engineer");
    expect(rendered.params).toContain(7);
    const hostile = render("x'); DROP TABLE jobs;--");
    expect(hostile.sql).not.toContain("DROP TABLE");
    expect(hostile.sql).not.toContain("x');");
  });

  it("orders the plain candidate read by the same SQL rank as the offset page read", async () => {
    const candidateOrders: SQL[][] = [];
    const pageOrders: SQL[][] = [];
    let orders = candidateOrders;
    const chain = (captured: SQL[][]) => {
      const node: Record<string, unknown> = {
        from: () => node,
        innerJoin: () => node,
        where: () => node,
        orderBy: (...expressions: SQL[]) => { captured.push(expressions); return node; },
        limit: () => node,
        offset: async () => [],
        then: (resolve: (value: unknown) => void) => resolve([]),
      };
      return node;
    };
    const fakeDb = {
      select(fields: Record<string, unknown>) {
        if (Object.keys(fields).length === 1 && "id" in fields) {
          return { from: () => ({ where: () => ({ limit: async () => [] }) }) };
        }
        if ("total" in fields) {
          const node: Record<string, unknown> = {
            from: () => node, innerJoin: () => node, where: () => node,
            then: (resolve: (value: unknown) => void) => resolve([{ total: 0, updatedAt: null }]),
          };
          return node;
        }
        return chain(orders);
      },
    };
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(fakeDb as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      orders = candidateOrders;
      await searchCatalogJobRows("engineer", SEARCH_JOB_LIMIT * 5);
      orders = pageOrders;
      await searchCatalogJobPage("engineer", SEARCH_JOB_LIMIT, 0);
    } finally {
      getDb.mockRestore();
    }
    const render = (statement: SQL) => new MySqlDialect().sqlToQuery(statement);
    const candidateSql = candidateOrders.flat().map(render);
    const pageSql = pageOrders.flat().map(render);
    const pageRank = pageSql.find(entry => entry.sql.includes("CASE"));
    expect(pageRank).toBeDefined();
    expect(candidateSql.some(entry => entry.sql === pageRank!.sql && JSON.stringify(entry.params) === JSON.stringify(pageRank!.params))).toBe(true);
  });

  it("SEARCH-employer-diversity (D-1270): the candidate and page reads order by the same employer round-robin", async () => {
    const candidateOrders: SQL[][] = [];
    const pageOrders: SQL[][] = [];
    let orders = candidateOrders;
    const chain = (captured: SQL[][]) => {
      const node: Record<string, unknown> = {
        from: () => node,
        innerJoin: () => node,
        where: () => node,
        orderBy: (...expressions: SQL[]) => { captured.push(expressions); return node; },
        limit: () => node,
        offset: async () => [],
        then: (resolve: (value: unknown) => void) => resolve([]),
      };
      return node;
    };
    const fakeDb = {
      select(fields: Record<string, unknown>) {
        if (Object.keys(fields).length === 1 && "id" in fields) {
          return { from: () => ({ where: () => ({ limit: async () => [] }) }) };
        }
        if ("total" in fields) {
          const node: Record<string, unknown> = {
            from: () => node, innerJoin: () => node, where: () => node,
            then: (resolve: (value: unknown) => void) => resolve([{ total: 0, updatedAt: null }]),
          };
          return node;
        }
        return chain(orders);
      },
    };
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(fakeDb as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      orders = candidateOrders;
      await searchCatalogJobRows("engineer", SEARCH_JOB_LIMIT * 5);
      orders = pageOrders;
      await searchCatalogJobPage("engineer", SEARCH_JOB_LIMIT, 0);
    } finally {
      getDb.mockRestore();
    }
    const render = (statement: SQL) => new MySqlDialect().sqlToQuery(statement);
    const employerRank = (entries: ReturnType<typeof render>[]) =>
      entries.find(entry => entry.sql.includes("ROW_NUMBER() OVER (PARTITION BY") && entry.sql.includes("companyId") && entry.sql.includes("ORDER BY"));
    const candidateRank = employerRank(candidateOrders.flat().map(render));
    const pageRank = employerRank(pageOrders.flat().map(render));
    expect(candidateRank).toBeDefined();
    expect(pageRank).toBeDefined();
    expect(candidateRank!.sql).toBe(pageRank!.sql);
    expect(JSON.stringify(candidateRank!.params)).toBe(JSON.stringify(pageRank!.params));
  });
});

describe("SEARCH-location-total: opt-in locationTotal on GET /api/search (D-788)", () => {
  const local = job({ id: 101, title: "Engineer", locations: ["Bengaluru"], publishedAt: "2026-11-01T00:00:00.000Z" });
  const elsewhere = job({ id: 102, title: "Engineer", locations: ["London"], publishedAt: "2026-11-30T00:00:00.000Z" });

  it("offset=0 with loc and a page read returning localTotal answers total and locationTotal", async () => {
    const searchJobsPage = vi.fn(async () => ({ jobs: [local, elsewhere], total: 11876, localTotal: 545 }));
    const result = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, "India", true, false, false, 0);
    expect(result.total).toBe(11876);
    expect(result.locationTotal).toBe(545);
    expect(result.nextOffset).toBe(2);
    expect(result.locationResult).toEqual({ location: "India", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("has no locationTotal without loc or without offset", async () => {
    const searchJobsPage = vi.fn(async () => ({ jobs: [local, elsewhere], total: 11876, localTotal: 545 }));
    const noLocation = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, undefined, false, false, false, 0);
    expect("locationTotal" in noLocation).toBe(false);
    expect(noLocation.total).toBe(11876);
    const plain = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, "India", true);
    expect("locationTotal" in plain).toBe(false);
    expect("total" in plain).toBe(false);
  });

  it("refuses a locationTotal above total in the schema", () => {
    const base = {
      kind: "job-title" as const,
      query: "engineer",
      companies: [],
      discovered: [],
      jobLink: null,
      jobs: [],
      catalogState: "ok" as const,
      total: 10,
      nextOffset: null,
    };
    expect(searchResponseSchema.safeParse({ ...base, locationTotal: 10 }).success).toBe(true);
    expect(searchResponseSchema.safeParse({ ...base, locationTotal: 11 }).success).toBe(false);
    expect(searchResponseSchema.safeParse({ ...base, locationTotal: -1 }).success).toBe(false);
  });
});

describe("D-755/D-452 (8): list-level freshness", () => {
  it("returns the catalog snapshot's newest source fetch time with the job hits and omits it when absent", async () => {
    const timed = await runUniversalSearch("product designer", deps({
      searchJobs: async () => [job({ id: 1, title: "Product Designer", updatedAt: "2026-12-19T14:40:00.000Z" })],
    }));
    expect(timed.updatedAt).toBe("2026-12-19T14:40:00.000Z");
    expect(searchResponseSchema.parse(timed)).toEqual(timed);
    const plain = await runUniversalSearch("product designer", deps({
      searchJobs: async () => [job({ id: 1, title: "Product Designer" })],
    }));
    expect("updatedAt" in plain).toBe(false);
  });

  it("carries the page read's updatedAt on a paged search", async () => {
    const searchJobsPage = vi.fn(async () => ({
      jobs: [job({ id: 1, title: "Engineer" })], total: 1, updatedAt: "2026-12-19T14:40:00.000Z",
    }));
    const result = await runUniversalSearch("engineer", deps({ searchJobsPage }), undefined, undefined, false, false, false, 0);
    expect(result.updatedAt).toBe("2026-12-19T14:40:00.000Z");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("carries the source fetch time of an exact catalog job-link answer", async () => {
    const exact = job({
      id: 8447237, title: "People Support Associate", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe",
      applyUrl: "https://stripe.com/jobs/search?gh_jid=8447237", updatedAt: "2026-12-19T14:40:00.000Z",
    });
    const result = await runUniversalSearch("https://stripe.com/jobs/search?gh_jid=8447237", deps({ findCatalogJobByUrl: async () => exact }));
    expect(result.updatedAt).toBe("2026-12-19T14:40:00.000Z");
  });

  it("accepts an ISO updatedAt in the strict schema and refuses a malformed one", () => {
    const base = { kind: "job-title", query: "engineer", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" };
    expect(searchResponseSchema.parse({ ...base, updatedAt: "2026-12-19T14:40:00.000Z" }).updatedAt).toBe("2026-12-19T14:40:00.000Z");
    for (const updatedAt of ["yesterday", "2026-12-19", 1766155200000, null]) {
      expect(searchResponseSchema.safeParse({ ...base, updatedAt }).success).toBe(false);
    }
  });

  it("words the updated line in minutes, hours and days and shows nothing without a time", () => {
    const now = new Date("2026-12-19T14:52:00.000Z");
    expect(searchListUpdatedLabel("2026-12-19T14:40:00.000Z", now)).toBe("Updated 12 min ago");
    expect(searchListUpdatedLabel("2026-12-19T14:51:30.000Z", now)).toBe("Updated just now");
    expect(searchListUpdatedLabel("2026-12-19T11:40:00.000Z", now)).toBe("Updated 3 hours ago");
    expect(searchListUpdatedLabel("2026-12-19T13:40:00.000Z", now)).toBe("Updated 1 hour ago");
    expect(searchListUpdatedLabel("2026-12-17T14:40:00.000Z", now)).toBe("Updated 2 days ago");
    expect(searchListUpdatedLabel("2026-12-18T14:40:00.000Z", now)).toBe("Updated 1 day ago");
    expect(searchListUpdatedLabel(undefined, now)).toBeNull();
    expect(searchListUpdatedLabel(null, now)).toBeNull();
    expect(searchListUpdatedLabel("not-a-date", now)).toBeNull();
  });
});

describe("D-759 SEARCH-split-query-handoff: the split words travel with the location verdict", () => {
  const local = job({ id: 301, title: "Engineer", locations: ["Bengaluru"] });
  const elsewhere = job({ id: 302, title: "Engineer", locations: ["London"] });
  const reads = () => vi.fn(async (_q: string, _limit: number, location?: string) => location ? [local] : [elsewhere]);

  it("returns the words the server searched when it split an inline place", async () => {
    const searchJobs = reads();
    const result = await runUniversalSearch("Engineer in Bengaluru", deps({ searchJobs }), undefined, "India", true, false, true);
    expect(result).toHaveProperty("locationResult", { location: "Bengaluru", state: "matched", query: "Engineer" });
    expect(searchJobs).toHaveBeenCalledWith("Engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("omits query when no inline split happened", async () => {
    const explicit = await runUniversalSearch("engineer", deps({ searchJobs: reads() }), undefined, "India", true, false, true);
    expect(explicit).toHaveProperty("locationResult", { location: "India", state: "matched" });
    expect(explicit.locationResult).not.toHaveProperty("query");
    const noLocation = await runUniversalSearch("engineer", deps({ searchJobs: reads() }), undefined, undefined, true);
    expect(noLocation).not.toHaveProperty("locationResult");
  });

  it("validates the optional query strictly", async () => {
    const result = await runUniversalSearch("product manager", deps());
    expect(searchResponseSchema.safeParse({ ...result, locationResult: { location: "Bengaluru", state: "none", query: "Engineer" } }).success).toBe(true);
    for (const query of ["", "  ", "x".repeat(201), 7, null]) {
      expect(searchResponseSchema.safeParse({ ...result, locationResult: { location: "Bengaluru", state: "none", query } }).success).toBe(false);
    }
  });
});

// SEARCH-board-job-link (D-763): a pasted Greenhouse board link answers with its open catalog job and
// company through the (provider, boardToken, externalId) lookup the preview route uses, before the posting read.
describe("SEARCH-board-job-link (D-763): a pasted Greenhouse board link finds its open catalog job", () => {
  const stripeJob = job({
    id: 491182, title: "Head of Specialist Solutions Architecture, Revenue Suite (Billing)",
    companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Bengaluru"],
    applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511", updatedAt: "2026-12-19T14:40:00.000Z",
  });
  const spacexJob = job({
    id: 9001, title: "Integration Engineer", companyId: google.id, companySlug: "google", companyName: "Google",
    locations: ["Hawthorne, CA"], applyUrl: "https://boards.greenhouse.io/spacex/jobs/8994268002?gh_jid=8994268002",
  });

  it.each([
    ["the Stripe board link", "https://boards.greenhouse.io/stripe/jobs/8467511", { provider: "greenhouse", boardToken: "stripe", externalId: "8467511" }, stripeJob],
    ["the Stripe board link with ?gh_jid=", "https://boards.greenhouse.io/stripe/jobs/8467511?gh_jid=8467511", { provider: "greenhouse", boardToken: "stripe", externalId: "8467511" }, stripeJob],
    ["the job-boards host", "https://job-boards.greenhouse.io/spacex/jobs/8994268002", { provider: "greenhouse", boardToken: "spacex", externalId: "8994268002" }, spacexJob],
    ["a stored board URL with ?gh_jid=", "https://boards.greenhouse.io/spacex/jobs/8994268002", { provider: "greenhouse", boardToken: "spacex", externalId: "8994268002" }, spacexJob],
  ] as const)("answers %s with its catalog job and company", async (_name, pasted, expectedInput, row) => {
    const findCatalogJobByBoard = vi.fn(async () => row);
    const result = await runUniversalSearch(pasted, deps({ findCatalogJobByBoard, loadDirectory: async () => snapshot([row.companyId]) }));
    expect(findCatalogJobByBoard).toHaveBeenCalledWith(expectedInput);
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(result.kind).toBe("job-link");
    expect(result.jobs).toEqual([{
      id: row.id, companySlug: row.companySlug, companyName: row.companyName, title: row.title,
      locations: row.locations, applyUrl: row.applyUrl, publishedAt: row.publishedAt, level: row.level,
      referrerPresence: "present",
    }]);
    expect(result.companies.map(hit => hit.slug)).toEqual([row.companySlug]);
    expect(result.companies[0]?.referrerPresence).toBe("present");
    expect(result.jobLink).toBeNull();
  });

  it("carries the source fetch time and the location verdict of the board-link catalog job", async () => {
    const source = deps({ findCatalogJobByBoard: async () => stripeJob });
    const timed = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", source);
    expect(timed.updatedAt).toBe("2026-12-19T14:40:00.000Z");
    const located = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", source, undefined, "India", true);
    expect(located.jobs[0]?.locationMatch).toBe(true);
    expect(located.locationResult).toEqual({ location: "India", state: "matched" });
    expect(searchResponseSchema.parse(located)).toEqual(located);
  });

  it("keeps the exact applyUrl match first and never asks the board lookup", async () => {
    const exact = job({ id: 7, title: "Product Designer", applyUrl: "https://boards.greenhouse.io/acme/jobs/123" });
    const findCatalogJobByBoard = vi.fn(async () => stripeJob);
    const result = await runUniversalSearch("https://boards.greenhouse.io/acme/jobs/123", deps({ findCatalogJobByUrl: async () => exact, findCatalogJobByBoard }));
    expect(result.jobs.map(hit => hit.id)).toEqual([7]);
    expect(findCatalogJobByBoard).not.toHaveBeenCalled();
  });

  it("falls back to the posting read when the board holds no open job for the link", async () => {
    const readJobPosting = vi.fn(async () => undefined);
    const findCatalogJobByBoard = vi.fn(async () => null);
    const result = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", deps({ findCatalogJobByBoard, readJobPosting }));
    expect(findCatalogJobByBoard).toHaveBeenCalledWith({ provider: "greenhouse", boardToken: "stripe", externalId: "8467511" });
    expect(readJobPosting).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe("job-link");
    expect(result.jobs).toEqual([]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("never asks the board lookup for a forbidden host, a board root or with the catalog switched off", async () => {
    const findCatalogJobByBoard = vi.fn(async () => stripeJob);
    await runUniversalSearch("https://www.linkedin.com/jobs/view/123", deps({ findCatalogJobByBoard }));
    await runUniversalSearch("https://boards.greenhouse.io/stripe", deps({ findCatalogJobByBoard }));
    const off = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", deps({ findCatalogJobByBoard, catalogEnabled: () => false }));
    expect(findCatalogJobByBoard).not.toHaveBeenCalled();
    expect(off.jobs).toEqual([]);
  });

  it("marks the catalog unavailable and reports once when the board lookup fails", async () => {
    const readJobPosting = vi.fn(async () => undefined);
    const result = await runUniversalSearch("https://boards.greenhouse.io/stripe/jobs/8467511", deps({
      findCatalogJobByBoard: async () => { throw new Error("private database detail"); },
      readJobPosting,
    }));
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "catalog_read" });
  });

  it("wires the production board lookup into the search deps", () => {
    expect(typeof createUniversalSearchDeps(async () => undefined).findCatalogJobByBoard).toBe("function");
  });
});

describe("SEARCH-tech-skill-queries (D-775): technical skills stay distinct on every search surface", () => {
  const render = (statement: Parameters<MySqlDialect["sqlToQuery"]>[0]) => new MySqlDialect().sqlToQuery(statement);
  const asJavaScript = (pattern: string) => new RegExp(pattern.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");
  const capgemini = company({ id: 21, slug: "capgemini", name: "Capgemini" });
  const cognizant = company({ id: 22, slug: "cognizant", name: "Cognizant" });
  const coinbase = company({ id: 23, slug: "coinbase", name: "Coinbase" });
  const netgear = company({ id: 24, slug: "netgear", name: "Netgear" });
  const directory: DirectorySnapshot = {
    companies: [acme, stripe, google, neutrinos, capgemini, cognizant, coinbase, netgear],
    presentIds: new Set<number>(),
  };
  const skillCatalog: CatalogJobRow[] = [
    job({ id: 301, title: "Senior C++ Developer" }),
    job({ id: 302, title: "CPP Engineer" }),
    job({ id: 303, title: "C# Developer" }),
    job({ id: 304, title: "CSharp Engineer" }),
    job({ id: 305, title: "Executive Assistant - C Suite" }),
    job({ id: 306, title: "Creative Director" }),
    job({ id: 307, title: "Product Manager" }),
    job({ id: 308, title: "C Developer" }),
    job({ id: 309, title: "Senior .NET Developer" }),
    job({ id: 310, title: "DotNet Engineer" }),
    job({ id: 311, title: "ASP.NET Developer" }),
    job({ id: 312, title: "Senior Network Engineer - Wifi Architect" }),
    job({ id: 313, title: "Netflix Engineer" }),
    job({ id: 314, title: "Automation Engineer - Networking" }),
    job({ id: 315, title: "Node.js Developer" }),
    job({ id: 316, title: "Node JS Engineer" }),
    job({ id: 317, title: "NodeJS Developer" }),
    job({ id: 318, title: "Node Developer" }),
    job({ id: 319, title: "Next.js Developer" }),
  ];
  const reads = vi.fn(async (query: string, _limit: number) => skillCatalog.filter(row =>
    rankJobTitle(row.title, row.locations, query, row.companyName) !== undefined));
  const world = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => directory,
    searchJobs: reads,
    ...over,
  });
  const titlesFor = async (query: string) => (await runUniversalSearch(query, world())).jobs.map(hit => hit.title).sort();

  it("answers C++ with C++/CPP jobs only and no C-suite company or title", async () => {
    const result = await runUniversalSearch("C++", world());
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.title).sort()).toEqual(["CPP Engineer", "Senior C++ Developer"]);
    expect(result.jobs.map(hit => hit.title)).not.toContain("Executive Assistant - C Suite");
    expect(result.jobs.map(hit => hit.title)).not.toContain("C# Developer");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("answers C# with C#/CSharp jobs only and no C-suite company or title", async () => {
    const result = await runUniversalSearch("C#", world());
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.title).sort()).toEqual(["C# Developer", "CSharp Engineer"]);
  });

  it("answers .NET with .NET/DotNet/ASP.NET jobs only, never Network roles or Netgear", async () => {
    const result = await runUniversalSearch(".NET", world());
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.jobs.map(hit => hit.title).sort()).toEqual(["ASP.NET Developer", "DotNet Engineer", "Senior .NET Developer"]);
    expect(result.jobs.map(hit => hit.title)).not.toContain("Senior Network Engineer - Wifi Architect");
    expect(result.jobs.map(hit => hit.title)).not.toContain("Automation Engineer - Networking");
  });

  it("keeps every skill and role term AND-ed in the universal search", async () => {
    expect(await titlesFor("C++ developer")).toEqual(["CPP Engineer", "Senior C++ Developer"]);
    expect(await titlesFor("C# developer")).toEqual(["C# Developer", "CSharp Engineer"]);
    expect(await titlesFor(".NET developer")).toEqual(["ASP.NET Developer", "DotNet Engineer", "Senior .NET Developer"]);
    expect(await titlesFor("Node.js developer")).toEqual(["Node JS Engineer", "Node.js Developer", "NodeJS Developer"]);
  });

  it("matches nodejs and Node JS to the same Node.js titles", async () => {
    expect(rankJobTitle("Node.js Developer", [], "nodejs")).toBeDefined();
    expect(rankJobTitle("Node JS Developer", [], "Node.js")).toBeDefined();
    expect(await titlesFor("nodejs")).toEqual(["Node JS Engineer", "Node.js Developer", "NodeJS Developer"]);
    expect(await titlesFor("Node JS")).toEqual(["Node JS Engineer", "Node.js Developer", "NodeJS Developer"]);
    expect(await titlesFor("Node.js")).toEqual(["Node JS Engineer", "Node.js Developer", "NodeJS Developer"]);
  });

  it("gives the database the same whole-token patterns for skill queries", () => {
    const patternsFor = (query: string) => {
      const statement = titleTermsSql(query, sql`j.title`, sql`c.name`);
      if (!statement) throw new Error("expected a predicate");
      const rendered = render(statement);
      expect(rendered.sql).not.toContain(query);
      return rendered.params.map(pattern => asJavaScript(String(pattern)));
    };
    const cplusplus = patternsFor("C++");
    for (const title of ["Senior C++ Developer", "CPP Engineer", "C++"]) {
      expect(cplusplus.some(pattern => pattern.test(title)), title).toBe(true);
    }
    for (const title of ["C# Developer", "Executive Assistant - C Suite", "Creative Director", "C Developer", "c"]) {
      expect(cplusplus.some(pattern => pattern.test(title)), title).toBe(false);
    }
    const csharp = patternsFor("C#");
    expect(csharp.some(pattern => pattern.test("C# Developer"))).toBe(true);
    expect(csharp.some(pattern => pattern.test("C++ Developer"))).toBe(false);
    expect(csharp.some(pattern => pattern.test("C Suite"))).toBe(false);
    const dotnet = patternsFor(".NET");
    for (const title of [".NET Developer", "DotNet Engineer", "ASP.NET Developer"]) {
      expect(dotnet.some(pattern => pattern.test(title)), title).toBe(true);
    }
    for (const title of ["Senior Network Engineer", "Netflix Engineer", "Automation Engineer - Networking"]) {
      expect(dotnet.some(pattern => pattern.test(title)), title).toBe(false);
    }
    const node = patternsFor("nodejs");
    expect(node.some(pattern => pattern.test("Node.js Developer"))).toBe(true);
    expect(node.some(pattern => pattern.test("Node JS Developer"))).toBe(true);
    expect(node.some(pattern => pattern.test("NodeJS Developer"))).toBe(true);
    expect(node.some(pattern => pattern.test("Node Developer"))).toBe(false);
  });

  it("canonicalizes technical skills in the SQL rank expression from bound parameters", () => {
    const renderRank = (query: string) => render(searchRankSql(query, {
      title: sql`j.title`, locations: sql`j.locations`, companyName: sql`c.name`, companyId: sql`j.companyId`,
    }, []));
    const cplusplus = renderRank("C++");
    expect(cplusplus.sql).not.toContain("C++");
    expect(cplusplus.params).toContain("cplusplus");
    expect(cplusplus.params.some(value => typeof value === "string" && value.includes("c[+][+]"))).toBe(true);
    const dotnet = renderRank(".NET");
    expect(dotnet.sql).not.toContain(".NET");
    expect(dotnet.params).toContain("dotnet");
    expect(dotnet.params).not.toContain("net*");
    const node = renderRank("nodejs");
    expect(node.params).toContain("nodejs");
  });

  it("keeps a plain one-letter query and existing role searches unchanged", async () => {
    expect(rankJobTitle("Executive Assistant - C Suite", [], "c")).toBeDefined();
    expect(rankJobTitle("Product Manager", [], "c")).toBeUndefined();
    expect(rankJobTitle("Senior Product Manager", [], "sr pm")).toBe(3);
  });
});

describe("SEARCH-employment-type-query (D-789): part time and full time are not a trailing place", () => {
  const partTimeJob = job({ id: 601, title: "Part Time - Advanced Practice Provider", locations: ["Remote"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const fullTimeJob = job({ id: 602, title: "Full Time Nurse Practitioner", locations: ["Remote"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });

  it.each([
    ["part time", "part_time", partTimeJob],
    ["full time", "full_time", fullTimeJob],
  ] as const)("D-789/D-812: q=%j sets the %s filter with no location split or locationResult.query", async (typed, employmentType, hit) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, filter?: string) => filter ? [hit] : []);
    const result = await runUniversalSearch(typed, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[5]).toBe(employmentType);
    expect(result.splitEmploymentType).toBe(employmentType);
    expect(result.jobs.map(row => row.id)).toEqual([hit.id]);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-789/D-812: part time in India splits the place India and sets the part_time filter", async () => {
    const indiaJob = job({ id: 603, title: "Part Time - Advanced Practice Provider", locations: ["India"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, employmentType?: string) => employmentType ? [indiaJob] : []);
    const result = await runUniversalSearch("part time in India", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[2]).toBe("India");
    expect(reads.mock.calls[0]?.[5]).toBe("part_time");
    expect(result.splitEmploymentType).toBe("part_time");
    expect(result).toHaveProperty("locationResult", { location: "India", state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });
});

describe("SEARCH-new-grad-query (D-810): new grad is a job title, not Grad or Mérida", () => {
  const newGradJob = job({ id: 701, title: "New Grad Software Engineer", locations: ["United States"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });

  it("D-810: q=new grad searches the typed words as a job title with no Grad split", async () => {
    const reads = vi.fn(async () => [newGradJob]);
    const result = await runUniversalSearch("new grad", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("new grad", SEARCH_JOB_LIMIT * 5);
    expect(result.kind).toBe("job-title");
    expect(result.jobs.map(row => row.id)).toEqual([newGradJob.id]);
    expect(result).not.toHaveProperty("locationResult");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-810: q=new grad&loc=United States keeps the explicit location", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [newGradJob] : []);
    const result = await runUniversalSearch("new grad", deps({ searchJobs: reads }), undefined, "United States", true);
    expect(reads).toHaveBeenCalledWith("new grad", SEARCH_JOB_LIMIT * 5, "United States");
    expect(result.jobs.map(row => row.id)).toEqual([newGradJob.id]);
    expect(result.locationResult).toMatchObject({ location: "United States", state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-810: q=new grad in india still splits the place India", async () => {
    const indiaJob = job({ id: 702, title: "New Grad Software Engineer", locations: ["India"], companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [indiaJob] : []);
    const result = await runUniversalSearch("new grad in india", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("new grad", SEARCH_JOB_LIMIT * 5, "india");
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched", query: "new grad" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });
});

describe("SEARCH-leading-place-query (D-815): a leading place plus role words searches that place's jobs", () => {
  const londonEngineer = job({ id: 901, title: "Software Engineer", locations: ["London"], workMode: "onsite" });
  const bengaluruEngineer = job({ id: 902, title: "Software Engineer", locations: ["Bengaluru"], workMode: "onsite" });
  const newYorkEngineer = job({ id: 903, title: "Software Engineer", locations: ["New York"], workMode: "onsite" });
  const indiaDesigner = job({ id: 904, title: "Designer", locations: ["India"], workMode: "hybrid" });
  const catalog = [londonEngineer, bengaluruEngineer, newYorkEngineer, indiaDesigner];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });
  const matchingJobs = (q: string, _limit?: number, location?: string) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return catalog.filter(row => words.every(word => row.title.toLowerCase().includes(word))
      && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase())));
  };

  it.each([
    ["london engineer", "engineer", "london", 901],
    ["bengaluru software engineer", "software engineer", "bengaluru", 902],
    ["new york engineer", "engineer", "new york", 903],
    ["india designer", "designer", "india", 904],
  ] as const)("%j searches %j in %j and answers its jobs", async (queryText, words, place, id) => {
    const reads = vi.fn(async (q: string, limit: number, location?: string) => matchingJobs(q, limit, location));
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place);
    expect(result.locationResult).toMatchObject({ location: place, query: words });
    expect(result.jobs[0]?.id).toBe(id);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("composes the leading place with the job-search-word strip", async () => {
    const reads = vi.fn(async (q: string, limit: number, location?: string) => matchingJobs(q, limit, location));
    const result = await runUniversalSearch("london engineer jobs", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitQuery).toBe("engineer");
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
    expect(result.jobs[0]?.id).toBe(901);
  });

  it("lets the typed leading place win over a saved location, with or without location details (D-1057)", async () => {
    const reads = vi.fn(async (q: string, limit: number, location?: string) => matchingJobs(q, limit, location));
    const result = await runUniversalSearch("london engineer", searchDeps({ searchJobs: reads }), undefined, "India", true);
    expect(result).toHaveProperty("locationResult", { location: "london", state: "matched", query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
    const readsAgain = vi.fn(async (q: string, limit: number, location?: string) => matchingJobs(q, limit, location));
    const plain = await runUniversalSearch("london engineer", searchDeps({ searchJobs: readsAgain }), undefined, "India");
    expect(plain.locationResult).toBeUndefined();
    expect(readsAgain).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
  });

  it("lets the leading place win over the connection's country default (locDefault=1)", async () => {
    const reads = vi.fn(async (q: string, limit: number, location?: string) => matchingJobs(q, limit, location));
    const result = await runUniversalSearch("london engineer", searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.locationResult).toMatchObject({ location: "london", query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
  });

  it("keeps a company whose name starts with a place and no-place queries unchanged", async () => {
    const companyReads = vi.fn(async () => catalog);
    const company = await runUniversalSearch("London Stock Exchange", searchDeps({ searchJobs: companyReads }), undefined, undefined, true);
    expect(company.locationResult).toBeUndefined();
    expect(companyReads.mock.calls[0]?.[0]).toBe("London Stock Exchange");
    const plainReads = vi.fn(async () => catalog);
    const plain = await runUniversalSearch("engineer", searchDeps({ searchJobs: plainReads }), undefined, undefined, true);
    expect(plain.locationResult).toBeUndefined();
    expect(plainReads.mock.calls[0]?.[0]).toBe("engineer");
  });
});

describe("SEARCH-employment-type-jobs-query (D-812): bare employment-type phrases apply the employmentType filter", () => {
  const fullTimeJob = job({ id: 901, title: "Platform Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const partTimeJob = job({ id: 902, title: "Advocate", companyId: acme.id, companySlug: "acme", companyName: "Acme" });

  it.each([
    ["full-time", "full_time", fullTimeJob],
    ["full time", "full_time", fullTimeJob],
    ["fulltime", "full_time", fullTimeJob],
    ["part-time", "part_time", partTimeJob],
    ["part time", "part_time", partTimeJob],
    ["parttime", "part_time", partTimeJob],
    ["contract", "contract", fullTimeJob],
    ["contract jobs", "contract", fullTimeJob],
    ["temporary", "temporary", fullTimeJob],
    ["temp", "temporary", fullTimeJob],
    ["internship", "internship", fullTimeJob],
    ["internships", "internship", fullTimeJob],
  ] as const)("D-812: %j searches employmentType=%s with no title words and returns splitEmploymentType", async (typed, employmentType, hit) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string) => [hit]);
    const result = await runUniversalSearch(typed, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitEmploymentType).toBe(employmentType);
    expect(result.splitQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[5]).toBe(employmentType);
    expect(result.jobs.map(row => row.id)).toEqual([hit.id]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-812: pages the filtered results with the same employmentType and no title words", async () => {
    const page = vi.fn(async () => ({ jobs: [fullTimeJob], total: 13268 }));
    const result = await runUniversalSearch("full-time", deps({ searchJobsPage: page }), undefined, undefined, true, false, false, 0);
    expect(result.splitEmploymentType).toBe("full_time");
    expect(result.total).toBe(13268);
    expect(page.mock.calls[0]?.[0]).toBe("");
    expect(page.mock.calls[0]?.[6]).toBe("full_time");
    expect(result.locationResult).toBeUndefined();
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-812: full-time in india keeps the place and sets the employmentType filter", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, employmentType?: string) => employmentType ? [fullTimeJob] : []);
    const result = await runUniversalSearch("full-time in india", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitEmploymentType).toBe("full_time");
    expect(result.locationResult).toEqual({ location: "india", state: "matched" });
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[5]).toBe("full_time");
    expect(result.jobs).toHaveLength(1);
  });

  it.each(["contract manager", "temporary assistant", "internship coordinator"])("D-812: %j stays a title search", async q => {
    const reads = vi.fn(async () => [fullTimeJob]);
    const result = await runUniversalSearch(q, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitEmploymentType).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe(q);
    expect(reads.mock.calls[0]?.[5]).toBeUndefined();
  });

  it("D-812: exact=1 skips the employmentType reading and searches the typed words", async () => {
    const reads = vi.fn(async () => [fullTimeJob]);
    const result = await runUniversalSearch("full-time", deps({ searchJobs: reads }), undefined, undefined, false, false, false, 0, true);
    expect(result.splitEmploymentType).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("full-time");
  });
});

describe("SEARCH-remote-work-query (D-830): remote work phrases answer the Remote work mode", () => {
  const remoteAnalyst = job({ id: 1101, title: "Data Analyst", locations: ["Remote"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const localAnalyst = job({ id: 1102, title: "Data Analyst", locations: ["Bengaluru"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteEngineer = job({ id: 1103, title: "Software Engineer", locations: ["Remote"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const localEngineer = job({ id: 1104, title: "Software Engineer", locations: ["Bengaluru"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteAnalyst, localAnalyst, remoteEngineer, localEngineer];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    searchJobs: async () => catalog,
    ...over,
  });

  it.each([
    ["remote work engineer", "engineer", 1103],
    ["remote work data analyst", "data analyst", 1101],
    ["remote work software engineer", "software engineer", 1103],
    ["work remote engineer", "engineer", 1103],
  ] as const)("%j searches %j with the place remote", async (query, words, firstId) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, "remote");
    expect(result.jobs[0]?.id).toBe(firstId);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each(["remote work jobs", "remote work roles", "work remote jobs"])("%j answers only the remote jobs with the Remote location result", async query => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([1101, 1103]);
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["remote work in india", "india"],
    ["remote work jobs in india", "india"],
  ] as const)("%j reads the Remote work mode in %j with no title words", async (query, place) => {
    const remoteIndia = job({ id: 1105, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? [remoteIndia].filter(row => !location || row.locations.some(placeName => placeName.toLowerCase() === location.toLowerCase())) : [remoteIndia]);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([1105]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the remote work phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? catalog.filter(row => row.locations.includes("Remote")) : catalog);
    const result = await runUniversalSearch("remote work engineer", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "remote");
    expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "engineer" });
    expect(result.splitWorkMode).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
  });

  it("keeps remote work alone, remote data analyst and remote jobs unchanged", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const work = await runUniversalSearch("remote work", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(work).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    expect(work.splitWorkMode).toBeUndefined();
    const dataReads = vi.fn(async () => catalog);
    const data = await runUniversalSearch("remote data analyst", searchDeps({ searchJobs: dataReads }), undefined, undefined, true);
    expect(dataReads).toHaveBeenCalledWith("data analyst", SEARCH_JOB_LIMIT * 5, "remote");
    expect(data).toHaveProperty("locationResult", { location: "remote", state: "matched", query: "data analyst" });
    const jobsReads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote") =>
      workMode === "remote" ? catalog.filter(row => row.workMode === "remote") : catalog);
    const jobs = await runUniversalSearch("remote jobs", searchDeps({ searchJobs: jobsReads }), undefined, undefined, true);
    expect(jobsReads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(jobs).toHaveProperty("locationResult", { location: "remote", state: "matched" });
  });
});

describe("SEARCH-remote-place-order (D-833): place-first remote queries and the one-box remote-in-place", () => {
  const remoteBengaluruEngineer = job({ id: 921, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteBengaluruDesigner = job({ id: 922, title: "Product Designer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndia = job({ id: 923, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsiteBengaluru = job({ id: 924, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteBengaluruEngineer, remoteBengaluruDesigner, remoteIndia, onsiteBengaluru];
  const remoteInPlace = (query: string, location?: string) => catalog.filter(row =>
    row.workMode === "remote"
    && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase()))
    && (!query || query.toLowerCase().split(/\s+/).every(word => row.title.toLowerCase().includes(word))));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs: async (query: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(query, location) : catalog,
    ...over,
  });

  it.each([
    ["remote jobs in bengaluru", "bengaluru"],
    ["bengaluru remote jobs", "bengaluru"],
    ["remote roles in bengaluru", "bengaluru"],
    ["bengaluru remote openings", "bengaluru"],
    ["remote jobs in india", "india"],
    ["india remote jobs", "india"],
  ] as const)("%j reads the Remote work mode in %j with no title words", async (queryText, place) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual(place === "india" ? [923] : [921, 922]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps the typed place casing for a place-first remote query", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("Bengaluru remote openings", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("Bengaluru");
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "matched" });
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "Bengaluru", [], "remote");
  });

  it.each([
    ["bengaluru remote engineer", "engineer", "bengaluru", [921]],
    ["remote engineer in bengaluru", "engineer", "bengaluru", [921]],
    ["bengaluru remote backend engineer", "backend engineer", "bengaluru", [921]],
  ] as const)("%j keeps %j as the title words in the Remote work mode in %j", async (queryText, words, place, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("lets the typed place win over the connection's country default (D-514)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("bengaluru remote jobs", searchDeps({ searchJobs: reads }), undefined, "India", true, false, true);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.locationResult).toEqual({ location: "bengaluru", state: "matched" });
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "remote");
  });

  it("lets the typed place-first remote phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("bengaluru remote engineer", searchDeps({ searchJobs: reads }), undefined, "India", true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.splitQuery).toBe("engineer");
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched", query: "engineer" });
  });

  it("keeps remote jobs, jobs in bengaluru, engineer in bengaluru and stripe careers unchanged", async () => {
    const jobsReads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const jobs = await runUniversalSearch("remote jobs", searchDeps({ searchJobs: jobsReads }), undefined, undefined, true);
    expect(jobsReads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], "remote");
    expect(jobs).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    const placeReads = vi.fn(async () => catalog);
    const jobsIn = await runUniversalSearch("jobs in bengaluru", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitWorkMode).toBeUndefined();
    const role = await runUniversalSearch("engineer in bengaluru", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(role.splitWorkMode).toBeUndefined();
    expect(role.locationResult).toMatchObject({ location: "bengaluru", query: "engineer" });
    const stripe = await runUniversalSearch("stripe careers", searchDeps());
    expect(stripe.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(stripe.splitWorkMode).toBeUndefined();
  });
});

describe("SEARCH-role-remote-place-query (D-957): a role before remote with a place is the Remote work mode in that place", () => {
  const remoteIndiaEngineer = job({ id: 951, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaSoftware = job({ id: 952, title: "Software Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaDesigner = job({ id: 953, title: "Product Designer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteBengaluruEngineer = job({ id: 954, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteUsSoftware = job({ id: 955, title: "Software Engineer", locations: ["USA"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaAnalyst = job({ id: 956, title: "Data Analyst", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsiteIndiaEngineer = job({ id: 957, title: "Backend Engineer", locations: ["India"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteIndiaEngineer, remoteIndiaSoftware, remoteIndiaDesigner, remoteBengaluruEngineer, remoteUsSoftware, remoteIndiaAnalyst, onsiteIndiaEngineer];
  const remoteInPlace = (query: string, location?: string) => catalog.filter(row =>
    row.workMode === "remote"
    && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase()))
    && (!query || query.toLowerCase().split(/\s+/).every(word => row.title.toLowerCase().includes(word))));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs: async (query: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(query, location) : catalog,
    ...over,
  });

  it.each([
    ["engineer remote jobs in india", "engineer", "india", [951, 952]],
    ["software engineer remote jobs in india", "software engineer", "india", [952]],
    ["engineer remote jobs in bengaluru", "engineer", "bengaluru", [954]],
    ["software engineer remote jobs in usa", "software engineer", "usa", [955]],
    ["data analyst remote in india", "data analyst", "india", [956]],
    ["engineer remote jobs india", "engineer", "india", [951, 952]],
  ] as const)("%j searches %j as the Remote work mode in %j", async (queryText, words, place, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps the typed place casing for a role-before-remote query", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("Engineer remote jobs in Bengaluru", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("Bengaluru");
    expect(result.splitQuery).toBe("Engineer");
    expect(result.locationResult).toEqual({ location: "Bengaluru", state: "matched", query: "Engineer" });
    expect(reads).toHaveBeenCalledWith("Engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru", [], "remote");
  });

  it("lets the typed place win over the connection's country default (D-514)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("engineer remote jobs in india", searchDeps({ searchJobs: reads }), undefined, "United States", true, false, true);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBe("engineer");
    expect(result.locationResult).toEqual({ location: "india", state: "matched", query: "engineer" });
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
  });

  it("lets the role-before-remote phrase win over a saved location (D-1057)", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch("engineer remote jobs in india", searchDeps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "india", [], "remote");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBe("engineer");
    expect(result).toHaveProperty("locationResult", { location: "india", state: "matched", query: "engineer" });
  });

  it("keeps remote engineer jobs in india (D-813), bengaluru remote engineer jobs (D-833), engineer remote jobs (D-772), remote in india, work from home jobs in india (D-861), engineer in bengaluru (D-770) and jobs in bengaluru (D-795) unchanged", async () => {
    const remoteReads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const leading = await runUniversalSearch("remote engineer jobs in india", searchDeps({ searchJobs: remoteReads }), undefined, undefined, true);
    expect(leading.splitWorkMode).toBe("remote");
    expect(leading.splitLocation).toBe("india");
    expect(leading.splitQuery).toBe("engineer");
    expect(remoteReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "india", [], "remote");

    const placeFirst = await runUniversalSearch("bengaluru remote engineer jobs", searchDeps({ searchJobs: remoteReads }), undefined, undefined, true);
    expect(placeFirst.splitWorkMode).toBe("remote");
    expect(placeFirst.splitLocation).toBe("bengaluru");
    expect(placeFirst.splitQuery).toBe("engineer");

    const remoteIn = await runUniversalSearch("remote in india", searchDeps({ searchJobs: remoteReads }), undefined, undefined, true);
    expect(remoteIn.splitWorkMode).toBe("remote");
    expect(remoteIn.splitLocation).toBe("india");
    expect(remoteIn.splitQuery).toBeUndefined();

    const wfh = await runUniversalSearch("work from home jobs in india", searchDeps({ searchJobs: remoteReads }), undefined, undefined, true);
    expect(wfh.splitWorkMode).toBe("remote");
    expect(wfh.splitLocation).toBe("india");
    expect(wfh.splitQuery).toBeUndefined();

    const noPlaceReads = vi.fn(async () => catalog);
    const noPlace = await runUniversalSearch("engineer remote jobs", searchDeps({ searchJobs: noPlaceReads }), undefined, undefined, true);
    expect(noPlace.splitWorkMode).toBeUndefined();
    expect(noPlace.locationResult).toEqual({ location: "remote", state: "matched", query: "engineer" });
    expect(noPlaceReads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "remote");

    const roleReads = vi.fn(async () => catalog);
    const role = await runUniversalSearch("engineer in bengaluru", searchDeps({ searchJobs: roleReads }), undefined, undefined, true);
    expect(role.splitWorkMode).toBeUndefined();
    expect(role.locationResult).toMatchObject({ location: "bengaluru", query: "engineer" });

    const placeReads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "place" ? [onsiteIndiaEngineer] : catalog);
    const placeOnly = await runUniversalSearch("jobs in bengaluru", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(placeOnly.splitPlaceOnly).toBe(true);
    expect(placeOnly.splitWorkMode).toBeUndefined();
  });
});

describe("SEARCH-in-place-remote-query (D-915): an in-place remote phrase in the one search box", () => {
  const remoteIndiaEngineer = job({ id: 931, title: "Backend Engineer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteIndiaDesigner = job({ id: 932, title: "Product Designer", locations: ["India"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const remoteBengaluruEngineer = job({ id: 933, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const onsiteIndia = job({ id: 934, title: "Backend Engineer", locations: ["India"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [remoteIndiaEngineer, remoteIndiaDesigner, remoteBengaluruEngineer, onsiteIndia];
  const remoteInPlace = (query: string, location?: string) => catalog.filter(row =>
    row.workMode === "remote"
    && (!location || row.locations.some(place => place.toLowerCase() === location.toLowerCase()))
    && (!query || query.toLowerCase().split(/\s+/).every(word => row.title.toLowerCase().includes(word))));
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs: async (query: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(query, location) : catalog,
    ...over,
  });

  it.each([
    ["jobs in india remote", "india"],
    ["jobs in bengaluru remote", "bengaluru"],
  ] as const)("%j reads the Remote work mode in %j with no title words", async (queryText, place) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual(place === "india" ? [931, 932] : [933]);
    expect(result.locationResult).toEqual({ location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["engineer in india remote", "engineer", "india", [931]],
    ["engineer in india remote jobs", "engineer", "india", [931]],
    ["engineer in bengaluru remote", "engineer", "bengaluru", [933]],
  ] as const)("%j keeps %j as the title words in the Remote work mode in %j", async (queryText, words, place, ids) => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    expect(reads).toHaveBeenCalledWith(words, SEARCH_JOB_LIMIT * 5, place, [], "remote");
    expect(result.jobs.map(hit => hit.id)).toEqual([...ids]);
    expect(result.locationResult).toEqual({ location: place, state: "matched", query: words });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps remote in india (D-813), bengaluru remote jobs (D-833), jobs in india (D-795) and engineer in india unchanged", async () => {
    const reads = vi.fn(async (q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === "remote" ? remoteInPlace(q, location) : catalog);
    const remoteIn = await runUniversalSearch("remote in india", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(remoteIn.splitWorkMode).toBe("remote");
    expect(remoteIn.splitLocation).toBe("india");
    expect(remoteIn.splitQuery).toBeUndefined();
    const placeFirst = await runUniversalSearch("bengaluru remote jobs", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(placeFirst.splitWorkMode).toBe("remote");
    expect(placeFirst.splitLocation).toBe("bengaluru");
    expect(placeFirst.splitQuery).toBeUndefined();
    const placeReads = vi.fn(async () => catalog);
    const jobsIn = await runUniversalSearch("jobs in india", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitWorkMode).toBeUndefined();
    const role = await runUniversalSearch("engineer in india", searchDeps({ searchJobs: placeReads }), undefined, undefined, true);
    expect(role.splitWorkMode).toBeUndefined();
    expect(role.locationResult).toMatchObject({ location: "india", query: "engineer" });
  });
});

describe("SEARCH-place-space-qualifier (D-856): a space-separated qualifier in the one search box", () => {
  const placeJob = job({ id: 941, title: "Backend Engineer", locations: ["London, UK"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["engineer in london uk", "london uk"],
    ["engineer in austin tx", "austin tx"],
    ["engineer in new york ny", "new york ny"],
    ["engineer in san francisco ca", "san francisco ca"],
    ["engineer in toronto on", "toronto on"],
    ["engineer in sydney nsw", "sydney nsw"],
    ["engineer in bengaluru india", "bengaluru india"],
  ] as const)("%j splits query engineer with the typed location %j", async (queryText, place) => {
    const reads = vi.fn(async () => [placeJob]);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
    expect(result.locationResult).toMatchObject({ location: place, query: "engineer" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps engineer in london unchanged", async () => {
    const reads = vi.fn(async () => [placeJob]);
    const result = await runUniversalSearch("engineer in london", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "london");
    expect(result.locationResult).toMatchObject({ location: "london", query: "engineer" });
  });
});

describe("SEARCH-leading-place-space-qualifier (D-967): a place-first query with a space-qualified place in the one search box", () => {
  const austinJob = job({ id: 951, title: "Backend Engineer", locations: ["Austin"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const austinRemoteJob = job({ id: 954, title: "Backend Engineer", locations: ["Austin"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const nyJob = job({ id: 952, title: "Backend Engineer", locations: ["New York City"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const londonJob = job({ id: 953, title: "Backend Engineer", locations: ["London"], workMode: "remote", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [austinJob, austinRemoteJob, nyJob, londonJob];
  const storedPlace = (place: string) => place === "austin tx" || place === "austin" ? "Austin" : place === "new york ny" ? "New York City" : place === "london uk" || place === "london" ? "London" : "";
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["austin tx engineer", "austin tx", [951, 954]],
    ["new york ny engineer", "new york ny", [952]],
    ["london uk engineer", "london uk", [953]],
  ] as const)("%j splits query engineer with the typed location %j", async (queryText, place, ids) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => catalog.filter(row => row.locations.includes(storedPlace(location ?? ""))));
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
    expect(result.jobs.map(hit => hit.id).sort()).toEqual([...ids].sort());
    expect(result.locationResult).toMatchObject({ location: place, state: "matched", query: "engineer" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["austin tx hybrid jobs", "hybrid", "austin tx", 951],
    ["austin tx remote jobs", "remote", "austin tx", 954],
    ["london uk remote jobs", "remote", "london uk", 953],
  ] as const)("%j reads the %j work mode in %j with no title words", async (queryText, mode, place, jobId) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      workMode === mode && location === place ? catalog.filter(row => row.workMode === mode && row.locations.includes(storedPlace(place))) : catalog);
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], mode);
    expect(result.jobs.map(hit => hit.id)).toEqual([jobId]);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe(place);
    expect(result).not.toHaveProperty("splitQuery");
    expect(result).toHaveProperty("locationResult", { location: place, state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps the unqualified leading place and the trailing space-qualified form unchanged", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => catalog.filter(row => row.locations.includes(storedPlace(location ?? ""))));
    const leading = await runUniversalSearch("austin engineer", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "austin");
    expect(leading.locationResult).toMatchObject({ location: "austin", query: "engineer" });
    const trailing = await runUniversalSearch("engineer in austin tx", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "austin tx");
    expect(trailing.locationResult).toMatchObject({ location: "austin tx", query: "engineer" });
  });
});

describe("SEARCH-state-code-place-query (D-963): a bare USPS state code in the one search box", () => {
  const stateJobs = [
    job({ id: 961, title: "Backend Engineer", locations: ["Dallas, TX, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 962, title: "Backend Engineer", locations: ["Miami, FL, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 963, title: "Backend Engineer", locations: ["Newark, NJ, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 964, title: "Backend Engineer", locations: ["Columbus, OH, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 965, title: "Backend Engineer", locations: ["Detroit, MI, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 966, title: "Backend Engineer", locations: ["San Francisco, CA, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 967, title: "Backend Engineer", locations: ["Atlanta, GA, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 968, title: "Backend Engineer", locations: ["Seattle, WA, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 969, title: "Backend Engineer", locations: ["Boston, MA, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 970, title: "Backend Engineer", locations: ["Chicago, IL, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 971, title: "Backend Engineer", locations: ["Philadelphia, PA, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
    job({ id: 972, title: "Backend Engineer", locations: ["Charlotte, NC, US"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" }),
  ];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["engineer in tx", "tx", 961],
    ["engineer in fl", "fl", 962],
    ["engineer in nj", "nj", 963],
    ["engineer in oh", "oh", 964],
    ["engineer in mi", "mi", 965],
    ["engineer in ca", "ca", 966],
    ["engineer in ga", "ga", 967],
    ["engineer in wa", "wa", 968],
    ["engineer in ma", "ma", 969],
    ["engineer in il", "il", 970],
    ["engineer in pa", "pa", 971],
    ["engineer in nc", "nc", 972],
  ] as const)("%j splits query engineer with the typed location %j and answers that state's jobs", async (queryText, place, jobId) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => {
      if (!location) return stateJobs;
      const match = stateJobs.find(row => row.id === jobId);
      return match && location === place ? [match] : [];
    });
    const result = await runUniversalSearch(queryText, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, place);
    expect(result.jobs[0]?.id).toBe(jobId);
    expect(result.locationResult).toMatchObject({ location: place, state: "matched", query: "engineer" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps a connector and a non-state code as they were", async () => {
    const reads = vi.fn(async () => stateJobs);
    const connector = await runUniversalSearch("engineer in", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(connector).not.toHaveProperty("locationResult");
    const unknown = await runUniversalSearch("engineer in zz", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(unknown).not.toHaveProperty("locationResult");
  });
});

describe("SEARCH-bare-place-query (D-862): a bare multi-word place is the place's jobs, not a title word", () => {
  const sfJob = job({ id: 901, title: "Software Engineer", locations: ["San Francisco"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const nyJob = job({ id: 902, title: "Data Analyst", locations: ["New York"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [sfJob, nyJob];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["san francisco", "san francisco", 901],
    ["new york", "new york", 902],
    ["bay area", "bay area", 901],
  ] as const)("%j answers %j's jobs with splitPlaceOnly and no title split", async (query, place, jobId) => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") => {
      if (workMode !== "place") return catalog;
      return place === "new york" ? [nyJob] : [sfJob];
    });
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "place");
    expect(result.jobs.map(hit => hit.id)).toEqual([jobId]);
    expect(result).toHaveProperty("locationResult", { location: place, state: "matched" });
    expect(result.locationResult).not.toHaveProperty("query");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("q=san francisco&locationDetails=1&offset=0 answers the same place as jobs in san francisco", async () => {
    const searchJobsPage = vi.fn(async (_q: string, _limit: number, _offset: number, location?: string, _own?: readonly number[], workMode?: "remote" | "place") =>
      ({ jobs: workMode === "place" ? [sfJob] : catalog, total: workMode === "place" ? 4665 : catalog.length }));
    const bare = await runUniversalSearch("san francisco", searchDeps({ searchJobsPage }), undefined, undefined, true, false, false, 0);
    const jobsIn = await runUniversalSearch("jobs in san francisco", searchDeps({ searchJobsPage }), undefined, undefined, true, false, false, 0);
    expect(bare.splitPlaceOnly).toBe(true);
    expect(bare.total).toBe(jobsIn.total);
    expect(bare.jobs).toEqual(jobsIn.jobs);
    expect(bare.locationResult).toEqual({ location: "san francisco", state: "matched" });
    expect(bare.locationResult).not.toHaveProperty("query");
    expect(searchJobsPage).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT, 0, "san francisco", [], "place");
  });

  it("keeps engineer in san francisco, single-word places and a listed company's whole name unchanged", async () => {
    const reads = vi.fn(async () => catalog);
    const engineer = await runUniversalSearch("engineer in san francisco", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(engineer.splitPlaceOnly).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "san francisco");
    expect(engineer).toHaveProperty("locationResult", { location: "san francisco", state: "matched", query: "engineer" });

    const singleReads = vi.fn(async () => catalog);
    const single = await runUniversalSearch("bengaluru", searchDeps({ searchJobs: singleReads }), undefined, undefined, true);
    expect(single.splitPlaceOnly).toBeUndefined();
    expect(singleReads).toHaveBeenCalledWith("bengaluru", SEARCH_JOB_LIMIT * 5);

    const companyReads = vi.fn(async () => []);
    const sfCo = company({ id: 9, slug: "san-francisco", name: "San Francisco", domains: ["san-francisco.example"] });
    const whole = await runUniversalSearch("san francisco", deps({ loadDirectory: async () => ({ companies: [sfCo, acme], presentIds: new Set<number>() }), searchJobs: companyReads }), undefined, undefined, true);
    expect(whole.kind).toBe("company-name");
    expect(whole.companies.map(hit => hit.slug)).toEqual(["san-francisco"]);
    expect(whole.splitPlaceOnly).toBeUndefined();
    expect(whole).not.toHaveProperty("locationResult");
  });
});

describe("SEARCH-place-alias-group-split (D-897): a shared place alias group reads as its place in the one search box", () => {
  const sfJob = job({ id: 911, title: "Software Engineer", locations: ["San Francisco"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [sfJob];
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({ loadDirectory: async () => snapshot([]), ...over });

  it.each([
    ["engineer in bay area", "engineer"],
    ["bay area engineer", "engineer"],
    ["engineer bay area", "engineer"],
    ["engineer in the bay area", "engineer"],
  ] as const)("%j splits the place bay area and searches %j there", async (query, role) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string) => catalog);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitPlaceOnly).toBeUndefined();
    expect(reads).toHaveBeenCalledWith(role, SEARCH_JOB_LIMIT * 5, "bay area");
    expect(result).toHaveProperty("locationResult", { location: "bay area", state: "matched", query: role });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("q=engineer in bay area answers the same jobs as q=engineer&loc=bay area", async () => {
    const reads = vi.fn(async () => catalog);
    const inline = await runUniversalSearch("engineer in bay area", searchDeps({ searchJobs: reads }), undefined, undefined, true);
    const explicit = await runUniversalSearch("engineer", searchDeps({ searchJobs: reads }), undefined, "bay area", true);
    expect(inline.jobs).toEqual(explicit.jobs);
    expect(inline.total).toBe(explicit.total);
    expect(inline.locationResult).toEqual({ location: "bay area", state: "matched", query: "engineer" });
  });

  it.each([
    ["jobs in bay area", "bay area"],
    ["bay area jobs", "bay area"],
  ] as const)("%j answers the place's jobs with splitPlaceOnly and locationResult %j", async (query, place) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: "remote" | "place") => workMode === "place" ? catalog : []);
    const result = await runUniversalSearch(query, searchDeps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, place, [], "place");
    expect(result).toHaveProperty("locationResult", { location: place, state: "matched" });
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });
});

describe("SEARCH-own-job-page-link (D-866): a pasted SkipWait job page URL resolves the real employer", () => {
  const skipwait = company({ id: 9, slug: "skipwait", name: "skipwait.me", domains: ["skipwait.me"] });
  const ownSnapshot = (): DirectorySnapshot => ({ companies: [acme, stripe, google, neutrinos, skipwait], presentIds: new Set([skipwait.id]) });
  const ownJob = (over: Partial<JobLinkCatalogJobRow> = {}): JobLinkCatalogJobRow => ({
    id: 491182, companyId: stripe.id, companySlug: "stripe", companyName: "Stripe",
    title: "Head of Specialist Solutions Architecture, Revenue Suite (Billing)",
    locations: JSON.stringify(["USA"]), applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511",
    publishedAt: new Date("2026-12-18T18:50:48.000Z"), level: 9, closedAt: null, workMode: "onsite",
    updatedAt: new Date("2026-12-20T09:00:22.000Z"), ...over,
  });
  const url = "https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing";

  it("answers the open catalog job like the employer's apply URL, never skipwait.me", async () => {
    const findCatalogJobById = vi.fn(async () => ownJob());
    const previewSpy = vi.fn(async () => preview({ companyDomain: "skipwait.me" }));
    const result = await runUniversalSearch(url, deps({
      loadDirectory: async () => ownSnapshot(), findCatalogJobById, preview: previewSpy, readJobPosting: async () => undefined,
    }), undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("job-link");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.jobs.map(job => job.id)).toEqual([491182]);
    expect(result.jobs[0]?.companySlug).toBe("stripe");
    expect(result.total).toBe(1);
    expect(result.jobLink).toBeNull();
    expect(findCatalogJobById).toHaveBeenCalledWith(491182);
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it("answers a closed job with the real company and no open job, never skipwait.me", async () => {
    const findCatalogJobById = vi.fn(async () => ownJob({ closedAt: new Date("2026-12-19T00:00:00.000Z") }));
    const result = await runUniversalSearch(url, deps({
      loadDirectory: async () => ownSnapshot(), findCatalogJobById, readJobPosting: async () => undefined,
    }), undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("job-link");
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.jobs).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.jobLink).toMatchObject({ companySlug: "stripe", companyName: "Stripe", employerConfidence: "verified", status: "unreachable" });
  });

  it("answers an unknown job id honestly with no company, never skipwait.me", async () => {
    const findCatalogJobById = vi.fn(async () => null);
    const result = await runUniversalSearch("https://skipwait.me/jobs/999999-missing-role", deps({
      loadDirectory: async () => ownSnapshot(), findCatalogJobById, readJobPosting: async () => undefined,
    }), undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("job-link");
    expect(result.companies).toEqual([]);
    expect(result.discovered).toEqual([]);
    expect(result.jobs).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.jobLink).toMatchObject({ companySlug: null, companyName: null, employerConfidence: "unreachable", status: "unreachable" });
  });

  it("keeps a typed skipwait.me company query and the employer apply URL unchanged", async () => {
    const typed = await runUniversalSearch("skipwait.me", deps({ loadDirectory: async () => ownSnapshot() }));
    expect(typed.companies.map(hit => hit.slug)).toEqual(["skipwait"]);
    const apply = await runUniversalSearch("https://stripe.com/jobs/search?gh_jid=8467511", deps({
      loadDirectory: async () => ownSnapshot(),
      findCatalogJobByUrl: async () => job({
        id: 491182, title: "Head of Specialist Solutions Architecture, Revenue Suite (Billing)",
        companyId: stripe.id, companySlug: "stripe", companyName: "Stripe",
        applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511",
      }),
    }), undefined, undefined, false, false, false, 0);
    expect(apply.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(apply.jobs.map(job => job.id)).toEqual([491182]);
    expect(apply.total).toBe(1);
  });
});

describe("SEARCH-career-stage-level-query (D-892): career-stage phrases map to the level filter", () => {
  const fresherJob = job({ id: 1201, title: "Engineer", locations: ["India"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const midJob = job({ id: 1202, title: "Engineer", locations: ["India"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const swJob = job({ id: 1203, title: "Software Engineer", locations: ["India"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
  const catalog = [fresherJob, midJob];

  it.each([
    ["fresher engineer", 2, "engineer", fresherJob],
    ["entry level engineer", 2, "engineer", fresherJob],
    ["entry-level engineer", 2, "engineer", fresherJob],
    ["entrylevel engineer", 2, "engineer", fresherJob],
    ["junior engineer", 2, "engineer", fresherJob],
    ["software engineer fresher", 2, "software engineer", swJob],
    ["mid level engineer", 4, "engineer", midJob],
    ["mid-level engineer", 4, "engineer", midJob],
  ] as const)("D-892: %j searches level %i with kept words %j and no company fallback", async (typed, level, kept, hit) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => [hit]);
    const result = await runUniversalSearch(typed, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitLevel).toBe(level);
    expect(result.splitQuery).toBe(kept);
    expect(result.companies).toEqual([]);
    expect(reads.mock.calls[0]?.[0]).toBe(kept);
    expect(reads.mock.calls[0]?.[6]).toBe(level);
    expect(result.jobs.map(row => row.id)).toEqual([hit.id]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it.each([
    ["fresher", 2],
    ["freshers", 2],
    ["entry level", 2],
    ["junior", 2],
    ["mid level", 4],
    ["fresher jobs", 2],
    ["entry level jobs", 2],
  ] as const)("D-892: %j searches level %i with no title words", async (typed, level) => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => [fresherJob]);
    const result = await runUniversalSearch(typed, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.kind).toBe("job-title");
    expect(result.splitLevel).toBe(level);
    expect(result.splitQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[6]).toBe(level);
    // D-1018: a bare career-stage phrase lists the level's jobs, not an empty list.
    expect(result.jobs.map(row => row.id)).toEqual([fresherJob.id]);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-1018: pages a bare career-stage phrase with no title words and returns the page's jobs", async () => {
    const page = vi.fn(async (_q: string, _limit: number, _offset: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => ({ jobs: [fresherJob], total: 13842 }));
    const result = await runUniversalSearch("fresher", deps({ searchJobsPage: page }), undefined, undefined, true, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(13842);
    expect(page.mock.calls[0]?.[0]).toBe("");
    expect(page.mock.calls[0]?.[7]).toBe(2);
    expect(result.jobs.map(row => row.id)).toEqual([fresherJob.id]);
    expect(result.locationResult).toBeUndefined();
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-1018: a bare career-stage phrase in a place ranks the place first and reports localTotal", async () => {
    const indiaJob = job({ id: 1211, title: "Engineer", locations: ["India"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const usJob = job({ id: 1212, title: "Engineer", locations: ["United States"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const reads = vi.fn(async (_q: string, _limit: number, location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => location === "india" ? [indiaJob] : [indiaJob, usJob]);
    const result = await runUniversalSearch("fresher in india", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBeUndefined();
    expect(result.locationResult).toEqual({ location: "india", state: "matched" });
    expect(reads.mock.calls[0]?.[0]).toBe("");
    expect(reads.mock.calls[0]?.[6]).toBe(2);
    expect(result.jobs.map(row => row.id)).toEqual([indiaJob.id, usJob.id]);
    expect(result.jobs[0]?.locationMatch).toBe(true);
    expect(result.jobs[1]?.locationMatch).toBe(false);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-1018: a paged bare career-stage phrase in a place reports the place's localTotal", async () => {
    const indiaJob = job({ id: 1211, title: "Engineer", locations: ["India"], workMode: "hybrid", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const usJob = job({ id: 1212, title: "Engineer", locations: ["United States"], workMode: "onsite", companyId: acme.id, companySlug: "acme", companyName: "Acme" });
    const page = vi.fn(async (_q: string, _limit: number, _offset: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => ({ jobs: [indiaJob, usJob], total: 13842, localTotal: 507 }));
    const result = await runUniversalSearch("fresher in india", deps({ searchJobsPage: page }), undefined, undefined, true, false, false, 0);
    expect(result.splitLevel).toBe(2);
    expect(result.total).toBe(13842);
    expect(result.locationTotal).toBe(507);
    expect(page.mock.calls[0]?.[0]).toBe("");
    expect(page.mock.calls[0]?.[7]).toBe(2);
    expect(result.jobs.map(row => row.id)).toEqual([indiaJob.id, usJob.id]);
    expect(result.jobs[0]?.locationMatch).toBe(true);
    expect(result.jobs[1]?.locationMatch).toBe(false);
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-892: pages the level-filtered results with the same query and level", async () => {
    const page = vi.fn(async (_q: string, _limit: number, _offset: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, _level?: number) => ({ jobs: [fresherJob], total: 4973 }));
    const result = await runUniversalSearch("fresher engineer", deps({ searchJobsPage: page }), undefined, undefined, true, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBe("engineer");
    expect(result.total).toBe(4973);
    expect(page.mock.calls[0]?.[0]).toBe("engineer");
    expect(page.mock.calls[0]?.[7]).toBe(2);
    expect(result.locationResult).toBeUndefined();
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("D-892: fresher engineer in india keeps the place and sets level 2", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, _location?: string, _own?: readonly number[], _workMode?: string, _employmentType?: string, level?: number) => level === 2 ? [fresherJob] : []);
    const result = await runUniversalSearch("fresher engineer in india", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBe("engineer");
    expect(result.locationResult).toEqual({ location: "india", state: "matched", query: "engineer" });
    expect(reads.mock.calls[0]?.[0]).toBe("engineer");
    expect(reads.mock.calls[0]?.[6]).toBe(2);
    expect(result.jobs).toHaveLength(1);
  });

  it("D-892: exact=1 skips the career-stage reading and searches the typed words", async () => {
    const reads = vi.fn(async () => [fresherJob]);
    const result = await runUniversalSearch("fresher engineer", deps({ searchJobs: reads }), undefined, undefined, false, false, false, 0, true);
    expect(result.splitLevel).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe("fresher engineer");
  });

  it.each(["entry clerk", "data entry", "new grad engineer", "graduate engineer", "senior engineer", "intern"])("D-892: %j stays a title search", async q => {
    const reads = vi.fn(async () => [fresherJob]);
    const result = await runUniversalSearch(q, deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result.splitLevel).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(reads.mock.calls[0]?.[0]).toBe(q);
    expect(reads.mock.calls[0]?.[6]).toBeUndefined();
  });

  it("D-892: searchCatalogJobPage applies the level predicate to the page and count reads", async () => {
    const whereStatements: unknown[] = [];
    const fakeDb = {
      select(fields: Record<string, unknown>) {
        const isCompanyLookup = Object.keys(fields).length === 1 && "id" in fields;
        const isCount = "total" in fields;
        const chain = {
          from: () => chain,
          innerJoin: () => chain,
          orderBy: () => chain,
          where(condition: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
            if (isCompanyLookup) return { limit: async () => [] };
            whereStatements.push(condition);
            return chain;
          },
          limit: () => chain,
          offset: async () => [catalog[0]],
          then(resolve: (value: unknown) => void) { resolve(isCount ? [{ total: 1, updatedAt: null }] : []); },
        };
        return chain;
      },
    };
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(fakeDb as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      const page = await searchCatalogJobPage("engineer", 20, 0, undefined, [], undefined, undefined, 2);
      expect(page.total).toBe(1);
      const renderStatement = (value: unknown) => new MySqlDialect().sqlToQuery(value as Parameters<MySqlDialect["sqlToQuery"]>[0]);
      const where = renderStatement(whereStatements[0]);
      expect(where.sql).toMatch(/level` = \?/);
      expect(where.params).toContain(2);
      const count = renderStatement(whereStatements[1]);
      expect(count.sql).toMatch(/level` = \?/);
      expect(count.params).toContain(2);
    } finally {
      getDb.mockRestore();
    }
  });

  it("D-1018: searchCatalogJobPage with no title words applies the level predicate and no rank predicate", async () => {
    const whereStatements: unknown[] = [];
    const fakeDb = {
      select(fields: Record<string, unknown>) {
        const isCompanyLookup = Object.keys(fields).length === 1 && "id" in fields;
        const isCount = "total" in fields;
        const chain = {
          from: () => chain,
          innerJoin: () => chain,
          orderBy: () => chain,
          where(condition: Parameters<MySqlDialect["sqlToQuery"]>[0]) {
            if (isCompanyLookup) return { limit: async () => [] };
            whereStatements.push(condition);
            return chain;
          },
          limit: () => chain,
          offset: async () => [fresherJob],
          then(resolve: (value: unknown) => void) { resolve(isCount ? [{ total: 13842, updatedAt: null }] : []); },
        };
        return chain;
      },
    };
    const getDb = vi.spyOn(database, "getDb").mockResolvedValue(fakeDb as unknown as Awaited<ReturnType<typeof database.getDb>>);
    try {
      const page = await searchCatalogJobPage("", 20, 0, undefined, [], undefined, undefined, 2);
      expect(page.total).toBe(13842);
      expect(page.jobs.map(row => row.id)).toEqual([fresherJob.id]);
      const renderStatement = (value: unknown) => new MySqlDialect().sqlToQuery(value as Parameters<MySqlDialect["sqlToQuery"]>[0]);
      const where = renderStatement(whereStatements[0]);
      expect(where.sql).toMatch(/level` = \?/);
      expect(where.params).toContain(2);
      expect(where.sql).not.toMatch(/IS NOT NULL/);
      const count = renderStatement(whereStatements[1]);
      expect(count.sql).toMatch(/level` = \?/);
      expect(count.params).toContain(2);
      expect(count.sql).not.toMatch(/IS NOT NULL/);
    } finally {
      getDb.mockRestore();
    }
  });
});

describe("SEARCH-company-place-jobs-query (D-966): a company and a place with a job-search word in the one search box", () => {
  const meta = company({ id: 6, slug: "meta", name: "Meta", domains: ["meta.com"] });
  const openai = company({ id: 7, slug: "openai", name: "OpenAI", domains: ["openai.com"] });
  const amazon = company({ id: 8, slug: "amazon", name: "Amazon", domains: ["amazon.com"] });
  const companies = [acme, stripe, google, meta, openai, amazon];
  const catalog = [
    job({ id: 301, title: "Payments Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["London"] }),
    job({ id: 302, title: "Software Engineer", companyId: google.id, companySlug: "google", companyName: "Google", locations: ["London"] }),
    job({ id: 303, title: "Research Engineer", companyId: openai.id, companySlug: "openai", companyName: "OpenAI", locations: ["London"] }),
    job({ id: 304, title: "Software Engineer", companyId: meta.id, companySlug: "meta", companyName: "Meta", locations: ["London"] }),
    job({ id: 305, title: "Operations Manager", companyId: amazon.id, companySlug: "amazon", companyName: "Amazon", locations: ["London"] }),
  ];
  const searchDeps = (searchJobs: UniversalSearchDeps["searchJobs"]) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs,
  });

  it("q=london stripe jobs searches the Stripe jobs in London with locationResult query stripe", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("london stripe jobs", searchDeps(reads), undefined, undefined, true);
    expect(result.locationResult).toEqual({ location: "london", state: "matched", query: "stripe" });
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(result.kind).toBe("company-name");
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "london", [stripe.id]);
    const explicitReads = vi.fn(async () => catalog);
    const explicit = await runUniversalSearch("stripe", searchDeps(explicitReads), undefined, "london", true);
    expect(result.jobs.map(hit => hit.id)).toEqual(explicit.jobs.map(hit => hit.id));
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("q=london stripe without a job-search word searches the Stripe jobs in London", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("london stripe", searchDeps(reads), undefined, undefined, true);
    expect(result.locationResult).toEqual({ location: "london", state: "matched", query: "stripe" });
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "london", [stripe.id]);
  });

  it.each([
    ["london google jobs", "google"],
    ["london meta jobs", "meta"],
    ["london openai jobs", "openai"],
    ["london amazon jobs", "amazon"],
  ] as const)("q=%j reads %j as the company and london as the place", async (q, slug) => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch(q, searchDeps(reads), undefined, undefined, true);
    expect(result.locationResult).toEqual({ location: "london", state: "matched", query: slug });
    expect(result.companies.map(hit => hit.slug)).toEqual([slug]);
    expect(result.kind).toBe("company-name");
  });

  it("keeps q=stripe london jobs as the Stripe jobs in London", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("stripe london jobs", searchDeps(reads), undefined, undefined, true);
    expect(result.locationResult).toEqual({ location: "london", state: "matched", query: "stripe" });
    expect(result.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(reads).toHaveBeenCalledWith("stripe", SEARCH_JOB_LIMIT * 5, "london", [stripe.id]);
  });
});

describe("SEARCH-company-name-place-split (D-979): a whole company name ending in a place alias stays whole", () => {
  const live = [
    ["goldman sachs", "Goldman Sachs", "goldmansachs.com"],
    ["morgan stanley", "Morgan Stanley", "morganstanley.com"],
    ["wells fargo", "Wells Fargo", "wellsfargo.com"],
    ["capital one", "Capital One", "capitalone.com"],
    ["bank of america", "Bank of America", "bankofamerica.com"],
  ] as const;

  it.each(live)("%j stays whole and answers the discovered company %j", async (query, name, domain) => {
    const discover = vi.fn(async () => ({ companies: [{ name, domain, source: "wikidata" as const }], degraded: false }));
    const result = await runUniversalSearch(query, deps({ discover }), undefined, undefined, true);
    expect(discover).toHaveBeenCalledWith(query, undefined);
    expect(result.discovered.map(company => company.name)).toEqual([name]);
    expect(result.kind).toBe("company-name");
    expect(result).not.toHaveProperty("locationResult");
    expect(result).not.toHaveProperty("splitQuery");
    expect(result).not.toHaveProperty("splitLocation");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("still splits the live strings when discovery names no company", async () => {
    const result = await runUniversalSearch("goldman sachs", deps(), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "sachs", state: "none", query: "goldman" });
    expect(result.discovered).toEqual([]);
  });

  it("keeps the real place splits unchanged and does not call discovery for them", async () => {
    const discover = vi.fn(async () => ({ companies: [], degraded: false }));
    const london = await runUniversalSearch("london engineer", deps({ discover }), undefined, undefined, true);
    expect(london).toHaveProperty("locationResult", { location: "london", state: "none", query: "engineer" });
    expect(discover).not.toHaveBeenCalled();
    const bengaluru = await runUniversalSearch("engineer in bengaluru", deps({ discover }), undefined, undefined, true);
    expect(bengaluru).toHaveProperty("locationResult", { location: "bengaluru", state: "none", query: "engineer" });
    expect(discover).not.toHaveBeenCalled();
    const bare = await runUniversalSearch("new york", deps({ discover }), undefined, undefined, true);
    expect(bare).toHaveProperty("locationResult", { location: "new york", state: "none" });
    expect(discover).not.toHaveBeenCalled();
  });
});

describe("SEARCH-place-typo-query (D-960): a misspelled place in the universal search is the Location filter", () => {
  const ibm = company({ id: 61, slug: "ibm", name: "IBM", domains: ["ibm.com"] });
  const companies = [acme, stripe, google, ibm];
  const bengaluruJob = job({ id: 611, title: "Software Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme", locations: ["Bengaluru"] });
  const berlinJob = job({ id: 612, title: "Software Engineer", companyId: acme.id, companySlug: "acme", companyName: "Acme", locations: ["Berlin"] });
  const searchDeps = (over: Partial<UniversalSearchDeps> = {}) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs: async (_q: string, _limit: number, location?: string) => location === "bengaluru" ? [bengaluruJob] : location === "berlin" ? [berlinJob] : [],
    ...over,
  });

  it("q=engineer in banglore&locationDetails=1&typos=1&offset=0 answers the Bengaluru jobs with locationResult", async () => {
    const result = await runUniversalSearch("engineer in banglore", searchDeps(), undefined, undefined, true, true, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.locationResult).toEqual({ location: "bengaluru", state: "matched", query: "engineer" });
    expect(result.jobs.map(hit => hit.id)).toEqual([611]);
    expect(result.correctedQuery).toBeUndefined();
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("q=engineer in berln answers the Berlin jobs and no company correctedQuery", async () => {
    const result = await runUniversalSearch("engineer in berln", searchDeps(), undefined, undefined, true, true, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.locationResult).toEqual({ location: "berlin", state: "matched", query: "engineer" });
    expect(result.jobs.map(hit => hit.id)).toEqual([612]);
    expect(result.correctedQuery).toBeUndefined();
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps q=engineer in bengaluru unchanged", async () => {
    const result = await runUniversalSearch("engineer in bengaluru", searchDeps(), undefined, undefined, true, true, false, 0);
    expect(result.locationResult).toEqual({ location: "bengaluru", state: "matched", query: "engineer" });
    expect(result.jobs.map(hit => hit.id)).toEqual([611]);
  });

  it("keeps the company typo correction for stirpe engineer", async () => {
    const stripeJob = job({ id: 613, title: "Software Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe" });
    const result = await runUniversalSearch("stirpe engineer", deps({ searchJobs: async (q: string) => q === "Stripe engineer" ? [stripeJob] : [] }), undefined, undefined, false, true);
    expect(result.correctedQuery).toBe("Stripe engineer");
    expect(result.jobs.map(hit => hit.id)).toEqual([613]);
  });
});

describe("SEARCH-company-remote-role-query (D-971): a listed company before remote keeps the company and role in the one search box", () => {
  const companies = [acme, stripe, google, neutrinos];
  const stripeRows = (count: number) => Array.from({ length: count }, (_, index) => job({
    id: 800 + index, title: "Software Engineer", companyId: stripe.id, companySlug: "stripe", companyName: "Stripe", locations: ["Remote"], workMode: "remote",
  }));
  const searchDeps = (searchJobs: UniversalSearchDeps["searchJobs"]) => deps({
    loadDirectory: async () => ({ companies, presentIds: new Set<number>() }),
    searchJobs,
  });

  it.each([
    ["stripe remote software engineer", "stripe software engineer", 50],
    ["stripe remote engineer", "stripe engineer", 157],
    ["stripe remote product manager", "stripe product manager", 57],
  ] as const)("q=%j searches %j and answers total %i as job-title", async (q, words, total) => {
    const rows = stripeRows(total);
    const reads = vi.fn(async (text: string) => (text === words ? rows : []));
    const result = await runUniversalSearch(q, searchDeps(reads), undefined, undefined, false, false, false, 0);
    expect(result.kind).toBe("job-title");
    expect(result.total).toBe(total);
    expect(result.companies).toEqual([]);
    expect(reads).toHaveBeenCalledWith(words, 20, undefined, []);
    expect(result).not.toHaveProperty("splitLocation");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("keeps stripe remote jobs as the Stripe company card and stripe remote unchanged", async () => {
    const reads = vi.fn(async () => stripeRows(3));
    const jobs = await runUniversalSearch("stripe remote jobs", searchDeps(reads), undefined, undefined, false, false, false, 0);
    expect(jobs.kind).toBe("company-name");
    expect(jobs.companies.map(hit => hit.slug)).toEqual(["stripe"]);
    expect(jobs.splitWorkMode).toBeUndefined();
    const remote = await runUniversalSearch("stripe remote", searchDeps(reads), undefined, undefined, false, false, false, 0);
    expect(remote.kind).toBe("company-name");
    expect(remote.companies.map(hit => hit.slug)).toEqual(["stripe"]);
  });

  it("keeps a non-listed first word as typed and the D-971 Stripe reading over a saved location", async () => {
    const reads = vi.fn(async () => stripeRows(1));
    const placed = await runUniversalSearch("stripe remote software engineer", searchDeps(reads), undefined, "India");
    expect(reads).toHaveBeenCalledWith("stripe software engineer", SEARCH_JOB_LIMIT * 5, "India");
    expect(reads).not.toHaveBeenCalledWith("stripe remote software engineer", expect.anything(), expect.anything());
    expect(placed.splitWorkMode).toBeUndefined();
    const unknown = await runUniversalSearch("software remote engineer", searchDeps(reads), undefined, undefined, false, false, false, 0);
    expect(reads).toHaveBeenCalledWith("software remote engineer", 20, undefined, []);
    expect(unknown.kind).not.toBe("company-name");
  });
});

describe("SEARCH-saved-location-phrases (D-1057): a saved location is a default, not a veto on typed words", () => {
  type Mode = "remote" | "hybrid" | "onsite" | "place";
  const remoteJob = job({ id: 9901, title: "Backend Engineer", locations: ["Remote"], workMode: "remote" });
  const hybridJob = job({ id: 9902, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "hybrid" });
  const onsiteJob = job({ id: 9903, title: "Backend Engineer", locations: ["Bengaluru"], workMode: "onsite" });
  const catalog = [remoteJob, hybridJob, onsiteJob];
  const savedDeps = (searchJobs: UniversalSearchDeps["searchJobs"]) => deps({
    loadDirectory: async () => snapshot([]),
    searchJobs,
  });
  const modeReads = (mode: Mode) => vi.fn(async (
    _q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode,
  ) => workMode === mode ? catalog.filter(row => row.workMode === mode) : catalog);

  it.each([
    ["remote jobs", "remote"],
    ["remote roles", "remote"],
    ["work from home", "remote"],
    ["hybrid jobs", "hybrid"],
    ["onsite jobs", "onsite"],
  ] as const)("%j answers the %s work mode even when a location is saved", async (query, mode) => {
    const reads = modeReads(mode);
    const result = await runUniversalSearch(query, savedDeps(reads), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, undefined, [], mode);
    expect(result.jobs.map(hit => hit.id)).toEqual(catalog.filter(row => row.workMode === mode).map(row => row.id));
    if (mode === "remote") {
      expect(result).toHaveProperty("locationResult", { location: "remote", state: "matched" });
    } else {
      expect(result.splitWorkMode).toBe(mode);
      expect(result).not.toHaveProperty("locationResult");
    }
  });

  it("splits engineer in bengaluru to Bengaluru even when a different place is saved", async () => {
    const reads = vi.fn(async () => catalog);
    const result = await runUniversalSearch("engineer in bengaluru", savedDeps(reads), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(result.splitPlaceOnly).toBeUndefined();
    expect(result.locationResult).toMatchObject({ location: "bengaluru", query: "engineer" });
  });

  it("reads jobs in bengaluru as the place alone when a location is saved", async () => {
    const placeReads = vi.fn(async (
      _q: string, _limit: number, _location?: string, _own?: readonly number[], workMode?: Mode,
    ) => workMode === "place" ? [onsiteJob] : catalog);
    const result = await runUniversalSearch("jobs in bengaluru", savedDeps(placeReads), undefined, "Bengaluru", true);
    expect(placeReads).toHaveBeenCalledWith("", SEARCH_JOB_LIMIT * 5, "bengaluru", [], "place");
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitWorkMode).toBeUndefined();
  });

  it("keeps the saved location first for a plain software engineer query", async () => {
    const local = job({ id: 9904, title: "Software Engineer", locations: ["Bengaluru"] });
    const elsewhere = job({ id: 9905, title: "Software Engineer", locations: ["London, UK"] });
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [local] : [elsewhere]);
    const result = await runUniversalSearch("software engineer", deps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(reads).toHaveBeenCalledWith("software engineer", SEARCH_JOB_LIMIT * 5, "Bengaluru");
    expect(result.jobs.map(hit => hit.id)).toEqual([local.id, elsewhere.id]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
  });

  it("keeps a whole company name ending in a place when a location is saved", async () => {
    const named = company({ id: 6, slug: "acme-london", name: "Acme London" });
    const reads = vi.fn(async () => []);
    const source = deps({
      loadDirectory: async () => ({ ...snapshot(), companies: [...snapshot().companies, named] }),
      searchJobs: reads,
    });
    const result = await runUniversalSearch("Acme London", source, undefined, "Bengaluru", true);
    expect(result.companies.map(hit => hit.slug)).toEqual([named.slug]);
    expect(result).not.toHaveProperty("splitLocation");
  });

  it("keeps remote alone as the company Remote when a location is saved", async () => {
    const remoteCo = company({ id: 8, slug: "remote", name: "Remote", domains: ["remote.com"] });
    const local = deps({
      loadDirectory: async () => ({ companies: [remoteCo, acme], presentIds: new Set<number>() }),
      searchJobs: async () => [],
    });
    const result = await runUniversalSearch("remote", local, undefined, "Bengaluru", true);
    expect(result.companies.map(hit => hit.slug)).toEqual(["remote"]);
  });

  it("keeps exact=1 searching the typed words when a location is saved", async () => {
    const reads = vi.fn(async () => []);
    const result = await runUniversalSearch(
      "engineer in bengaluru", savedDeps(reads), undefined, "Bengaluru", true, false, false, undefined, true,
    );
    expect(reads).toHaveBeenCalledWith("engineer in bengaluru", SEARCH_JOB_LIMIT * 5, "Bengaluru");
    expect(result).not.toHaveProperty("splitLocation");
  });
});
