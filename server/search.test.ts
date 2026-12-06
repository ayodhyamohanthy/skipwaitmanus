// SEARCH-universal (D-394): one search box takes a job title, a job link, a
// company name or a company website. These tests pin the classification, the
// title ranking (exact phrase first, open jobs only), the URL/website
// resolution (directory first, work-domain rules), the presence label and the
// public route (signed out, length cap, rate limit).
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AdminCompany, DiscoveredCompany } from "../shared/companies";
import { SEARCH_JOB_LIMIT, SEARCH_QUERY_MAX, searchResponseSchema } from "../shared/search";
import { classifySearchInput, rankJobTitle, rankedSearchJobs, runUniversalSearch, searchCatalogJobs, type CatalogJobRow, type DirectorySnapshot, type UniversalSearchDeps } from "./search";
import { registerSearchRoutes } from "./searchRoutes";
import { createReachSigner, createReachWitnessIssuer } from "./reachTelemetry";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import type { DiscoveryOutcome } from "./companyDiscovery";
import type { JobLinkPreview } from "./jobLinkPreview";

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
  it("ranks the exact phrase first, then a title prefix, then a title match, then a location match", () => {
    const exact = rankJobTitle("Product Designer", ["Remote"], "product designer");
    const prefix = rankJobTitle("Product Designer II", ["Remote"], "product designer");
    const contains = rankJobTitle("Senior Product Designer", ["Remote"], "product designer");
    const location = rankJobTitle("Designer", ["Product Designer Hub"], "product designer");
    expect(exact).toBe(0);
    expect(prefix).toBe(1);
    expect(contains).toBe(2);
    expect(location).toBe(3);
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

  it("applies the work-domain rules to a discovered website (about.google -> google.com)", async () => {
    const result = await runUniversalSearch("about.google", deps());
    expect(result.kind).toBe("company-website");
    expect(result.companies.map(hit => hit.slug)).toEqual(["google"]);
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

  it("a phrase ending with a place searches the rest with that place first (\"engineer bengaluru\")", async () => {
    const reads = vi.fn(searchJobs);
    const result = await runUniversalSearch("engineer bengaluru", deps({ searchJobs: reads }));
    expect(result.jobs.map(hit => hit.title)).toEqual(["Engineer", "Senior Engineer", "Engineer", "Engineer"]);
    expect(reads).toHaveBeenCalledWith("engineer", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(result.query).toBe("engineer bengaluru");
  });

  it("a company named with a place still finds the company, and the location box wins over the phrase", async () => {
    expect((await runUniversalSearch("Google Bengaluru", deps())).companies.map(hit => hit.slug)).toEqual(["google"]);
    const reads = vi.fn(searchJobs);
    await runUniversalSearch("engineer london", deps({ searchJobs: reads }), undefined, "Bengaluru");
    expect(reads).toHaveBeenCalledWith("engineer london", SEARCH_JOB_LIMIT * 5, "Bengaluru");
  });

  it("the route passes loc through and refuses an over-long one", async () => {
    const search = vi.fn(async (q: string, clientKey?: string, location?: string) => runUniversalSearch(q, deps(), clientKey, location));
    const app = express();
    registerSearchRoutes(app, { search });
    expect((await request(app).get("/api/search?q=engineer&loc=Pune")).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.anything(), "Pune");
    expect((await request(app).get(`/api/search?q=engineer&loc=${"x".repeat(81)}`)).status).toBe(400);
    expect((await request(app).get("/api/search?q=engineer&city=Pune")).status).toBe(400);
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

describe("company-first search (SEARCH-company-first-jobs / D-360 (3))", () => {
  const tcsJobs = [
    job({ id: 11, title: "Software Engineer", companySlug: "tcs", companyName: "TCS", locations: ["Bengaluru, India"], publishedAt: "2026-11-28T00:00:00.000Z" }),
    job({ id: 12, title: "Data Analyst", companySlug: "tcs", companyName: "TCS", locations: ["Pune, India"], publishedAt: "2026-11-29T00:00:00.000Z" }),
    job({ id: 13, title: "TCS Academy Trainer", companySlug: "tcs", companyName: "TCS", locations: ["Mumbai, India"] }),
    job({ id: 14, title: "Product Designer", companySlug: "acme", companyName: "Acme", locations: ["Remote"] }),
    job({ id: 15, title: "Engineer at TCS partner", companySlug: "acme", companyName: "Acme", locations: ["Remote"] }),
  ];

  it("a query naming a company returns that company's own career jobs even when the title does not contain the name", () => {
    const hits = searchCatalogJobs(tcsJobs, "tcs", SEARCH_JOB_LIMIT);
    expect(hits.filter(row => row.companySlug === "tcs").map(row => row.id)).toEqual([13, 12, 11]);
    // another company's job that only mentions the name is still returned, but not as the named company's
    expect(hits.some(row => row.id === 15)).toBe(true);
    expect(hits.find(row => row.id === 15)?.companySlug).toBe("acme");
    // nothing invented: a company with no open jobs contributes none
    expect(searchCatalogJobs([tcsJobs[3]!], "tcs", SEARCH_JOB_LIMIT)).toEqual([]);
  });

  it("matches the folded company name, not just substrings, and keeps own-company jobs first", () => {
    expect(searchCatalogJobs(tcsJobs, "TCS", SEARCH_JOB_LIMIT).every(row => row.companySlug === "tcs" || row.id === 15)).toBe(true);
    const first = searchCatalogJobs(tcsJobs, "tcs", SEARCH_JOB_LIMIT)[0];
    expect(first?.companySlug).toBe("tcs");
  });

  it("applies location ranking to a named company's own jobs (D-441)", async () => {
    const rows = tcsJobs.filter(row => row.companySlug === "tcs");
    const searchJobs = vi.fn(async (_q: string, _limit: number, location?: string) =>
      location ? rows.filter(row => row.locations.some(place => place.toLowerCase().includes(location.toLowerCase()))) : rows);
    const local = await rankedSearchJobs({ searchJobs }, "tcs", "Pune");
    expect(local[0]?.id).toBe(12);
    expect(local.some(row => row.id === 12)).toBe(true);
  });
});
