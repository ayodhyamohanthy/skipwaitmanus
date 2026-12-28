// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyOwnedSeo, applySeo, faqJsonLd, jobsJsonLd } from "./seo";

describe("seo utilities", () => {
  it("applies per-route title, description, canonical, and JSON-LD to the document", () => {
    applySeo({ title: "Browse roles worth a referral", description: "Search published roles.", path: "/jobs", jsonLd: { "@type": "ItemList" } });
    expect(document.title).toBe("Browse roles worth a referral · skipwait.me");
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("Search published roles.");
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/jobs");
    expect(document.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe("https://skipwait.me/jobs");
    expect(document.querySelector("script#route-jsonld")?.textContent).toContain('"@type":"ItemList"');
  });

  it("swaps route JSON-LD on subsequent calls and removes it when omitted", () => {
    applySeo({ path: "/jobs", jsonLd: { "@type": "ItemList" } });
    applySeo({ path: "/jobs", jsonLd: { "@type": "BreadcrumbList" } });
    expect(document.querySelector("script#route-jsonld")?.textContent).toContain('"@type":"BreadcrumbList"');
    applySeo({ path: "/jobs" });
    expect(document.querySelector("script#route-jsonld")).toBeNull();
  });

  it("marks up the breadcrumb trail a canonical route has, and clears it on a route with none", () => {
    applySeo({ path: "/terms" });
    expect(document.querySelector("script#route-breadcrumb-jsonld")?.textContent).toContain('"@type":"BreadcrumbList"');
    // The home page has a one-item trail, which is not worth marking up.
    applySeo({ path: "/" });
    expect(document.querySelector("script#route-breadcrumb-jsonld")).toBeNull();
  });

  it("leaves exactly one block per kind when a route supplies its own structured data too", () => {
    applySeo({ path: "/", jsonLd: faqJsonLd([{ question: "Is this a public job board?", answer: "No." }]) });
    applySeo({ path: "/terms", jsonLd: { "@type": "ItemList" } });
    expect(document.querySelectorAll("script[data-skipwait-jsonld]")).toHaveLength(2);
    expect(document.querySelector("script#route-jsonld")?.textContent).toContain('"@type":"ItemList"');
    expect(document.querySelector("script#route-breadcrumb-jsonld")?.textContent).toContain('"@type":"BreadcrumbList"');
  });

  // I18N-lang-hydration (owner, 26 Dec 2026): the second writer of the document language. On /es and /pt-br the
  // landing calls applySeo with a path the registry does not resolve, and the old default wrote "en" over the lang
  // the server sent. A path that resolves to nothing is not evidence of English; the location the browser is on is.
  it("keeps a locale landing's own language when the caller's path does not resolve to a route", () => {
    window.history.pushState({}, "", "/es");
    document.documentElement.lang = "es";
    applySeo({ title: "Referidos", path: "/landing-home" });
    expect(document.documentElement.lang).toBe("es");
    window.history.pushState({}, "", "/");
  });

  it("still declares English when neither the path nor the location is a locale route", () => {
    window.history.pushState({}, "", "/jobs");
    document.documentElement.lang = "es";
    applySeo({ title: "Browse roles", path: "/jobs" });
    expect(document.documentElement.lang).toBe("en");
  });

  it("builds a FAQPage from entries that are also rendered as page copy", () => {
    const ld = faqJsonLd([{ question: "Is this a public job board?", answer: "No." }]);
    expect(ld["@type"]).toBe("FAQPage");
    expect(ld.mainEntity).toHaveLength(1);
    expect(ld.mainEntity[0]).toEqual({ "@type": "Question", name: "Is this a public job board?", acceptedAnswer: { "@type": "Answer", text: "No." } });
  });

  it("builds an ItemList of JobPosting entries with deep-link URLs", () => {
    const ld = jobsJsonLd([{ id: 3, title: "Designer", company: "Acme", location: "Bengaluru" }]);
    expect(ld["@type"]).toBe("ItemList");
    expect(ld.itemListElement).toHaveLength(1);
    expect(ld.itemListElement[0].item["@type"]).toBe("JobPosting");
    expect(ld.itemListElement[0].item.hiringOrganization.name).toBe("Acme");
    expect(ld.itemListElement[0].item.url).toBe("https://skipwait.me/jobs?job=3");
  });

  // AUDIT-structured-data (owner, 23 Dec 2026): Google's job rich result needs the posting's own
  // employment type, pay and validity. They come from the posting, never from a guess.
  it("emits employmentType, baseSalary and validThrough when the posting states them", () => {
    const ld = jobsJsonLd([{
      id: 9, title: "Product Designer", company: "Stripe", location: "Bengaluru",
      employmentType: "full_time", postedSalary: { min: 2400000, max: 3200000, currency: "INR", period: "year" },
      validThrough: "2027-01-31",
    }]);
    const item = ld.itemListElement[0].item;
    expect(item.employmentType).toBe("FULL_TIME");
    expect(item.baseSalary).toEqual({
      "@type": "MonetaryAmount", currency: "INR",
      value: { "@type": "QuantitativeValue", minValue: 2400000, maxValue: 3200000, unitText: "YEAR" },
    });
    expect(item.validThrough).toBe("2027-01-31");
  });

  it("omits pay and validity the posting does not state rather than inventing them", () => {
    const ld = jobsJsonLd([{ id: 10, title: "Designer", company: "Acme", employmentType: null, postedSalary: null, validThrough: null }]);
    const item = ld.itemListElement[0].item;
    expect(item.employmentType).toBeUndefined();
    expect(item.baseSalary).toBeUndefined();
    expect(item.validThrough).toBeUndefined();
  });

  it("resets company robots on an ordinary route and supports explicit absence of a canonical", () => {
    applySeo({ title: "Company not found", path: "/companies/missing.com", canonicalUrl: null, robots: "noindex,follow" });
    expect(document.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.querySelector('meta[property="og:url"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    applySeo({ title: "Browse roles", path: "/jobs" });
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/jobs");
  });

  it("holds meaningful owned metadata against a loader but never erases the next ordinary page", () => {
    const release = applyOwnedSeo({ title: "Get referred at Cedar Labs", description: "Browse verified jobs.", path: "/explore/cedar-labs", robots: "index,follow", jsonLd: { "@type": "WebPage" } });
    applySeo({ title: "Loading", path: "/explore/cedar-labs" });
    expect(document.title).toBe("Get referred at Cedar Labs · skipwait.me");
    applySeo({ title: "About", path: "/about", jsonLd: { "@type": "Organization" } });
    release();
    expect(document.title).toBe("About · skipwait.me");
    expect(document.getElementById("route-jsonld")?.textContent).toContain("Organization");
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.querySelector('meta[name="description"]')).toBeNull();
  });

  it("cleans owned JSON-LD and canonical without deleting unrelated structured data", () => {
    const unrelated = document.createElement("script");
    unrelated.type = "application/ld+json";
    unrelated.textContent = '{"@type":"Organization"}';
    document.head.append(unrelated);
    const release = applyOwnedSeo({ title: "Company", path: "/companies/cedar-labs.com", robots: "noindex,follow", jsonLd: { "@type": "WebPage" } });
    release();
    expect(document.getElementById("route-jsonld")).toBeNull();
    expect(document.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(unrelated.isConnected).toBe(true);
    unrelated.remove();
  });
});