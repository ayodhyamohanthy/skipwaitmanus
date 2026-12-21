// @vitest-environment node
import { describe, expect, it, vi, type Mock } from "vitest";
import type { AdminCompany, DiscoveredCompany } from "../shared/companies";
import type { DiscoveryOutcome } from "./companyDiscovery";
import { runUniversalSearch, type CatalogJobRow, type UniversalSearchDeps } from "./search";

const zalando: DiscoveredCompany = { name: "Zalando", domain: "zalando.de", source: "wikidata" };
const candidate = (domain: string): DiscoveredCompany => ({ name: domain, domain, source: "wikidata" });

function websiteDeps(companies: DiscoveredCompany[], degraded = false): UniversalSearchDeps & { discover: Mock<UniversalSearchDeps["discover"]> } {
  return {
    loadDirectory: async () => ({ companies: [], presentIds: new Set<number>() }),
    discover: vi.fn(async (): Promise<DiscoveryOutcome> => ({ companies, degraded })),
    preview: async () => { throw new Error("Website searches must not fetch a posting"); },
    searchJobs: async () => { throw new Error("Website searches must not search job titles"); },
    catalogEnabled: () => true,
  };
}

describe("company website brand matching", () => {
  it.each(["zalando.com", "https://www.zalando.co.uk", "https://careers.zalando.com"])(
    "finds the first same-brand official domain for %s, not a near match or a second country site", async query => {
      const deps = websiteDeps([candidate("notzalando.de"), zalando, candidate("zalando.fr")]);
      const result = await runUniversalSearch(query, deps, "browser");
      expect(result.discovered).toEqual([zalando]);
      expect(result.companies).toEqual([]);
      expect(result.jobLink).toBeNull();
      expect(deps.discover).toHaveBeenCalledExactlyOnceWith("zalando", "browser");
    },
  );

  it("prefers exact-domain discovery even when the brand fallback appears first", async () => {
    const exact = candidate("zalando.com");
    const result = await runUniversalSearch("zalando.com", websiteDeps([zalando, exact]));
    expect(result.discovered).toEqual([exact]);
  });

  it.each([{ domains: [] }, { domains: ["notzalando.de"] }, { domains: ["zalando.example.de"] }])("keeps unrelated or empty discovery empty: $domains", async ({ domains }) => {
    const result = await runUniversalSearch("zalando.com", websiteDeps(domains.map(candidate)));
    expect(result.discovered).toEqual([]);
    expect(result.discoveryState).toBe("ok");
  });

  it.each([{ companies: [] }, { companies: [zalando] }])("retains degraded discovery and its partial candidates: $companies", async ({ companies }) => {
    const result = await runUniversalSearch("zalando.com", websiteDeps(companies, true));
    expect(result.discovered).toEqual(companies);
    expect(result.discoveryState).toBe("degraded");
  });

  it("keeps a failed discovery degraded rather than reporting a successful no-match", async () => {
    const deps = websiteDeps([]);
    deps.discover.mockRejectedValue(new Error("Discovery unavailable"));
    const result = await runUniversalSearch("zalando.com", deps);
    expect(result.discovered).toEqual([]);
    expect(result.discoveryState).toBe("degraded");
  });

  it("uses the directory owner without running discovery", async () => {
    const owner: AdminCompany = {
      id: 1, slug: "zalando", name: "Zalando", initials: "ZA", industry: "Retail", location: "Global",
      functions: ["Engineering"], blurb: "A retailer.", domains: ["zalando.com"], primaryDomain: "zalando.com",
      openToReferrals: false, status: "listed", sortOrder: 0, updatedAt: "2026-11-30T00:00:00.000Z",
    };
    const deps = websiteDeps([zalando]);
    deps.loadDirectory = async () => ({ companies: [owner], presentIds: new Set<number>() });
    const result = await runUniversalSearch("zalando.com", deps);
    expect(result.companies.map(hit => hit.slug)).toEqual(["zalando"]);
    expect(result.discovered).toEqual([]);
    expect(deps.discover).not.toHaveBeenCalled();
  });

  it("does not infer a job link's employer from a country-domain brand match", async () => {
    const deps = websiteDeps([zalando]);
    const result = await runUniversalSearch("https://zalando.com/jobs/123", deps);
    expect(result.discovered).toEqual([]);
    expect(result.companies).toEqual([]);
    expect(result.jobLink).toBeNull();
  });
});

describe("SEARCH-tech-skill-queries (D-775): dotted skill searches fall back to the text answer", () => {
  const row = (id: number, title: string): CatalogJobRow => ({
    id, companyId: 1, companySlug: "acme", companyName: "Acme", title, locations: ["Remote"],
    applyUrl: `https://acme.example/jobs/${id}`, publishedAt: "2026-11-20T00:00:00.000Z", level: 5, closedAt: null,
  });

  it.each([
    ["Node.js", "Fullstack Developer - AI Product (Node.JS, Python, React)"],
    ["Next.js", "NextJS Senior Engineer"],
    ["React.js", "React JS Developer"],
    ["Vue.js", "VueJS Developer"],
  ])("answers %s as a job-title search with its catalog jobs, not an empty company website", async (query, title) => {
    const searchJobs = vi.fn(async () => [row(1, title)]);
    const deps = { ...websiteDeps([]), searchJobs };
    const result = await runUniversalSearch(query, deps, "browser");
    expect(result.kind).toBe("job-title");
    expect(result.companies).toEqual([]);
    expect(result.discovered).toEqual([]);
    expect(result.jobLink).toBeNull();
    expect(result.jobs.map(hit => hit.id)).toEqual([1]);
    expect(searchJobs).toHaveBeenCalledWith(query, expect.any(Number));
  });

  it("matches nodejs and Node JS to the same titles", async () => {
    const searchJobs = vi.fn(async () => [row(1, "Node JS Developer"), row(2, "Node.js Developer"), row(3, "Node Developer")]);
    const result = await runUniversalSearch("nodejs", { ...websiteDeps([]), searchJobs });
    expect(result.kind).toBe("job-title");
    expect(result.jobs.map(hit => hit.id).sort()).toEqual([1, 2]);
  });

  it("keeps an unresolved non-skill company domain as a company-website answer without searching jobs", async () => {
    const result = await runUniversalSearch("salesforce.com", websiteDeps([]));
    expect(result.kind).toBe("company-website");
    expect(result.jobs).toEqual([]);
    expect(result.companies).toEqual([]);
  });

  it("keeps discovery results for a dotted skill when a company matches the host", async () => {
    const match: DiscoveredCompany = { name: "Node", domain: "node.js", source: "wikidata" };
    const deps = { ...websiteDeps([match]), searchJobs: async () => { throw new Error("must not fall back when discovery matched"); } };
    const result = await runUniversalSearch("node.js", deps);
    expect(result.kind).toBe("company-website");
    expect(result.discovered).toEqual([match]);
  });
});
