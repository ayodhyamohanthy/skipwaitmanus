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
});
