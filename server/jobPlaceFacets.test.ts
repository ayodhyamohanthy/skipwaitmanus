import { describe, expect, it } from "vitest";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { jobPlaceFacets, type JobPlaceFacetEntry } from "./jobPlaceFacets";
import { createJobPlaceResolver } from "./jobPlaces";

const source = { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) };
const country = (id: number, name: string, countryCode: string) => ({
  kind: "country" as const, id, name, asciiName: name, aliases: [name, countryCode], countryCode, population: 1_000_000,
});
const region = (id: number, name: string, regionCode: string, countryCode: string) => ({
  kind: "region" as const, id, name, asciiName: name, aliases: [], countryCode, regionCode, population: 0,
});
const city = (id: number, name: string, countryCode: string, regionCode: string | null, population: number) => ({
  kind: "city" as const, id, name, asciiName: name, aliases: [], countryCode, regionCode,
  population, latitude: 1, longitude: 1, featureCode: "PPL",
});

function resolver() {
  return createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      source,
      { ...source, file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt" },
      { ...source, file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt" },
    ],
    places: [
      country(1, "Ireland", "IE"), country(2, "United States", "US"), country(3, "India", "IN"),
      region(10, "Leinster", "IE.L", "IE"), region(11, "California", "US.CA", "US"), region(12, "Karnataka", "IN.19", "IN"),
      city(100, "Dublin", "IE", "IE.L", 1_024_027), city(101, "Dublin", "US", "US.CA", 57_721),
      city(102, "Bengaluru", "IN", "IN.19", 8_495_492), city(103, "San Jose", "US", "US.CA", 1_000_000),
      // JOBS-1930-location-state-codes: country aliases and same-named cities that collide with USPS state codes.
      country(20, "Gabon", "GA"), country(21, "Azerbaijan", "AZ"), country(22, "Burkina Faso", "BF"),
      country(23, "Ghana", "GH"), country(24, "Canada", "CA"), country(25, "Germany", "DE"),
      region(30, "Georgia", "US.GA", "US"), region(31, "Pennsylvania", "US.PA", "US"), region(32, "Arizona", "US.AZ", "US"),
      region(33, "Washington", "US.WA", "US"), region(34, "Texas", "US.TX", "US"), region(35, "Florida", "US.FL", "US"),
      region(36, "Boucle du Mouhoun", "BF.01", "BF"), region(37, "Upper West", "GH.11", "GH"),
      city(200, "Pa", "BF", "BF.01", 10_000), city(201, "Wa", "GH", "GH.11", 10_000),
    ],
  })));
}

const entry = (locations: readonly string[], count: number, workMode = "onsite"): JobPlaceFacetEntry => ({ locations, workMode, count });

/** What the location filter returns for each option, the way every route filters. */
function bruteForce(entries: readonly JobPlaceFacetEntry[], labels: readonly string[]) {
  const places = resolver();
  return Object.fromEntries(labels.map(label => {
    const matches = places.matcher(label);
    return [label, entries.filter(item => matches(item.locations, item.workMode)).reduce((sum, item) => sum + item.count, 0)];
  }));
}

describe("location filter options (FIRSTVISIT-location-facets)", () => {
  it("offers Dublin once, drops the LOCATION placeholder and never picks a Dublin for the source", () => {
    const entries = [entry(["Dublin"], 4), entry(["Dublin, IE"], 2), entry(["Dublin, Ireland"], 3), entry(["LOCATION"], 6), entry(["Dublin, CA"], 1)];
    expect(jobPlaceFacets(entries, resolver())).toEqual({ Dublin: 10 });
  });

  it("groups spellings of one place under the location box's label", () => {
    const entries = [entry(["Dublin, IE"], 2), entry(["Dublin, Ireland"], 3), entry(["IE - Dublin"], 1)];
    expect(jobPlaceFacets(entries, resolver())).toEqual({ "Dublin, Leinster, Ireland": 6 });
  });

  it("counts a broader place's jobs the way its filter does, and a job once per option", () => {
    const entries = [entry(["Bengaluru"], 2), entry(["India"], 1), entry(["Bengaluru, India", "Bengaluru, Karnataka"], 5)];
    expect(jobPlaceFacets(entries, resolver())).toEqual({ "Bengaluru, Karnataka, India": 7, India: 8 });
  });

  it("keeps unresolved text as written and counts Remote by work mode too", () => {
    const entries = [entry(["In-Office"], 2), entry([], 3, "remote"), entry(["Remote"], 1), entry(["  "], 9)];
    expect(jobPlaceFacets(entries, resolver())).toEqual({ "In-Office": 2, Remote: 4 });
  });

  it("matches the filter's own count for every option it offers", () => {
    const entries = [
      entry(["Dublin"], 1), entry(["Dublin, CA", "San Jose, CA"], 2), entry(["San Jose, California"], 3), entry(["US - San Jose"], 1),
      entry(["Bengaluru - Whitefield"], 4), entry(["Remote - India"], 2, "remote"), entry(["Orbit Station, Mars"], 1),
      entry(["United States"], 5), entry(["Dublin, Ireland", "Bengaluru"], 2), entry(["N/A"], 8), entry(["dublin"], 1),
    ];
    const facets = jobPlaceFacets(entries, resolver());
    expect(Object.keys(facets).sort()).toEqual(["Bengaluru, Karnataka, India", "Dublin", "India", "Orbit Station, Mars",
      "San Jose, California, United States", "United States"]);
    expect(facets).toEqual(bruteForce(entries, Object.keys(facets)));
  });

  it("returns nothing for no jobs and leaves out labels the response cannot carry", () => {
    expect(jobPlaceFacets([], resolver())).toEqual({});
    expect(jobPlaceFacets([entry(["x".repeat(121)], 1)], resolver())).toEqual({});
  });

  // JOBS-1930-location-state-codes (D-628): bare USPS state codes count under their US state, never a
  // country ISO alias (Gabon, Azerbaijan, Canada) or a same-named foreign city (Pa, Wa).
  it("counts state-code jobs under the US state, not a foreign country or city", () => {
    const entries = [
      entry(["AZ", "FL", "GA", "PA", "TX"], 15),
      entry(["Fulton County, GA"], 4),
      entry(["San Francisco Bay Area, CA"], 6),
      entry(["WA"], 3),
      entry(["Libreville, Gabon"], 2),
      entry(["Baku, Azerbaijan"], 1),
      entry(["Toronto, Canada"], 5),
    ];
    const facets = jobPlaceFacets(entries, resolver());
    // D-1040: the bare row's AZ/FL/GA/PA/TX only contributes the codes that name no country (FL, TX); Georgia's
    // count comes from the city-anchored row alone.
    expect(facets["Georgia, United States"]).toBe(4);
    // D-1040: the ambiguous codes in the bare row no longer resolve at all, so they contribute to no state option.
    expect(facets["Gabon"]).toBe(2);
    expect(facets["California, United States"]).toBe(6);
    expect(facets["Washington, United States"]).toBe(3);
    expect(facets["Azerbaijan"]).toBe(1);
    expect(facets["Canada"]).toBe(5);
    expect(facets["Pa, Boucle du Mouhoun, Burkina Faso"]).toBeUndefined();
    expect(facets["Wa, Upper West, Ghana"]).toBeUndefined();
    expect(facets).toEqual(bruteForce(entries, Object.keys(facets)));
  });
});
