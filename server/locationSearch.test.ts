import { beforeAll, describe, expect, it } from "vitest";
import { loadGazetteer, type GazetteerIndex } from "./gazetteer";
import { barePlaceQuery, companyNameSplitCandidate, correctPlaceName, findLocationSuggestions, isKnownPlaceName, isPlaceAliasOnly, splitLeadingLocation, splitTrailingLocation } from "./locationSearch";

let index: GazetteerIndex;
beforeAll(async () => { index = await loadGazetteer(); }, 60_000);

describe("worldwide location lookup", () => {
  it("resolves native names and qualified aliases without exposing source fields", async () => {
    const found = await findLocationSuggestions("Bangalore, Karnataka, India", index);
    expect(found.suggestions[0]).toEqual({ id: "city:1277333", kind: "city", label: "Bengaluru, Karnataka, India" });
    expect((await findLocationSuggestions("東京", index)).suggestions.some(place => place.kind === "city")).toBe(true);
    expect(Object.keys(found.suggestions[0]).sort()).toEqual(["id", "kind", "label"]);
  });
  it("supports countries, regions, scoped Remote and bounded empty results", async () => {
    expect((await findLocationSuggestions("Karnataka", index)).suggestions[0].kind).toBe("region");
    expect((await findLocationSuggestions("Remote", index)).suggestions[0]).toEqual({ id: "remote", kind: "remote", label: "Remote" });
    expect((await findLocationSuggestions("Remote in Ind", index)).suggestions).toContainEqual({ id: "remote:IN", kind: "remote", label: "Remote in India" });
    expect((await findLocationSuggestions("Ind", index)).suggestions).toContainEqual({ id: "remote:IN", kind: "remote", label: "Remote in India" });
    expect((await findLocationSuggestions("San", index)).suggestions.length).toBeLessThanOrEqual(10);
    expect((await findLocationSuggestions("zzzzzzzzzzzz", index)).suggestions).toEqual([]);
  });
  it("handles repeated whitespace in scoped Remote with token parsing", async () => {
    expect((await findLocationSuggestions(`Remote in ${" ".repeat(100)}India`, index)).suggestions[0]).toEqual({ id: "remote:IN", kind: "remote", label: "Remote in India" });
    expect((await findLocationSuggestions(`Remote in ${" ".repeat(100)}`, index)).suggestions).toEqual([]);
  });
  it("D-756: a bare ambiguous city query suggests the bare name first so it matches the facet's spellings", async () => {
    const sf = await findLocationSuggestions("San Francisco", index);
    expect(sf.suggestions[0]).toEqual({ id: "name:san francisco", kind: "city", label: "San Francisco" });
    expect(sf.suggestions.some(place => place.id === "city:5391959")).toBe(true);
    const alias = await findLocationSuggestions("SF", index);
    expect(alias.suggestions[0]).toEqual({ id: "name:san francisco", kind: "city", label: "San Francisco" });
    const dublin = await findLocationSuggestions("Dublin", index);
    expect(dublin.suggestions[0]).toEqual({ id: "name:dublin", kind: "city", label: "Dublin" });
    const seattle = await findLocationSuggestions("Seattle", index);
    expect(seattle.suggestions[0]?.id).not.toMatch(/^name:/);
    const qualified = await findLocationSuggestions("San Francisco, California, United States", index);
    expect(qualified.suggestions[0]).toEqual({ id: "city:5391959", kind: "city", label: "San Francisco, California, United States" });
  });
  it("D-762: a bare query that exactly names places of more than one kind suggests the bare canonical name first", async () => {
    const ny = await findLocationSuggestions("New York", index);
    expect(ny.suggestions[0]).toEqual({ id: "name:new york", kind: "region", label: "New York" });
    expect(ny.suggestions).toContainEqual({ id: "city:5128581", kind: "city", label: "New York City, New York, United States" });
    expect(ny.suggestions).toContainEqual({ id: "region:5128638", kind: "region", label: "New York, United States" });
    expect(ny.suggestions.length).toBeLessThanOrEqual(10);
  });
  it("D-778: a bare name shared by a region and another place suggests the region first and no bare name", async () => {
    const ontario = await findLocationSuggestions("Ontario", index);
    expect(ontario.suggestions[0]).toEqual({ id: "region:6093943", kind: "region", label: "Ontario, Canada" });
    expect(ontario.suggestions).toContainEqual({ id: "city:5379439", kind: "city", label: "Ontario, California, United States" });
    expect(ontario.suggestions.filter(place => place.id.startsWith("name:"))).toEqual([]);
    expect(ontario.suggestions.length).toBeLessThanOrEqual(10);
    const georgia = await findLocationSuggestions("Georgia", index);
    expect(georgia.suggestions[0]).toEqual({ id: "region:4197000", kind: "region", label: "Georgia, United States" });
    expect(georgia.suggestions).toContainEqual({ id: "country:614540", kind: "country", label: "Georgia" });
    expect(georgia.suggestions.filter(place => place.id.startsWith("name:"))).toEqual([]);
    expect(georgia.suggestions.length).toBeLessThanOrEqual(10);
    const washington = await findLocationSuggestions("Washington", index);
    expect(washington.suggestions[0]).toEqual({ id: "region:5815135", kind: "region", label: "Washington, United States" });
    expect(washington.suggestions).toContainEqual({ id: "city:4140963", kind: "city", label: "Washington, District of Columbia, United States" });
    expect(washington.suggestions.filter(place => place.id.startsWith("name:"))).toEqual([]);
    expect(washington.suggestions.length).toBeLessThanOrEqual(10);
  });
  it("D-762: unique single-kind places, qualified, Remote and prefix queries keep today's suggestions", async () => {
    for (const [query, firstId] of [
      ["Seattle", "city:5809844"],
      ["Bengaluru", "city:1277333"],
      ["Karnataka", "region:1267701"],
      ["India", "country:1269750"],
      ["New York, United States", "city:5128581"],
      ["Remote", "remote"],
      ["New Yor", "city:5128581"],
    ] as const) {
      expect((await findLocationSuggestions(query, index)).suggestions[0]?.id, query).toBe(firstId);
    }
    expect((await findLocationSuggestions("Seattle", index)).suggestions.map(place => place.id)).toEqual(["city:5809844"]);
    for (const query of ["India", "New York, United States", "New Yor"]) {
      expect((await findLocationSuggestions(query, index)).suggestions.filter(place => place.id.startsWith("name:")), query).toEqual([]);
    }
    expect((await findLocationSuggestions("San", index)).suggestions[0]).toEqual({ id: "name:san diego", kind: "city", label: "San Diego" });
  });
  it("D-793: everyday country names the job filter resolves also match the typeahead", async () => {
    const uk = await findLocationSuggestions("UK", index);
    expect(uk.suggestions[0]).toEqual({ id: "country:2635167", kind: "country", label: "United Kingdom" });
    expect(uk.suggestions).toContainEqual({ id: "remote:GB", kind: "remote", label: "Remote in United Kingdom" });
    expect(uk.suggestions.findIndex(place => place.id === "country:2635167"))
      .toBeLessThan(uk.suggestions.findIndex(place => place.id === "country:690791"));
    expect(uk.suggestions.length).toBeLessThanOrEqual(10);
    for (const [query, first, remote] of [
      ["UAE", { id: "country:290557", kind: "country", label: "United Arab Emirates" }, { id: "remote:AE", kind: "remote", label: "Remote in United Arab Emirates" }],
      ["Korea", { id: "country:1835841", kind: "country", label: "South Korea" }, { id: "remote:KR", kind: "remote", label: "Remote in South Korea" }],
      ["Great Britain", { id: "country:2635167", kind: "country", label: "United Kingdom" }, { id: "remote:GB", kind: "remote", label: "Remote in United Kingdom" }],
      ["Czech Republic", { id: "country:3077311", kind: "country", label: "Czechia" }, { id: "remote:CZ", kind: "remote", label: "Remote in Czechia" }],
      ["United States of America", { id: "country:6252001", kind: "country", label: "United States" }, { id: "remote:US", kind: "remote", label: "Remote in United States" }],
      ["Türkiye", { id: "country:298795", kind: "country", label: "Turkey" }, { id: "remote:TR", kind: "remote", label: "Remote in Turkey" }],
    ] as const) {
      const found = await findLocationSuggestions(query, index);
      expect(found.suggestions[0], query).toEqual(first);
      expect(found.suggestions, query).toContainEqual(remote);
      expect(found.suggestions.length, query).toBeLessThanOrEqual(10);
    }
    expect((await findLocationSuggestions("Remote in UK", index)).suggestions[0]).toEqual({ id: "remote:GB", kind: "remote", label: "Remote in United Kingdom" });
    expect((await findLocationSuggestions("London, UK", index)).suggestions[0]).toEqual({ id: "city:2643743", kind: "city", label: "London, England, United Kingdom" });
    expect((await findLocationSuggestions("Seoul, Korea", index)).suggestions[0]).toEqual({ id: "city:1835848", kind: "city", label: "Seoul, South Korea" });
  });
  it("D-854: everyday short country names suggest their country and Remote first", async () => {
    for (const [query, first, remote] of [
      ["USA", { id: "country:6252001", kind: "country", label: "United States" }, { id: "remote:US", kind: "remote", label: "Remote in United States" }],
      ["America", { id: "country:6252001", kind: "country", label: "United States" }, { id: "remote:US", kind: "remote", label: "Remote in United States" }],
      ["Britain", { id: "country:2635167", kind: "country", label: "United Kingdom" }, { id: "remote:GB", kind: "remote", label: "Remote in United Kingdom" }],
      ["U.S.", { id: "country:6252001", kind: "country", label: "United States" }, { id: "remote:US", kind: "remote", label: "Remote in United States" }],
      ["U.S.A.", { id: "country:6252001", kind: "country", label: "United States" }, { id: "remote:US", kind: "remote", label: "Remote in United States" }],
      ["U.K.", { id: "country:2635167", kind: "country", label: "United Kingdom" }, { id: "remote:GB", kind: "remote", label: "Remote in United Kingdom" }],
    ] as const) {
      const found = await findLocationSuggestions(query, index);
      expect(found.suggestions[0], query).toEqual(first);
      expect(found.suggestions, query).toContainEqual(remote);
      expect(found.suggestions.length, query).toBeLessThanOrEqual(10);
    }
    const usa = await findLocationSuggestions("USA", index);
    expect(usa.suggestions.filter(place => place.id.startsWith("name:"))).toEqual([]);
    expect(usa.suggestions).toContainEqual({ id: "city:4461574", kind: "city", label: "Concord, North Carolina, United States" });
    expect((await findLocationSuggestions("Remote in USA", index)).suggestions[0]).toEqual({ id: "remote:US", kind: "remote", label: "Remote in United States" });
    expect((await findLocationSuggestions("London, U.K.", index)).suggestions[0]).toEqual({ id: "city:2643743", kind: "city", label: "London, England, United Kingdom" });
  });
  it("D-854: the short country names keep the existing suggestions unchanged", async () => {
    for (const [query, firstId] of [
      ["US", "country:6252001"],
      ["UK", "country:2635167"],
      ["Great Britain", "country:2635167"],
      ["United States of America", "country:6252001"],
      ["SF", "name:san francisco"],
      ["San Francisco", "name:san francisco"],
      ["New York", "name:new york"],
      ["Ontario", "region:6093943"],
      ["India", "country:1269750"],
      ["Remote", "remote"],
    ] as const) {
      expect((await findLocationSuggestions(query, index)).suggestions[0]?.id, query).toBe(firstId);
    }
  });
  it.each([
    ["engineer in america", { query: "engineer", location: "america" }],
    ["engineer in britain", { query: "engineer", location: "britain" }],
    ["engineer in u.s.", { query: "engineer", location: "u s" }],
    ["engineer in u.k.", { query: "engineer", location: "u k" }],
  ] as const)("D-854: splits a short country name as a trailing place: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it("D-793: a query with no country alias keeps today's suggestions", async () => {
    for (const [query, firstId] of [
      ["Ontario", "region:6093943"],
      ["New York", "name:new york"],
      ["San Francisco", "name:san francisco"],
      ["India", "country:1269750"],
      ["Remote", "remote"],
      ["London", "name:london"],
      ["Bengaluru", "city:1277333"],
      ["Paris", "name:paris"],
    ] as const) {
      expect((await findLocationSuggestions(query, index)).suggestions[0]?.id, query).toBe(firstId);
    }
    expect((await findLocationSuggestions("Ontario", index)).suggestions.filter(place => place.id.startsWith("name:"))).toEqual([]);
    expect((await findLocationSuggestions("India", index)).suggestions).toContainEqual({ id: "remote:IN", kind: "remote", label: "Remote in India" });
    expect((await findLocationSuggestions("zzzzzzzzzzzz", index)).suggestions).toEqual([]);
  });
  it.each([
    ["software engineer in Austin", { query: "software engineer", location: "austin" }],
    ["designer São Paulo", { query: "designer", location: "sao paulo" }],
    ["engineer in 東京", { query: "engineer", location: "東京" }],
    ["engineer Remote in United States", { query: "engineer", location: "remote in united states" }],
    ["engineer in Remote in India", { query: "engineer", location: "remote in india" }],
    ["engineer in US", { query: "engineer", location: "us" }],
    ["engineer us", null], ["product designer", null], ["software engineer", null], ["Austin", null],
  ] as const)("splits only a proven trailing place in %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["Remote roles", null],
    ["remote roles", null],
    ["Remote jobs", null],
    ["Remote openings", null],
    ["Remote careers", null],
    ["Remote hiring", null],
    ["Remote vacancies", null],
    ["Remote positions", null],
    ["engineer in roles", null],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["engineer in Raleigh", { query: "engineer", location: "raleigh" }],
  ] as const)("D-758: never splits a common job-search word as a trailing place, and keeps real places: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it.each(["work from home", "Work From Home", "wfh", "WFH", "work from anywhere", "work from home jobs", "wfh jobs", "remote work from home"])("D-796: suggests Remote for %j", async query => {
    expect((await findLocationSuggestions(query, index)).suggestions[0]).toEqual({ id: "remote", kind: "remote", label: "Remote" });
  });
  it("D-796: leaves a query with no remote-work phrase unchanged", async () => {
    expect((await findLocationSuggestions("work from home engineer", index)).suggestions).toEqual([]);
    expect((await findLocationSuggestions("data analyst", index)).suggestions).toEqual([]);
  });
  it.each(["remote work jobs", "remote work roles", "work remote jobs", "Remote work jobs"])("D-830: suggests Remote for %j", async query => {
    expect((await findLocationSuggestions(query, index)).suggestions[0]).toEqual({ id: "remote", kind: "remote", label: "Remote" });
  });
  it("D-830: leaves remote work role queries unchanged", async () => {
    expect((await findLocationSuggestions("remote work engineer", index)).suggestions).toEqual([]);
    expect((await findLocationSuggestions("remote work data analyst", index)).suggestions).toEqual([]);
  });
  it.each([
    ["part time", null],
    ["full time", null],
    ["engineer part", null],
    ["engineer day", null],
    ["software engineer full time", null],
    ["engineer part time", null],
    ["part time in india", { query: "part time", location: "india" }],
    ["part time remote", { query: "part time", location: "remote" }],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["Remote roles", null],
  ] as const)("D-789: never splits an employment-type word as a trailing place, and keeps real places: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it("D-816: a city with its state or province code suggests the city", async () => {
    for (const [query, id, label] of [
      ["New York, NY", "city:5128581", "New York City, New York, United States"],
      ["San Francisco, CA", "city:5391959", "San Francisco, California, United States"],
      ["Austin, TX", "city:4671654", "Austin, Texas, United States"],
      ["Seattle, WA", "city:5809844", "Seattle, Washington, United States"],
      ["Toronto, ON", "city:6167865", "Toronto, Ontario, Canada"],
      ["Vancouver, BC", "city:6173331", "Vancouver, British Columbia, Canada"],
      ["Sydney, NSW", "city:2147714", "Sydney, New South Wales, Australia"],
      ["Melbourne, VIC", "city:2158177", "Melbourne, Victoria, Australia"],
      ["Paris, TX", "city:4717560", "Paris, Texas, United States"],
      ["London, ON", "city:6058560", "London, Ontario, Canada"],
      ["San Francisco, CA, US", "city:5391959", "San Francisco, California, United States"],
    ] as const) {
      const found = await findLocationSuggestions(query, index);
      expect(found.suggestions[0], query).toEqual({ id, kind: "city", label });
    }
  });
  it("D-816: country codes and bare queries keep today's suggestions", async () => {
    expect((await findLocationSuggestions("Toronto, CA", index)).suggestions[0]).toEqual({ id: "city:6167865", kind: "city", label: "Toronto, Ontario, Canada" });
    expect((await findLocationSuggestions("Sydney, AU", index)).suggestions[0]).toEqual({ id: "city:2147714", kind: "city", label: "Sydney, New South Wales, Australia" });
    expect((await findLocationSuggestions("Dublin, IE", index)).suggestions[0]).toEqual({ id: "city:2964574", kind: "city", label: "Dublin, Leinster, Ireland" });
    expect((await findLocationSuggestions("Dublin, US", index)).suggestions.map(place => place.id)).toEqual(["city:5344157", "city:5152333", "city:4192205"]);
    for (const [query, firstId] of [
      ["New York", "name:new york"],
      ["San Francisco", "name:san francisco"],
      ["Ontario", "region:6093943"],
      ["UK", "country:2635167"],
      ["India", "country:1269750"],
      ["Remote", "remote"],
      ["London", "name:london"],
      ["Bengaluru", "city:1277333"],
    ] as const) {
      expect((await findLocationSuggestions(query, index)).suggestions[0]?.id, query).toBe(firstId);
    }
  });
  it.each([
    ["engineer in uk", { query: "engineer", location: "uk" }],
    ["engineer in uae", { query: "engineer", location: "uae" }],
    ["engineer in korea", { query: "engineer", location: "korea" }],
    ["engineer in great britain", { query: "engineer", location: "great britain" }],
    ["engineer in czech republic", { query: "engineer", location: "czech republic" }],
    ["engineer in united states of america", { query: "engineer", location: "united states of america" }],
    ["engineer in türkiye", { query: "engineer", location: "turkiye" }],
    ["engineer remote in uk", { query: "engineer", location: "remote in uk" }],
    ["engineer in united kingdom", { query: "engineer", location: "united kingdom" }],
    ["engineer in bengaluru", { query: "engineer", location: "bengaluru" }],
    ["engineer in india", { query: "engineer", location: "india" }],
    ["engineer in london", { query: "engineer", location: "london" }],
    ["engineer in new york", { query: "engineer", location: "new york" }],
    ["engineer in remote", { query: "engineer", location: "remote" }],
    ["remote roles", null],
    ["engineer in czech", null],
  ] as const)("D-804: splits an everyday country name as a trailing place, and keeps today's splits: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it.each([
    ["new grad", null],
    ["software engineer grad", null],
    ["engineer mid", null],
    ["mid grad", null],
    ["new grad in india", { query: "new grad", location: "india" }],
    ["new grad remote", { query: "new grad", location: "remote" }],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["Remote roles", null],
    ["part time", null],
    ["full time", null],
  ] as const)("D-810: never splits a career-stage word as a trailing place, and keeps real places: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it.each([
    ["social media", null],
    ["data center", null],
    ["dev ops", null],
    ["fine art", null],
    ["paid media", null],
    ["digital media", null],
    ["contact center", null],
    ["ml ops", null],
    ["people ops", null],
    ["revenue ops", null],
    ["marketing ops", null],
    ["business ops", null],
    ["it ops", null],
    ["corporate law", null],
    ["react mobile", null],
    ["apple ios", null],
    ["call center", null],
    ["call centre", null],
    ["graphic art", null],
    ["creative art", null],
    ["sec ops", null],
    ["data ops", null],
    ["social media in india", { query: "social media", location: "india" }],
    ["data center remote", { query: "data center", location: "remote" }],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["Remote roles", null],
    ["part time", null],
    ["full time", null],
  ] as const)("D-829: never splits a common job-search word that is a place alias, and keeps real places: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it.each([
    ["engineer in the united states", { query: "engineer", location: "united states" }],
    ["engineer in the uk", { query: "engineer", location: "uk" }],
    ["engineer in the united kingdom", { query: "engineer", location: "united kingdom" }],
    ["engineer in the philippines", { query: "engineer", location: "philippines" }],
    ["engineer in the czech republic", { query: "engineer", location: "czech republic" }],
    ["engineer in the usa", { query: "engineer", location: "usa" }],
  ] as const)("D-837: treats 'in the' as the connector before a trailing place: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
  it.each([
    ["engineer in united states", { query: "engineer", location: "united states" }],
    ["engineer in uk", { query: "engineer", location: "uk" }],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["social media in india", { query: "social media", location: "india" }],
    ["remote in india", { query: "remote", location: "india" }],
    ["engineer in the netherlands", { query: "engineer", location: "the netherlands" }],
    ["Remote roles", null],
    ["part time", null],
    ["new grad", null],
  ] as const)("D-837: keeps every other split unchanged: %s", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-place-postal-qualifier (D-850): a comma-qualified place splits through the shared qualifier rewriting", () => {
  it.each([
    ["engineer in San Francisco, CA", { query: "engineer", location: "san francisco ca" }],
    ["engineer in London, UK", { query: "engineer", location: "london uk" }],
    ["engineer in New York, NY", { query: "engineer", location: "new york ny" }],
    ["engineer in Austin, TX", { query: "engineer", location: "austin tx" }],
    ["engineer in Toronto, ON", { query: "engineer", location: "toronto on" }],
    ["engineer in Sydney, NSW", { query: "engineer", location: "sydney nsw" }],
    ["engineer in Bengaluru, Karnataka", { query: "engineer", location: "bengaluru karnataka" }],
  ] as const)("splits %j into the place the typeahead resolves", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it("keeps a comma-qualified tail that resolves to no place unsplit", async () => {
    expect(await splitTrailingLocation("engineer in San Francisco, ZZ", index)).toBeNull();
    expect(await splitTrailingLocation("engineer in Nowhere, CA", index)).toBeNull();
  });
});

describe("SEARCH-leading-place-query (D-815): a leading place plus role words splits into the Location filter", () => {
  it.each([
    ["london engineer", { query: "engineer", location: "london" }],
    ["Bengaluru software engineer", { query: "software engineer", location: "bengaluru" }],
    ["new york engineer", { query: "engineer", location: "new york" }],
    ["india designer", { query: "designer", location: "india" }],
    ["san francisco engineer", { query: "engineer", location: "san francisco" }],
    ["london engineer jobs", { query: "engineer jobs", location: "london" }],
    ["uk engineer", { query: "engineer", location: "uk" }],
    ["united states of america engineer", { query: "engineer", location: "united states of america" }],
  ] as const)("splits the leading place in %j", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    "engineer in london",
    "engineer london",
    "remote engineer",
    "remote in india",
    "London Stock Exchange",
    "jobs in bengaluru",
    "bengaluru jobs",
    "part time",
    "hybrid engineer",
    "onsite engineer",
    "in london engineer",
    "engineer",
    "london",
  ])("keeps %j unchanged", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });
});

describe("isKnownPlaceName (D-833)", () => {
  it.each(["bengaluru", "Bengaluru", "new york", "uk", "united states", "india", "san francisco"])("accepts %j", async phrase => {
    expect(await isKnownPlaceName(phrase, index)).toBe(true);
  });

  it.each(["stripe", "engineer", "", "zzzzzz", "remote jobs"])("rejects %j", async phrase => {
    expect(await isKnownPlaceName(phrase, index)).toBe(false);
  });
});

describe("SEARCH-place-space-qualifier (D-856): a space-separated qualifier in the typeahead and splitter", () => {
  it.each([
    ["london uk", "city:2643743", "London, England, United Kingdom"],
    ["austin tx", "city:4671654", "Austin, Texas, United States"],
    ["new york ny", "city:5128581", "New York City, New York, United States"],
    ["san francisco ca", "city:5391959", "San Francisco, California, United States"],
    ["toronto on", "city:6167865", "Toronto, Ontario, Canada"],
    ["sydney nsw", "city:2147714", "Sydney, New South Wales, Australia"],
    ["bengaluru india", "city:1277333", "Bengaluru, Karnataka, India"],
  ] as const)("typeahead suggests the resolved place for %j", async (query, id, label) => {
    expect((await findLocationSuggestions(query, index)).suggestions[0]).toEqual({ id, kind: "city", label });
  });

  it.each([
    ["london, uk", "London, England, United Kingdom"],
    ["austin, tx", "Austin, Texas, United States"],
    ["new york, ny", "New York City, New York, United States"],
    ["san francisco, ca", "San Francisco, California, United States"],
    ["toronto, on", "Toronto, Ontario, Canada"],
    ["sydney, nsw", "Sydney, New South Wales, Australia"],
    ["bengaluru, india", "Bengaluru, Karnataka, India"],
  ] as const)("comma-qualified %j keeps its resolved place", async (query, label) => {
    expect((await findLocationSuggestions(query, index)).suggestions[0]?.label).toBe(label);
  });

  it.each([
    ["engineer in london uk", "engineer", "london uk"],
    ["engineer in austin tx", "engineer", "austin tx"],
    ["engineer in new york ny", "engineer", "new york ny"],
    ["engineer in san francisco ca", "engineer", "san francisco ca"],
    ["engineer in toronto on", "engineer", "toronto on"],
    ["engineer in sydney nsw", "engineer", "sydney nsw"],
    ["engineer in bengaluru india", "engineer", "bengaluru india"],
    ["engineer in london", "engineer", "london"],
    ["engineer in bengaluru", "engineer", "bengaluru"],
  ] as const)("splits %j into query %j and the typed location %j", async (phrase, query, location) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual({ query, location });
  });

  it.each([
    "engineer in london zz",
    "engineer in part time",
    "engineer in social media",
    "engineer in new grad",
    "social media",
    "data center",
    "new grad",
  ])("keeps %j unchanged", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });
});

describe("SEARCH-leading-place-space-qualifier (D-967): a place-first query with a space-qualified place", () => {
  it.each([
    "austin tx", "new york ny", "london uk", "san francisco ca", "bengaluru india", "toronto on", "sydney nsw",
  ])("isKnownPlaceName(%j) is true", async phrase => {
    expect(await isKnownPlaceName(phrase, index)).toBe(true);
  });

  it.each([
    ["austin tx engineer", "engineer", "austin tx"],
    ["new york ny engineer", "engineer", "new york ny"],
    ["london uk engineer", "engineer", "london uk"],
    ["san francisco ca engineer", "engineer", "san francisco ca"],
    ["bengaluru india engineer", "engineer", "bengaluru india"],
    ["toronto on engineer", "engineer", "toronto on"],
    ["sydney nsw engineer", "engineer", "sydney nsw"],
  ] as const)("splitLeadingLocation(%j) splits query %j and location %j", async (phrase, query, location) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual({ query, location });
  });

  it.each([
    "nowhere tx engineer",
    "zzzz tx engineer",
    "austin tx",
    "tx engineer",
    // A bare work-mode phrase after the place ("austin tx hybrid jobs", "austin tx remote jobs") is
    // read by the store's placeFirstWorkModeQuery/placeFirstRemoteQuery, not by splitLeadingLocation.
    "austin tx hybrid jobs",
    "austin tx remote jobs",
  ])("splitLeadingLocation(%j) stays unsplit", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it("keeps the unqualified leading place and the trailing space-qualified form unchanged", async () => {
    expect(await splitLeadingLocation("austin engineer", index)).toEqual({ query: "engineer", location: "austin" });
    expect(await splitLeadingLocation("new york engineer", index)).toEqual({ query: "engineer", location: "new york" });
    expect(await splitTrailingLocation("engineer in austin tx", index)).toEqual({ query: "engineer", location: "austin tx" });
    expect(await splitTrailingLocation("engineer in new york ny", index)).toEqual({ query: "engineer", location: "new york ny" });
  });
});

describe("SEARCH-bare-place-query (D-862): a bare multi-word place is the place, not a title word", () => {
  it.each([
    ["san francisco", "san francisco"],
    ["San Francisco", "san francisco"],
    ["new york", "new york"],
    ["los angeles", "los angeles"],
    ["hong kong", "hong kong"],
    ["new delhi", "new delhi"],
    ["navi mumbai", "navi mumbai"],
    ["bay area", "bay area"],
  ] as const)("reads %j as the place %j", async (phrase, place) => {
    expect(await barePlaceQuery(phrase, index)).toBe(place);
  });

  it.each([
    "engineer", "social media", "data center", "jobs", "remote", "remote jobs",
    "jobs in san francisco", "engineer in san francisco", "engineer in bay area", "new grad",
    "part time", "full time", "bengaluru", "london", "bay", "area", "zzzzzz", "",
  ])("leaves %j to the existing split", async phrase => {
    expect(await barePlaceQuery(phrase, index)).toBeNull();
  });
});

describe("isPlaceAliasOnly (D-868)", () => {
  it.each(["sofi", "snyk", "vanta", "google", "act"])("treats %j as an alias of another place", async phrase => {
    expect(await isPlaceAliasOnly(phrase, index)).toBe(true);
  });

  it.each(["phoenix", "zeta", "bengaluru", "india", "not-a-place"])("keeps %j as a place's own name or unknown", async phrase => {
    expect(await isPlaceAliasOnly(phrase, index)).toBe(false);
  });
});

describe("SEARCH-short-country-jobs-query (D-888): a leading two-letter country alias before a job-search word", () => {
  it.each([
    ["jobs uk", "jobs", "uk"],
    ["roles uk", "roles", "uk"],
    ["openings us", "openings", "us"],
    ["remote jobs uk", "remote jobs", "uk"],
  ] as const)("splitTrailingLocation(%j) confirms the place %j with the rest %j", async (phrase, query, location) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual({ query, location });
  });

  it.each(["engineer uk", "engineer us", "qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst", "sde engineer", "remote in"])("splitTrailingLocation(%j) stays unsplit", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });

  it.each(["qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst", "sde engineer"])("splitLeadingLocation(%j) keeps the abbreviation as a title word (D-876)", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it("keeps uk engineer and jobs in uk as today's place splits", async () => {
    expect(await splitLeadingLocation("uk engineer", index)).toEqual({ query: "engineer", location: "uk" });
    expect(await splitTrailingLocation("jobs in uk", index)).toEqual({ query: "jobs", location: "uk" });
  });
});

describe("SEARCH-place-alias-group-split (D-897): a shared place alias group splits as its place", () => {
  it.each([
    ["engineer in bay area", "engineer", "bay area"],
    ["jobs in bay area", "jobs", "bay area"],
    ["engineer bay area", "engineer", "bay area"],
    ["engineer in the bay area", "engineer", "bay area"],
    ["jobs bay area", "jobs", "bay area"],
  ] as const)("splitTrailingLocation(%j) reads %j in %j", async (phrase, query, location) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual({ query, location });
  });

  it("splitLeadingLocation reads bay area engineer as engineer in bay area", async () => {
    expect(await splitLeadingLocation("bay area engineer", index)).toEqual({ query: "engineer", location: "bay area" });
  });

  it("confirms a shared alias group as a known place", async () => {
    expect(await isKnownPlaceName("bay area", index)).toBe(true);
    expect(await isKnownPlaceName("san francisco", index)).toBe(true);
  });

  it.each([
    ["engineer in san francisco", { query: "engineer", location: "san francisco" }],
    ["engineer in dublin, ie", { query: "engineer", location: "dublin ie" }],
    ["engineer in london, united kingdom", { query: "engineer", location: "london united kingdom" }],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["social media in india", { query: "social media", location: "india" }],
    ["remote in india", { query: "remote", location: "india" }],
    ["qa engineer", null],
    ["jobs uk", { query: "jobs", location: "uk" }],
  ] as const)("keeps every existing split unchanged: %j", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-abbreviation-place-alias (D-876): two-letter job-title abbreviations are never a leading or trailing place", () => {
  it.each([
    "qa engineer",
    "ai engineer",
    "hr manager",
    "bi analyst",
    "pr manager",
    "pm analyst",
    "sde engineer",
    "qa analyst",
    "qa lead",
    "qa manager",
    "qa intern",
    "qa automation engineer",
    "hr executive",
    "hr recruiter",
    "bi developer",
    "ai researcher",
  ])("keeps the leading abbreviation in %j as a title word", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it.each([
    ["uk engineer", { query: "engineer", location: "uk" }],
    ["us engineer", { query: "engineer", location: "us" }],
    ["uae engineer", { query: "engineer", location: "uae" }],
  ] as const)("keeps the real place-first split in %j", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["qa engineer in london", { query: "qa engineer", location: "london" }],
    ["qa engineer remote", { query: "qa engineer", location: "remote" }],
    ["engineer in qatar", { query: "engineer", location: "qatar" }],
  ] as const)("keeps the real trailing place split in %j", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it.each(["qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst", "sde engineer"])("keeps the trailing abbreviation in %j as a title word", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });
});

describe("SEARCH-abbreviation-place-alias-more (D-906): sr and ba are job-title abbreviations, never a leading or trailing place", () => {
  it.each([
    "sr software engineer", "sr engineer", "sr developer", "sr product manager", "sr data analyst",
    "sr manager", "sr recruiter", "sr qa engineer", "ba analyst", "ba manager", "ba lead", "ba business analyst",
  ])("keeps the leading abbreviation in %j as a title word", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it.each(["sr software engineer", "sr engineer", "ba analyst", "ba manager"])("keeps the trailing abbreviation in %j as a title word", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });

  it.each([
    ["jobs in suriname", { query: "jobs", location: "suriname" }],
    ["jobs in bosnia and herzegovina", { query: "jobs", location: "bosnia and herzegovina" }],
  ] as const)("keeps the real trailing place split in %j", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["uk engineer", { query: "engineer", location: "uk" }],
    ["us engineer", { query: "engineer", location: "us" }],
    ["uae engineer", { query: "engineer", location: "uae" }],
    ["suriname engineer", { query: "engineer", location: "suriname" }],
  ] as const)("keeps the real place-first split in %j", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["engineer in qatar", { query: "engineer", location: "qatar" }],
    ["qa engineer in london", { query: "qa engineer", location: "london" }],
    ["qa engineer remote", { query: "qa engineer", location: "remote" }],
  ] as const)("keeps the remaining real trailing place split in %j", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-tech-word-place-alias (D-931): tech-skill and role words are never a leading or trailing place", () => {
  it.each([
    "rust developer", "rust engineer", "rust software engineer", "spring boot developer", "spring developer",
    "unity developer", "julia developer", "perl developer", "crystal developer", "sap consultant",
    "sap analyst", "sap architect", "ada developer", "zig developer", "nim developer", "pascal developer",
    "erlang developer", "basic developer", "git engineer", "sql developer", "sql dba", "dbt engineer",
    "rest api developer", "bun developer", "cordova developer", "jira developer", "salt engineer",
    "suse engineer", "css developer", "sdk engineer", "gui developer", "seo manager", "seo analyst",
    "crm developer", "sre engineer", "dba engineer", "mba intern", "svn developer", "cpa manager",
    "sem manager", "swe engineer", "bsa analyst", "phd intern", "mca developer", "bca developer",
    "cna manager", "bsn manager", "slp manager", "ceo analyst", "cfo analyst", "coo manager",
    "cio manager", "cpo manager", "cdo analyst", "svp analyst", "avp analyst",
  ])("keeps the leading tech word in %j as a title word", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it.each([
    "developer rust", "engineer rust", "developer spring", "engineer unity", "consultant sap",
    "developer sql", "engineer git", "developer seo", "manager seo", "developer crm", "engineer sre",
    "developer dba", "intern mba", "developer rest", "engineer dbt", "developer bun", "developer cordova",
    "developer jira", "engineer salt", "developer suse", "developer css", "engineer sdk", "developer gui",
    "developer svn", "manager cpa", "manager sem", "engineer swe", "analyst bsa", "intern phd",
    "developer mca", "developer bca", "manager cna", "manager bsn", "manager slp", "analyst ceo",
    "analyst cfo", "manager coo", "manager cio", "manager cpo", "analyst cdo", "analyst svp", "analyst avp",
  ])("keeps the trailing tech word in %j as a title word", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });

  it.each([
    ["rust developer in london", { query: "rust developer", location: "london" }],
    ["engineer in el cerrito", { query: "engineer", location: "el cerrito" }],
    ["jobs in spring texas", { query: "jobs", location: "spring texas" }],
    ["qa engineer in london", { query: "qa engineer", location: "london" }],
  ] as const)("keeps the real trailing place split in %j", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["uk engineer", { query: "engineer", location: "uk" }],
    ["us engineer", { query: "engineer", location: "us" }],
    ["uae engineer", { query: "engineer", location: "uae" }],
    ["el cerrito engineer", { query: "engineer", location: "el cerrito" }],
    ["salt lake city engineer", { query: "engineer", location: "salt lake city" }],
  ] as const)("keeps the real leading place split in %j", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-career-stage-level-query (D-892): a career-stage word is never a leading place", () => {
  it.each([
    ["mid level engineer", null],
    ["mid engineer", null],
    ["grad engineer", null],
  ] as const)("keeps %j as typed with no leading place split", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["Bengaluru software engineer", { query: "software engineer", location: "bengaluru" }],
    ["london engineer", { query: "engineer", location: "london" }],
  ] as const)("keeps the real leading place in %j", async (phrase, expected) => {
    expect(await splitLeadingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-state-code-place-query (D-963): a bare USPS state code is its US region", () => {
  it.each([
    ["tx", "region:4736286", "Texas, United States"],
    ["fl", "region:4155751", "Florida, United States"],
    ["nj", "region:5101760", "New Jersey, United States"],
    ["oh", "region:5165418", "Ohio, United States"],
    ["mi", "region:5001836", "Michigan, United States"],
    ["ca", "region:5332921", "California, United States"],
    ["ga", "region:4197000", "Georgia, United States"],
    ["wa", "region:5815135", "Washington, United States"],
    ["ma", "region:6254926", "Massachusetts, United States"],
    ["il", "region:4896861", "Illinois, United States"],
    ["pa", "region:6254927", "Pennsylvania, United States"],
    ["nc", "region:4482348", "North Carolina, United States"],
    ["vt", "region:5242283", "Vermont, United States"],
    ["wv", "region:4826850", "West Virginia, United States"],
    ["wy", "region:5843591", "Wyoming, United States"],
    ["dc", "region:4138106", "District of Columbia, United States"],
  ] as const)("typeahead suggests %j's state region first", async (query, id, label) => {
    const found = await findLocationSuggestions(query, index);
    expect(found.suggestions[0]).toEqual({ id, kind: "region", label });
  });

  it("keeps the existing country and city suggestions after the state region", async () => {
    const ca = await findLocationSuggestions("ca", index);
    expect(ca.suggestions[0]?.id).toBe("region:5332921");
    expect(ca.suggestions.some(place => place.id === "country:6251999")).toBe(true);
    const tx = await findLocationSuggestions("tx", index);
    expect(tx.suggestions[0]?.id).toBe("region:4736286");
    expect(tx.suggestions.length).toBeGreaterThan(1);
    const ga = await findLocationSuggestions("ga", index);
    expect(ga.suggestions[0]?.id).toBe("region:4197000");
    expect(ga.suggestions.some(place => place.id === "country:2400553")).toBe(true);
  });

  it("reads an uppercase or padded bare state code the same way", async () => {
    expect((await findLocationSuggestions("TX", index)).suggestions[0]).toEqual({ id: "region:4736286", kind: "region", label: "Texas, United States" });
    expect((await findLocationSuggestions("  fl  ", index)).suggestions[0]).toEqual({ id: "region:4155751", kind: "region", label: "Florida, United States" });
  });

  it.each([
    ["engineer in tx", "engineer", "tx"],
    ["engineer in fl", "engineer", "fl"],
    ["engineer in nj", "engineer", "nj"],
    ["engineer in oh", "engineer", "oh"],
    ["engineer in mi", "engineer", "mi"],
    ["engineer in vt", "engineer", "vt"],
    ["engineer in wv", "engineer", "wv"],
    ["engineer in wy", "engineer", "wy"],
    ["engineer in ca", "engineer", "ca"],
    ["engineer in ga", "engineer", "ga"],
    ["engineer in wa", "engineer", "wa"],
    ["engineer in ma", "engineer", "ma"],
    ["engineer in il", "engineer", "il"],
    ["engineer in pa", "engineer", "pa"],
    ["engineer in nc", "engineer", "nc"],
    ["software engineer in TX", "software engineer", "tx"],
  ] as const)("splits %j into query %j and the typed location %j", async (phrase, query, location) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual({ query, location });
  });

  it.each([
    "engineer in",
    "engineer or",
    "engineer in zz",
    "engineer in part time",
    "engineer in social media",
    "engineer in new grad",
  ])("keeps %j unchanged", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });

  it("keeps the comma-qualified, space-qualified and short-country fixtures unchanged", async () => {
    expect(await splitTrailingLocation("engineer in austin tx", index)).toEqual({ query: "engineer", location: "austin tx" });
    expect(await splitTrailingLocation("engineer in austin, tx", index)).toEqual({ query: "engineer", location: "austin tx" });
    expect(await splitTrailingLocation("engineer in uk", index)).toEqual({ query: "engineer", location: "uk" });
    expect((await findLocationSuggestions("austin tx", index)).suggestions[0]).toEqual({ id: "city:4671654", kind: "city", label: "Austin, Texas, United States" });
    expect((await findLocationSuggestions("uk", index)).suggestions[0]).toEqual({ id: "country:2635167", kind: "country", label: "United Kingdom" });
  });
});

describe("SEARCH-company-name-place-split (D-979): a whole company name ending in a place alias is a company-name candidate", () => {
  it.each([
    ["goldman sachs", { query: "goldman", location: "sachs" }],
    ["morgan stanley", { query: "morgan", location: "stanley" }],
    ["wells fargo", { query: "wells", location: "fargo" }],
    ["capital one", { query: "capital", location: "one" }],
    ["bank of america", { query: "bank of", location: "america" }],
  ] as const)("keeps %j as a company-name candidate before the split %j", async (phrase, split) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(split);
    expect(await companyNameSplitCandidate(phrase, split, index)).toBe(true);
  });

  it.each([
    ["london uk", { query: "london", location: "uk" }],
    ["new york ny", { query: "new york", location: "ny" }],
    ["london engineer", { query: "engineer", location: "london" }],
    ["engineer in bengaluru", { query: "engineer", location: "bengaluru" }],
    ["remote in india", { query: "remote", location: "india" }],
    ["new grad in india", { query: "new grad", location: "india" }],
    ["part time in india", { query: "part time", location: "india" }],
    ["social media in india", { query: "social media", location: "india" }],
    ["work at sofi", { query: "work at", location: "sofi" }],
    ["engineer jobs in london", { query: "engineer jobs", location: "london" }],
  ] as const)("keeps %j out of the company-name guard", async (phrase, split) => {
    expect(await companyNameSplitCandidate(phrase, split, index)).toBe(false);
  });
});

describe("SEARCH-place-typo-query (D-960): a misspelled place in the query is corrected", () => {
  it.each([
    ["engineer in banglore", "engineer", "bengaluru"],
    ["engineer in hyderbad", "engineer", "hyderabad"],
    ["engineer in mumbia", "engineer", "mumbai"],
    ["engineer in delhy", "engineer", "delhi"],
    ["engineer in berln", "engineer", "berlin"],
    ["engineer in singapre", "engineer", "singapore"],
    ["engineer in tornto", "engineer", "toronto"],
    ["engineer in chicaog", "engineer", "chicago"],
  ] as const)("splitTrailingLocation(%j) reads %j in %j", async (phrase, query, location) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual({ query, location });
  });

  it("splitLeadingLocation reads a misspelled leading place before a role word", async () => {
    expect(await splitLeadingLocation("banglore engineer", index)).toEqual({ query: "engineer", location: "bengaluru" });
    expect(await splitLeadingLocation("banglore software engineer", index)).toEqual({ query: "software engineer", location: "bengaluru" });
  });

  it("findLocationSuggestions offers the corrected place first", async () => {
    expect((await findLocationSuggestions("banglore", index)).suggestions[0]).toEqual({ id: "city:1277333", kind: "city", label: "Bengaluru, Karnataka, India" });
    const tornto = await findLocationSuggestions("tornto", index);
    expect(tornto.suggestions[0]).toEqual({ id: "city:6167865", kind: "city", label: "Toronto, Ontario, Canada" });
    expect(tornto.suggestions.some(place => place.label.startsWith("Thornton"))).toBe(true);
    expect((await findLocationSuggestions("hyderbad", index)).suggestions[0]).toEqual({ id: "city:1269843", kind: "city", label: "Hyderabad, Telangana, India" });
    const singapre = await findLocationSuggestions("singapre", index);
    expect(singapre.suggestions[0]).toEqual({ id: "country:1880251", kind: "country", label: "Singapore" });
    expect(singapre.suggestions).toContainEqual({ id: "remote:SG", kind: "remote", label: "Remote in Singapore" });
  });

  it("keeps exact places, countries, common words and short or unknown words unchanged", async () => {
    expect(await splitTrailingLocation("engineer in bengaluru", index)).toEqual({ query: "engineer", location: "bengaluru" });
    expect(await splitTrailingLocation("engineer in bangalore", index)).toEqual({ query: "engineer", location: "bangalore" });
    expect(await splitTrailingLocation("engineer in san francisco", index)).toEqual({ query: "engineer", location: "san francisco" });
    expect(await splitTrailingLocation("remote in india", index)).toEqual({ query: "remote", location: "india" });
    expect(await splitTrailingLocation("new grad", index)).toBeNull();
    expect(await splitTrailingLocation("social media", index)).toBeNull();
    expect(await splitTrailingLocation("data center", index)).toBeNull();
    expect(await splitTrailingLocation("part time", index)).toBeNull();
    expect(await splitTrailingLocation("full time", index)).toBeNull();
    expect(await splitTrailingLocation("engineer in jobs", index)).toBeNull();
    expect(await splitTrailingLocation("remote roles", index)).toBeNull();
    expect(await splitTrailingLocation("work from home", index)).toBeNull();
    expect(await splitTrailingLocation("entry level", index)).toBeNull();
    expect(await splitTrailingLocation("engineer in zzzzzz", index)).toBeNull();
    expect(await splitTrailingLocation("engineer in qqq", index)).toBeNull();
    expect(await splitTrailingLocation("engineer in zz", index)).toBeNull();
    expect(await splitTrailingLocation("toronto", index)).toBeNull();
    expect(await splitLeadingLocation("london engineer", index)).toEqual({ query: "engineer", location: "london" });
    expect(await splitLeadingLocation("work at stripe", index)).toBeNull();
    expect(await splitLeadingLocation("apple ios", index)).toBeNull();
    expect((await findLocationSuggestions("toronto", index)).suggestions).toEqual([{ id: "city:6167865", kind: "city", label: "Toronto, Ontario, Canada" }]);
    expect((await findLocationSuggestions("zzzzzz", index)).suggestions).toEqual([]);
  });

  it("correctPlaceName returns the folded canonical name and never changes an exact place or a short word", async () => {
    expect(await correctPlaceName("banglore", index)).toBe("bengaluru");
    expect(await correctPlaceName("hyderbad", index)).toBe("hyderabad");
    expect(await correctPlaceName("berln", index)).toBe("berlin");
    expect(await correctPlaceName("tornto", index)).toBe("toronto");
    expect(await correctPlaceName("bengaluru", index)).toBeNull();
    expect(await correctPlaceName("bangalore", index)).toBeNull();
    expect(await correctPlaceName("ber", index)).toBeNull();
    expect(await correctPlaceName("zzzzzz", index)).toBeNull();
  });
});

describe("SEARCH-region-phrase-query (D-958): a multi-word region phrase splits as the whole place", () => {
  it.each([
    ["engineer in north america", { query: "engineer", location: "north america" }],
    ["software engineer in north america", { query: "software engineer", location: "north america" }],
    ["engineer in south america", { query: "engineer", location: "south america" }],
    ["engineer in central america", { query: "engineer", location: "central america" }],
    ["engineer in latin america", { query: "engineer", location: "latin america" }],
    ["engineer in middle east", { query: "engineer", location: "middle east" }],
    ["engineer in south asia", { query: "engineer", location: "south asia" }],
    ["engineer in east asia", { query: "engineer", location: "east asia" }],
    ["engineer in central asia", { query: "engineer", location: "central asia" }],
    ["engineer in north africa", { query: "engineer", location: "north africa" }],
    ["engineer in sub-saharan africa", { query: "engineer", location: "sub saharan africa" }],
    ["engineer in eastern europe", { query: "engineer", location: "eastern europe" }],
    ["engineer in western europe", { query: "engineer", location: "western europe" }],
    ["engineer in northern europe", { query: "engineer", location: "northern europe" }],
    ["engineer in southern europe", { query: "engineer", location: "southern europe" }],
    ["engineer in asia pacific", { query: "engineer", location: "asia pacific" }],
    ["engineer in southeast asia", { query: "engineer", location: "southeast asia" }],
  ] as const)("splits %j into the role and the whole region", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });

  it.each([
    ["engineer in america", { query: "engineer", location: "america" }],
    ["engineer in europe", null],
    ["Engineer in Bengaluru", { query: "Engineer", location: "bengaluru" }],
    ["engineer Raleigh", { query: "engineer", location: "raleigh" }],
    ["social media", null],
    ["part time", null],
    ["new grad", null],
  ] as const)("keeps the control %j unchanged", async (phrase, expected) => {
    expect(await splitTrailingLocation(phrase, index)).toEqual(expected);
  });
});

describe("SEARCH-for-connector-query (D-964): the connector for is never a place", () => {
  it.each([
    "for software engineer",
    "for engineer",
    "for data analyst",
    "FOR software engineer",
  ])("keeps %j as typed with no leading place split", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it.each([
    "engineer for",
    "software engineer for",
    "engineer FOR",
    "remote jobs for software engineer",
    "remote work for data analyst",
  ])("keeps %j as typed with no trailing place split", async phrase => {
    expect(await splitTrailingLocation(phrase, index)).toBeNull();
  });

  it("keeps for alone as typed and still reads the real Fortaleza alias", async () => {
    expect(await splitLeadingLocation("for", index)).toBeNull();
    expect(await splitTrailingLocation("for", index)).toBeNull();
    expect(await isKnownPlaceName("fortaleza", index)).toBe(true);
    expect(await splitLeadingLocation("Fortaleza engineer", index)).toEqual({ query: "engineer", location: "fortaleza" });
    expect(await splitTrailingLocation("engineer Fortaleza", index)).toEqual({ query: "engineer", location: "fortaleza" });
    expect(await splitLeadingLocation("Raleigh engineer", index)).toEqual({ query: "engineer", location: "raleigh" });
    expect(await splitTrailingLocation("engineer Raleigh", index)).toEqual({ query: "engineer", location: "raleigh" });
  });
});

describe("SEARCH-manger-typo: a role-word typo beside role words is not the place Manger", () => {
  it.each(["product manger", "sales manger", "marketing manger", "program manger", "project manger"])(
    "splitTrailingLocation(%j) does not read the role-word typo as a place",
    async phrase => {
      expect(await splitTrailingLocation(phrase, index)).toBeNull();
    },
  );

  it.each(["manger engineer", "manger developer"])("splitLeadingLocation(%j) does not read the role-word typo as a place", async phrase => {
    expect(await splitLeadingLocation(phrase, index)).toBeNull();
  });

  it("keeps the explicit place, a bare place and the place-typo corrections unchanged", async () => {
    expect(await splitTrailingLocation("engineer in manger", index)).toEqual({ query: "engineer", location: "manger" });
    expect(await splitTrailingLocation("engineer in banglore", index)).toEqual({ query: "engineer", location: "bengaluru" });
    expect(await splitTrailingLocation("engineer in hyderbad", index)).toEqual({ query: "engineer", location: "hyderabad" });
    expect(await splitTrailingLocation("engineer in berln", index)).toEqual({ query: "engineer", location: "berlin" });
    expect(await splitTrailingLocation("engineer in singapre", index)).toEqual({ query: "engineer", location: "singapore" });
    expect(await splitTrailingLocation("manger", index)).toBeNull();
    expect(await splitLeadingLocation("manger", index)).toBeNull();
  });
});
