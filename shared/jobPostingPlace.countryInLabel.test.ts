import { describe, expect, it } from "vitest";
import { postalAddress } from "./jobPostingPlace";

// SEO-job-posting-country-in-label: a board can state the country inside one comma part instead of as its own part.
// Two shapes carry it - "Country - City" and Workday's "code-Country: address" prefix - and both are read only when the
// token that would be the country is in the tables, so a hyphenated label whose halves are not countries still resolves
// nothing (D-871). One case per shape, plus the negatives.
describe("postalAddress country inside one label part", () => {
  it("reads a country stated before a city, hyphen-separated", () => {
    expect(postalAddress("Slovakia - Bratislava")).toEqual({ "@type": "PostalAddress", addressLocality: "Bratislava", addressCountry: "SK" });
    expect(postalAddress("Mexico - Mexico City")).toEqual({ "@type": "PostalAddress", addressLocality: "Mexico City", addressCountry: "MX" });
  });

  it("reads a country stated after a city, hyphen-separated", () => {
    expect(postalAddress("Dublin - Ireland")).toEqual({ "@type": "PostalAddress", addressLocality: "Dublin", addressCountry: "IE" });
  });

  it("reads Workday's code-Country prefix and keeps the address the board wrote", () => {
    expect(postalAddress("1401-G-India: DLF Commercial Building 3, Phase V, Gurugram"))
      .toEqual({ "@type": "PostalAddress", addressLocality: "DLF Commercial Building 3", addressCountry: "IN" });
  });

  it("reads a country stated beside a remote marker", () => {
    expect(postalAddress("Remote - India")).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
  });

  it("still returns null when a hyphenated label states no country", () => {
    expect(postalAddress("Springfield - Illinois")).toBeNull();
    expect(postalAddress("Narnia - Springfield")).toBeNull();
    expect(postalAddress("Austin - Texas")).toBeNull();
  });

  it("still returns null when nothing anywhere names a country", () => {
    expect(postalAddress("Somewhere")).toBeNull();
    expect(postalAddress("Bengaluru: Koramangala")).toBeNull();
  });

  it("leaves the comma shapes alone", () => {
    expect(postalAddress("Warsaw, Poland")).toEqual({ "@type": "PostalAddress", addressLocality: "Warsaw", addressCountry: "PL" });
    expect(postalAddress("Toronto, CA")).toEqual({ "@type": "PostalAddress", addressLocality: "Toronto", addressCountry: "CA" });
  });
});
