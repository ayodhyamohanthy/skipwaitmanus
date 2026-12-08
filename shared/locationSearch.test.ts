import { describe, expect, it } from "vitest";
import {
  LOCATION_SEARCH_LIMIT,
  LOCATION_SEARCH_QUERY_MAX,
  locationSearchQuerySchema,
  locationSearchResponseSchema,
  locationSuggestionSchema,
  type LocationSearchResponse,
  type LocationSuggestion,
} from "./locationSearch";

const city: LocationSuggestion = { id: "city:1850147", kind: "city", label: "東京, 東京都, 日本" };
const qualifiedLabel = (length: number) => `City, ${"Region ".repeat(30)}`.slice(0, length - 7) + ", India";

describe("location search public contracts", () => {
  it("keeps the lookup query budget separate from qualified display labels", () => {
    expect(LOCATION_SEARCH_QUERY_MAX).toBe(160);
    expect(LOCATION_SEARCH_LIMIT).toBe(10);
    expect(locationSearchQuerySchema.parse({ q: "　東京　" })).toEqual({ q: "東京" });
    expect(locationSearchQuerySchema.parse({ q: ` ${"a".repeat(160)} ` }).q).toHaveLength(160);
    expect(locationSearchQuerySchema.safeParse({ q: "a".repeat(161) }).success).toBe(false);
  });

  it.each([
    {}, { q: "" }, { q: "　 " }, { q: 123 }, { q: ["Tokyo"] }, { q: null },
    { q: "Tokyo", limit: 10 }, { q: "Tokyo", latitude: 35.68 },
  ])("rejects absent, malformed or expanded query input %j", input => {
    expect(locationSearchQuerySchema.safeParse(input).success).toBe(false);
  });

  it.each(["\0", "\n", "\r", "\t", "\u001f", "\u007f", "\u0085", "\u009f"])(
    "rejects control character %j even at query trim boundaries",
    control => {
      for (const q of [`${control}Tokyo`, `To${control}kyo`, `Tokyo${control}`]) {
        expect(locationSearchQuerySchema.safeParse({ q }).success).toBe(false);
      }
    },
  );

  it("accepts only the public id, kind and readable label for every place kind", () => {
    const suggestions: LocationSuggestion[] = [
      city,
      { id: "region:IN:19", kind: "region", label: "Karnataka, India" },
      { id: "country:IN", kind: "country", label: "India" },
      { id: "remote", kind: "remote", label: "Remote" },
      { id: "remote:IN", kind: "remote", label: "Remote in India" },
    ];
    for (const suggestion of suggestions) {
      expect(locationSuggestionSchema.parse(suggestion)).toEqual(suggestion);
    }
    expect(locationSuggestionSchema.parse({ ...city, label: "　東京, 日本　" }).label).toBe("東京, 日本");
  });

  it.each([81, 160, 200])("accepts a qualified %i-character label", length => {
    const label = qualifiedLabel(length);
    expect(label).toHaveLength(length);
    expect(locationSuggestionSchema.parse({ ...city, label }).label).toBe(label);
  });

  it.each([
    { ...city, id: "" }, { ...city, id: "x".repeat(81) }, { ...city, id: 1850147 },
    { ...city, kind: "neighbourhood" }, { ...city, label: "　 " },
    { ...city, label: qualifiedLabel(201) }, { ...city, label: null },
    { ...city, latitude: 35.68 }, { ...city, longitude: 139.69 },
    { ...city, population: 1000 }, { id: city.id, kind: city.kind },
  ])("rejects invalid suggestion fields or private data %j", input => {
    expect(locationSuggestionSchema.safeParse(input).success).toBe(false);
  });

  it("accepts id bounds and a successful empty or full response without inventing results", () => {
    expect(locationSuggestionSchema.parse({ ...city, id: "x" }).id).toBe("x");
    expect(locationSuggestionSchema.parse({ ...city, id: "x".repeat(80) }).id).toHaveLength(80);
    expect(locationSearchResponseSchema.parse({ suggestions: [] })).toEqual({ suggestions: [] });
    const response: LocationSearchResponse = {
      suggestions: Array.from({ length: 10 }, (_, index) => ({ ...city, id: `city:${index}` })),
    };
    expect(locationSearchResponseSchema.parse(response)).toEqual(response);
  });

  it("rejects duplicate ids even when their labels and kinds differ", () => {
    expect(locationSearchResponseSchema.safeParse({
      suggestions: [city, { ...city, kind: "region", label: "Another place" }],
    }).success).toBe(false);
  });

  it("does not merge distinct place ids that share a display label", () => {
    const suggestions = [city, { ...city, id: "city:other" }];
    expect(locationSearchResponseSchema.parse({ suggestions }).suggestions).toEqual(suggestions);
  });

  it.each([
    {}, { suggestions: null }, { suggestions: {} },
    { suggestions: [city], q: "Tokyo" }, { suggestions: [], total: 0 },
    { suggestions: [{ ...city, coordinates: [35.68, 139.69] }] },
    { suggestions: Array.from({ length: 11 }, (_, index) => ({ ...city, id: `city:${index}` })) },
  ])("rejects malformed or expanded response payloads %j", input => {
    expect(locationSearchResponseSchema.safeParse(input).success).toBe(false);
  });
});
