import { beforeAll, describe, expect, it } from "vitest";
import { loadGazetteer, type GazetteerIndex } from "./gazetteer";
import { findLocationSuggestions, splitTrailingLocation } from "./locationSearch";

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
});
