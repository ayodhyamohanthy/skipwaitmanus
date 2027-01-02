import { describe, expect, it } from "vitest";
import {
  COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_BYTES, companySeoJobSchema,
  companySeoSourceSchema, createCompanySeoPublicationSchema, type CompanySeoPublication,
} from "./companySeo";
import {
  SITEMAP_STATIC_ROUTES, buildSitemapXml, companySeoSitemapEntries, companySeoSitemapEntriesFromValidated,
  companySitemapEntries, jobSitemapEntries,
} from "./sitemap";

const NOW = Date.parse("2026-12-06T08:00:00.000Z");
const GENERATED = "2026-12-06T06:00:00.000Z";
const EXPIRES = "2026-12-06T12:00:00.000Z";
const LASTMOD = "2026-12-05T09:30:00.000Z";

function publication(domain = "acme.com", slug: string | null = "acme") {
  return {
    version: 1,
    lastmod: LASTMOD,
    document: {
      version: 1, generatedAt: GENERATED, validUntil: EXPIRES, digest: "a".repeat(64),
      indexable: true, state: "ready",
      identity: slug === null ? { kind: "worldwide", domain } : { kind: "directory", domain, slug },
      canonicalPath: slug === null ? `/companies/${domain}` : `/explore/${slug}`,
      name: "Acme", officialWebsite: `https://${domain}`,
      jobs: [{
        id: "role-1", sourceKey: "careers", title: "Software Engineer", locations: ["Remote"],
        level: companySeoJobSchema.shape.level.parse(2), jobFunction: null,
        publishedAt: LASTMOD, applyUrl: `https://${domain}/careers/role-1`,
      }],
      sources: [{
        key: "careers", provider: companySeoSourceSchema.shape.provider.parse("greenhouse"),
        boardUrl: `https://${domain}/careers`, checkedAt: GENERATED,
      }],
      checkedAt: GENERATED, total: 1, truncated: false, presence: "unknown",
    },
  } satisfies CompanySeoPublication;
}

const entries = (...publications: CompanySeoPublication[]) => companySeoSitemapEntries(publications, NOW);

describe("companySeoSitemapEntries", () => {
  it("builds the same entries from already validated publications without re-parsing", () => {
    const inputs = [
      publication(), publication("zeta.com", null),
      { ...publication("acme.com", "acme"), lastmod: "2026-12-05T08:00:00.000Z" },
      publication("other.com", "other"),
    ];
    expect(companySeoSitemapEntriesFromValidated(inputs, NOW)).toEqual(companySeoSitemapEntries(inputs, NOW));
  });
  it("serializes validated fixed-origin canonicals in deterministic order with content lastmod", () => {
    const directory = publication();
    const worldwide = publication("zeta.com", null);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse(directory).success).toBe(true);
    const input = Object.freeze([directory, worldwide]);
    const before = JSON.stringify(input);
    const result = companySeoSitemapEntries(input, NOW);
    expect(result).toEqual([
      { loc: "https://skipwait.me/companies/zeta.com", changefreq: "weekly", priority: "0.7", lastmod: LASTMOD },
      { loc: "https://skipwait.me/explore/acme", changefreq: "weekly", priority: "0.7", lastmod: LASTMOD },
    ]);
    expect(entries(worldwide, directory)).toEqual(result);
    expect(JSON.stringify(input)).toBe(before);
    const xml = buildSitemapXml(result, "validated publications");
    expect(xml).toContain("<loc>https://skipwait.me/explore/acme</loc>");
    expect(xml.match(/<lastmod>2026-12-05T09:30:00.000Z<\/lastmod>/g)).toHaveLength(2);
    expect(xml).not.toContain(GENERATED);
  });

  it("omits absent lastmod and never substitutes the consumer clock", () => {
    const input = { ...publication(), lastmod: null };
    const result = entries(input);
    expect(result).toEqual([{ loc: "https://skipwait.me/explore/acme", changefreq: "weekly", priority: "0.7" }]);
    expect(companySeoSitemapEntries([input], NOW + 60 * 60 * 1000)).toEqual(result);
    expect(buildSitemapXml(result, "no content timestamp")).not.toContain("<lastmod>");
  });

  it("accepts the generation boundary and refuses the exact expiry boundary", () => {
    const input = [publication()];
    expect(companySeoSitemapEntries(input, Date.parse(GENERATED))).toHaveLength(1);
    expect(companySeoSitemapEntries(input, Date.parse(EXPIRES) - 1)).toHaveLength(1);
    expect(companySeoSitemapEntries(input, Date.parse(EXPIRES))).toEqual([]);
    expect(companySeoSitemapEntries(input, Date.parse(GENERATED) - 1)).toEqual([]);
  });

  it.each([NaN, Infinity, -Infinity])("refuses a non-finite clock (%s)", nowMs => {
    expect(companySeoSitemapEntries([publication()], nowMs)).toEqual([]);
  });

  it("excludes every non-ready state, even when indexable is asserted", () => {
    const input = publication();
    const empty = { ...input, document: { ...input.document, state: "empty" as const, indexable: false, jobs: [], total: 0 } };
    const unavailable = { ...input, document: {
      ...input.document, state: "unavailable" as const, indexable: false, jobs: [], sources: [], checkedAt: null, total: null,
    } };
    const notFound: CompanySeoPublication = { ...input, document: {
      version: 1, generatedAt: GENERATED, validUntil: EXPIRES, digest: "a".repeat(64), state: "not_found", indexable: false,
    } };
    expect(entries(empty, unavailable, notFound)).toEqual([]);
    expect(entries({ ...empty, document: { ...empty.document, indexable: true } })).toEqual([]);
    expect(entries({ ...unavailable, document: { ...unavailable.document, indexable: true } })).toEqual([]);
    expect(entries({ ...input, document: { ...input.document, jobs: [] } })).toEqual([]);
    expect(entries({ ...input, document: { ...input.document, indexable: false } })).toEqual([]);
  });

  it("revalidates source freshness, document lifetime and content timestamps", () => {
    const input = publication();
    expect(entries({ ...input, document: { ...input.document, checkedAt: "2026-12-06T01:59:59.999Z" } })).toEqual([]);
    expect(entries({ ...input, document: { ...input.document, validUntil: "2026-12-06T12:00:00.001Z" } })).toEqual([]);
    expect(entries({ ...input, document: { ...input.document, sources: [{ ...input.document.sources[0], checkedAt: "2026-12-06T09:00:00.000Z" }] } })).toEqual([]);
    expect(entries({ ...input, lastmod: "2026-12-06T07:00:00.000Z" })).toEqual([]);
    expect(entries({ ...input, lastmod: "not-a-date" })).toEqual([]);
  });

  it("excludes oversized UTF-8 publications even when individual fields fit", () => {
    const input = publication();
    const oversized = { ...input, document: { ...input.document, total: 50, jobs: Array.from({ length: 50 }, (_, index) => ({
      ...input.document.jobs[0], id: `role-${index}`, locations: Array.from({ length: 20 }, () => "界".repeat(200)),
    })) } };
    expect(JSON.stringify(oversized).length).toBeLessThan(COMPANY_SEO_MAX_BYTES);
    expect(new TextEncoder().encode(JSON.stringify(oversized)).length).toBeGreaterThan(COMPANY_SEO_MAX_BYTES);
    expect(entries(oversized)).toEqual([]);
  });

  it("excludes private extra fields at publication, document, identity, source and job boundaries", () => {
    const input = publication();
    const privatePublications = [
      { ...input, requesterEmail: "private@acme.com" },
      { ...input, document: { ...input.document, requesterEmail: "private@acme.com" } },
      { ...input, document: { ...input.document, identity: { ...input.document.identity, employeeEmail: "private@acme.com" } } },
      { ...input, document: { ...input.document, sources: [{ ...input.document.sources[0], authHeader: "private" }] } },
      { ...input, document: { ...input.document, jobs: [{ ...input.document.jobs[0], candidateName: "Private candidate" }] } },
    ];
    expect(entries(...privatePublications)).toEqual([]);
    expect(buildSitemapXml(entries(...privatePublications), "excluded")).not.toContain("private@");
  });

  it.each([
    "https://evil.com/explore/acme", "//evil.com/explore/acme", "/explore/acme?origin=https://evil.com",
    "/explore/acme#private", "/explore/../acme", "/companies/acme.com",
  ])("refuses caller-supplied canonical manipulation: %s", canonicalPath => {
    const input = publication();
    expect(entries({ ...input, document: { ...input.document, canonicalPath } })).toEqual([]);
  });

  it("refuses unsafe identities and missing source evidence", () => {
    expect(entries(publication("acme.com@evil.com"), publication("acme.com", "../evil"))).toEqual([]);
    const input = publication();
    expect(entries({ ...input, document: { ...input.document, sources: [] } })).toEqual([]);
    expect(entries({ ...input, document: { ...input.document, officialWebsite: "https://evil.com" } })).toEqual([]);
  });

  it("deduplicates identical publications by canonical and domain", () => {
    const input = publication();
    expect(entries(input, structuredClone(input), input)).toEqual(entries(input));
    expect(buildSitemapXml(entries(input, input), "deduplicated").match(/<url>/g)).toHaveLength(1);
  });

  it("fails closed for domain aliases with competing canonical paths regardless of input order", () => {
    const input = [publication(), publication("acme.com", "acme-alias"), publication("acme.com", null)];
    const unrelated = publication("zeta.com", "zeta");
    expect(entries(...input, unrelated)).toEqual(entries(unrelated));
    expect(entries(unrelated, ...input.toReversed())).toEqual(entries(unrelated));
  });

  it("fails closed when a canonical is assigned to different domains", () => {
    const first = publication();
    const second = publication("other.com");
    expect(entries(first, second)).toEqual([]);
    expect(entries(second, first)).toEqual([]);
  });

  it("refuses contradictory publications rather than choosing arbitrary content or lastmod", () => {
    const input = publication();
    const contradictions = [
      { ...input, document: { ...input.document, digest: "b".repeat(64) } },
      { ...input, document: { ...input.document, name: "Different company facts" } },
      { ...input, lastmod: "2026-12-05T10:00:00.000Z" },
    ];
    for (const contradiction of contradictions) {
      expect(entries(input, contradiction)).toEqual([]);
      expect(entries(contradiction, input)).toEqual([]);
    }
  });

  it("skips invalid publications without suppressing an independently valid one", () => {
    const input = publication();
    const invalid = { ...input, requesterEmail: "private@acme.com" };
    expect(entries(invalid, input)).toEqual(entries(input));
    expect(entries()).toEqual([]);
  });
});

describe("existing sitemap behavior", () => {
  it("keeps legacy company serialization unchanged on the released switch", () => {
    expect(COMPANY_SEO_ENABLED).toBe(true);
    expect(companySitemapEntries("https://legacy.example", [{ slug: "acme" }, { slug: "two words" }, { slug: "" }, {}])).toEqual([
      { loc: "https://legacy.example/explore/acme", changefreq: "weekly", priority: "0.7" },
      { loc: "https://legacy.example/explore/two%20words", changefreq: "weekly", priority: "0.7" },
    ]);
  });

  it("keeps legacy job timestamps, origin handling and XML escaping unchanged", () => {
    const jobs = jobSitemapEntries("https://legacy.example", [
      { id: 7, updatedAt: new Date(LASTMOD) }, { id: 8, updatedAt: null }, {},
    ]);
    expect(jobs).toEqual([
      { loc: "https://legacy.example/jobs?job=7", changefreq: "weekly", priority: "0.6", lastmod: "2026-12-05" },
      { loc: "https://legacy.example/jobs?job=8", changefreq: "weekly", priority: "0.6" },
    ]);
    expect(buildSitemapXml([{ ...jobs[0], loc: 'https://legacy.example/jobs?a=1&b=<"two">\'three\'' }], "legacy")).toContain(
      "<loc>https://legacy.example/jobs?a=1&amp;b=&lt;&quot;two&quot;&gt;&apos;three&apos;</loc>",
    );
  });

  // PRICING-live-catalog (owner, 2 Jan 2027): /premium is where credits are bought while packs are on sale,
  // so it keeps its route and its prerender; it loses only its sitemap entry, because /plans is the page
  // that answers what can be bought now. Red-first: this fails while /premium is still in the list.
  it("keeps the credits page out of the sitemap while /plans carries the money question", () => {
    const paths = SITEMAP_STATIC_ROUTES.map(entry => entry.path);
    expect(paths).not.toContain("/premium");
    expect(paths).toContain("/plans");
    expect(paths).toContain("/pricing");
  });

  it("keeps static routes independent of SEO publications", () => {
    const before = JSON.stringify(SITEMAP_STATIC_ROUTES);
    expect(SITEMAP_STATIC_ROUTES).toEqual(expect.arrayContaining([
      { path: "/", changefreq: "daily", priority: "1.0" },
      { path: "/explore", changefreq: "weekly", priority: "0.7" },
      { path: "/jobs", changefreq: "daily", priority: "0.9" },
    ]));
    const staticEntries = SITEMAP_STATIC_ROUTES.map(({ path, ...entry }) => ({ ...entry, loc: `https://skipwait.me${path}` }));
    const xml = buildSitemapXml([...staticEntries, ...entries()], "static only");
    expect(xml.match(/<url>/g)).toHaveLength(SITEMAP_STATIC_ROUTES.length);
    expect(JSON.stringify(SITEMAP_STATIC_ROUTES)).toBe(before);
  });
});
