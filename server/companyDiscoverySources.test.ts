import { describe, expect, it, vi } from "vitest";
import type { DiscoveryFetch } from "./companyDiscovery";
import { articleCompanyDomain, readDiscoveryEntities, searchCompanyEntityIds } from "./companyDiscoverySources";

const response = (payload: object): DiscoveryFetch => vi.fn(async () => ({ ok: true, json: async () => payload }));
const links = (urls: string[], title = "Rippling (company)") => ({ query: { pages: [{ title, extlinks: urls.map(url => ({ url })) }] } });

describe("bounded company recovery source contracts", () => {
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
