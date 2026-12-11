// FIRSTVISIT-directory-top-employers (D-501 (4), D-503): the evidence check's pure verdicts.
import { describe, expect, it } from "vitest";
import { classifySearch, domainMatches, jobsTotal, markdownReport, summarize, TOP_EMPLOYER_CHECKS } from "./firstvisit-directory-check.mjs";

const amazon = { query: "Amazon", domain: "amazon.com", region: "global" };
const answer = (over: Record<string, unknown>) => ({ kind: "company-name", query: "x", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok", ...over });

describe("TOP_EMPLOYER_CHECKS", () => {
  it("names each employer once, with a bare lowercase domain and a region", () => {
    const names = TOP_EMPLOYER_CHECKS.map(check => check.query.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(TOP_EMPLOYER_CHECKS.length).toBeGreaterThanOrEqual(40);
    for (const check of TOP_EMPLOYER_CHECKS) {
      expect(check.domain, check.query).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      expect(["global", "india"], check.query).toContain(check.region);
    }
    for (const query of ["Amazon", "Meta", "Deloitte", "Google", "Microsoft", "Nvidia", "Flipkart"]) expect(names, query).toContain(query.toLowerCase());
  });
});

describe("domainMatches", () => {
  it("accepts the domain itself and its subdomains, never a look-alike or another country's site", () => {
    expect(domainMatches("amazon.com", "amazon.com")).toBe(true);
    expect(domainMatches("WWW2.Deloitte.com", "deloitte.com")).toBe(true);
    expect(domainMatches("amazon.it", "amazon.com")).toBe(false);
    expect(domainMatches("notamazon.com", "amazon.com")).toBe(false);
    expect(domainMatches("meta.org", "meta.com")).toBe(false);
  });
});

describe("classifySearch", () => {
  it("listed: a directory company holds the official domain", () => {
    const result = classifySearch(amazon, answer({ companies: [{ slug: "amazon", name: "Amazon", domains: ["amazon.com", "amazon.jobs"] }] }));
    expect(result).toMatchObject({ verdict: "listed", slug: "amazon", found: "amazon.com" });
  });

  it("listed-other: the first directory company is not the one at the official domain", () => {
    expect(classifySearch(amazon, answer({ companies: [{ slug: "amazonia", name: "Amazonia", domains: ["amazonia.org"] }] })).verdict).toBe("listed-other");
  });

  it("discovered-official, discovered-other-name and discovered-wrong read the first worldwide candidate", () => {
    expect(classifySearch(amazon, answer({ discovered: [{ name: "Amazon", domain: "amazon.com" }] }))).toMatchObject({ verdict: "discovered-official", found: "amazon.com" });
    expect(classifySearch({ query: "Deloitte", domain: "deloitte.com", region: "global" }, answer({ discovered: [{ name: "Deloitte Deutschland", domain: "www2.deloitte.com" }] })).verdict).toBe("discovered-other-name");
    expect(classifySearch(amazon, answer({ discovered: [{ name: "Amazon", domain: "amazon.it" }, { name: "Amazon", domain: "amazon.com" }] }))).toMatchObject({ verdict: "discovered-wrong", found: "amazon.it" });
  });

  it("a legal name on the official domain itself is the employer; an alternate official domain counts too", () => {
    const apple = { query: "Apple", domain: "apple.com", region: "global" };
    expect(classifySearch(apple, answer({ discovered: [{ name: "Apple Inc.", domain: "www.apple.com" }] }))).toMatchObject({ verdict: "discovered-official", name: "Apple Inc." });
    const hdfc = TOP_EMPLOYER_CHECKS.find(check => check.query === "HDFC Bank");
    expect(hdfc?.also).toContain("hdfc.bank.in");
    expect(classifySearch(hdfc!, answer({ discovered: [{ name: "HDFC Bank", domain: "hdfc.bank.in" }] })).verdict).toBe("discovered-official");
  });

  it("missing: nothing listed and nothing discovered; a failed request is unknown, never missing", () => {
    expect(classifySearch(amazon, answer({})).verdict).toBe("missing");
    expect(classifySearch(amazon, answer({ discoveryState: "ok" })).verdict).toBe("missing");
    expect(classifySearch(amazon, null).verdict).toBe("unknown");
  });

  it("degraded: a worldwide lookup that did not finish says nothing about the employer, so it is never missing", () => {
    expect(classifySearch(amazon, answer({ discoveryState: "degraded" })).verdict).toBe("degraded");
    expect(classifySearch(amazon, answer({ discoveryState: "degraded", discovered: [{ name: "Amazon", domain: "amazon.com" }] })).verdict).toBe("discovered-official");
  });
});

describe("jobsTotal", () => {
  it("sums the level facet of a company jobs answer, and is null when the answer has none", () => {
    expect(jobsTotal({ jobs: [], facets: { levels: { "2": 464, "5": 158 } } })).toBe(622);
    expect(jobsTotal({ jobs: [] })).toBeNull();
    expect(jobsTotal(null)).toBeNull();
  });
});

describe("summarize and markdownReport", () => {
  const results = [
    { check: amazon, verdict: "discovered-wrong", slug: null, found: "amazon.it", jobs: null },
    { check: { query: "TCS", domain: "tcs.com", region: "india" }, verdict: "listed", slug: "tcs", found: "tcs.com", jobs: 0 },
    { check: { query: "Google", domain: "google.com", region: "global" }, verdict: "discovered-official", slug: null, found: "google.com", jobs: null },
  ];

  it("counts each verdict and the ones a seeker can act on", () => {
    expect(summarize(results)).toEqual({ total: 3, right: 2, counts: { "discovered-official": 1, "discovered-wrong": 1, listed: 1 } });
  });

  it("writes one table row per employer, in check order, with the totals line", () => {
    const report = markdownReport(results, "https://skipwait.me", "2026-12-11T03:00:00Z");
    expect(report).toContain("| Amazon | global | amazon.com | discovered-wrong | amazon.it |  |");
    expect(markdownReport([{ check: { query: "Apple", domain: "apple.com", region: "global" }, verdict: "discovered-official", slug: null, found: "apple.com", name: "Apple Inc.", jobs: null }], "b", "t")).toContain("| apple.com (Apple Inc.) |");
    expect(report).toContain("| TCS | india | tcs.com | listed | tcs.com (tcs) | 0 |");
    expect(report.indexOf("| Amazon")).toBeLessThan(report.indexOf("| TCS"));
    expect(report).toContain("2 of 3 answer with the right company");
  });
});
