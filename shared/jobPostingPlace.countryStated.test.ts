import { describe, expect, it } from "vitest";
import { postalAddress } from "./jobPostingPlace";

// SEO-job-posting-country-stated: a label that states a country in its last part resolves that country, even when the
// code is also a region code. One case per shape, plus the negative where the region reading is the honest one.
describe("postalAddress country-stated strings", () => {
  it("reads a trailing two-letter code that is a country and a region as the country", () => {
    expect(postalAddress("Bengaluru, IN")).toEqual({ "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" });
    expect(postalAddress("Toronto, CA")).toEqual({ "@type": "PostalAddress", addressLocality: "Toronto", addressCountry: "CA" });
  });

  it("keeps the region reading when a city in the same label pins the code to another country", () => {
    const address = postalAddress("Austin, IN");
    expect(address?.addressCountry).toBe("US");
    expect(address?.addressRegion).toBe("IN");
  });

  it("still returns null when no country is stated", () => {
    expect(postalAddress("Austin, TX")).toEqual({ "@type": "PostalAddress", addressLocality: "Austin", addressRegion: "TX", addressCountry: "US" });
    expect(postalAddress("Somewhere")).toBeNull();
  });

  it("is unchanged for a full country name and for a city-only label", () => {
    expect(postalAddress("Bengaluru, India")).toEqual({ "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" });
    expect(postalAddress("India")).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
  });
});
