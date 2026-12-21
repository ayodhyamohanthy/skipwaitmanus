import { describe, expect, it, vi } from "vitest";
import { employerHandlesFromTargetUrl, employerSuggestionFromTargetUrl, resolveEmployerSuggestion } from "./employerSuggestion";

const DIRECTORY = {
  companies: [
    { slug: "nvidia", name: "NVIDIA Corporation", domains: ["nvidia.com"] },
    { slug: "tcs", name: "Tata Consultancy Services", domains: ["tcs.com"] },
    { slug: "acme", name: "Acme", domains: ["acme.com", "acme.io"] },
    { slug: "twin-a", name: "Twin Labs", domains: ["twin-a.com"] },
    { slug: "twin-b", name: "Twin Labs", domains: ["twin-b.com"] },
  ],
};
const directory = () => Promise.resolve(DIRECTORY);
const emptyDirectory = () => Promise.resolve({ companies: [] });

describe("hosted link tenant handles (BUG-3329)", () => {
  it.each([
    ["https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1", ["nvidia"]],
    ["https://acme.wd3.myworkdaysite.com/recruiting/acme/x/job/1", ["acme"]],
    ["https://acme.taleo.net/careersection/2/jobdetail.ftl?job=1", ["acme"]],
    ["https://acme.bamboohr.com/careers/42", ["acme"]],
    ["https://acme.icims.com/jobs/1/job", ["acme"]],
    ["https://acme.teamtailor.com/jobs/1", ["acme"]],
    ["https://acme.successfactors.com/career?company=acme", ["acme"]],
    ["https://jobs.lever.co/acme-inc/123", ["acme"]],
  ])("parses the tenant handle from %s without fetching it", (url, expected) => {
    expect(employerHandlesFromTargetUrl(url)).toEqual(expected);
  });

  it.each([
    "https://www.linkedin.com/jobs/view/4446365089/",
    "https://www.indeed.com/viewjob?jk=123",
    "https://www.glassdoor.com/job-listing/x-JV_IC1.htm",
    "https://careers.example.com/jobs/product-designer",
  ])("finds no tenant handle in %s", url => {
    expect(employerHandlesFromTargetUrl(url)).toEqual([]);
  });
});

describe("tenant name to directory or discovery company (BUG-3329)", () => {
  it("resolves an exact directory name, ignoring legal suffixes and case", async () => {
    const discover = vi.fn();
    expect(await resolveEmployerSuggestion("nvidia", { listDirectory: directory, discover })).toEqual({ name: "NVIDIA Corporation", domain: "nvidia.com" });
    expect(discover).not.toHaveBeenCalled();
  });

  it("resolves a known directory alias by its exact name", async () => {
    expect(await resolveEmployerSuggestion("tata", { listDirectory: directory })).toEqual({ name: "Tata Consultancy Services", domain: "tcs.com" });
  });

  it("uses the primary domain when the directory lists several", async () => {
    expect(await resolveEmployerSuggestion("acme", { listDirectory: directory })).toEqual({ name: "Acme", domain: "acme.com" });
  });

  it("never guesses when the directory has more than one company with that name", async () => {
    const discover = vi.fn(async () => ({ companies: [{ name: "Twin Labs", domain: "twin.example", source: "wikidata" as const }], degraded: false }));
    expect(await resolveEmployerSuggestion("twin labs", { listDirectory: directory, discover })).toBeUndefined();
    expect(discover).not.toHaveBeenCalled();
  });

  it("falls back to discovery by the exact name when the directory does not list it", async () => {
    const discover = vi.fn(async () => ({
      companies: [
        { name: "Nvidia Systems", domain: "nvidia-systems.example", source: "wikidata" as const },
        { name: "NVIDIA", domain: "nvidia.com", source: "wikidata" as const },
      ],
      degraded: false,
    }));
    expect(await resolveEmployerSuggestion("nvidia", { listDirectory: emptyDirectory, discover })).toEqual({ name: "NVIDIA", domain: "nvidia.com" });
    expect(discover).toHaveBeenCalledWith("nvidia");
  });

  it("does not suggest a differently named discovery result", async () => {
    const discover = vi.fn(async () => ({ companies: [{ name: "Different Company", domain: "different.example", source: "wikidata" as const }], degraded: false }));
    expect(await resolveEmployerSuggestion("nvidia", { listDirectory: emptyDirectory, discover })).toBeUndefined();
  });

  it("returns no suggestion when the directory and discovery fail or are degraded", async () => {
    expect(await resolveEmployerSuggestion("globex", { listDirectory: emptyDirectory, discover: () => Promise.resolve({ companies: [], degraded: true, reason: "upstream" }) })).toBeUndefined();
    expect(await resolveEmployerSuggestion("", { listDirectory: directory })).toBeUndefined();
  });

  it("resolves the first handle from a pasted hosted link end to end", async () => {
    expect(await employerSuggestionFromTargetUrl("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/1", { listDirectory: directory }))
      .toEqual({ name: "NVIDIA Corporation", domain: "nvidia.com" });
    expect(await employerSuggestionFromTargetUrl("https://www.indeed.com/viewjob?jk=123", { listDirectory: directory })).toBeUndefined();
  });
});
