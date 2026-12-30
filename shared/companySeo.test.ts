import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_AGE_MS, COMPANY_SEO_MAX_BYTES,
  COMPANY_SEO_PUBLICATION_LIMIT, COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES, COMPANY_SEO_STALE_MAX_AGE_MS,
  companySeoDocumentSchema, companySeoLookupSchema, companySeoPublicationSchema, companySeoPublicationPageSchema,
  createCompanySeoDocumentSchema, createCompanySeoPublicationSchema, createCompanySeoPublicationPageSchema,
  companySeoMetadata, companySeoDemandLine, companySeoRedirectPath,
  createCompanySeoResolver, createCompanySeoResolverCache,
  isCompanySeoIndexable, normalizeCompanySeoDomain, resolveCompanySeoIdentity,
  type CompanySeoDirectoryRecord, type CompanySeoDocument, type CompanySeoLookup, type CompanySeoPublicationPage,
} from "./companySeo";
import { jobCatalogProviderSchema } from "./jobCatalog";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const schema = createCompanySeoDocumentSchema(() => NOW);
const identity = { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" } as const;
const job = {
  id: "public-role-1", sourceKey: "careers", title: "Platform engineer", locations: ["Remote"],
  level: 4, jobFunction: "Engineering", publishedAt: iso(NOW - 86_400_000),
  applyUrl: "https://boards.cedar-ats.com/cedar-labs/jobs/role-1",
};
function ready() {
  return {
    version: 1, state: "ready", identity, canonicalPath: "/explore/cedar-labs",
    name: "Cedar Labs", officialWebsite: "https://cedar-labs.com/careers",
    jobs: [{ ...job }], sources: [{ key: "careers", provider: "greenhouse", boardUrl: "https://boards.cedar-ats.com/cedar-labs", checkedAt: iso(NOW - 60_000) }],
    checkedAt: iso(NOW - 60_000), total: 1, truncated: false,
    generatedAt: iso(NOW), validUntil: iso(NOW + 60_000), digest: "a".repeat(64),
    indexable: true, presence: "unknown",
  };
}
const directory: CompanySeoDirectoryRecord[] = [
  { slug: "cedar-labs", primaryDomain: "cedar-labs.com", aliasDomains: ["cedar-research.com"], status: "listed" },
  { slug: "hidden-labs", primaryDomain: "hidden-labs.com", aliasDomains: ["hidden-alias.com"], status: "hidden" },
];
const lookup = (domain: string) => companySeoLookupSchema.parse({ version: 1, kind: "worldwide", domain });
afterEach(() => vi.useRealTimers());

describe("company SEO identity boundary", () => {
  it("is released and normalizes source identity rather than work-email eligibility", () => {
    expect(COMPANY_SEO_ENABLED).toBe(true);
    expect(normalizeCompanySeoDomain("  CEDAR-LABS.COM  ")).toBe("cedar-labs.com");
    expect(normalizeCompanySeoDomain("Bücher.com")).toBe("xn--bcher-kva.com");
    expect(normalizeCompanySeoDomain("microsoft.com")).toBe("microsoft.com");
    expect(lookup("CEDAR-LABS.COM").domain).toBe("cedar-labs.com");
  });
  it.each([
    "https://cedar-labs.com", "cedar-labs.com:443", "cedar-labs.com/", "cedar-labs.com?x=1",
    "cedar-labs.com#x", "user@cedar-labs.com", "cedar-labs.com%2fother", "cedar-labs.com\\other",
    "127.0.0.1", "0x7f000001", "2130706433", "[::1]", "localhost", "corp.local", "corp.internal",
    "gmail.com", "careers.gmail.com", "outlook.co.uk", "jobs.yahoo.com", "cedar-labs.com.",
    `${"a".repeat(64)}.com`, `${"a.".repeat(128)}com`, "cedar labs.com", "cedar-labs.com\n",
  ])("rejects unsafe host-only input %s", domain => {
    expect(normalizeCompanySeoDomain(domain)).toBeNull();
    expect(companySeoLookupSchema.safeParse({ version: 1, kind: "worldwide", domain }).success).toBe(false);
  });
  it("strictly bounds lookup keys, version and slugs", () => {
    for (const value of [
      { version: 2, kind: "directory", slug: "cedar-labs" },
      { version: 1, kind: "directory", slug: "../private" },
      { version: 1, kind: "worldwide", domain: "cedar-labs.com", name: "Spoof" },
      { version: 1, kind: "worldwide", domain: "cedar-labs.com", returnUrl: "https://attacker.com" },
    ]) expect(companySeoLookupSchema.safeParse(value).success).toBe(false);
  });
  it("resolves exact primary/alias domains to stored slugs, not a new brand slug", () => {
    expect(resolveCompanySeoIdentity(lookup("cedar-research.com"), directory)).toEqual({
      status: "resolved", identity, canonicalPath: "/explore/cedar-labs", redirect: true,
    });
    expect(resolveCompanySeoIdentity(companySeoLookupSchema.parse({ version: 1, kind: "directory", slug: "cedar-labs" }), directory))
      .toMatchObject({ status: "resolved", redirect: false });
    expect(resolveCompanySeoIdentity(lookup("jobs.cedar-labs.com"), directory)).toEqual({
      status: "candidate", domain: "jobs.cedar-labs.com", canonicalPath: "/companies/jobs.cedar-labs.com",
    });
  });
  it("never treats an unmatched worldwide candidate as source proof", () => {
    expect(resolveCompanySeoIdentity(lookup("Bücher.com"), directory)).toEqual({
      status: "candidate", domain: "xn--bcher-kva.com", canonicalPath: "/companies/xn--bcher-kva.com",
    });
    expect(resolveCompanySeoIdentity(companySeoLookupSchema.parse({ version: 1, kind: "directory", slug: "missing" }), directory))
      .toEqual({ status: "not_found" });
  });
  it("vetoes hidden primary/alias identities and fails closed on ambiguity", () => {
    for (const domain of ["hidden-labs.com", "hidden-alias.com"])
      expect(resolveCompanySeoIdentity(lookup(domain), directory)).toEqual({ status: "not_found" });
    const conflicting = [...directory, { ...directory[0], slug: "another-company", primaryDomain: "another-company.com", aliasDomains: ["cedar-research.com"] }];
    expect(resolveCompanySeoIdentity(lookup("cedar-research.com"), conflicting)).toEqual({ status: "ambiguous" });
    expect(resolveCompanySeoIdentity(lookup("hidden-alias.com"), [...directory, { ...directory[0], aliasDomains: ["hidden-alias.com"] }]))
      .toEqual({ status: "not_found" });
  });
  it("also checks primary-domain ownership after a unique slug or alias match", () => {
    const collision: CompanySeoDirectoryRecord = { slug: "other-cedar", primaryDomain: "cedar-labs.com", aliasDomains: [], status: "listed" };
    expect(resolveCompanySeoIdentity(lookup("cedar-research.com"), [...directory, collision])).toEqual({ status: "ambiguous" });
    const slug = companySeoLookupSchema.parse({ version: 1, kind: "directory", slug: "cedar-labs" });
    expect(resolveCompanySeoIdentity(slug, [...directory, { ...collision, status: "hidden" }])).toEqual({ status: "not_found" });
  });
  it("preserves only validated action flags outside the canonical", () => {
    expect(companySeoRedirectPath(identity, { open: "1", post: "1" })).toBe("/explore/cedar-labs?open=1&post=1");
    expect(() => companySeoRedirectPath(identity, JSON.parse('{"returnUrl":"https://attacker.com"}'))).toThrow();
    expect(() => companySeoRedirectPath(identity, JSON.parse('{"post":"https://attacker.com"}'))).toThrow();
  });
  it("preserves an existing positive opportunity id, not merely a post flag", () => {
    expect(companySeoRedirectPath(identity, { open: "1", post: "88" })).toBe("/explore/cedar-labs?open=1&post=88");
    expect(companySeoRedirectPath(identity, { post: "9007199254740991" })).toBe("/explore/cedar-labs?post=9007199254740991");
    for (const post of ["0", "-1", "+1", "01", "1.0", "1e2", " 88", "88 ", "88\n", "9007199254740992", "99999999999999999", "https://attacker.com"])
      expect(() => companySeoRedirectPath(identity, JSON.parse(JSON.stringify({ post })))).toThrow();
    expect(() => companySeoRedirectPath(identity, JSON.parse('{"open":"88"}'))).toThrow();
    expect(() => companySeoRedirectPath(identity, JSON.parse('{"post":"88","returnURL":"https://attacker.com"}'))).toThrow();
  });
  it("inherits the owning discovery validator's current ASCII-TLD limitation", () => {
    expect(normalizeCompanySeoDomain("Bücher.com")).toBe("xn--bcher-kva.com");
    expect(normalizeCompanySeoDomain("кедр.рф")).toBeNull();
    expect(normalizeCompanySeoDomain("xn--d1abk0b.xn--p1ai")).toBeNull();
  });
});

describe("company SEO identity resolver built once over a directory", () => {
  const collision: CompanySeoDirectoryRecord = { slug: "other-cedar", primaryDomain: "cedar-labs.com", aliasDomains: [], status: "listed" };
  const slugLookup = (slug: string): CompanySeoLookup => ({ version: 1, kind: "directory", slug });
  const directories: CompanySeoDirectoryRecord[][] = [
    directory,
    [],
    [...directory, { ...directory[0], slug: "another-company", primaryDomain: "another-company.com", aliasDomains: ["cedar-research.com"] }],
    [...directory, collision],
    [...directory, { ...collision, status: "hidden" }],
    [{ slug: "cedar-labs", primaryDomain: "cedar-labs.com", aliasDomains: ["cedar-labs.com", "cedar-research.com", "cedar-research.com"], status: "listed" }],
    [{ slug: "Bad Slug", primaryDomain: "cedar-labs.com", aliasDomains: [], status: "listed" }, ...directory],
  ];
  const lookups: CompanySeoLookup[] = [
    lookup("cedar-labs.com"), lookup("CEDAR-LABS.COM"), lookup("cedar-research.com"), lookup("hidden-labs.com"),
    lookup("hidden-alias.com"), lookup("jobs.cedar-labs.com"), lookup("Bücher.com"),
    slugLookup("cedar-labs"), slugLookup("missing"), slugLookup("../private"),
  ];
  it("gives exactly the result resolveCompanySeoIdentity gives for every existing case", () => {
    for (const records of directories) {
      const resolver = createCompanySeoResolver(records);
      for (const item of lookups) expect(resolver(item)).toEqual(resolveCompanySeoIdentity(item, records));
      for (const item of lookups) expect(resolver(item)).toEqual(resolveCompanySeoIdentity(item, records));
    }
  });
  it("reuses the resolver for one loaded directory and reindexes a replacement view", () => {
    const resolverFor = createCompanySeoResolverCache();
    const original = [...directory];
    const before = resolverFor(original);
    expect(resolverFor(original)).toBe(before);
    expect(before(slugLookup("cedar-labs")).status).toBe("resolved");

    const afterHide = original.map(record => record.slug === "cedar-labs" ? { ...record, status: "hidden" as const } : record);
    const after = resolverFor(afterHide);
    expect(after).not.toBe(before);
    expect(after(slugLookup("cedar-labs"))).toEqual({ status: "not_found" });
    expect(after(lookup("cedar-research.com"))).toEqual({ status: "not_found" });
  });
  it("validates the directory once however many lookups it answers", () => {
    const record: CompanySeoDirectoryRecord = { slug: "cedar-labs", primaryDomain: "cedar-labs.com", aliasDomains: ["cedar-research.com"], status: "listed" };
    let reads = 0;
    Object.defineProperty(record, "slug", { get() { reads += 1; return "cedar-labs"; }, enumerable: true });
    const resolver = createCompanySeoResolver([record, ...directory.slice(1)]);
    const afterBuild = reads;
    expect(afterBuild).toBeGreaterThan(0);
    for (let index = 0; index < 500; index += 1) {
      expect(resolver(lookup("cedar-research.com")).status).toBe("resolved");
      expect(resolver(lookup("missing.com")).status).toBe("candidate");
      expect(resolver(slugLookup("cedar-labs")).status).toBe("resolved");
    }
    expect(reads).toBe(afterBuild);
  });
});

describe("company SEO resolver cache (P0-company-seo-resolver-cpu)", () => {
  const slugLookup = (slug: string): CompanySeoLookup => ({ version: 1, kind: "directory", slug });
  it("reuses one validated resolver while the records array is unchanged", () => {
    const record: CompanySeoDirectoryRecord = { ...directory[0] };
    let reads = 0;
    Object.defineProperty(record, "slug", { get() { reads += 1; return "cedar-labs"; }, enumerable: true });
    const records = [record, ...directory.slice(1)];
    const resolverFor = createCompanySeoResolverCache();
    const resolver = resolverFor(records);
    const afterBuild = reads;
    expect(afterBuild).toBeGreaterThan(0);
    expect(resolverFor(records)).toBe(resolver);
    for (let index = 0; index < 500; index += 1) {
      expect(resolverFor(records)(lookup("cedar-research.com")).status).toBe("resolved");
      expect(resolverFor(records)(slugLookup("cedar-labs")).status).toBe("resolved");
      expect(resolverFor(records)(lookup("missing.com")).status).toBe("candidate");
    }
    expect(reads).toBe(afterBuild);
  });
  it("rebuilds when a replacement records array hides a slug or an alias", () => {
    const resolverFor = createCompanySeoResolverCache();
    const listed = resolverFor(directory);
    expect(listed(slugLookup("cedar-labs")).status).toBe("resolved");
    expect(listed(lookup("cedar-research.com")).status).toBe("resolved");
    const hidden = resolverFor([{ ...directory[0], status: "hidden" }, ...directory.slice(1)]);
    expect(hidden).not.toBe(listed);
    expect(hidden(slugLookup("cedar-labs"))).toEqual({ status: "not_found" });
    expect(hidden(lookup("cedar-research.com"))).toEqual({ status: "not_found" });
    const aliasHidden = resolverFor([directory[0], ...directory.slice(1), { slug: "alias-owner", primaryDomain: "alias-owner.com", aliasDomains: ["cedar-research.com"], status: "hidden" }]);
    expect(aliasHidden).not.toBe(hidden);
    expect(aliasHidden(slugLookup("cedar-labs")).status).toBe("resolved");
    expect(aliasHidden(lookup("cedar-research.com"))).toEqual({ status: "not_found" });
  });
});

describe("strict version-one public company documents", () => {
  it("roundtrips a single sourced live job, independent of presence or popularity", () => {
    for (const presence of ["unknown", "none", "present"]) {
      const document = schema.parse({ ...ready(), presence });
      expect(schema.parse(JSON.parse(JSON.stringify(document)))).toEqual(document);
      expect(isCompanySeoIndexable(document, NOW)).toBe(true);
    }
    for (const provider of jobCatalogProviderSchema.options)
      expect(schema.safeParse({ ...ready(), sources: [{ ...ready().sources[0], provider }] }).success).toBe(true);
  });
  it.each(["userId", "email", "referrerId", "referrerCount", "capacity", "openToReferrals", "plan", "wallet", "request", "resume", "privateTarget", "closedAt", "descriptionHtml", "rawBody"])("rejects private sentinel %s at every object boundary", key => {
    const doc = ready();
    const sentinel = { [key]: "PRIVATE_SENTINEL" };
    for (const value of [
      { ...doc, ...sentinel }, { ...doc, identity: { ...identity, ...sentinel } },
      { ...doc, jobs: [{ ...job, ...sentinel }] }, { ...doc, sources: [{ ...doc.sources[0], ...sentinel }] },
      { ...doc, demand: { state: "few", ...sentinel } },
    ]) expect(schema.safeParse(value).success).toBe(false);
  });
  it.each([
    "not-a-url", "/relative/job", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://user:pass@cedar-labs.com/job",
    "https://@cedar-labs.com/job",
    "http://127.0.0.1/job", "http://[::1]/job", "https://2130706433/job", "https://corp.local/job",
    "https://careers.gmail.com/job", "https://cedar-labs.com:8443/job", `https://cedar-labs.com/${"a".repeat(2048)}`,
  ])("rejects unsafe public links %s", url => {
    const doc = ready();
    expect(schema.safeParse({ ...doc, officialWebsite: url }).success).toBe(false);
    expect(schema.safeParse({ ...doc, jobs: [{ ...job, applyUrl: url }] }).success).toBe(false);
    expect(schema.safeParse({ ...doc, sources: [{ ...doc.sources[0], boardUrl: url }] }).success).toBe(false);
  });
  it("checks employer/board URL containment but does not pretend it proves ownership", () => {
    expect(schema.safeParse({ ...ready(), jobs: [{ ...job, applyUrl: "https://careers.cedar-labs.com/role" }] }).success).toBe(true);
    for (const url of ["https://cedar-labs.com.attacker.com/job", "https://boards.cedar-ats.com/another-company/jobs/1", "https://boards.cedar-ats.com/cedar-labs-evil/1"])
      expect(schema.safeParse({ ...ready(), jobs: [{ ...job, applyUrl: url }] }).success).toBe(false);
    expect(schema.safeParse({ ...ready(), officialWebsite: "https://unrelated-company.com" }).success).toBe(false);
  });
  // COMPANY-phenom-jobs-empty (D-1279): a phenom board is the employer's own careers host and its postings apply
  // on the employer's ATS host (cisco.wd5.myworkdayjobs.com), which is neither the company domain nor the board
  // path. The employer's apply host is the host the board's own payload carries; any other host is still rejected.
  it("accepts a phenom job on the employer's ATS host the board's payload carries, and rejects any other host", () => {
    const doc = ready();
    const phenom = {
      ...doc,
      identity: { kind: "directory", slug: "cisco", domain: "cisco.com" } as const,
      canonicalPath: "/explore/cisco", name: "Cisco", officialWebsite: "https://cisco.com",
      jobs: [
        { ...job, id: "public-role-1", sourceKey: "phenom-1", applyUrl: "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_1/apply" },
        { ...job, id: "public-role-2", sourceKey: "phenom-1", applyUrl: "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_2/apply" },
      ],
      sources: [{ key: "phenom-1", provider: "phenom", boardUrl: "https://careers.cisco.com/", checkedAt: iso(NOW - 60_000) }],
      total: 2,
    };
    expect(schema.safeParse(phenom).success).toBe(true);
    for (const url of ["https://evil.example.com/job/3", "https://othercorp.wd5.myworkdayjobs.com/job/4"])
      expect(schema.safeParse({ ...phenom, jobs: [...phenom.jobs, { ...job, id: "public-role-3", sourceKey: "phenom-1", applyUrl: url }], total: 3 }).success).toBe(false);
  });
  // COMPANY-ashby-apply-path-case (D-15000): an Ashby apply URL carries the org in display case
  // (jobs.ashbyhq.com/ElevenLabs/<uuid>) while the board token is lowercase (/elevenlabs).
  it("accepts an Ashby apply path in the org's display case, and rejects another org or host", () => {
    const doc = ready();
    const ashby = {
      ...doc,
      identity: { kind: "directory", slug: "elevenlabs", domain: "elevenlabs.io" } as const,
      canonicalPath: "/explore/elevenlabs", name: "ElevenLabs", officialWebsite: "https://elevenlabs.io",
      jobs: [{ ...job, id: "public-role-1", sourceKey: "ashby-1", applyUrl: "https://jobs.ashbyhq.com/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b" }],
      sources: [{ key: "ashby-1", provider: "ashby", boardUrl: "https://jobs.ashbyhq.com/elevenlabs", checkedAt: iso(NOW - 60_000) }],
      total: 1,
    };
    expect(schema.safeParse(ashby).success).toBe(true);
    for (const url of [
      "https://jobs.ashbyhq.com/OtherOrg/777342d9-9256-4227-8aaa-8bd8e4b6a08b",
      "https://jobs.ashbyhq.com.evil.test/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b",
    ]) expect(schema.safeParse({ ...ashby, jobs: [{ ...ashby.jobs[0], applyUrl: url }] }).success).toBe(false);
  });
  // COMPANY-workday-seo-source (D-1291): a Workday board is `host/site` and its postings apply on the site's
  // locale-prefixed path (/en-US/<site>/job/...). The locale allowance is Workday-only and same-site.
  it("accepts a Workday job on the board's locale-prefixed site path, and rejects another site or host", () => {
    const doc = ready();
    const workday = {
      ...doc,
      identity: { kind: "directory", slug: "salesforce", domain: "salesforce.com" } as const,
      canonicalPath: "/explore/salesforce", name: "Salesforce", officialWebsite: "https://salesforce.com",
      jobs: [
        { ...job, id: "public-role-1", sourceKey: "workday-1", applyUrl: "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1" },
      ],
      sources: [{ key: "workday-1", provider: "workday", boardUrl: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site", checkedAt: iso(NOW - 60_000) }],
      total: 1,
    };
    expect(schema.safeParse(workday).success).toBe(true);
    for (const url of [
      "https://salesforce.wd12.myworkdayjobs.com/en-US/Other_Site/job/Role_1",
      "https://othercorp.wd5.myworkdayjobs.com/en-US/External_Career_Site/job/Role_1",
      "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site-evil/job/Role_1",
    ]) expect(schema.safeParse({ ...workday, jobs: [{ ...workday.jobs[0], applyUrl: url }] }).success).toBe(false);
    const greenhouse = { ...ready(), jobs: [{ ...job, applyUrl: "https://boards.cedar-ats.com/en-US/cedar-labs/jobs/role-1" }] };
    expect(schema.safeParse(greenhouse).success).toBe(false);
  });
  // COMPANY-greenhouse-apply-host: a Greenhouse board's jobs apply on a regional Greenhouse host, the board's own
  // embed path (`for` equals the token) or the employer's careers host its payload carries; another token, another
  // employer's host and an unrelated host stay rejected.
  it("accepts greenhouse apply URLs on a regional host, the board's embed path and its payload careers host, and rejects another token or host", () => {
    const greenhouse = (applyUrls: string[], boardUrl = "https://job-boards.greenhouse.io/cedarlabs") => {
      const doc = ready();
      return {
        ...doc,
        jobs: applyUrls.map((applyUrl, index) => ({ ...job, id: `public-role-${index + 1}`, sourceKey: "greenhouse-1", applyUrl })),
        sources: [{ key: "greenhouse-1", provider: "greenhouse", boardUrl, checkedAt: iso(NOW - 60_000) }],
        total: applyUrls.length,
      };
    };
    const regional = [
      "https://job-boards.eu.greenhouse.io/cedarlabs/jobs/1",
      "https://job-boards.anz.greenhouse.io/cedarlabs/jobs/2",
    ];
    expect(schema.safeParse(greenhouse(regional)).success).toBe(true);
    expect(schema.safeParse(greenhouse(regional, "https://boards.greenhouse.io/cedarlabs")).success).toBe(true);
    for (const url of [
      "https://job-boards.eu.greenhouse.io/othercorp/jobs/3",
      "https://job-boards.eu.greenhouse.io/cedarlabs-evil/jobs/3",
      "https://job-boards.eu.greenhouse.io.evil.example/cedarlabs/jobs/3",
    ]) expect(schema.safeParse(greenhouse([...regional, url])).success).toBe(false);

    const embed = "https://boards.greenhouse.io/embed/job_app?for=cedarlabs&token=8122744&gh_jid=1";
    expect(schema.safeParse(greenhouse([embed])).success).toBe(true);
    expect(schema.safeParse(greenhouse([embed, "https://boards.greenhouse.io/embed/job_app?for=othercorp&token=8122744&gh_jid=2"])).success).toBe(false);

    const careers = [
      "https://www.pinterestcareers.com/jobs/?gh_jid=1",
      "https://www.pinterestcareers.com/jobs/?gh_jid=2",
    ];
    expect(schema.safeParse(greenhouse(careers, "https://job-boards.greenhouse.io/pinterest")).success).toBe(true);
    for (const url of [
      "https://www.pinterestcareers.com.evil.example/jobs/?gh_jid=3",
      "https://othercorp.myworkdayjobs.com/job/3",
      "https://www.othercorp.com/jobs/?gh_jid=3",
    ]) expect(schema.safeParse(greenhouse([...careers, url], "https://job-boards.greenhouse.io/pinterest")).success).toBe(false);
  });
  it("rejects unsupported, malformed, duplicate and inconsistent facts", () => {
    const doc = ready();
    for (const value of [
      { ...doc, version: 2 }, { ...doc, name: "x".repeat(161) }, { ...doc, name: " " },
      { ...doc, digest: "not-a-digest" }, { ...doc, canonicalPath: "/explore/wrong" },
      { ...doc, canonicalPath: "https://attacker.com/explore/cedar-labs" },
      { ...doc, canonicalPath: "/explore/cedar-labs?open=1" },
      { ...doc, jobs: Array.from({ length: 51 }, (_, i) => ({ ...job, id: `public-${i}` })), total: 51 },
      { ...doc, jobs: [job, job], total: 2 }, { ...doc, jobs: [{ ...job, sourceKey: "missing" }] },
      { ...doc, sources: [...doc.sources, ...doc.sources] }, { ...doc, sources: [] },
      { ...doc, total: 0 }, { ...doc, total: null }, { ...doc, total: 2 }, { ...doc, truncated: true },
      { ...doc, jobs: [{ ...job, level: "Senior" }] }, { ...doc, jobs: [{ ...job, level: 11 }] },
      { ...doc, jobs: [{ ...job, jobFunction: "Arbitrary team" }] }, { ...doc, indexable: false },
      { ...doc, jobs: [{ ...job, publishedAt: iso(NOW + 1) }] },
    ]) expect(schema.safeParse(value).success).toBe(false);
    expect(schema.safeParse({ ...doc, total: 100, truncated: true }).success).toBe(true);
    expect(schema.safeParse({ ...doc, jobs: [{ ...job, level: 10, jobFunction: null, publishedAt: null }] }).success).toBe(true);
  });
  it("rejects oversized UTF-8, not merely character-counted payloads", () => {
    const jobs = Array.from({ length: 50 }, (_, i) => ({ ...job, id: `public-${i}`, locations: Array.from({ length: 20 }, () => "界".repeat(200)) }));
    const doc = { ...ready(), jobs, total: 50 };
    expect(new TextEncoder().encode(JSON.stringify(doc)).length).toBeGreaterThan(COMPANY_SEO_MAX_BYTES);
    expect(schema.safeParse(doc).success).toBe(false);
  });
  it("accepts exactly 256 KiB and rejects the next UTF-8 byte", () => {
    const jobs = Array.from({ length: 50 }, (_, i) => ({ ...job, id: `public-${i}`, locations: Array.from({ length: 20 }, () => "x".repeat(200)) }));
    const doc = { ...ready(), jobs, total: 50 };
    let remaining = COMPANY_SEO_MAX_BYTES - new TextEncoder().encode(JSON.stringify(doc)).length;
    expect(remaining).toBeGreaterThan(0);
    for (const item of jobs) {
      item.locations = item.locations.map(location => {
        const replace = Math.min(remaining, location.length);
        remaining -= replace;
        return "é".repeat(replace) + "x".repeat(location.length - replace);
      });
    }
    expect(remaining).toBe(0);
    expect(new TextEncoder().encode(JSON.stringify(doc)).length).toBe(COMPANY_SEO_MAX_BYTES);
    expect(schema.safeParse(doc).success).toBe(true);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse({ version: 1, document: doc, lastmod: null }).success).toBe(false);
    jobs[0].title += "x";
    expect(new TextEncoder().encode(JSON.stringify(doc)).length).toBe(COMPANY_SEO_MAX_BYTES + 1);
    expect(schema.safeParse(doc).success).toBe(false);
  });
  it("permits privacy-sanitized directory demand only; missing is not zero", () => {
    for (const demand of [{ state: "none" }, { state: "few" }, { state: "count", people: 3 }])
      expect(schema.safeParse({ ...ready(), demand }).success).toBe(true);
    for (const demand of [{ state: "count", people: 2 }, { state: "few", people: 2 }, { state: "count", people: 3, userIds: [1] }])
      expect(schema.safeParse({ ...ready(), demand }).success).toBe(false);
    const world = { ...ready(), identity: { kind: "worldwide", domain: "cedar-labs.com" }, canonicalPath: "/companies/cedar-labs.com" };
    expect(schema.safeParse(world).success).toBe(true);
    expect(schema.safeParse({ ...world, demand: { state: "few" } }).success).toBe(false);
    expect(companySeoDemandLine(schema.parse(ready()))).toBeNull();
    expect(companySeoDemandLine(schema.parse({ ...ready(), demand: { state: "few" } }))).toBe("A few people are asking for a referral at Cedar Labs.");
  });
});

describe("state, clock and publication invariants", () => {
  it("distinguishes healthy empty, temporary unavailable and fact-free not_found", () => {
    const empty = { ...ready(), state: "empty", jobs: [], sources: [], total: 0, indexable: false };
    const unavailable = { ...empty, state: "unavailable", total: null, checkedAt: null };
    const missing = { version: 1, state: "not_found", generatedAt: iso(NOW), validUntil: iso(NOW + 60_000), digest: "b".repeat(64), indexable: false };
    for (const value of [empty, unavailable, missing]) {
      const doc = schema.parse(value);
      expect(isCompanySeoIndexable(doc, NOW)).toBe(false);
      expect(companySeoMetadata(doc, NOW).robots).toBe("noindex,follow");
    }
    for (const value of [
      { ...empty, indexable: true }, { ...empty, jobs: [job] }, { ...empty, total: null },
      { ...unavailable, jobs: [job] }, { ...unavailable, sources: ready().sources }, { ...unavailable, total: 0 },
      { ...unavailable, checkedAt: ready().checkedAt },
      ...["identity", "jobs", "sources", "name", "presence", "demand", "checkedAt", "total"].map(key => ({ ...missing, [key]: ready() })),
    ]) expect(schema.safeParse(value).success).toBe(false);
    expect(companySeoMetadata(schema.parse(missing), NOW).canonicalUrl).toBeNull();
  });
  it("accepts a marked stale copy past its validity, never indexable, never marked while current, bounded at a day", () => {
    const doc = ready();
    const past = NOW - 7 * 60 * 60_000;
    const stale = {
      ...doc, indexable: false, listingsStale: true,
      generatedAt: iso(past), validUntil: iso(past + 60 * 60_000), checkedAt: iso(past),
      sources: [{ ...doc.sources[0], checkedAt: iso(past) }],
    };
    expect(schema.safeParse(stale).success).toBe(true);
    expect(isCompanySeoIndexable(schema.parse(stale), NOW)).toBe(false);
    // The marker is only true of a copy past its validity: a current page never carries it.
    expect(schema.safeParse({ ...doc, listingsStale: true }).success).toBe(false);
    // A marked copy never claims to be indexable.
    expect(schema.safeParse({ ...stale, indexable: true }).success).toBe(false);
    // And it is still bounded: past a day it is not a document at all.
    const tooOld = NOW - COMPANY_SEO_STALE_MAX_AGE_MS - 1;
    expect(schema.safeParse({
      ...stale, generatedAt: iso(tooOld), validUntil: iso(tooOld + 60 * 60_000), checkedAt: iso(tooOld),
      sources: [{ ...doc.sources[0], checkedAt: iso(tooOld) }],
    }).success).toBe(false);
  });
  it("rejects future, expired, unordered and older-than-six-hour documents", () => {
    const doc = ready();
    for (const value of [
      { ...doc, generatedAt: iso(NOW + 1) }, { ...doc, validUntil: iso(NOW) },
      { ...doc, validUntil: iso(NOW - 1) }, { ...doc, validUntil: iso(NOW + COMPANY_SEO_MAX_AGE_MS) },
      { ...doc, checkedAt: iso(NOW + 1) }, { ...doc, checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS - 1) },
      { ...doc, sources: [{ ...doc.sources[0], checkedAt: iso(NOW + 1) }] },
      { ...doc, sources: [{ ...doc.sources[0], checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS - 1) }] },
    ]) expect(schema.safeParse(value).success).toBe(false);
    const parsed = schema.parse(doc);
    expect(isCompanySeoIndexable(parsed, NOW + 60_000)).toBe(false);
    expect(isCompanySeoIndexable(parsed, NOW - 1)).toBe(false);
    expect(isCompanySeoIndexable({ ...parsed, state: "empty", indexable: true }, NOW)).toBe(false);
    const boundary = schema.parse({ ...doc, checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS + 1), sources: [{ ...doc.sources[0], checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS + 1) }], validUntil: iso(NOW + 1) });
    expect(isCompanySeoIndexable(boundary, NOW)).toBe(true);
    expect(isCompanySeoIndexable(boundary, NOW + 1)).toBe(false);
  });
  it("reads the current clock on every parse, never at module load", () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW);
    expect(companySeoDocumentSchema.safeParse(ready()).success).toBe(true);
    vi.setSystemTime(NOW + 60_000);
    expect(companySeoDocumentSchema.safeParse(ready()).success).toBe(false);
  });
  it("uses fixed-origin referral metadata with no count, price or guarantee", () => {
    const doc: CompanySeoDocument = schema.parse(ready());
    expect(companySeoMetadata(doc, NOW)).toMatchObject({ title: "How to get a referral at Cedar Labs", h1: "How to get a referral at Cedar Labs", canonicalUrl: "https://skipwait.me/explore/cedar-labs", robots: "index,follow" });
    expect(companySeoMetadata(doc, NOW).description).toMatch(/jobs.*private referral/i);
    expect(companySeoMetadata(doc, NOW).description).not.toMatch(/credit|guarantee|available referrer|\$|paid referral/i);
    expect(companySeoMetadata(doc, NOW + 60_000).robots).toBe("noindex,follow");
  });
  // JOBS-refused-copy (28 Dec 2026): the description is what a search result shows before a click, so a page with no
  // listings must not promise a job list. Wipro, HCLTech and KPMG are the live cases; this pins the copy, not the host.
  it("describes the referral, not a job list, when the company has no listings to show", () => {
    const doc = { ...(ready() as unknown as CompanySeoDocument), state: "empty" as const };
    const description = companySeoMetadata(doc, NOW).description;
    expect(description).not.toMatch(/browse jobs/i);
    expect(description).toMatch(/private referral/i);
    expect(description).not.toMatch(/credit|guarantee|available referrer|\$|paid referral/i);
  });
  it("publishes only a current eligible document and honest content lastmod", () => {
    const publication = { version: 1, document: ready(), lastmod: iso(NOW - 30_000) };
    const publicationSchema = createCompanySeoPublicationSchema(() => NOW);
    expect(publicationSchema.parse(JSON.parse(JSON.stringify(publication)))).toEqual(publication);
    for (const value of [
      { ...publication, version: 2 }, { ...publication, lastmod: iso(NOW + 1) },
      { ...publication, userId: "PRIVATE_SENTINEL" },
      { ...publication, document: { ...ready(), state: "empty", jobs: [], total: 0, indexable: false } },
    ]) expect(publicationSchema.safeParse(value).success).toBe(false);
    vi.useFakeTimers(); vi.setSystemTime(NOW);
    expect(companySeoPublicationSchema.safeParse(publication).success).toBe(true);
    vi.setSystemTime(NOW + 60_000);
    expect(companySeoPublicationSchema.safeParse(publication).success).toBe(false);
  });
});

describe("bounded company SEO publication pages", () => {
  const pageSchema = () => createCompanySeoPublicationPageSchema(() => NOW);
  function publication(domain = "cedar-labs.com") {
    return {
      version: 1, lastmod: null,
      document: { ...ready(), identity: { kind: "worldwide", domain }, canonicalPath: `/companies/${domain}`, officialWebsite: `https://${domain}/careers` },
    };
  }
  it("roundtrips current directory and worldwide evidence in canonical domain order", () => {
    const publications = [{ ...publication(), document: ready() }, publication("cedar.com"), publication("xn--bcher-kva.com")];
    const page = { version: 1, publications, nextCursor: "xn--bcher-kva.com" };
    const parsed: CompanySeoPublicationPage = pageSchema().parse(JSON.parse(JSON.stringify(page)));
    expect(parsed).toEqual(page);
    expect(pageSchema().parse({ ...page, nextCursor: "zebra-labs.com" }).publications).toHaveLength(3);
    expect(pageSchema().parse({ ...page, nextCursor: null }).nextCursor).toBeNull();
  });
  it("requires version one, publications and an explicit nullable cursor", () => {
    for (const page of [
      { version: 2, publications: [], nextCursor: null }, { publications: [], nextCursor: null },
      { version: 1, nextCursor: null }, { version: 1, publications: [] },
    ]) expect(pageSchema().safeParse(page).success).toBe(false);
  });
  it("rejects unwanted keys at the page and every nested evidence boundary", () => {
    const current = { ...publication(), document: { ...ready(), demand: { state: "few" } } };
    const page = { version: 1, publications: [current], nextCursor: null };
    const sentinel = { userId: "PRIVATE_SENTINEL" };
    for (const value of [
      { ...page, ...sentinel }, { ...page, publications: [{ ...current, ...sentinel }] },
      ...[
        { ...current.document, ...sentinel }, { ...current.document, identity: { ...identity, ...sentinel } },
        { ...current.document, jobs: [{ ...job, ...sentinel }] },
        { ...current.document, sources: [{ ...current.document.sources[0], ...sentinel }] },
        { ...current.document, demand: { state: "few", ...sentinel } },
      ].map(document => ({ ...page, publications: [{ ...current, document }] })),
    ]) expect(pageSchema().safeParse(value).success).toBe(false);
  });
  it("rejects a stale or non-ready entry and invalid publication lastmod", () => {
    const current = publication("maple-labs.com"), doc = current.document;
    for (const entry of [
      { ...current, document: { ...doc, validUntil: iso(NOW) } },
      { ...current, document: { ...doc, state: "empty", jobs: [], total: 0, indexable: false } },
      { ...current, document: { ...doc, state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, indexable: false } },
      { ...current, document: { version: 1, state: "not_found", generatedAt: doc.generatedAt, validUntil: doc.validUntil, digest: doc.digest, indexable: false } },
      { ...current, lastmod: iso(NOW + 1) },
    ]) expect(pageSchema().safeParse({ version: 1, publications: [publication(), entry], nextCursor: null }).success).toBe(false);
  });
  it("rechecks injected and default clocks on every page parse", () => {
    let now = NOW;
    const injected = createCompanySeoPublicationPageSchema(() => now);
    const page = { version: 1, publications: [publication()], nextCursor: null };
    vi.useFakeTimers(); vi.setSystemTime(now);
    expect(injected.safeParse(page).success).toBe(true);
    expect(companySeoPublicationPageSchema.safeParse(page).success).toBe(true);
    now += 60_000; vi.setSystemTime(now);
    expect(injected.safeParse(page).success).toBe(false);
    expect(companySeoPublicationPageSchema.safeParse(page).success).toBe(false);
  });
  it("accepts ten distinct publications and rejects eleven", () => {
    expect(COMPANY_SEO_PUBLICATION_LIMIT).toBe(10);
    const publications = Array.from({ length: 11 }, (_, i) => publication(`cedar-${String(i).padStart(2, "0")}.com`));
    expect(pageSchema().safeParse({ version: 1, publications: publications.slice(0, 10), nextCursor: null }).success).toBe(true);
    expect(pageSchema().safeParse({ version: 1, publications, nextCursor: null }).success).toBe(false);
  });
  it.each(["", "CEDAR-LABS.COM", " cedar-labs.com", "Bücher.com", "https://cedar-labs.com", "cedar-labs.com/", "cedar-labs.com?x=1", "cedar-labs.com:443", "127.0.0.1", "corp.local", "gmail.com", "cedar-labs.com\n", 1, {}])("rejects malformed or unnormalized cursor %s", nextCursor => {
    expect(pageSchema().safeParse({ version: 1, publications: [], nextCursor }).success).toBe(false);
  });
  it("rejects duplicate domains even across distinct directory and worldwide paths", () => {
    const publications = [{ ...publication(), document: ready() }, publication()];
    expect(pageSchema().safeParse({ version: 1, publications, nextCursor: null }).success).toBe(false);
  });
  it("rejects unordered domains using binary rather than locale order", () => {
    const publications = [publication("cedar.com"), publication("cedar-labs.com")];
    expect(pageSchema().safeParse({ version: 1, publications, nextCursor: null }).success).toBe(false);
  });
  it("rejects a duplicate canonical path across otherwise distinct ordered domains", () => {
    const publications = [
      { ...publication(), document: ready() },
      { ...publication("maple-labs.com"), document: { ...ready(), identity: { ...identity, domain: "maple-labs.com" }, officialWebsite: "https://maple-labs.com/careers" } },
    ];
    for (const entry of publications) expect(createCompanySeoPublicationSchema(() => NOW).safeParse(entry).success).toBe(true);
    expect(pageSchema().safeParse({ version: 1, publications, nextCursor: null }).success).toBe(false);
  });
  it("requires continuation to be at or beyond every returned primary domain", () => {
    const publications = [publication(), publication("maple-labs.com")];
    for (const nextCursor of ["apple-labs.com", "cedar-labs.com", "elm-labs.com"])
      expect(pageSchema().safeParse({ version: 1, publications, nextCursor }).success).toBe(false);
    expect(pageSchema().safeParse({ version: 1, publications, nextCursor: "maple-labs.com" }).success).toBe(true);
  });
  it("allows terminal empty pages and continuation after all scanned rows were filtered", () => {
    for (const nextCursor of [null, "cedar-labs.com", "xn--bcher-kva.com"])
      expect(pageSchema().parse({ version: 1, publications: [], nextCursor })).toEqual({ version: 1, publications: [], nextCursor });
  });
  it("bounds serialized UTF-8 bytes across maximum-size publication wrappers", () => {
    expect(COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES).toBe(COMPANY_SEO_MAX_BYTES * 10 + 4096);
    const full = publication("cedar-labs-00.com");
    full.document.jobs = Array.from({ length: 50 }, (_, i) => ({ ...job, id: `public-${i}`, locations: Array.from({ length: 20 }, () => "x".repeat(200)) }));
    full.document.total = 50;
    const bytes = (value: object) => new TextEncoder().encode(JSON.stringify(value)).length;
    let remaining = COMPANY_SEO_MAX_BYTES - bytes(full);
    expect(remaining).toBeGreaterThan(0);
    for (const item of full.document.jobs) item.locations = item.locations.map(location => {
      const replace = Math.min(remaining, location.length);
      remaining -= replace;
      return "é".repeat(replace) + "x".repeat(location.length - replace);
    });
    expect(remaining).toBe(0);
    const publications = Array.from({ length: 11 }, (_, i) => {
      const domain = `cedar-labs-${String(i).padStart(2, "0")}.com`;
      return { ...full, document: { ...full.document, identity: { kind: "worldwide", domain }, canonicalPath: `/companies/${domain}`, officialWebsite: `https://${domain}/careers` } };
    });
    for (const entry of publications) {
      expect(bytes(entry)).toBe(COMPANY_SEO_MAX_BYTES);
      expect(createCompanySeoPublicationSchema(() => NOW).safeParse(entry).success).toBe(true);
    }
    const page = { version: 1, publications: publications.slice(0, 10), nextCursor: null };
    expect(bytes(page)).toBeLessThanOrEqual(COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES);
    expect(pageSchema().safeParse(page).success).toBe(true);
    const oversized = { ...page, publications };
    expect(JSON.stringify(oversized).length).toBeLessThan(COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES);
    expect(bytes(oversized)).toBeGreaterThan(COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES);
    expect(pageSchema().safeParse(oversized).success).toBe(false);
  });
});
