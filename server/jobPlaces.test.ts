import { describe, expect, it } from "vitest";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { createJobPlaceResolver, loadJobPlaceResolver } from "./jobPlaces";
import { parseGreenhouseLocation } from "./jobSources/greenhouse";

const source = { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "a".repeat(64) };
const country = (id: number, name: string, countryCode: string, population: number) => ({
  kind: "country" as const, id, name, asciiName: name, aliases: [name, countryCode, ...(countryCode === "US" ? ["USA"] : [])], countryCode, population,
});
const region = (id: number, name: string, regionCode: string, countryCode: string) => ({
  kind: "region" as const, id, name, asciiName: name, aliases: [], countryCode, regionCode, population: 0,
});
const city = (
  id: number, name: string, asciiName: string, countryCode: string, regionCode: string | null, aliases: readonly string[] = [], population = 100_000,
) => ({
  kind: "city" as const, id, name, asciiName, aliases: [...aliases], countryCode, regionCode,
  population, latitude: 1, longitude: 1, featureCode: "PPL",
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
    city(5391959, "San Francisco", "San Francisco", "US", "US.CA", ["SF"], 827_526),
    city(2988507, "Paris", "Paris", "FR", null),
    city(4717560, "Paris", "Paris", "US", "US.TX"),
    city(4671654, "Austin", "Austin", "US", "US.TX", [], 974_447),
    city(4180439, "Atlanta", "Atlanta", "US", "US.GA"),
    city(3448439, "São Paulo", "Sao Paulo", "BR", null),
    city(1690019, "San Francisco", "San Francisco", "PH", null, [], 79_718),
    city(790015, "Inđija", "Indjija", "US", "US.TX", ["India"]),
    city(149155, "Usa River", "Usa River", "PH", null, ["USA"]),
    country(2750405, "The Netherlands", "NL", 17_000_000),
    country(6251999, "Canada", "CA", 38_000_000),
    country(2963597, "Ireland", "IE", 5_000_000),
    region(2006, "British Columbia", "CA.02", "CA"),
    // JOBS-1930-location-country-region (D-743): Ontario and Toronto, so "Canada - Toronto" can be proved to resolve.
    region(6093943, "Ontario", "CA.08", "CA"),
    city(6167865, "Toronto", "Toronto", "CA", "CA.08"),
    region(2007, "Washington", "US.WA", "US"),
    region(2008, "Leinster", "IE.L", "IE"),
    city(2759794, "Amsterdam", "Amsterdam", "NL", null),
    city(6173331, "Vancouver", "Vancouver", "CA", "CA.02", [], 662_248),
    city(5814616, "Vancouver", "Vancouver", "US", "US.WA", [], 196_442),
    city(2964574, "Dublin", "Dublin", "IE", "IE.L", [], 1_024_027),
    city(5344157, "Dublin", "Dublin", "US", "US.CA", [], 57_721),
    country(1835841, "South Korea", "KR", 51_000_000),
    region(1835847, "Seoul", "KR.11", "KR"),
    city(1835848, "Seoul", "Seoul", "KR", "KR.11"),
    region(6269131, "England", "GB.ENG", "GB"),
    city(2643743, "London", "London", "GB", "GB.ENG"),
    // JOBS-1930-location-state-codes: country ISO aliases and same-named cities that collide with USPS state codes.
    country(2660541, "Gabon", "GA", 2_300_000),
    country(587116, "Azerbaijan", "AZ", 10_000_000),
    country(2361809, "Burkina Faso", "BF", 21_000_000),
    country(2300660, "Ghana", "GH", 31_000_000),
    country(2921044, "Germany", "DE", 83_000_000),
    region(6254927, "Pennsylvania", "US.PA", "US"),
    region(5551752, "Arizona", "US.AZ", "US"),
    region(4142224, "Delaware", "US.DE", "US"),
    region(4155751, "Florida", "US.FL", "US"),
    region(4921868, "Indiana", "US.IN", "US"),
    region(1006, "District of Columbia", "US.DC", "US"),
    region(2356765, "Boucle du Mouhoun", "BF.01", "BF"),
    region(2294206, "Upper West", "GH.11", "GH"),
    city(5197079, "Lancaster", "Lancaster", "US", "US.PA"),
    city(4140963, "Washington", "Washington", "US", "US.DC"),
    city(2356766, "Pa", "Pa", "BF", "BF.01"),
    city(2294207, "Wa", "Wa", "GH", "GH.11"),
    // JOBS-1930-location-apac-uganda (D-741): the Ugandan town Apac, its region and country.
    country(226074, "Uganda", "UG", 51_000_000),
    region(8260674, "Northern Region", "UG.N", "UG"),
    city(235130, "Apac", "Apac", "UG", "UG.N", ["Apach"]),
    // JOBS-1930-location-leftovers (D-769): the places the newly normalized Ashby and Greenhouse labels name.
    country(7001, "Israel", "IL", 9_000_000),
    country(7002, "Poland", "PL", 38_000_000),
    country(7003, "Sweden", "SE", 10_000_000),
    country(7004, "China", "CN", 1_400_000_000),
    country(7005, "New Zealand", "NZ", 5_000_000),
    country(7006, "Australia", "AU", 26_000_000),
    region(7010, "New York", "US.NY", "US"),
    region(7011, "Virginia", "US.VA", "US"),
    region(7012, "New Jersey", "US.NJ", "US"),
    region(7013, "West Virginia", "US.WV", "US"),
    region(7014, "Utah", "US.UT", "US"),
    region(7015, "Maharashtra", "IN.MH", "IN"),
    region(7016, "Mazovia", "PL.MZ", "PL"),
    region(7017, "Bavaria", "DE.BY", "DE"),
    region(7018, "State of Berlin", "DE.BE", "DE"),
    city(7020, "Berlin", "Berlin", "DE", "DE.BE"),
    city(7021, "Munich", "Munich", "DE", "DE.BY"),
    city(7022, "Tel Aviv", "Tel Aviv", "IL", null),
    city(7023, "Mumbai", "Mumbai", "IN", "IN.MH"),
    city(7024, "Warsaw", "Warsaw", "PL", "PL.MZ"),
    city(7025, "Stockholm", "Stockholm", "SE", null),
    city(7026, "Beijing", "Beijing", "CN", null),
    city(7027, "Auckland", "Auckland", "NZ", null),
    city(7028, "Sydney", "Sydney", "AU", null),
    city(7029, "New York", "New York", "US", "US.NY"),
    city(7030, "McLean", "McLean", "US", "US.VA"),
    city(7031, "Jacksonville", "Jacksonville", "US", "US.FL"),
    city(7032, "Cottonwood Heights", "Cottonwood Heights", "US", "US.UT"),
    city(7033, "Frisco", "Frisco", "US", "US.TX"),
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

  it("reads postal region codes and countries named with 'The' as qualifiers (FIRSTVISIT-location-facets)", () => {
    const places = resolver();
    expect(places.resolve(["Austin, TX"]).placeIds).toEqual(expect.arrayContaining([4671654, 1002, 6252001]));
    expect(places.resolve(["San Francisco, CA"]).placeIds).toContain(5391959);
    expect(places.resolve(["San Francisco, CA"]).placeIds).not.toContain(1690019);
    expect(places.resolve(["Paris, TX"]).placeIds).toContain(4717560);
    expect(places.resolve(["Vancouver, BC"]).placeIds).toContain(6173331);
    expect(places.resolve(["Vancouver, BC"]).placeIds).not.toContain(5814616);
    expect(places.resolve(["Vancouver, WA"]).placeIds).toContain(5814616);
    expect(places.resolve(["Amsterdam, Netherlands"]).placeIds).toContain(2759794);
    expect(places.resolve(["Netherlands"]).placeIds).toEqual([2750405]);
    expect(places.matcher("Austin, Texas, United States")(["Austin, TX"])).toBe(true);
    // JOBS-1930-location-state-codes: a bare USPS state code resolves to its US state (D-628).
    expect(places.resolve(["TX"]).placeIds).toEqual(expect.arrayContaining([1002, 6252001]));
    expect(places.resolve(["Vancouver"]).placeIds).toEqual([]);
  });

  it("reads 'Country - City' and code-prefixed forms, broadest part first, without mixing orders", () => {
    const places = resolver();
    expect(places.resolve(["India - Bengaluru"]).placeIds).toContain(1277333);
    expect(places.resolve(["Bengaluru - Whitefield"]).placeIds).toContain(1277333);
    expect(places.resolve(["US-CA-San Francisco"]).placeIds).toContain(5391959);
    expect(places.resolve(["US-CA-San Francisco"]).placeIds).not.toContain(1690019);
    expect(places.resolve(["IE-Dublin"]).placeIds).toContain(2964574);
    expect(places.resolve(["Paris, Germany"]).placeIds).toEqual([]);
    expect(places.resolve(["Remote - EMEA"])).toEqual({ placeIds: [], remote: true });
    expect(places.matcher("India - Bengaluru")(["Bengaluru, Karnataka, India"])).toBe(true);
  });

  it("reads a country written after a place without a comma, and everyday country names", () => {
    const places = resolver();
    for (const source of ["London UK", "London-UK", "London, UK", "UK - London", "London, England, United Kingdom", "London, Great Britain"]) {
      expect(places.resolve([source]).placeIds).toContain(2643743);
    }
    expect(places.resolve(["Atlanta Georgia"]).placeIds).toContain(4180439);
    expect(places.resolve(["San Francisco, CA United States"]).placeIds).toContain(5391959);
    expect(places.resolve(["San Francisco, CA United States"]).placeIds).not.toContain(1690019);
    expect(places.resolve(["Amsterdam-Netherlands"]).placeIds).toContain(2759794);
    expect(places.resolve(["Seoul, Korea"]).placeIds).toContain(1835847);
    expect(places.resolve(["Korea"]).placeIds).toEqual([1835841]);
    // A known whole name is never cut, and a split never invents a place the country does not hold.
    expect(places.resolve(["Usa River"]).placeIds).toContain(149155);
    expect(places.resolve(["Paris Brazil"]).placeIds).toEqual([]);
    expect(places.matcher("London, United Kingdom")(["London UK"])).toBe(true);
  });

  it("treats a city inside its own same-named region as one place", () => {
    const places = resolver();
    expect(places.option("Seoul")).toEqual({ label: "Seoul, South Korea", kind: "place", name: "seoul", city: false });
    expect(places.option("Seoul, Korea")?.label).toBe("Seoul, South Korea");
    expect(places.compile("Seoul").placeIds).toEqual([1835847]);
    expect(places.matcher("Seoul, South Korea")(["Seoul"])).toBe(true);
    expect(places.matcher("Seoul")(["Seoul, Korea"])).toBe(true);
    expect(places.matcher("Seoul")(["Busan"])).toBe(false);
  });

  it("names one filter option per source location and drops placeholders", () => {
    const places = resolver();
    for (const placeholder of ["LOCATION", "Location", "TBD", "n/a", "  ", "Unknown"]) expect(places.option(placeholder)).toBeNull();
    expect(places.option("Bengaluru, India")).toEqual({ label: "Bengaluru, Karnataka, India", kind: "place", name: "bengaluru", city: true });
    expect(places.option("India - Bengaluru")?.label).toBe("Bengaluru, Karnataka, India");
    expect(places.option("Dublin, IE")?.label).toBe("Dublin, Leinster, Ireland");
    expect(places.option("Dublin, Ireland")?.label).toBe("Dublin, Leinster, Ireland");
    expect(places.option("Austin, TX")?.label).toBe("Austin, Texas, United States");
    expect(places.option("Paris, France")?.label).toBe("Paris, France");
    expect(places.option("India")).toEqual({ label: "India", kind: "place", name: "india", city: false });
    // Several real places share the name and the source names none: one option, no guessed parent (D-464).
    expect(places.option("Dublin")).toEqual({ label: "Dublin", kind: "name", name: "dublin", city: true });
    expect(places.option("paris")?.label).toBe("Paris");
    expect(places.option("Remote")).toEqual({ label: "Remote", kind: "remote", name: null, city: false });
    expect(places.option("Remote - India")?.label).toBe("India");
    expect(places.option("  In-Office  ")).toEqual({ label: "In-Office", kind: "text", name: null, city: false });
    // Every option filters back to the jobs it came from.
    for (const source of ["Dublin", "Dublin, IE", "India - Bengaluru", "Austin, TX", "In-Office", "Remote"]) {
      const option = places.option(source);
      expect(option && places.matcher(option.label)([source])).toBe(true);
    }
  });

  it("labels a place exactly as the location box does", () => {
    const gazetteer = createGazetteer(gazetteerSchema.parse(fixture()));
    const places = createJobPlaceResolver(gazetteer);
    for (const name of ["Bengaluru", "Austin", "Paris", "Amsterdam", "Karnataka", "India"]) {
      for (const match of gazetteer.search(name, { exact: true })) {
        expect(places.option(match.label)?.label).toBe(match.label);
      }
    }
  });

  it("D-816: a state or province code matches the city's bare-name jobs", () => {
    const places = resolver();
    expect(places.matcher("San Francisco, CA")(["San Francisco"])).toBe(true);
    expect(places.matcher("San Francisco, California, United States")(["San Francisco"])).toBe(true);
    expect(places.matcher("San Francisco, CA")(["San Francisco, CA"])).toBe(true);
    expect(places.matcher("San Francisco, CA")(["SF"])).toBe(true);
    expect(places.matcher("Austin, TX")(["Austin"])).toBe(true);
    expect(places.matcher("Austin, TX")(["Austin, TX"])).toBe(true);
    expect(places.matcher("Toronto, ON")(["Toronto"])).toBe(true);
    expect(places.matcher("Vancouver, BC")(["Vancouver"])).toBe(true);
    expect(places.matcher("Vancouver, WA")(["Vancouver"])).toBe(false);
    expect(places.matcher("New York, NY")(["New York"])).toBe(true);
    expect(places.matcher("New York, NY")(["New York, NY"])).toBe(true);
    expect(places.matcher("New York, New York")(["New York"])).toBe(true);
    expect(places.matcher("New York, NY")(["San Francisco"])).toBe(false);
    expect(places.matcher("Austin, TX")(["San Francisco"])).toBe(false);
    expect(places.resolve(["New York, NY"]).placeIds).toEqual(expect.arrayContaining([7010, 6252001]));
    expect(places.compile("New York, NY").placeIds).toEqual([7010]);
  });
  it("D-816: country-qualified and non-dominant cities stay precise", () => {
    const places = resolver();
    expect(places.matcher("Dublin, IE")(["Dublin"])).toBe(false);
    expect(places.matcher("Dublin, IE")(["Dublin, IE"])).toBe(true);
    expect(places.matcher("Dublin, US")(["Dublin"])).toBe(false);
    expect(places.matcher("Dublin, US")(["Dublin, CA"])).toBe(true);
    expect(places.matcher("Dublin, California, United States")(["Dublin"])).toBe(false);
    expect(places.matcher("Dublin, California, United States")(["Dublin, CA"])).toBe(true);
    expect(places.matcher("Dublin, CA")(["Dublin"])).toBe(false);
    expect(places.matcher("Dublin, CA")(["Dublin, CA"])).toBe(true);
  });
  it("D-816: an Australian province code matches Sydney's bare-name jobs", () => {
    const base = fixture();
    const places = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
      ...base,
      places: [
        ...base.places.filter(place => place.id !== 7028),
        region(7034, "New South Wales", "AU.02", "AU"),
        city(7028, "Sydney", "Sydney", "AU", "AU.02", [], 5_638_830),
      ],
    })));
    expect(places.matcher("Sydney, NSW")(["Sydney"])).toBe(true);
    expect(places.matcher("Sydney, NSW")(["Sydney, NSW"])).toBe(true);
    expect(places.matcher("Sydney, NSW")(["Melbourne"])).toBe(false);
  });
  // D-1036 (owner, 22 Dec 2026): "IN" was resolving to Indiana, so a Deloitte posting at "Delhi CEC, IN" read as a
  // US job. Live before the fix: ?location=Indiana and ?location=United%20States each answered 35 Indian jobs.
  it("D-1036: a trailing code that is also a country is the country, not the US state", () => {
    const base = fixture();
    const places = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
      ...base,
      places: base.places,
    })));
    // The venue name is unknown to the gazetteer but starts with a city in India, so the code after it is the country.
    const venue = places.resolve(["Bengaluru Eco space, IN"]);
    expect(venue.placeIds).toContain(1269750);
    expect(venue.placeIds).not.toContain(4921868);
    // A US venue whose code is also a country code stays the US state.
    expect(places.resolve(["San Francisco Bay Area, CA"]).placeIds).toContain(1004);
    expect(places.resolve(["San Francisco Bay Area, CA"]).placeIds).not.toContain(6251999);
    expect(places.resolve(["Fulton County, GA"]).placeIds).toContain(1003);
    expect(places.resolve(["Fulton County, GA"]).placeIds).not.toContain(614540);
    // A code that names no country is still the state it abbreviates.
    expect(places.resolve(["Austin, TX"]).placeIds).toContain(1002);
    expect(places.resolve(["Austin, TX"]).placeIds).not.toContain(1269750);
  });

  it("D-1036: a bare ambiguous code names both places and is never defaulted to the state", () => {
    const base = fixture();
    const places = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
      ...base,
      places: [...base.places, city(4259418, "Indianapolis", "Indianapolis", "US", "US.IN")],
    })));
    expect(places.matcher("IN")(["Bengaluru, IN"])).toBe(true);
    expect(places.matcher("IN")(["Indianapolis, IN"])).toBe(true);
    // Filtering the state by name stays the state: the Indian postings are not Indiana's.
    expect(places.matcher("Indiana")(["Bengaluru, IN"])).toBe(false);
    expect(places.matcher("Indiana")(["Indianapolis, IN"])).toBe(true);
    // And a country filter stays the country.
    expect(places.matcher("India")(["Bengaluru, IN"])).toBe(true);
    expect(places.matcher("India")(["Indianapolis, IN"])).toBe(false);
    expect(places.matcher("United States")(["Bengaluru, IN"])).toBe(false);
    // D-1036: the filter offers both names, labelled, and never the bare code.
    const offered = places.options?.("IN") ?? [];
    expect(offered.map(option => option.label)).toEqual(["India", "Indiana, United States"]);
    expect(offered.every(option => option.label !== "IN")).toBe(true);
    expect(places.options?.("IN")?.length).toBe(2);
    expect(places.options?.("India")?.map(option => option.label)).toEqual(["India"]);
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

// JOBS-1930-location-state-codes (D-628): a bare USPS state code is a US state, never a country ISO alias
// or a same-named foreign city; full names and qualified cities keep their meaning.
describe("US state codes (JOBS-1930-location-state-codes, D-628)", () => {
  // D-1040 (owner, 22 Dec 2026) supersedes D-628's stored-side half: a stored bare code that is also a country's ISO
  // code is unresolved when no city anchors it. "IN" on an Indian employer's posting is not Indiana by any reading,
  // and a posting that matches no filter beats one that matches the wrong country. A code that names no country
  // ("TX", "FL") still resolves to its state, because there the code can tell.
  it("leaves a stored bare ambiguous code unresolved, and still resolves a code that names no country", () => {
    const places = resolver();
    for (const ambiguous of ["GA", "CA", "IN", "ga"]) {
      expect(places.resolve([ambiguous]).placeIds).toEqual([]);
      expect(places.option(ambiguous)?.kind).toBe("text");
    }
    expect(places.resolve(["TX"]).placeIds).toEqual(expect.arrayContaining([1002, 6252001]));
    expect(places.option("TX")?.label).toBe("Texas, United States");
    expect(places.resolve(["FL"]).placeIds).toContain(6252001);
    // A city anchors the code, so the state still wins there.
    expect(places.resolve(["San Francisco Bay Area, CA"]).placeIds).toEqual(expect.arrayContaining([1004, 6252001]));
    expect(places.resolve(["San Francisco Bay Area, CA"]).placeIds).not.toContain(6251999);
    expect(places.option("San Francisco Bay Area, CA")?.label).toBe("California, United States");
  });

  it("keeps full names, qualified cities and genuine country jobs unchanged", () => {
    const places = resolver();
    expect(places.resolve(["Georgia"]).placeIds).toEqual([]);
    expect(places.matcher("Georgia")(["Atlanta, USA"])).toBe(false);
    expect(places.resolve(["Georgia, United States"]).placeIds).toContain(1003);
    expect(places.resolve(["Germany"]).placeIds).toEqual([2921044]);
    expect(places.resolve(["India"]).placeIds).toEqual([1269750]);
    expect(places.resolve(["Canada"]).placeIds).toEqual([6251999]);
    expect(places.resolve(["Lancaster, PA"]).placeIds).toContain(5197079);
    expect(places.option("Lancaster, PA")?.label).toBe("Lancaster, Pennsylvania, United States");
    expect(places.resolve(["Atlanta, GA"]).placeIds).toContain(4180439);
    expect(places.resolve(["Pa, Boucle du Mouhoun, Burkina Faso"]).placeIds).toContain(2356766);
    expect(places.resolve(["Wa, Upper West, Ghana"]).placeIds).toContain(2294207);
    expect(places.matcher("Gabon")(["Libreville, Gabon"])).toBe(true);
    expect(places.matcher("Azerbaijan")(["Baku, Azerbaijan"])).toBe(true);
    expect(places.matcher("Canada")(["Toronto, Canada"])).toBe(true);
  });

  it("matches state-code jobs under the state label and stops foreign countries returning them", () => {
    const places = resolver();
    const samsara = ["AZ", "FL", "GA", "PA", "TX"];
    // D-1040: the bare ambiguous codes among these are unresolved, so only Texas (a code that names no country) and
    // a foreign country named in full are decidable from the stored value alone.
    expect(places.matcher("Georgia, United States")(["GA"])).toBe(false);
    // Georgia is the case the rule is about: its region is in this gazetteer and its code is also Gabon's, so a bare
    // stored "GA" is unresolved and matches neither Georgia nor Gabon. (Pennsylvania and Arizona are not in this
    // fixture's gazetteer at all, so they prove nothing here.)
    expect(places.matcher("Gabon")(["GA"])).toBe(false);
    expect(places.matcher("Texas, United States")(samsara)).toBe(true);
    expect(places.matcher("Georgia, United States")(["Fulton County, GA"])).toBe(true);
    expect(places.matcher("California, United States")(["San Francisco Bay Area, CA"])).toBe(true);
    expect(places.matcher("Washington, United States")(["WA"])).toBe(true);
    expect(places.matcher("Gabon")(samsara)).toBe(false);
    expect(places.matcher("Azerbaijan")(samsara)).toBe(false);
    expect(places.matcher("Pa, Boucle du Mouhoun, Burkina Faso")(samsara)).toBe(false);
    expect(places.matcher("Wa, Upper West, Ghana")(["WA"])).toBe(false);
    expect(places.matcher("Canada")(["San Francisco Bay Area, CA"])).toBe(false);
  });

  it("compiles a qualified state name to its region even when US cities share the name", () => {
    const places = resolver();
    expect(places.compile("Washington, United States").placeIds).toEqual([2007]);
    expect(places.compile("Georgia, United States").placeIds).toEqual([1003]);
    expect(places.compile("Georgia").placeIds).toEqual([]);
  });
});

// JOBS-1930-location-apac-uganda (D-741): a bare region code (AMER, EMEA, NAMER, S.AMER, APAC, LATAM) never
// resolves to a gazetteer place, so a stored APAC row stops showing Apac, Northern Region, Uganda; the town Apac still
// resolves to the town.
describe("region codes stay out of the gazetteer (JOBS-1930-location-apac-uganda, D-741)", () => {
  it("never resolves a stored APAC label to the Ugandan town, while the town Apac still resolves", () => {
    const places = resolver();
    expect(places.resolve(["APAC"])).toEqual({ placeIds: [], remote: false });
    expect(places.resolve(["APAC"]).placeIds).not.toContain(235130);
    expect(places.option("APAC")).toEqual({ label: "APAC", kind: "text", name: null, city: false });
    expect(places.resolve(["Apac"]).placeIds).toEqual(expect.arrayContaining([235130, 8260674, 226074]));
    expect(places.option("Apac")).toEqual({ label: "Apac, Northern Region, Uganda", kind: "place", name: "apac", city: true });
  });

  it.each(["AMER", "EMEA", "NAMER", "S.AMER", "LATAM"])("never resolves the bare region code %s to a place", (code) => {
    const places = resolver();
    expect(places.resolve([code]).placeIds).toEqual([]);
    expect(places.option(code)).toEqual({ label: code, kind: "text", name: null, city: false });
  });

  it("keeps the region-code text searchable and the town's own labels unchanged", () => {
    const places = resolver();
    expect(places.matcher("APAC")(["APAC"])).toBe(true);
    expect(places.matcher("APAC")(["Bengaluru"])).toBe(false);
    expect(places.matcher("Apac, Northern Region, Uganda")(["APAC"])).toBe(false);
    expect(places.matcher("Apac, Northern Region, Uganda")(["Apac"])).toBe(true);
    expect(places.matcher("Northern Region")(["Apac"])).toBe(true);
    expect(places.compile("Apac").placeIds).toEqual([235130]);
    expect(places.compile("APAC").placeIds).toEqual([]);
  });
});

// JOBS-1930-location-country-region (D-743): a multi-country or region-word label names no single gazetteer
// town, and the country-qualified "Canada - Toronto" still resolves to Toronto.
describe("multi-country and region-word labels stay out of the gazetteer (JOBS-1930-location-country-region, D-743)", () => {
  it("resolves no town for a multi-country or region-word label", () => {
    const places = resolver();
    for (const label of [
      "Americas", "Europe", "EU", "USA/Canada", "US/Canada", "US, Canada", "Canada, United States", "US/LATAM",
      "Europe, Americas", "Americas, Europe", "Canada Locations", "Mapbox Japan", "Canada (EST)",
    ]) {
      expect(places.resolve([label]).placeIds, label).toEqual([]);
      expect(places.option(label)?.kind, label).toBe("text");
      expect(places.option(label)?.city, label).toBe(false);
    }
  });

  it("keeps Canada - Toronto resolving to Toronto and the normalized labels to their places", () => {
    const places = resolver();
    expect(places.resolve(["Canada - Toronto"]).placeIds).toEqual(expect.arrayContaining([6167865, 6093943, 6251999]));
    expect(places.option("Canada - Toronto")).toEqual({ label: "Toronto, Ontario, Canada", kind: "place", name: "toronto", city: true });
    expect(places.resolve(["Toronto"]).placeIds).toEqual([6167865, 6093943, 6251999]);
    expect(places.option("Toronto")?.label).toBe("Toronto, Ontario, Canada");
    expect(places.option("United States")).toEqual({ label: "United States", kind: "place", name: "united states", city: false });
    expect(places.option("Canada")?.label).toBe("Canada");
  });
});

// JOBS-1930-location-leftovers (D-769): every normalized label from the last 28 raw Location filter
// labels resolves to a whole place option, never a text option.
describe("normalized Ashby and Greenhouse labels resolve to whole places (JOBS-1930-location-leftovers, D-769)", () => {
  it.each([
    ["Berlin-Trion Building", ["Berlin, State of Berlin, Germany"]],
    ["Berlin-Das Center", ["Berlin, State of Berlin, Germany"]],
    ["Bangalore-MSO", ["Bengaluru, Karnataka, India"]],
    ["Munich-MSO", ["Munich, Bavaria, Germany"]],
    ["Tel Aviv-MSO", ["Tel Aviv, Israel"]],
    ["Mumbai-MSO", ["Mumbai, Maharashtra, India"]],
    ["PL-Warsaw-Lixa C", ["Warsaw, Mazovia, Poland"]],
    ["SE-Stockholm-MSO", ["Stockholm, Sweden"]],
    ["CN-Beijing-MSO", ["Beijing, China"]],
    ["NZ-Auckland-MSO", ["Auckland, New Zealand"]],
    ["FutureSite-DE-Berlin", ["Berlin, State of Berlin, Germany"]],
    ["Fins Only-AU-Sydney", ["Sydney, Australia"]],
    ["Fins Only-DE-Munich-MSO", ["Munich, Bavaria, Germany"]],
    ["Ontario-Toronto", ["Toronto, Ontario, Canada"]],
    ["US-NY-New York", ["New York, United States"]],
    ["US-VA-McLean", ["McLean, Virginia, United States"]],
    ["FL-Jacksonville", ["Jacksonville, Florida, United States"]],
    ["UT-Cottonwood Heights", ["Cottonwood Heights, Utah, United States"]],
    ["SF-San Francisco. TX-Frisco", ["San Francisco", "Frisco, Texas, United States"]],
    ["NJ Metro", ["New Jersey, United States"]],
    ["VA Metro", ["Virginia, United States"]],
    ["PA Metro", ["Pennsylvania, United States"]],
    ["WV Metro", ["West Virginia, United States"]],
    ["East Coast", ["United States"]],
    ["US East Coast", ["United States"]],
    ["Berlin, Sweden", ["Berlin, State of Berlin, Germany"]],
    ["San Francsico", ["San Francisco"]],
    ["NYC-Privy", ["New York, United States"]],
    ["New York Privy", ["New York, United States"]],
    ["IL & New York", ["New York, United States"]],
  ] as const)("resolves %s to its whole place option", (raw, labels) => {
    const places = resolver();
    const normalized = parseGreenhouseLocation(raw).locations;
    expect(normalized).toHaveLength(labels.length);
    for (const label of normalized) {
      const option = places.option(label);
      expect(option, label).not.toBeNull();
      expect(option?.kind, label).not.toBe("text");
    }
    expect(normalized.map(label => places.option(label)?.label)).toEqual([...labels]);
  });

  it("drops the placeholder labels and offers no text option for any normalized label", () => {
    const places = resolver();
    for (const raw of ["Toro", "Premium", "National", "REM"]) {
      expect(parseGreenhouseLocation(raw).locations, raw).toEqual([]);
    }
    for (const raw of ["Berlin-Trion Building", "Ontario-Toronto", "NJ Metro", "East Coast", "San Francsico", "NYC-Privy"]) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(places.option(label)?.kind, label).not.toBe("text");
      }
    }
  });
});

// LOC-typeahead-country-short-names (D-854): the everyday short country names resolve to their country in
// the filter, and the US alias "America" never matches the multi-region raw text "North America".
describe("short country names (LOC-typeahead-country-short-names, D-854)", () => {
  it("resolves USA, America, U.S. and U.S.A. to the United States and Britain, U.K. to the United Kingdom", () => {
    const places = resolver();
    for (const query of ["USA", "America", "U.S.", "U.S.A."]) {
      expect(places.resolve([query]).placeIds, query).toContain(6252001);
      expect(places.matcher(query)(["Austin, Texas, United States"]), query).toBe(true);
      expect(places.matcher(query)(["London, UK"]), query).toBe(false);
    }
    for (const query of ["Britain", "U.K."]) {
      expect(places.resolve([query]).placeIds, query).toContain(2635167);
      expect(places.matcher(query)(["London, UK"]), query).toBe(true);
      expect(places.matcher(query)(["London, Great Britain"]), query).toBe(true);
      expect(places.matcher(query)(["Austin, Texas, United States"]), query).toBe(false);
    }
    expect(places.option("America")).toEqual({ label: "United States", kind: "place", name: "united states", city: false });
    expect(places.option("Britain")).toEqual({ label: "United Kingdom", kind: "place", name: "united kingdom", city: false });
  });

  it("never matches the multi-region raw text North America for the US aliases", () => {
    const places = resolver();
    for (const query of ["USA", "America", "United States", "US", "U.S.", "U.S.A."]) {
      expect(places.matcher(query)(["North America"]), query).toBe(false);
      expect(places.matcher(query)(["Europe America"]), query).toBe(false);
    }
    expect(places.matcher("North America")(["North America"])).toBe(true);
  });

  it("keeps the existing country names and aliases unchanged", () => {
    const places = resolver();
    expect(places.matcher("USA")(["SF"])).toBe(true);
    expect(places.matcher("United States")(["Austin, Texas, USA"])).toBe(true);
    expect(places.matcher("US")(["Austin office"])).toBe(false);
    expect(places.matcher("UK")(["London, UK"])).toBe(true);
    expect(places.matcher("Great Britain")(["London, UK"])).toBe(true);
    expect(places.matcher("United States of America")(["Austin, Texas, United States"])).toBe(true);
    expect(places.matcher("India")(["Bengaluru, India"])).toBe(true);
  });
});

describe("SEARCH-place-space-qualifier (D-856): a space-separated state or country qualifier resolves and matches the place alone", () => {
  it("resolves space-qualified locations without a comma", () => {
    const places = resolver();
    expect(places.resolve(["Austin TX"]).placeIds).toEqual(expect.arrayContaining([4671654, 1002, 6252001]));
    expect(places.resolve(["New York NY"]).placeIds).toEqual(expect.arrayContaining([7010, 6252001]));
    expect(places.resolve(["Toronto ON"]).placeIds).toEqual(expect.arrayContaining([6167865, 6093943, 6251999]));
    expect(places.resolve(["San Francisco CA"]).placeIds).toEqual(expect.arrayContaining([5391959, 1004, 6252001]));
    expect(places.resolve(["London UK"]).placeIds).toEqual(expect.arrayContaining([2643743]));
    expect(places.resolve(["Bengaluru India"]).placeIds).toEqual(expect.arrayContaining([1277333, 1267701, 1269750]));
  });

  it("matches space-qualified queries the same as the place alone", () => {
    const places = resolver();
    for (const [query, stored] of [
      ["Austin TX", "Austin"],
      ["New York NY", "New York"],
      ["Toronto ON", "Toronto"],
      ["San Francisco CA", "San Francisco"],
      ["London UK", "London"],
      ["Bengaluru India", "Bengaluru"],
    ] as const) {
      expect(places.matcher(query)([stored]), `${query} vs ${stored}`).toBe(true);
    }
    expect(places.matcher("Austin TX")(["London"])).toBe(false);
  });

  it("keeps comma-qualified and mixed-order places as they were", () => {
    const places = resolver();
    expect(places.matcher("Austin, TX")(["Austin"])).toBe(true);
    expect(places.matcher("India - Bengaluru")(["Bengaluru, India"])).toBe(true);
    expect(places.matcher("Paris Brazil")(["Paris, France"])).toBe(false);
    expect(places.resolve(["Paris Brazil"]).placeIds).toEqual([]);
  });
});

// The neighbour rule narrows a matcher, and narrowing a matcher is how one wrong answer is traded for another. These
// run against the shipped resolver and its real gazetteer rather than a fixture, because the shapes that break are
// names the fixture does not carry: a metro label that IS the query, a multi-word name where the term is a suffix,
// and a place whose own name contains another place's.
describe("the place-word rule does not eat a place that really carries the name", () => {
  const resolver = () => loadJobPlaceResolver();
  it.each([
    ["London, England", ["London, Ontario, Canada"], false],
    ["New York", ["New York Metropolitan Area"], true],
    ["San Francisco Bay Area", ["San Francisco Bay Area"], true],
    ["Kansas City", ["Kansas City Metropolitan Area"], true],
    ["The Hague", ["The Hague, Netherlands"], true],
    ["York, Pennsylvania", ["York, PA"], true],
    ["Washington", ["Washington, D.C."], true],
    ["Washington", ["Washington County, Oregon"], true],
    ["York, England, United Kingdom", ["New York Metropolitan Area"], false],
    // Homonyms: two real places share a name and both are in the gazetteer. These are false because the stored value
    // resolves to a different place, so the bare-name widening is skipped - not because of which aliases exist.
    ["Cambridge, England", ["Cambridge, Massachusetts, United States"], false],
    ["Portland, Oregon", ["Portland, Maine"], false],
    ["Birmingham, England", ["Birmingham, Alabama"], false],
    ["Springfield, Illinois", ["Springfield, Missouri"], false],
  ] as Array<[string, string[], boolean]>)("%s against %j is %s", async (query, locations, expected) => {
    expect((await resolver()).matcher(query)(locations, "onsite")).toBe(expected);
  });
});

describe("JOBS-place-word-inside-name: a place word inside another place's name names that place", () => {
  // Live 31 Dec 2026 (API b6953ef31): the "York, England, United Kingdom" location filter and facet answered 4,266
  // jobs, every one at New York; "Orléans" answered 10, nine of them at New Orleans.
  const places = () => {
    const base = fixture();
    return createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
      ...base,
      places: [
        ...base.places,
        region(7102, "Louisiana", "US.LA", "US"),
        region(7103, "Centre-Val de Loire", "FR.24", "FR"),
        city(7111, "York", "York", "GB", "GB.ENG", [], 153_717),
        city(7112, "York", "York", "US", "US.PA", [], 44_800),
        city(7113, "New Orleans", "New Orleans", "US", "US.LA", [], 389_617),
        city(7114, "Orléans", "Orleans", "FR", "FR.24", [], 116_238),
        city(7115, "New York City", "New York City", "US", "US.NY", ["New York", "NYC"], 8_804_190),
      ],
    })));
  };

  it("a filter for York, England never takes New York jobs", () => {
    const match = places().matcher("York, England, United Kingdom");
    expect(match(["New York"])).toBe(false);
    expect(match(["San Francisco", "New York"])).toBe(false);
    expect(match(["New York, NY"])).toBe(false);
    expect(match(["New York City"])).toBe(false);
    expect(match(["York, England, United Kingdom"])).toBe(true);
    expect(match(["York, England"])).toBe(true);
    // D-816: the dominant city of a shared name still takes the stored bare-name jobs.
    expect(match(["York"])).toBe(true);
  });

  // 31 Dec 2026, served bytes on a4a5d436: the fix above held for the exact strings it tested ("New York",
  // "New York, NY") and not for the labels boards actually publish. "York, England" returned 52 jobs with 47 New
  // York rows: "New York Metropolitan Area", "New York City Metropolitan Area", and "Based within commutable
  // distance of our London","New York hubs". A metro or area suffix made the whole part an unknown string, and an
  // unknown string carrying the word "york" matched York.
  it("a metro or area label around another place's name is that place, not this one", () => {
    const match = places().matcher("York, England, United Kingdom");
    expect(match(["New York Metropolitan Area"])).toBe(false);
    expect(match(["San Francisco Bay Area", "New York Metropolitan Area"])).toBe(false);
    expect(match(["Los Angeles Metropolitan Area", "New York City Metropolitan Area"])).toBe(false);
    expect(match(["Based within commutable distance of our London", "New York hubs"])).toBe(false);
    // The place itself, and the labels that really are York, still match.
    expect(match(["York, England, United Kingdom"])).toBe(true);
    expect(match(["York"])).toBe(true);
    // Positive control: New York still finds its own metro labels, so this narrowed York and nothing else.
    expect(places().matcher("New York")(["New York Metropolitan Area"])).toBe(true);
    expect(places().matcher("New York")(["New York City Metropolitan Area"])).toBe(true);
  });

  it("the D-816 bare-name widening takes only unresolved sources, never another resolved York", () => {
    const match = places().matcher("York, England, United Kingdom");
    expect(match(["York, PA"])).toBe(false);
    expect(match(["York, Pennsylvania, United States"])).toBe(false);
    expect(places().matcher("York, PA")(["York, PA"])).toBe(true);
  });

  it("a shared-name filter (Orléans, York) never takes New Orleans or New York jobs", () => {
    const resolver = places();
    expect(resolver.matcher("Orléans")(["New Orleans, LA"])).toBe(false);
    expect(resolver.matcher("Orléans")(["New Orleans"])).toBe(false);
    expect(resolver.matcher("Orléans")(["Orléans"])).toBe(true);
    expect(resolver.matcher("York")(["New York"])).toBe(false);
    expect(resolver.matcher("York")(["York"])).toBe(true);
  });

  it("text that names no place keeps matching by its words", () => {
    const resolver = places();
    expect(resolver.matcher("San Francisco, CA")(["San Francisco Bay Area"])).toBe(true);
    expect(resolver.matcher("New York, NY")(["New York"])).toBe(true);
    expect(resolver.matcher("New York City")(["New York City"])).toBe(true);
  });
});
