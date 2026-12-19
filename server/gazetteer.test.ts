import { describe, expect, it } from "vitest";
import { createGazetteer, gazetteerSchema, loadGazetteer } from "./gazetteer";

const source = { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "a".repeat(64) };
const country = (id: number, name: string, countryCode: string, population: number) => ({ kind: "country" as const, id, name, asciiName: name, aliases: [name, countryCode], countryCode, population });
const fixture = () => ({
  version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/", modified: "Filtered, normalized and coordinates rounded to two decimals.",
  sources: [source, { ...source, file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt" }, { ...source, file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt" }],
  places: [country(1269750, "India", "IN", 1400000000), country(2635167, "United Kingdom", "GB", 67000000), country(6252001, "United States", "US", 330000000),
    { kind: "region", id: 1267701, name: "Karnataka", asciiName: "Karnataka", aliases: [], countryCode: "IN", population: 0, regionCode: "IN.19" },
    { kind: "city", id: 1277333, name: "Bengaluru", asciiName: "Bengaluru", aliases: ["Bangalore", "ಬೆಂಗಳೂರು"], countryCode: "IN", regionCode: "IN.19", population: 8495492, latitude: 12.97, longitude: 77.59, featureCode: "PPLA" },
    { kind: "city", id: 2653941, name: "Cambridge", asciiName: "Cambridge", aliases: [], countryCode: "GB", regionCode: null, population: 145674, latitude: 52.2, longitude: 0.12, featureCode: "PPLA2" },
    { kind: "city", id: 4931972, name: "Cambridge", asciiName: "Cambridge", aliases: [], countryCode: "US", regionCode: null, population: 110402, latitude: 42.38, longitude: -71.11, featureCode: "PPL" },
  ],
});

describe("gazetteer contract and index", () => {
  it("resolves aliases and Unicode to the same city with its real hierarchy", () => {
    const index = createGazetteer(gazetteerSchema.parse(fixture()));
    const hit = index.search("  BÁNGALORE  ", { exact: true })[0];
    expect(hit.place.id).toBe(1277333);
    expect(hit.label).toBe("Bengaluru, Karnataka, India");
    expect(index.search("ಬೆಂಗಳೂರು")[0].place.id).toBe(hit.place.id);
    expect(index.ancestors(hit.place.id).map(place => place.name)).toEqual(["Karnataka", "India"]);
    expect(index.ancestors(1267701).map(place => place.name)).toEqual(["India"]);
    expect(index.ancestors(1269750)).toEqual([]);
    expect(index.get(-1)).toBeNull();
  });

  it("orders ambiguous exact names by population and identifies the country", () => {
    const index = createGazetteer(gazetteerSchema.parse(fixture()));
    expect(index.search("Cambridge", { exact: true }).map(hit => hit.label)).toEqual(["Cambridge, United Kingdom", "Cambridge, United States"]);
    expect(index.search("Cambridge, US")[0].place.id).toBe(4931972);
    expect(index.search("Cambridge", { countryCode: "US" })[0].country.name).toBe("United States");
    expect(index.search("Kar", { kinds: ["region"] })[0].place.id).toBe(1267701);
    expect(index.search("IN", { exact: true })[0].place.kind).toBe("country");
  });

  it("handles empty, punctuation, unavailable, invalid limits and isolated indexes", () => {
    const index = createGazetteer(gazetteerSchema.parse(fixture()));
    for (const query of ["", "   ", "...", "not a real place", "x".repeat(161)]) expect(index.search(query)).toEqual([]);
    expect(() => index.search("Cam", { limit: 0 })).toThrow();
    expect(() => index.search("Cam", { limit: 51 })).toThrow();
    expect(index.search("Cam", { limit: 1 })).toHaveLength(1);
    expect(index.search("Cam", { kinds: [] })).toEqual([]);
    expect(() => { index.places[0].name = "mutated"; }).toThrow();
    expect(createGazetteer(gazetteerSchema.parse(fixture())).search("India")[0].place.name).toBe("India");
  });

  it("refuses malformed versions, fields, duplicates, references and coordinate precision", () => {
    const good = fixture();
    const bengaluru = good.places[4];
    for (const data of [
      { ...good, version: 2 }, { ...good, unexpected: true }, { ...good, sources: [] },
      { ...good, places: [...good.places, good.places[0]] },
      { ...good, places: [...good.places, { ...bengaluru, id: 99, regionCode: "US.19" }] },
      { ...good, places: [...good.places, { ...bengaluru, id: 99, countryCode: "ZZ" }] },
      { ...good, places: [...good.places, { ...bengaluru, id: 99, latitude: 12.97194 }] },
      { ...good, places: [...good.places, { ...bengaluru, id: 99, latitude: 91 }] },
      { ...good, places: [...good.places, { ...bengaluru, id: 99, featureCode: "PPLX" }] },
    ]) expect(gazetteerSchema.safeParse(data).success).toBe(false);
    expect(gazetteerSchema.parse(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it("loads the actual offline bundle once with global aliases, hierarchy and rounded coordinates", async () => {
    const [index, same] = await Promise.all([loadGazetteer(), loadGazetteer()]);
    expect(index).toBe(same);
    expect(index.places.length).toBeGreaterThan(25000);
    const city = index.search("Bangalore", { exact: true })[0];
    expect(city.place.id).toBe(1277333);
    expect(city.region?.name).toBe("Karnataka");
    expect(city.country.name).toBe("India");
    expect(city.place).toMatchObject({ latitude: 12.97, longitude: 77.59, featureCode: "PPLA" });
    expect(index.search("Bengaluru", { exact: true })[0].place.id).toBe(city.place.id);
    expect(index.search("Cambridge", { exact: true }).length).toBeGreaterThan(1);
    for (const query of ["São Paulo", "東京", "Nairobi", "Auckland", "Lima"]) expect(index.search(query).length).toBeGreaterThan(0);
    expect(index.places.some(place => place.kind === "city" && place.featureCode === "PPLX")).toBe(false);
  });
});
