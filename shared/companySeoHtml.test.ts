// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  COMPANY_SEO_ENABLED, companySeoMetadata, companySeoRedirectPath,
  type CompanySeoDocument,
} from "./companySeo";
import { demandLine, toPublicDemand } from "./companyDemand";
import { LANDING_REFERRAL_COST, REFERRER_MONEY_SENTENCE } from "./moneyCopy";
import { companyPresenceLabel, noReferrerYetExplainer, referrerPresenceLabel } from "./referrerPresenceCopy";
import { REFER_DOOR_ROUTE } from "./referDoorContent";
import { renderCompanySeoHeadHtml, renderCompanySeoHtml } from "./companySeoHtml";

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const CHECKED = "2026-12-06T11:50:00.000Z";
const EXPIRES = "2026-12-06T17:50:00.000Z";
type IdentifiedDocument = Exclude<CompanySeoDocument, { state: "not_found" }>;

function ready(overrides: Partial<IdentifiedDocument> = {}): IdentifiedDocument {
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug: "cedarworks", domain: "cedarworks.com" },
    canonicalPath: "/explore/cedarworks", name: "Cedarworks", officialWebsite: "https://cedarworks.com/",
    jobs: [{ id: "role-1", sourceKey: "board-1", title: "Software engineer", locations: ["London", "Remote"],
      level: 4, jobFunction: null, publishedAt: "2026-12-05T09:00:00.000Z", applyUrl: "https://boards.greenhouse.io/cedarworks/jobs/1" }],
    sources: [{ key: "board-1", provider: "greenhouse", boardUrl: "https://boards.greenhouse.io/cedarworks", checkedAt: CHECKED }],
    checkedAt: CHECKED, total: 1, truncated: false, generatedAt: new Date(NOW).toISOString(), validUntil: EXPIRES,
    digest: "a".repeat(64), indexable: true, presence: "present", ...overrides,
  };
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("renderCompanySeoHtml", () => {
  it("renders real job, location, source and checked-date facts without JavaScript", () => {
    const input = ready();
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    expect(dom.querySelector("h1")?.textContent).toBe("How to get a referral at Cedarworks");
    expect(rendered.metadata).toEqual(companySeoMetadata(input, NOW));
    expect(rendered.metadata.canonicalUrl).toBe("https://skipwait.me/explore/cedarworks");
    expect(rendered.metadata.robots).toBe("index,follow");
    expect(dom.querySelector('[aria-label="Careers-site jobs"] a')?.getAttribute("href")).toBe(input.jobs[0]?.applyUrl);
    expect(dom.body.textContent).toContain("London · Remote");
    expect(dom.querySelector('a[href="#company-seo-source-1"]')?.textContent).toBe("Source 1");
    expect(dom.querySelector("#company-seo-source-1 a")?.getAttribute("href")).toBe(input.sources[0]?.boardUrl);
    expect(dom.querySelector(`time[datetime="${CHECKED}"]`)?.textContent).toContain("2026-12-06 11:50 UTC");
    expect(dom.querySelector('time[datetime="2026-12-05T09:00:00.000Z"]')?.textContent).toBe("2026-12-05");
    expect(dom.body.textContent).toContain("checked sources");
    expect(JSON.parse(rendered.bootstrapJson)).toEqual(input);
    expect(COMPANY_SEO_ENABLED).toBe(true);
  });

  it("has one primary next step, the existing drawer link and one subordinate work-email invitation", () => {
    const input = ready();
    const dom = parse(renderCompanySeoHtml(input, NOW).rootHtml);
    expect(dom.querySelectorAll('[aria-labelledby="company-seo-next-step"]')).toHaveLength(1);
    expect(dom.querySelector("#company-seo-next-step")?.textContent).toBe("Your next step");
    expect(dom.querySelectorAll("[data-company-seo-primary]")).toHaveLength(1);
    expect(dom.querySelectorAll("a.bg-g-ink")).toHaveLength(1);
    expect(dom.querySelector("[data-company-seo-primary]")?.getAttribute("href"))
      .toBe(companySeoRedirectPath(input.identity, { open: "1" }));
    const invite = dom.querySelector("[data-company-seo-invitation]");
    expect(dom.querySelectorAll("[data-company-seo-invitation]")).toHaveLength(1);
    expect(invite?.closest("aside")).not.toBeNull();
    expect(invite?.classList.contains("bg-g-ink")).toBe(false);
    expect(invite?.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    expect(invite?.getAttribute("href")).toBe("/refer");
    expect(dom.body.textContent).toContain(LANDING_REFERRAL_COST.stepBody);
    expect(dom.body.textContent).toContain(LANDING_REFERRAL_COST.waitBody);
    expect(dom.body.textContent).toContain(REFERRER_MONEY_SENTENCE);
    expect(dom.body.textContent).toContain("Your name and resume stay private until an employee accepts.");
    expect(dom.body.textContent).toContain("No referral is guaranteed.");
    expect(dom.body.textContent).toContain("not affiliated with Cedarworks");
  });

  it("uses working search for worldwide identity while leaving actual request handoff to the web child", () => {
    const input = ready({ identity: { kind: "worldwide", domain: "cedarworks.com" }, canonicalPath: "/companies/cedarworks.com" });
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    expect(rendered.metadata.canonicalUrl).toBe("https://skipwait.me/companies/cedarworks.com");
    expect(dom.querySelector("[data-company-seo-primary]")?.getAttribute("href")).toBe("/explore?q=cedarworks.com");
    expect(dom.querySelector("[data-company-seo-primary]")?.textContent).toBe("Search for Cedarworks");
    const nextStep = dom.querySelector('[aria-labelledby="company-seo-next-step"]');
    expect(nextStep?.textContent).not.toContain(LANDING_REFERRAL_COST.stepBody);
    expect(nextStep?.textContent).not.toContain(LANDING_REFERRAL_COST.waitBody);
    expect(dom.querySelector('a[href="/ask"]')).toBeNull();
    expect(dom.querySelector('a[href="/companies/cedarworks.com?open=1"]')).toBeNull();
    expect(dom.querySelector("[data-company-seo-invitation]")?.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
  });

  it("escapes hostile plain text and URL attributes and safely serializes both JSON script payloads", () => {
    const hostile = 'Cedar </script><img src=x onerror="alert(1)"> & \'quoted\' \u2028 \u2029 end';
    const input = ready({ name: hostile, jobs: [{ ...ready().jobs[0], id: "role-1", sourceKey: "board-1",
      title: hostile, locations: [hostile], level: 4, jobFunction: null, publishedAt: null,
      applyUrl: 'https://boards.greenhouse.io/cedarworks/jobs/1?q="quoted"&next=</script><svg/onload=alert(1)>' }] });
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(`<div id="root">${rendered.rootHtml}</div><script type="application/json" id="bootstrap">${rendered.bootstrapJson}</script><script type="application/ld+json" id="structured">${rendered.jsonLdJson}</script>`);
    expect(dom.querySelectorAll("script")).toHaveLength(2);
    expect(dom.querySelector("img, svg, iframe, style, [onerror], [onload]")).toBeNull();
    expect(dom.querySelector("h1")?.textContent).toBe(`How to get a referral at ${hostile}`);
    expect(dom.querySelector("h3")?.textContent).toBe(hostile);
    expect(dom.querySelector('[aria-label="Careers-site jobs"] a')?.getAttribute("href")).toBe(input.jobs[0]?.applyUrl);
    expect(JSON.parse(dom.querySelector("#bootstrap")?.textContent ?? "")).toEqual(input);
    for (const serialized of [rendered.bootstrapJson, rendered.jsonLdJson ?? ""]) {
      for (const character of ["<", ">", "&", "\u2028", "\u2029"]) expect(serialized).not.toContain(character);
      expect(serialized).toContain("\\u003c/script\\u003e");
    }
    expect(JSON.parse(dom.querySelector("#structured")?.textContent ?? "")["@graph"][0].name).toBe(rendered.metadata.title);
  });

  it("keeps healthy empty distinct from failure and offers the existing request and official website", () => {
    const input = ready({ state: "empty", jobs: [], sources: [], total: 0, truncated: false, indexable: false, presence: "none" });
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    expect(rendered.metadata).toEqual(companySeoMetadata(input, NOW));
    expect(rendered.metadata.robots).toBe("noindex,follow");
    expect(dom.body.textContent).toContain("We can’t read Cedarworks’ job list yet. Its jobs may be on its own careers site.");
    expect(dom.body.textContent).not.toContain("successful careers check");
    expect(dom.querySelector('[role="alert"]')).toBeNull();
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore/cedarworks?open=1");
    expect(dom.querySelector('a[href="https://cedarworks.com/"]')?.textContent).toContain("official website");
    expect(dom.querySelector(`time[datetime="${CHECKED}"]`)).not.toBeNull();
    expect(dom.body.textContent).toContain(referrerPresenceLabel("none", input.name));
    expect(dom.body.textContent).toContain(noReferrerYetExplainer(input.name));
    expect(dom.body.textContent).not.toContain("No referrers yet");
  });

  it("shows unavailable without inventing a zero, successful check or stale jobs", () => {
    const input = ready({ state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, indexable: false, presence: "unknown" });
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    expect(rendered.metadata).toEqual(companySeoMetadata(input, NOW));
    expect(rendered.metadata.robots).toBe("noindex,follow");
    expect(dom.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t reach Cedarworks’s careers board just now, so we can’t say yet which jobs it lists.");
    expect(dom.body.textContent).not.toContain("Check your connection");
    expect(dom.querySelector('a[href="/explore/cedarworks"]')?.textContent).toBe("Try again");
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore/cedarworks?open=1");
    expect(dom.querySelector('a[href="https://cedarworks.com/"]')?.textContent).toContain("official website");
    expect(dom.querySelector("time, [aria-label='Careers-site jobs'], [data-company-seo-presence]")).toBeNull();
    expect(dom.body.textContent).not.toMatch(/No jobs|0 jobs|No referrers|Referrers here/);
  });

  it("keeps the checked-sources wording when an empty check read a careers source", () => {
    const input = ready({ state: "empty", jobs: [], total: 0, truncated: false, indexable: false, presence: "none" });
    const dom = parse(renderCompanySeoHtml(input, NOW).rootHtml);
    expect(dom.body.textContent).toContain("No jobs were returned by these checked careers sources.");
    expect(dom.body.textContent).not.toContain("successful careers check");
  });

  it("renders not-found with no company facts or canonical and a working search alternative", () => {
    const input: CompanySeoDocument = { version: 1, state: "not_found", generatedAt: new Date(NOW).toISOString(), validUntil: EXPIRES, digest: "b".repeat(64), indexable: false };
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    expect(rendered.metadata).toEqual(companySeoMetadata(input, NOW));
    expect(rendered.metadata.canonicalUrl).toBeNull();
    expect(rendered.metadata.robots).toBe("noindex,follow");
    expect(dom.querySelector("h1")?.textContent).toBe("Company not found");
    expect(dom.querySelector('[data-company-seo-primary]')?.getAttribute("href")).toBe("/explore");
    expect(dom.querySelectorAll("[data-company-seo-primary]")).toHaveLength(1);
    expect(dom.querySelectorAll("[data-company-seo-invitation]")).toHaveLength(1);
    expect(dom.querySelector("time, [data-company-seo-presence], [data-company-seo-demand]")).toBeNull();
    expect(rendered.jsonLdJson).toBeNull();
    expect(JSON.parse(rendered.bootstrapJson)).toEqual(input);
    expect(dom.body.textContent).not.toContain("Cedarworks");
  });

  it("explains partial results without implying complete company coverage", () => {
    const dom = parse(renderCompanySeoHtml(ready({ total: 74, truncated: true }), NOW).rootHtml);
    expect(dom.body.textContent).toContain("Showing 1 of 74 jobs from these checked sources.");
    expect(dom.body.textContent).toContain("This list is partial.");
    expect(dom.body.textContent).toContain("not every company opening");
  });

  it("D-872: links a truncated directory page see-all line to the complete /jobs company list", () => {
    const dom = parse(renderCompanySeoHtml(ready({ total: 74, truncated: true }), NOW).rootHtml);
    const link = dom.querySelector("[data-company-seo-see-all]");
    expect(link?.textContent).toBe("See all 74 jobs at Cedarworks");
    expect(link?.getAttribute("href")).toBe("/jobs?company=cedarworks");
    expect(dom.querySelectorAll('a[href="/jobs?company=cedarworks"]')).toHaveLength(1);
    expect(dom.body.textContent).toContain("Showing 1 of 74 jobs from these checked sources.");
    expect(dom.body.textContent).toContain("This list is partial.");
    expect(dom.querySelector('a[href="#company-seo-source-1"]')?.textContent).toBe("Source 1");
  });

  it("D-872: omits the see-all link for an untruncated directory page and for a worldwide identity", () => {
    const untruncated = parse(renderCompanySeoHtml(ready(), NOW).rootHtml);
    expect(untruncated.querySelector("[data-company-seo-see-all]")).toBeNull();
    expect(untruncated.querySelector('a[href^="/jobs?company="]')).toBeNull();
    const worldwide = parse(renderCompanySeoHtml(ready({
      identity: { kind: "worldwide", domain: "cedarworks.com" }, canonicalPath: "/companies/cedarworks.com",
      total: 74, truncated: true,
    }), NOW).rootHtml);
    expect(worldwide.querySelector("[data-company-seo-see-all]")).toBeNull();
    expect(worldwide.querySelector('a[href^="/jobs?company="]')).toBeNull();
    expect(worldwide.body.textContent).toContain("Showing 1 of 74 jobs from these checked sources.");
    expect(worldwide.body.textContent).toContain("This list is partial.");
  });

  it.each(["present", "none", "unknown"] as const)("renders only the known %s presence assertion", presence => {
    const input = ready({ presence });
    const dom = parse(renderCompanySeoHtml(input, NOW).rootHtml);
    expect(dom.querySelectorAll("[data-company-seo-presence]")).toHaveLength(presence === "unknown" ? 0 : 1);
    if (presence !== "unknown") expect(dom.body.textContent).toContain(companyPresenceLabel(presence, input.name));
    if (presence === "present") {
      // COMPANY-presence-label-consistent (D-10000000, D-818): the server HTML uses the company page's own line.
      expect(dom.body.textContent).toContain("Verified referrers have joined");
      expect(dom.body.textContent).not.toContain("Referrers here");
    }
    if (presence === "none") expect(dom.body.textContent).toContain(noReferrerYetExplainer(input.name));
    expect(dom.body.textContent).not.toMatch(/at capacity|available referrers|guaranteed referral|response rate/i);
  });

  it.each([0, 1, 2, 3, 12])("keeps demand %i behind the owning none/few/count projection", people => {
    const demand = toPublicDemand(people);
    const input = ready({ demand });
    const rendered = renderCompanySeoHtml(input, NOW);
    const dom = parse(rendered.rootHtml);
    const approved = demandLine(demand, input.name);
    expect(dom.querySelector("[data-company-seo-demand]")?.textContent ?? null).toBe(approved);
    expect(JSON.parse(rendered.bootstrapJson).demand).toEqual(demand);
    expect(JSON.stringify(rendered.metadata)).not.toContain("people are asking");
    if (people < 3) expect(JSON.parse(rendered.bootstrapJson).demand).not.toHaveProperty("people");
  });

  it("leaves omitted demand unknown and emits only truthful page, employer and breadcrumb structured data", () => {
    const rendered = renderCompanySeoHtml(ready({ presence: "unknown" }), NOW);
    expect(parse(rendered.rootHtml).querySelector("[data-company-seo-demand]")).toBeNull();
    expect(JSON.parse(rendered.bootstrapJson)).not.toHaveProperty("demand");
    const structured = JSON.parse(rendered.jsonLdJson ?? "");
    expect(structured["@graph"].map((entry: { "@type": string }) => entry["@type"]))
      .toEqual(["CollectionPage", "Organization", "BreadcrumbList"]);
    expect(structured["@graph"][0].url).toBe(rendered.metadata.canonicalUrl);
    expect(structured["@graph"][0].description).toBe(rendered.metadata.description);
    // SEO-job-posting-required-fields (owner, 24 Dec 2026): the page names the employer it is about.
    expect(structured["@graph"][0].about).toEqual({ "@id": `${rendered.metadata.canonicalUrl}#company` });
    expect(structured["@graph"][1]).toEqual({
      "@type": "Organization",
      "@id": `${rendered.metadata.canonicalUrl}#company`,
      name: JSON.parse(rendered.bootstrapJson).name,
    });
    expect(structured["@graph"][2].itemListElement[2].item).toBe(rendered.metadata.canonicalUrl);
    // No employer website, logo or sameAs: neither is ours to claim, and no rating or review markup.
    expect(rendered.jsonLdJson).not.toMatch(/JobPosting|Review|Rating|logo|sameAs/);
  });

  it("reparses clock, canonical, source, total and private-field invariants at the render boundary", () => {
    const base = ready();
    expect(() => renderCompanySeoHtml(base, Date.parse(EXPIRES))).toThrow();
    expect(() => renderCompanySeoHtml(base, Number.NaN)).toThrow();
    const invalidDocuments = [
      { ...base, canonicalPath: "/explore/another-company" },
      { ...base, total: 0 },
      { ...base, generatedAt: "2026-12-06T12:01:00.000Z" },
      { ...base, privateName: "PRIVATE_SENTINEL" },
      { ...base, identity: { ...base.identity, userId: 29 } },
      { ...base, jobs: base.jobs.map(job => ({ ...job, requestId: 31 })) },
      { ...base, sources: base.sources.map(source => ({ ...source, rawHtml: "PRIVATE_SENTINEL" })) },
      { ...base, jobs: base.jobs.map(job => ({ ...job, applyUrl: "javascript:alert(1)" })) },
      { ...base, demand: { state: "few" as const, people: 1 } },
      ...[0, 1, 2].map(people => ({ ...base, demand: { state: "count" as const, people } })),
      { ...base, identity: { kind: "worldwide" as const, domain: "cedarworks.com" }, canonicalPath: "/companies/cedarworks.com", demand: toPublicDemand(3) },
    ];
    for (const invalid of invalidDocuments) expect(() => renderCompanySeoHtml(invalid, NOW)).toThrow();
  });

  it("renders one escaped head metadata set plus the non-executable bootstrap and JSON-LD", () => {
    const hostile = 'Cedar </script><img src=x onerror="alert(1)"> & \'q\'';
    const rendered = renderCompanySeoHtml(ready({ name: hostile }), NOW);
    const head = renderCompanySeoHeadHtml(rendered);
    const dom = parse(`<html><head>${head}</head><body></body></html>`);
    expect(dom.querySelectorAll("title")).toHaveLength(1);
    expect(dom.querySelector("title")?.textContent).toBe(rendered.metadata.title);
    expect(dom.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
    expect(dom.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[property="og:title"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[property="og:description"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[property="og:url"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[name="twitter:title"]')).toHaveLength(1);
    expect(dom.querySelectorAll('meta[name="twitter:description"]')).toHaveLength(1);
    expect(dom.querySelectorAll("img")).toHaveLength(0);
    expect(JSON.parse(dom.querySelector("script#skipwait-company-seo-data")?.textContent ?? "")).toEqual(JSON.parse(rendered.bootstrapJson));
    expect(dom.querySelector("script#skipwait-company-seo-data")?.getAttribute("type")).toBe("application/json");
    expect(dom.querySelectorAll("script[data-skipwait-jsonld]")).toHaveLength(1);
    expect(head).not.toContain("</script><img");
  });
});
