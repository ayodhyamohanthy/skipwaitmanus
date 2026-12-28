import { describe, expect, it } from "vitest";
import { parseAshbyJobs } from "./ashby";
import { parseGreenhouseJobs, parseGreenhouseLocation } from "./greenhouse";
import { parseLeverJobs } from "./lever";

// Refs #1996: one office must not disappear behind another spelling's filter.
describe("catalog office location aliases", () => {
  it.each([
    "Chicago", "Chicago, IL", "CHI", "US-Chicago", "Chicago, Illinois",
    "US-CHI", "Chi", "US- Chicago", "Chicago, Illinois, United States",
  ])("gives %s the same Chicago facet without losing the provider evidence", rawLocation => {
    const [job] = parseGreenhouseJobs({ jobs: [{
      id: 1, title: "Engineer", absolute_url: "https://example.com/jobs/1",
      location: { name: rawLocation },
    }] });
    expect(job.locations).toEqual(["Chicago"]);
    expect(job.rawLocation).toBe(rawLocation);
  });

  it.each<[string, string]>([
    ["SEA", "Seattle"], ["Sea", "Seattle"], ["US-SEA", "Seattle"],
    ["Seattle, WA", "Seattle"], ["Seattle, Washington", "Seattle"],
    ["ATL", "Atlanta"], ["Atlanta, GA", "Atlanta"],
    ["SSF", "South San Francisco"], ["South San Francisco, CA", "South San Francisco"],
    ["SF", "San Francisco"], ["US-SF", "San Francisco"], ["US-SF-HQ", "San Francisco"],
    ["US: SF", "San Francisco"], ["San Francisco, California, USA", "San Francisco"],
    ["US-NY", "New York"], ["US-NYC", "New York"], ["New York City, NY", "New York"],
    ["DC", "Washington, DC"], ["Washington, DC", "Washington, DC"],
    ["Tor", "Toronto"], ["Toronto, Ontario, Canada", "Toronto"],
    ["Mebourne", "Melbourne"], ["Melbourne, Victoria, Australia", "Melbourne"],
  ])("normalizes the known office %s to %s", (raw, city) => {
    expect(parseGreenhouseLocation(raw).locations).toEqual([city]);
  });

  it.each<[string, string[]]>([
    ["Chicago, New York", ["Chicago", "New York"]],
    ["Chicago, IL, Seattle, WA, New York, NY", ["Chicago", "Seattle", "New York"]],
    ["US-CHI, US-SF, US-SEA", ["Chicago", "San Francisco", "Seattle"]],
    ["Chicago / CHI / US-CHI", ["Chicago"]],
    ["Chicago, Chicago, IL", ["Chicago"]],
    // JOBS-1930-location-apac-uganda (D-741): the bare region code EMEA names no place and is dropped.
    ["New York City, Toronto, Chicago, EMEA, or Remote", ["New York", "Toronto", "Chicago"]],
  ])("counts each city once in the multi-location label %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw).locations).toEqual(locations);
  });

  it.each([
    "Portland, OR", "Portland, ME", "Cambridge, Cambridgeshire", "Chicago, Queensland",
    "Chicago, NY", "US-Tor", "Trinidad and Tobago",
  ])("keeps unknown, regional or conflicting geography intact: %s", raw => {
    expect(parseGreenhouseLocation(raw).locations).toEqual([raw]);
  });

  // JOBS-1930-location-apac-uganda (D-741): bare region codes name no place and are dropped as labels.
  it.each(["APAC", "AMER", "EMEA", "NAMER", "S.AMER", "LATAM"])("drops the bare region code %s", raw => {
    expect(parseGreenhouseLocation(raw).locations).toEqual([]);
  });

  it("deduplicates Greenhouse office fallbacks without inventing a work mode", () => {
    const [job] = parseGreenhouseJobs({ jobs: [{
      id: 1, title: "Engineer", absolute_url: "https://example.com/jobs/1",
      location: { name: "Hybrid" },
      offices: [{ name: "CHI" }, { name: "Chicago, IL" }, { name: "US-SEA" }],
    }] });
    expect(job).toMatchObject({ rawLocation: "Hybrid", locations: ["Chicago", "Seattle"], workMode: "hybrid" });
  });

  it("uses the same cities across Ashby primary and secondary locations", () => {
    const [job] = parseAshbyJobs({ jobs: [{
      id: "1", title: "Engineer", jobUrl: "https://example.com/jobs/1",
      location: "CHI", secondaryLocations: [{ location: "Chicago, IL" }, { location: "SEA" }],
    }] });
    expect(job).toMatchObject({ rawLocation: "CHI", locations: ["Chicago", "Seattle"] });
  });

  it("uses the same cities across Lever primary and secondary locations", () => {
    const [job] = parseLeverJobs([{
      id: "1", text: "Engineer", hostedUrl: "https://example.com/jobs/1",
      categories: { location: "CHI", allLocations: ["Chicago, IL", "SEA"] },
    }]);
    expect(job).toMatchObject({ rawLocation: "CHI", locations: ["Chicago", "Seattle"] });
  });
});
