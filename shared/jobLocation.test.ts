// D-441: one location matcher for the server's ranking and the client's labels.
import { describe, expect, it } from "vitest";
import { foldLocation, isPlaceholderLocation, jobMatchesLocation, locationTerms, preferredLocationSchema, splitTrailingLocation } from "./jobLocation";

describe("jobMatchesLocation", () => {
  it("matches whole words after folding case, accents and punctuation", () => {
    expect(jobMatchesLocation(["San Francisco, CA"], "san francisco")).toBe(true);
    expect(jobMatchesLocation(["Delhi, India"], "India")).toBe(true);
    expect(jobMatchesLocation(["São Paulo"], "sao paulo")).toBe(true);
    expect(jobMatchesLocation(["Remote - US"], "Remote")).toBe(true);
  });
  it("never matches part of a word", () => {
    expect(jobMatchesLocation(["Austin, TX"], "US")).toBe(false);
    expect(jobMatchesLocation(["Indianapolis"], "India")).toBe(false);
  });
  it("knows the common other names for a place, both ways", () => {
    expect(jobMatchesLocation(["Bangalore"], "Bengaluru")).toBe(true);
    expect(jobMatchesLocation(["Bengaluru, Karnataka"], "bangalore")).toBe(true);
    expect(jobMatchesLocation(["New York"], "NYC")).toBe(true);
    expect(locationTerms("Gurgaon")).toEqual(["gurgaon", "gurugram"]);
  });
  it("matches nothing for an empty location or a job with no place", () => {
    expect(jobMatchesLocation(["London"], "  ")).toBe(false);
    expect(jobMatchesLocation([], "London")).toBe(false);
    expect(foldLocation("  Zürich!! ")).toBe("zurich");
  });
  it("accepts qualified location labels up to 200 characters after trimming", () => {
    expect(preferredLocationSchema.safeParse(" Pune ").data).toBe("Pune");
    expect(preferredLocationSchema.safeParse("x").success).toBe(true);
    for (const length of [81, 160, 200]) {
      const label = `City, ${"Region ".repeat(30)}`.slice(0, length - 7) + ", India";
      expect(preferredLocationSchema.parse(` ${label} `)).toBe(label);
    }
    expect(preferredLocationSchema.safeParse("").success).toBe(false);
    expect(preferredLocationSchema.safeParse("　 ").success).toBe(false);
    expect(preferredLocationSchema.safeParse("x".repeat(201)).success).toBe(false);
  });
});

describe("isPlaceholderLocation (D-842)", () => {
  it.each(["N/A", "na", "LOCATION", "TBD", "not specified", "unknown", ""])("treats %s as a placeholder", value => {
    expect(isPlaceholderLocation(value)).toBe(true);
  });

  it.each(["Remote", "Bengaluru", "US - National", "US - Premium", "AMER"])("keeps %s as a real location", value => {
    expect(isPlaceholderLocation(value)).toBe(false);
  });
});

describe("foldLocation worldwide text", () => {
  it.each([
    ["東京", "東京"],
    ["　東京、東京都　日本 ", "東京 東京都 日本"],
    ["Москва １２３", "москва 123"],
    ["  São\u00a0Paulo\u2003Brasil!! ", "sao paulo brasil"],
    ["Zürich", "zurich"],
    ["Zu\u0308rich", "zurich"],
    ["ＮＥＷ ＹＯＲＫ", "new york"],
  ])("folds %s to %s without erasing letters or numbers", (value, folded) => {
    expect(foldLocation(value)).toBe(folded);
  });

  it.each(["東京", "ಬೆಂಗಳೂರು", "मुंबई", "القاهرة", "Αθήνα", "서울"])(
    "keeps %s searchable as a nonempty term",
    place => {
      expect(foldLocation(place)).not.toBe("");
      expect(locationTerms(place)).toContain(foldLocation(place));
      expect(jobMatchesLocation([`${place}, Country`], place)).toBe(true);
    },
  );

  it("matches whole Unicode place names, without conflating unrelated names", () => {
    expect(jobMatchesLocation(["東京, 日本"], "東京")).toBe(true);
    expect(jobMatchesLocation(["東京都, 日本"], "東京")).toBe(false);
    expect(jobMatchesLocation(["東京, 日本"], "大阪")).toBe(false);
    expect(jobMatchesLocation(["Москва, Россия"], "МОСКВА")).toBe(true);
    expect(jobMatchesLocation(["Ｎｅｗ　Ｙｏｒｋ, US"], "NYC")).toBe(true);
    expect(foldLocation("　, -- !!!　")).toBe("");
    expect(jobMatchesLocation(["東京, 日本"], "!!!")).toBe(false);
  });
});

describe("splitTrailingLocation (D-441 one-box search)", () => {
  it("splits a trailing known place, with or without 'in', keeping the person's words", () => {
    expect(splitTrailingLocation("software engineer bengaluru")).toEqual({ query: "software engineer", location: "bengaluru" });
    expect(splitTrailingLocation("C++ developer in New York")).toEqual({ query: "C++ developer", location: "new york" });
    expect(splitTrailingLocation("Data scientist, London")).toEqual({ query: "Data scientist", location: "london" });
    expect(splitTrailingLocation("designer bay area")).toEqual({ query: "designer", location: "bay area" });
  });

  it("takes a two-letter place only after 'in'", () => {
    expect(splitTrailingLocation("engineer in us")).toEqual({ query: "engineer", location: "us" });
    expect(splitTrailingLocation("jobs for us")).toBeNull();
    expect(splitTrailingLocation("product manager uk")).toBeNull();
  });

  it("leaves a phrase alone when it does not end with a place or nothing would be left", () => {
    expect(splitTrailingLocation("software engineer")).toBeNull();
    expect(splitTrailingLocation("Bengaluru")).toBeNull();
    expect(splitTrailingLocation("in London")).toBeNull();
    expect(splitTrailingLocation("")).toBeNull();
  });
});

describe("short country names (LOC-typeahead-country-short-names, D-854)", () => {
  it("knows America as the United States and Britain as the United Kingdom", () => {
    expect(locationTerms("America")).toEqual(["america", "united states", "usa", "us"]);
    expect(locationTerms("Britain")).toEqual(["britain", "united kingdom", "uk"]);
    expect(jobMatchesLocation(["Austin, Texas, United States"], "America")).toBe(true);
    expect(jobMatchesLocation(["London, UK"], "Britain")).toBe(true);
    expect(jobMatchesLocation(["London, UK"], "America")).toBe(false);
  });

  it("splits America and Britain as a trailing place in the one-box search", () => {
    expect(splitTrailingLocation("software engineer america")).toEqual({ query: "software engineer", location: "america" });
    expect(splitTrailingLocation("engineer in britain")).toEqual({ query: "engineer", location: "britain" });
  });
});
