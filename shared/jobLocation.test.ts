// D-441: one location matcher for the server's ranking and the client's labels.
import { describe, expect, it } from "vitest";
import { foldLocation, jobMatchesLocation, locationTerms, preferredLocationSchema, splitTrailingLocation } from "./jobLocation";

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
  it("accepts 1 to 80 characters after trimming", () => {
    expect(preferredLocationSchema.safeParse(" Pune ").data).toBe("Pune");
    expect(preferredLocationSchema.safeParse("").success).toBe(false);
    expect(preferredLocationSchema.safeParse("x".repeat(81)).success).toBe(false);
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
