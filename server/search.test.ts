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
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "none" });
    expect(result.query).toBe("product manager bengaluru");
    expect(result.jobs.map(hit => hit.id)).toEqual([elsewhere.id]);
    expect(result.jobs[0]?.locationMatch).toBe(false);
    expect(reads).toHaveBeenCalledWith("product manager", SEARCH_JOB_LIMIT * 5, "bengaluru");
    expect(searchResponseSchema.parse(result)).toEqual(result);
  });

  it("reports matches from the separate local read even when the general candidates have none", async () => {
    const reads = vi.fn(async (_q: string, _limit: number, location?: string) => location ? [local] : [elsewhere]);
    const result = await runUniversalSearch("product manager bengaluru", deps({ searchJobs: reads }), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "matched" });
    expect(result.jobs.map(hit => hit.id)).toEqual([local.id, elsewhere.id]);
    expect(result.jobs.map(hit => hit.locationMatch)).toEqual([true, false]);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("lets an explicit location override the inline city without changing the existing search text", async () => {
    const reads = vi.fn(async () => [
      { ...elsewhere, title: "Product Manager London" },
      { ...local, title: "Product Manager London" },
    ]);
    const result = await runUniversalSearch("product manager london", deps({ searchJobs: reads }), undefined, "Bengaluru", true);
    expect(result).toHaveProperty("locationResult", { location: "Bengaluru", state: "matched" });
    expect(result.jobs.map(hit => hit.id)).toEqual([local.id, elsewhere.id]);
    expect(reads).toHaveBeenCalledWith("product manager london", SEARCH_JOB_LIMIT * 5, "Bengaluru");
  });

  it("keeps a whole company name ending in a place and only uses a separately supplied location", async () => {
    const named = company({ id: 5, slug: "acme-london", name: "Acme London" });
    const reads = vi.fn(async () => [{ ...local, title: "Acme London Engineer" }]);
    const source = deps({ loadDirectory: async () => ({ ...snapshot(), companies: [...snapshot().companies, named] }), searchJobs: reads });
    const result = await runUniversalSearch("Acme London", source, undefined, undefined, true);
    expect(result.companies.map(hit => hit.slug)).toEqual([named.slug]);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs[0]).not.toHaveProperty("locationMatch");
    expect(reads).toHaveBeenCalledExactlyOnceWith("Acme London", SEARCH_JOB_LIMIT * 5);
    const explicit = await runUniversalSearch("Acme London", source, undefined, "Bengaluru", true);
    expect(explicit).toHaveProperty("locationResult", { location: "Bengaluru", state: "matched" });
  });

  it("reports none for a successful enabled catalog search even when every job list is empty", async () => {
    const result = await runUniversalSearch("product manager bengaluru", deps(), undefined, undefined, true);
    expect(result.catalogState).toBe("ok");
    expect(result.jobs).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "none" });
  });

  it("reports unavailable with the catalog off and never reads jobs", async () => {
    const reads = vi.fn(async () => [local]);
    const result = await runUniversalSearch("product manager bengaluru", deps({ catalogEnabled: () => false, searchJobs: reads }), undefined, undefined, true);
    expect(result.catalogState).toBe("unavailable");
    expect(result.jobs).toEqual([]);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: "unavailable" });
    expect(reads).not.toHaveBeenCalled();
  });

  it.each([true, false])("uses the request's single catalog verdict when enabled initially is %s", async enabled => {
    const catalogEnabled = vi.fn<UniversalSearchDeps["catalogEnabled"]>().mockReturnValueOnce(enabled).mockReturnValue(!enabled);
    const reads = vi.fn(async () => []);
    const result = await runUniversalSearch("product manager bengaluru", deps({ catalogEnabled, searchJobs: reads }), undefined, undefined, true);
    expect(result).toHaveProperty("locationResult", { location: "bengaluru", state: enabled ? "none" : "unavailable" });
    expect(result.catalogState).toBe(enabled ? "ok" : "unavailable");
    expect(catalogEnabled).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledTimes(enabled ? 2 : 0);
  });

  it.each(["general", "local"])("propagates a thrown %s catalog read instead of declaring none", async failingRead => {
    const source = deps({ searchJobs: async (_q, _limit, location) => {
      if (Boolean(location) === (failingRead === "local")) throw new Error("catalog read failed");
      return [elsewhere];
    } });
    await expect(runUniversalSearch("product manager bengaluru", source, undefined, undefined, true)).rejects.toThrow("catalog read failed");
  });

  it("omits location metadata for text without a location even when details are requested", async () => {
    const result = await runUniversalSearch("product manager", deps({ searchJobs: async () => [local] }), undefined, undefined, true);
    expect(result.jobs).toHaveLength(1);
    expect(result).not.toHaveProperty("locationResult");
    expect(result.jobs[0]).not.toHaveProperty("locationMatch");
  });

  it.each(["https://boards.greenhouse.io/acme/jobs/123", "https://www.stripe.com"])("omits a location verdict for URL input %s", async query => {
    const reads = vi.fn(async () => [local]);
    const result = await runUniversalSearch(query, deps({ searchJobs: reads }), undefined, "Bengaluru", true);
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
      { location: "Bengaluru", state: "none", count: 0 }, null,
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
    expect(detailed.body).toHaveProperty("locationResult", { location: "bengaluru", state: "none" });
    expect(detailed.body.jobs[0]).toMatchObject({ id: elsewhere.id, locationMatch: false });
    const legacy = await request(app).get("/api/search").query({ q: "product manager bengaluru" });
    expect(legacy.status).toBe(200);
    expect(legacy.body).not.toHaveProperty("locationResult");
    expect(legacy.body.jobs[0]).not.toHaveProperty("locationMatch");
    expect(search).toHaveBeenLastCalledWith("product manager bengaluru", expect.anything(), undefined);
  });

  it("the route preserves errors when an opted-in catalog read fails", async () => {
    const app = express();
    registerSearchRoutes(app, { search: (q, key, location, details) => runUniversalSearch(q, deps({ searchJobs: async () => { throw new Error("catalog read failed"); } }), key, location, details) });
    const result = await request(app).get("/api/search").query({ q: "product manager bengaluru", locationDetails: "1" });
    expect(result.status).toBe(500);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.body).toEqual({ error: "We could not search right now" });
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
