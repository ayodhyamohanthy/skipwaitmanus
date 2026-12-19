import { describe, expect, it, vi } from "vitest";
import type { DiscoveryFetch } from "./companyDiscovery";
import { articleCompanyDomain, readDiscoveryEntities, searchCompanyEntityIds } from "./companyDiscoverySources";

const response = (payload: object): DiscoveryFetch => vi.fn(async () => ({ ok: true, json: async () => payload }));
const links = (urls: string[], title = "Rippling (company)") => ({ query: { pages: [{ title, extlinks: urls.map(url => ({ url })) }] } });

describe("bounded company recovery source contracts", () => {
  it("requests aliases, fallback labels and all sitelinks for bounded entity evidence", async () => {
    const fetchImpl = vi.fn(response({ entities: {} }));
    await readDiscoveryEntities(fetchImpl, ["Q1"]);
    const params = new URL(fetchImpl.mock.calls[0]?.[0] ?? "").searchParams;
    expect(params.get("props")?.split("|")).toEqual(expect.arrayContaining(["claims", "labels", "aliases", "descriptions", "sitelinks"]));
    const languages = params.get("languages")?.split("|") ?? [];
    expect(languages.includes("en") && (languages.includes("mul") || params.get("languagefallback") === "1")).toBe(true);
    expect(params.has("sitefilter")).toBe(false);
  });

  it("preserves optional parent/operator claims, statement ranks, aliases and multilingual sitelinks", async () => {
    // Synthetic protocol fixture: these IDs and counts are not live employer facts.
    const parent = { rank: "preferred", mainsnak: { datavalue: { value: { id: "Q2" } } } };
    const operator = { rank: "normal", mainsnak: { datavalue: { value: { id: "Q1" } } } };
    const websites = ["preferred", "normal", "deprecated"].map(rank => ({ rank, mainsnak: { datavalue: { value: "https://example.com/" } } }));
    const evidence = {
      labels: { mul: { value: "Example, Inc." } },
      aliases: { en: [{ value: "Example Incorporated" }], mul: [{ value: "Example" }] },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: "Q4830453" } } } }],
        P749: [parent], P137: [operator], P856: [...websites, { mainsnak: { datavalue: { value: "https://example.org/" } } }],
      },
      sitelinks: {
        enwiki: { site: "enwiki", title: "Example (company)" },
        dewiki: { site: "dewiki", title: "Beispiel" },
        frwiki: { title: "Exemple" },
        commonswiki: { site: "commonswiki" },
      },
    };
    const entities = await readDiscoveryEntities(response({ entities: { Q1: evidence, Q2: { claims: {} } } }), ["Q1", "Q2"]);
    expect(entities.Q1).toMatchObject(evidence);
    expect(entities.Q2).toEqual({ claims: {} });
    expect(await articleCompanyDomain(response(links(["https://example.com/"], "Example (company)")), "Example", "Example (company)")).toBe("example.com");
  });

  it.each([
    { claims: { P749: [{ mainsnak: { datavalue: { value: { id: "not-an-entity" } } } }] } },
    { claims: { P137: [{ mainsnak: { datavalue: { value: { id: 7 } } } }] } },
    { claims: { P137: "not-claims" } },
    { claims: { P31: [{ rank: "invented", mainsnak: { datavalue: { value: { id: "Q4830453" } } } }] } },
    { claims: { P856: [{ rank: "invented", mainsnak: { datavalue: { value: "https://example.com/" } } }] } },
    { claims: { P749: [{ rank: 7, mainsnak: { datavalue: { value: { id: "Q2" } } } }] } },
    { aliases: { en: "not-aliases" } },
    { aliases: { mul: [{ value: 7 }] } },
    { sitelinks: { dewiki: { title: 42 } } },
    { sitelinks: { frwiki: { site: 42, title: "Example" } } },
  ])("rejects malformed ranking evidence %#", async evidence => {
    await expect(readDiscoveryEntities(response({ entities: { Q1: evidence } }), ["Q1"])).rejects.toThrow();
  });

  it("rejects malformed company IDs before another entity request", async () => {
    await expect(searchCompanyEntityIds(response({ query: { search: [{ title: "not-an-entity" }] } }), "Rippling")).rejects.toThrow();
  });

  it("rejects malformed entity and article payloads", async () => {
    await expect(readDiscoveryEntities(response({ entities: { Q1: { sitelinks: { enwiki: { title: 42 } } } } }), ["Q1"])).rejects.toThrow();
    await expect(articleCompanyDomain(response({ query: { pages: [{ title: "Rippling (company)", extlinks: "invalid" }] } }), "Rippling", "Rippling (company)")).rejects.toThrow();
  });

  it("refuses a different article before reading and verifies the returned page title", async () => {
    const fetchImpl = vi.fn(response(links(["https://rippling.com/"])));
    expect(await articleCompanyDomain(fetchImpl, "Rippling", "Rippling muscle disease")).toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await articleCompanyDomain(response(links(["https://rippling.com/"], "Other company")), "Rippling", "Rippling (company)")).toBeUndefined();
  });

  it("refuses tenant hosting, unrelated hosts, scripts, subdomains and truncated links", async () => {
    for (const url of ["https://rippling.github.io/", "https://rippling.blogspot.com/", "https://rippling.example.com/", "https://ripplingapp.com/", "javascript://rippling.com/"]) {
      expect(await articleCompanyDomain(response(links([url])), "Rippling", "Rippling (company)")).toBeUndefined();
    }
    expect(await articleCompanyDomain(response({ ...links(["https://rippling.com/"]), continue: { elcontinue: "more" } }), "Rippling", "Rippling (company)")).toBeUndefined();
  });

  it("accepts one root domain, dedupes repeated links and refuses two matching domains", async () => {
    expect(await articleCompanyDomain(response(links(["https://rippling.com/", "http://www.rippling.com/careers"])), "Rippling", "Rippling (company)")).toBe("rippling.com");
    expect(await articleCompanyDomain(response(links(["https://rippling.com/", "https://rippling.io/"])), "Rippling", "Rippling (company)")).toBeUndefined();
  });

  it("keeps provider rate-limit failures visible to the existing breaker", async () => {
    const fetchImpl: DiscoveryFetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    await expect(searchCompanyEntityIds(fetchImpl, "Rippling")).rejects.toMatchObject({ status: 429 });
  });
});
