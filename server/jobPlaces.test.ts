import { describe, expect, it } from "vitest";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { createJobPlaceResolver } from "./jobPlaces";

const source = { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "a".repeat(64) };
const country = (id: number, name: string, countryCode: string, population: number) => ({
  kind: "country" as const, id, name, asciiName: name, aliases: [name, countryCode, ...(countryCode === "US" ? ["USA"] : [])], countryCode, population,
});
const region = (id: number, name: string, regionCode: string, countryCode: string) => ({
  kind: "region" as const, id, name, asciiName: name, aliases: [], countryCode, regionCode, population: 0,
});
const city = (
  id: number, name: string, asciiName: string, countryCode: string, regionCode: string | null, aliases: readonly string[] = [],
) => ({
  kind: "city" as const, id, name, asciiName, aliases: [...aliases], countryCode, regionCode,
  population: 100_000, latitude: 1, longitude: 1, featureCode: "PPL",
});
const fixture = () => ({
  version: 1,
  attribution: "Place data: GeoNames",
  license: "https://creativecommons.org/licenses/by/4.0/",
  modified: "Filtered, normalized and coordinates rounded to two decimals.",
  sources: [
    source,
    { ...source, file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt" },
    { ...source, file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt" },
  ],
  places: [
    country(1269750, "India", "IN", 1_400_000_000),
    country(6252001, "United States", "US", 330_000_000),
    country(2635167, "United Kingdom", "GB", 67_000_000),
    country(3017382, "France", "FR", 67_000_000),
    country(614540, "Georgia", "GE", 3_700_000),
    country(3469034, "Brazil", "BR", 200_000_000),
    country(1694008, "Philippines", "PH", 116_000_000),
    region(1267701, "Karnataka", "IN.19", "IN"),
    region(1001, "Massachusetts", "US.MA", "US"),
    region(1002, "Texas", "US.TX", "US"),
    region(1003, "Georgia", "US.GA", "US"),
    region(1004, "California", "US.CA", "US"),
    region(1005, "Cambridgeshire", "GB.CAM", "GB"),
    city(1277333, "Bengaluru", "Bengaluru", "IN", "IN.19", ["Bangalore", "ಬೆಂಗಳೂರು"]),
    city(4931972, "Cambridge", "Cambridge", "US", "US.MA"),
    city(2653941, "Cambridge", "Cambridge", "GB", "GB.CAM"),
    city(5391959, "San Francisco", "San Francisco", "US", "US.CA", ["SF"]),
    city(2988507, "Paris", "Paris", "FR", null),
    city(4717560, "Paris", "Paris", "US", "US.TX"),
    city(4671654, "Austin", "Austin", "US", "US.TX"),
    city(4180439, "Atlanta", "Atlanta", "US", "US.GA"),
    city(3448439, "São Paulo", "Sao Paulo", "BR", null),
    city(1690019, "San Francisco", "San Francisco", "PH", null),
    city(790015, "Inđija", "Indjija", "US", "US.TX", ["India"]),
    city(149155, "Usa River", "Usa River", "PH", null, ["USA"]),
  ],
});

function resolver() {
  return createJobPlaceResolver(createGazetteer(gazetteerSchema.parse(fixture())));
}

describe("job place resolution", () => {
  it("resolves cities and their known region/country ancestors, including aliases", () => {
    const places = resolver();
    const bengaluru = places.resolve(["Bengaluru, India"]);
    expect(bengaluru.placeIds).toEqual(expect.arrayContaining([1277333, 1267701, 1269750]));
    expect(places.matcher("India")(["Bengaluru"])).toBe(true);
    expect(places.matcher("Karnataka")(["Bengaluru"])).toBe(true);
    expect(places.matcher("Bangalore")(["Bengaluru, India"])).toBe(true);
    expect(places.matcher("Bengaluru, Karnataka, India")(["Bengaluru, India"])).toBe(true);
  });

  it("prefers canonical names to translated aliases and keeps a unique alias narrow", () => {
    const places = resolver();
    expect(places.matcher("India")(["Bengaluru"])).toBe(true);
    expect(places.resolve(["SF"]).placeIds).toContain(5391959);
    expect(places.resolve(["SF"]).placeIds).not.toContain(1690019);
    expect(places.matcher("San Francisco")(["SF"])).toBe(true);
    expect(places.resolve(["San Francisco"]).placeIds).toEqual([]);
    expect(places.matcher("USA")(["SF"])).toBe(true);
  });

  it("handles country aliases, SF aliases, and whole-word matching", () => {
    const places = resolver();
    expect(places.matcher("USA")(["Austin, Texas, United States"])).toBe(true);
    expect(places.matcher("United States")(["Austin, Texas, USA"])).toBe(true);
    expect(places.matcher("US")(["Austin office"])).toBe(false);
    expect(places.matcher("San Francisco")(["SF, USA"])).toBe(true);
    expect(places.matcher("SF")(["San Francisco, USA"])).toBe(true);
    expect(places.matcher("US")(["Austin, Texas, United States"])).toBe(true);
  });

  it("narrows qualified Cambridge and Paris without population-based guesses", () => {
    const places = resolver();
    const cambridge = places.resolve(["Cambridge, USA"]);
    expect(cambridge.placeIds).toContain(4931972);
    expect(cambridge.placeIds).not.toContain(2653941);
    expect(places.resolve(["Cambridge"]).placeIds).toEqual([]);
    expect(places.matcher("Cambridge, UK")(["Cambridge, USA"])).toBe(false);
    expect(places.matcher("Cambridge, United Kingdom")(["Cambridge, Cambridgeshire, UK"])).toBe(true);
    expect(places.resolve(["Paris, Texas, USA"]).placeIds).toContain(4717560);
    expect(places.matcher("Paris, France")(["Paris, Texas, USA"])).toBe(false);
    expect(places.matcher("Paris, France")(["Paris, France"])).toBe(true);
  });

  it("does not let a qualified query's raw fallback cross known geography", () => {
    const places = resolver();
    expect(places.matcher("Bengaluru, Texas, USA")(["Bengaluru, Karnataka, India"])).toBe(false);
    expect(places.resolve(["Bengaluru, Texas, USA"]).placeIds).toEqual([]);
    expect(places.matcher("Georgia")(["Atlanta, USA"])).toBe(false);
    expect(places.resolve(["Georgia"]).placeIds).toEqual([]);
    expect(places.matcher("Georgia, USA")(["Atlanta, Georgia, USA"])).toBe(true);
  });

  it("keeps unknown text searchable and preserves Unicode names", () => {
    const places = resolver();
    expect(places.resolve(["Orbit Station"]).placeIds).toEqual([]);
    expect(places.matcher("Orbit Station")(["Orbit Station"])).toBe(true);
    expect(places.matcher("Orbit")(["Orbit Station, Mars"])).toBe(true);
    expect(places.matcher("bit")(["Orbit Station"])).toBe(false);
    expect(places.matcher("ಬೆಂಗಳೂರು")(["Bengaluru, India"])).toBe(true);
    expect(places.matcher("Bengaluru")(["ಬೆಂಗಳೂರು, India"])).toBe(true);
    expect(places.matcher("São Paulo")(["Sao Paulo, Brazil"])).toBe(true);
  });

  it("resolves multi-location arrays without mutating caller data", () => {
    const places = resolver();
    const locations = ["Bengaluru", "Paris, France"];
    const original = locations.slice();
    const result = places.resolve(locations);
    expect(result.placeIds).toEqual(expect.arrayContaining([1277333, 1269750, 2988507, 3017382]));
    expect(locations).toEqual(original);
    expect(places.matcher("Paris, France")(locations)).toBe(true);
  });

  it("handles remote mode independently from geography and literal wording", () => {
    const places = resolver();
    expect(places.resolve([], "remote")).toEqual({ placeIds: [], remote: true });
    expect(places.resolve(["Remote - EMEA"]).remote).toBe(true);
    expect(places.matcher("Remote")([], "remote")).toBe(true);
    expect(places.matcher("Remote")(["Bengaluru"], "onsite")).toBe(false);
    expect(places.matcher("Remote in India")(["Bengaluru"], "remote")).toBe(true);
    expect(places.matcher("Remote in India")(["Remote - EMEA"])).toBe(false);
    expect(places.matcher("India")(["Remote - EMEA"])).toBe(false);
    expect(places.matcher("Remote in India")(["Bengaluru"], "onsite")).toBe(false);
  });

  it("keeps country ancestry when a city has no region and rejects empty inputs", () => {
    const places = resolver();
    const paris = places.resolve(["Paris, France"]);
    expect(paris.placeIds).toEqual(expect.arrayContaining([2988507, 3017382]));
    expect(paris.placeIds).toHaveLength(2);
    expect(places.matcher("France")(["Paris, France"])).toBe(true);
    expect(places.resolve([])).toEqual({ placeIds: [], remote: false });
    expect(places.matcher("")([])).toBe(false);
  });
});
