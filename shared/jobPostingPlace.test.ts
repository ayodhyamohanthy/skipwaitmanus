// D-871 (SEO-job-posting-required-fields): the pure country/region/city resolver behind the
// JobPosting jobLocation and applicantLocationRequirements fields.
import { describe, expect, it } from "vitest";
import { countryName, postalAddress, postalAddresses } from "./jobPostingPlace";

describe("postalAddress (D-871)", () => {
  it("resolves full country names to ISO codes", () => {
    expect(postalAddress("India")).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
    expect(postalAddress("United States")).toEqual({ "@type": "PostalAddress", addressCountry: "US" });
    expect(postalAddress("United Kingdom")).toEqual({ "@type": "PostalAddress", addressCountry: "GB" });
    expect(postalAddress("Canada")).toEqual({ "@type": "PostalAddress", addressCountry: "CA" });
    expect(postalAddress("Germany")).toEqual({ "@type": "PostalAddress", addressCountry: "DE" });
    expect(postalAddress("The Netherlands")).toEqual({ "@type": "PostalAddress", addressCountry: "NL" });
  });

  it("resolves the D-854 short names and two-letter codes", () => {
    for (const name of ["USA", "America", "U.S.", "U.S.A.", "US"]) {
      expect(postalAddress(name), name).toEqual({ "@type": "PostalAddress", addressCountry: "US" });
    }
    for (const name of ["UK", "Britain", "U.K.", "GB"]) {
      expect(postalAddress(name), name).toEqual({ "@type": "PostalAddress", addressCountry: "GB" });
    }
    expect(postalAddress("IN")).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
    expect(postalAddress("CA")).toEqual({ "@type": "PostalAddress", addressCountry: "CA" });
    expect(postalAddress("DE")).toEqual({ "@type": "PostalAddress", addressCountry: "DE" });
    expect(postalAddress("SG")).toEqual({ "@type": "PostalAddress", addressCountry: "SG" });
  });

  it("splits City, Region, Country and keeps a state or province code as addressRegion", () => {
    expect(postalAddress("Bengaluru, Karnataka, India")).toEqual({
      "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN",
    });
    expect(postalAddress("Austin, TX, USA")).toEqual({
      "@type": "PostalAddress", addressLocality: "Austin", addressRegion: "TX", addressCountry: "US",
    });
    expect(postalAddress("Toronto, Ontario, Canada")).toEqual({
      "@type": "PostalAddress", addressLocality: "Toronto", addressRegion: "ON", addressCountry: "CA",
    });
    expect(postalAddress("London, England, United Kingdom")).toEqual({
      "@type": "PostalAddress", addressLocality: "London", addressCountry: "GB",
    });
    expect(postalAddress("San Francisco, CA")).toEqual({
      "@type": "PostalAddress", addressLocality: "San Francisco", addressRegion: "CA", addressCountry: "US",
    });
    expect(postalAddress("New York City, New York, United States")).toEqual({
      "@type": "PostalAddress", addressLocality: "New York City", addressRegion: "NY", addressCountry: "US",
    });
  });

  it("resolves a bare city and a bare state to their country", () => {
    expect(postalAddress("Bengaluru")).toEqual({ "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" });
    expect(postalAddress("San Francisco")).toEqual({ "@type": "PostalAddress", addressLocality: "San Francisco", addressCountry: "US" });
    expect(postalAddress("California")).toEqual({ "@type": "PostalAddress", addressRegion: "CA", addressCountry: "US" });
    expect(postalAddress("Ontario")).toEqual({ "@type": "PostalAddress", addressRegion: "ON", addressCountry: "CA" });
  });

  it("reads a trailing two-letter code as the state or province beside its city", () => {
    expect(postalAddress("Plymouth, MA")).toEqual({
      "@type": "PostalAddress", addressLocality: "Plymouth", addressRegion: "MA", addressCountry: "US",
    });
    expect(postalAddress("Birmingham, AL")).toEqual({
      "@type": "PostalAddress", addressLocality: "Birmingham", addressRegion: "AL", addressCountry: "US",
    });
    expect(postalAddress("Amsterdam, NH")).toEqual({
      "@type": "PostalAddress", addressLocality: "Amsterdam", addressRegion: "NH", addressCountry: "NL",
    });
    expect(postalAddress("Darwin, NT")).toEqual({
      "@type": "PostalAddress", addressLocality: "Darwin", addressRegion: "NT", addressCountry: "AU",
    });
    expect(postalAddress("Paris, FR")).toEqual({ "@type": "PostalAddress", addressLocality: "Paris", addressCountry: "FR" });
    expect(postalAddress("Macau, MO")).toEqual({ "@type": "PostalAddress", addressCountry: "MO" });
  });

  it("never turns Remote or a placeholder into a locality", () => {
    expect(postalAddress("Remote")).toBeNull();
    expect(postalAddress("remote")).toBeNull();
    expect(postalAddress("N/A")).toBeNull();
    expect(postalAddress("TBD")).toBeNull();
    expect(postalAddress("Remote, US")).toEqual({ "@type": "PostalAddress", addressCountry: "US" });
    expect(postalAddress("Remote, India")).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
  });

  it("returns null rather than guessing for an unknown label or a D-741 region word", () => {
    expect(postalAddress("Atlantis")).toBeNull();
    expect(postalAddress("Somewhere")).toBeNull();
    expect(postalAddress("")).toBeNull();
    for (const word of ["AMER", "APAC", "EMEA", "LATAM", "NAMER", "S.AMER"]) {
      expect(postalAddress(word), word).toBeNull();
    }
  });

  it("is stable and deduplicates addresses in order", () => {
    expect(postalAddress("Bengaluru, Karnataka, India")).toEqual(postalAddress("Bengaluru, Karnataka, India"));
    expect(postalAddresses(["India", "Remote", "Atlantis", "United States", "USA"])).toEqual([
      { "@type": "PostalAddress", addressCountry: "IN" },
      { "@type": "PostalAddress", addressCountry: "US" },
    ]);
  });

  it("names a resolved country for applicantLocationRequirements", () => {
    expect(countryName("US")).toBe("United States");
    expect(countryName("GB")).toBe("United Kingdom");
    expect(countryName("IN")).toBe("India");
    expect(countryName("ZZ")).toBeNull();
  });
});
