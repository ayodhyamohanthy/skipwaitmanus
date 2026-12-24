import { describe, expect, it } from "vitest";
import { bestBetsJobFromStored, bestBetsProfileFromStored, parseBestBetsList, parseBestBetsRoles } from "./bestBetsStore";

describe("best bets store mapping (D-456, D-539)", () => {
  it("reads stored JSON lists defensively and bounds them", () => {
    expect(parseBestBetsList("[\"Bengaluru, India\", \" Bengaluru, India \", 7, \"\", \"Remote\"]", 10, 160)).toEqual(["Bengaluru, India", "Remote"]);
    expect(parseBestBetsList("not json", 10, 160)).toEqual([]);
    expect(parseBestBetsList("{\"city\":\"Pune\"}", 10, 160)).toEqual([]);
    expect(parseBestBetsList(JSON.stringify(["a", "b", "c"]), 2, 160)).toEqual(["a", "b"]);
    expect(parseBestBetsList(JSON.stringify(["x".repeat(200)]), 2, 160)).toEqual([]);
    expect(parseBestBetsList(null, 10, 160)).toEqual([]);
  });

  it("reads the saved roles only from a bounded string list", () => {
    expect(parseBestBetsRoles(JSON.stringify(["Product Designer", "Product Designer", "Software Engineer"]))).toEqual(["Product Designer", "Software Engineer"]);
    expect(parseBestBetsRoles("bad")).toEqual([]);
    expect(parseBestBetsRoles(JSON.stringify([1, 2]))).toEqual([]);
  });

  it("shapes a stored profile into the matching input without merging accounts", () => {
    expect(bestBetsProfileFromStored({
      currentTitle: "Senior Product Designer", headline: "Designer", experienceLevel: "Senior",
      openTo: JSON.stringify(["Product Designer"]), searchCity: "Bengaluru", searchCountries: "India", searchRemote: false,
    })).toEqual({ title: "Senior Product Designer", level: 5, functions: ["Design"], city: "Bengaluru", countries: "India", remote: false });
    expect(bestBetsProfileFromStored({ currentTitle: null, headline: "Design Lead", experienceLevel: "Mid-level", openTo: null, searchCity: null, searchCountries: null, searchRemote: null }))
      .toMatchObject({ title: "Design Lead", level: 4, functions: ["Design"], city: null, countries: null, remote: true });
    expect(bestBetsProfileFromStored(null)).toEqual({ title: null, level: null, functions: [], city: null, countries: null, remote: true });
  });

  it("shapes an open catalog job with its stored locations and honest unknown fields", () => {
    expect(bestBetsJobFromStored({
      jobId: 9, title: "Senior Product Designer", companyId: 3, companyName: "Acme", companySlug: "acme",
      locations: JSON.stringify(["Bengaluru, India"]), rawLocation: "Bengaluru", workMode: "hybrid", jobFunction: "Design",
      level: 5, applyUrl: "https://example.com/jobs/9", publishedAt: new Date("2026-12-10T00:00:00.000Z"),
    })).toMatchObject({ jobId: 9, location: "Bengaluru, India", workMode: "hybrid", jobFunction: "Design", level: 5, publishedAt: "2026-12-10T00:00:00.000Z" });
    expect(bestBetsJobFromStored({
      jobId: 10, title: "Accountant", companyId: 3, companyName: "Acme", companySlug: "acme",
      locations: "[]", rawLocation: "Pune, India", workMode: "onsite", jobFunction: "Not a function",
      level: 2, applyUrl: "https://example.com/jobs/10", publishedAt: null,
    })).toMatchObject({ location: "Pune, India", jobFunction: null, publishedAt: null });
  });
});
