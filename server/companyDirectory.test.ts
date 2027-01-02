import { afterEach, describe, expect, it, vi } from "vitest";
import { companyDirectoryResponseSchema } from "../shared/companies";
import { attachCompanyIdentities, createCompanyDirectory, createDirectoryListing, directoryVersionTag, isOpenReferrer } from "./companyDirectory";
import { planDomainChanges, CompanyInputError } from "./companyDirectoryAdmin";
import { seedCompanySource, type CompanyDirectorySource, type CompanyDomainRecord, type CompanyRecord, type ReferrerCandidate } from "./companyDirectorySource";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";

const VERIFIED_AT = new Date("2026-09-01T00:00:00.000Z");
const UPDATED_AT = new Date("2026-10-01T00:00:00.000Z");

function company(id: number, slug: string, patch: Partial<CompanyRecord> = {}): CompanyRecord {
  return { id, slug, name: slug.toUpperCase(), initials: slug.charAt(0).toUpperCase(), industry: "Technology", location: "Global", functions: '["Engineering"]', blurb: `About ${slug}.`, status: "listed", sortOrder: id * 10, updatedAt: UPDATED_AT, ...patch };
}

/** A referrer who satisfies every availability rule; tests break one rule at a time. */
function referrer(userId: number, domain: string, patch: Partial<ReferrerCandidate> = {}): ReferrerCandidate {
  return { userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: VERIFIED_AT, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: null, ...patch };
}

function source(input: { companies: CompanyRecord[]; domains: CompanyDomainRecord[]; candidates?: ReferrerCandidate[]; allocated?: Record<number, number> }): CompanyDirectorySource & { candidateQueries: string[][] } {
  const candidateQueries: string[][] = [];
  return {
    candidateQueries,
    loadCompanies: async () => input.companies,
    loadDomains: async () => input.domains,
    // Mirrors the SQL filter: only rows whose domain was asked for come back.
    loadReferrerCandidates: async domains => { candidateQueries.push([...domains]); return (input.candidates ?? []).filter(candidate => domains.includes((candidate.workEmailDomain ?? "").toLowerCase())); },
    loadAllocatedSlotCounts: async ids => new Map(ids.map(id => [id, input.allocated?.[id] ?? 0])),
  };
}

const acme = company(1, "acme");
const beta = company(2, "beta");
const domains: CompanyDomainRecord[] = [
  { companyId: 1, domain: "acme.com", isPrimary: true },
  { companyId: 1, domain: "acme.co.uk", isPrimary: false },
  { companyId: 2, domain: "beta.io", isPrimary: true },
];

// PERF-companies-etag: the tag is what lets a 304 stand for the exact body, so it must move on every input change.
describe("the public list version tag", () => {
  it("is stable for the same rows and independent of their order", () => {
    expect(directoryVersionTag([acme, beta], domains)).toBe(directoryVersionTag([beta, acme], [...domains].reverse()));
  });

  it.each([
    ["an edited company", () => directoryVersionTag([{ ...acme, name: "ACME Ltd" }, beta], domains)],
    // Production hashes only the listed records, so hiding one removes it from the hashed set.
    ["a hidden company", () => directoryVersionTag([beta], domains.filter(row => row.companyId !== 1))],
    ["a renamed slug", () => directoryVersionTag([{ ...acme, slug: "acme-inc" }, beta], domains)],
    ["a new domain", () => directoryVersionTag([acme, beta], [...domains, { companyId: 2, domain: "beta.dev", isPrimary: false }])],
    ["a removed domain", () => directoryVersionTag([acme, beta], domains.filter(row => row.domain !== "acme.co.uk"))],
    ["a primary flip", () => directoryVersionTag([acme, beta], domains.map(row => row.domain === "acme.co.uk" ? { ...row, isPrimary: true } : row))],
  ])("changes on %s", (_label, changed) => {
    expect(changed()).not.toBe(directoryVersionTag([acme, beta], domains));
  });

  it("is a quoted strong validator", () => {
    expect(directoryVersionTag([acme, beta], domains)).toMatch(/^"[a-f0-9]{64}"$/);
  });
});

describe("company directory availability", () => {
  it("opens a company for one verified, unpaused, unsuspended referrer with free capacity", async () => {
    const directory = createCompanyDirectory(source({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")], allocated: { 10: 2 } }));
    // D-174 public-payload (D-176): availability is internal, so it is read from the admin record, never the public list.
    expect((await directory.adminList()).map(entry => [entry.slug, entry.openToReferrals])).toEqual([["acme", true], ["beta", false]]);
    expect((await directory.record("acme"))?.openToReferrals).toBe(true);
    const listed = await directory.list();
    expect(listed.companies.map(entry => entry.slug)).toEqual(["acme", "beta"]);
    expect(listed).not.toHaveProperty("openCount");
    expect(companyDirectoryResponseSchema.safeParse(listed).success).toBe(true);
  });

  // PERF-companies-list (owner, 22 Dec 2026): the public list carries no presence and no availability (D-176), yet it
  // used to read every referrer candidate for every directory domain and their slot counts and then drop both. Those
  // two queries are what made /api/companies slow; the list must not make them at all.
  it("reads only the two directory tables, never the referrer joins", async () => {
    const src = source({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")], allocated: { 10: 0 } });
    const calls = { companies: 0, domains: 0, slots: 0 };
    const counted: CompanyDirectorySource = {
      loadCompanies: async () => { calls.companies += 1; return src.loadCompanies(); },
      loadDomains: async () => { calls.domains += 1; return src.loadDomains(); },
      loadReferrerCandidates: src.loadReferrerCandidates,
      loadAllocatedSlotCounts: async ids => { calls.slots += 1; return src.loadAllocatedSlotCounts(ids); },
    };
    const listed = await createCompanyDirectory(counted).list();
    expect(listed.companies.map(entry => entry.slug)).toEqual(["acme", "beta"]);
    expect(listed.companies.map(entry => entry.domains)).toEqual([["acme.com", "acme.co.uk"], ["beta.io"]]);
    expect(src.candidateQueries).toEqual([]);
    expect(calls).toEqual({ companies: 1, domains: 1, slots: 0 });
    expect(companyDirectoryResponseSchema.safeParse(listed).success).toBe(true);
  });

  it.each([
    ["paused", referrer(10, "acme.com", { paused: true }), 0],
    ["unverified", referrer(10, "acme.com", { workEmailVerifiedAt: null }), 0],
    ["a seeker, not a referrer", referrer(10, "acme.com", { accountType: "job_seeker" }), 0],
    ["at capacity", referrer(10, "acme.com", { referralCapacity: 2 }), 2],
    ["over capacity", referrer(10, "acme.com"), 5],
    ["zero capacity", referrer(10, "acme.com", { referralCapacity: 0 }), 0],
    ["a suspended account", referrer(10, "acme.com", { userSuspended: true }), 0],
    ["a suspended canonical person", referrer(10, "acme.com", { personSuspended: true }), 0],
    ["verified at another company", referrer(10, "beta.io"), 0],
    ["verified at an unlisted domain", referrer(10, "acme.org"), 0],
  ])("a referrer who is %s does not open the company", async (_label, candidate, allocated) => {
    const directory = createCompanyDirectory(source({ companies: [acme], domains, candidates: [candidate], allocated: { 10: allocated } }));
    expect((await directory.adminList())[0]?.openToReferrals).toBe(false);
    expect((await directory.record("acme"))?.openToReferrals).toBe(false);
    const listed = await directory.list();
    expect(listed.companies[0]).not.toHaveProperty("openToReferrals");
    expect(listed).not.toHaveProperty("openCount");
    expect(await directory.get("acme")).not.toHaveProperty("openToReferrals");
  });

  it("uses the default capacity of 3 when none is saved, and counts alias domains", async () => {
    expect(isOpenReferrer(referrer(10, "acme.com", { referralCapacity: null }), "acme.com", 2)).toBe(true);
    expect(isOpenReferrer(referrer(10, "acme.com", { referralCapacity: null }), "acme.com", 3)).toBe(false);
    const directory = createCompanyDirectory(source({ companies: [acme], domains, candidates: [referrer(11, "ACME.CO.UK")] }));
    expect((await directory.record("acme"))?.openToReferrals).toBe(true);
  });

  it("one open referrer is enough even when colleagues are closed", async () => {
    const candidates = [referrer(10, "acme.com", { paused: true }), referrer(11, "acme.com", { referralCapacity: 1 }), referrer(12, "acme.co.uk")];
    const directory = createCompanyDirectory(source({ companies: [acme], domains, candidates, allocated: { 11: 1 } }));
    expect((await directory.adminList())[0]?.openToReferrals).toBe(true);
  });

  it("never exposes referrer ids, counts or names", async () => {
    const candidates = [referrer(4242, "acme.com"), referrer(4343, "acme.com")];
    const directory = createCompanyDirectory(source({ companies: [acme], domains, candidates, allocated: { 4242: 1 } }));
    const serialized = JSON.stringify([await directory.list(), await directory.get("acme")]);
    expect(serialized).not.toMatch(/4242|4343|userId|referrerId|capacity|allocated|paused|suspended|referrerCount|openToReferrals|openCount/);
    expect(serialized).not.toMatch(/"(?:count|referrers|referrerNames?)"/);
    expect(Object.keys((await directory.list()).companies[0]!).sort()).toEqual(["blurb", "domains", "functions", "industry", "initials", "location", "name", "slug"]);
    expect(Object.keys((await directory.get("acme"))!).sort()).toEqual(["blurb", "domains", "functions", "industry", "initials", "location", "name", "referrerPresence", "slug"]);
  });

  it("only asks for referrers on the requested company's domains", async () => {
    const fake = source({ companies: [acme, beta], domains });
    await createCompanyDirectory(fake).get("beta");
    expect(fake.candidateQueries).toEqual([["beta.io"]]);
  });
});

describe("company referrer presence (D-174 public-payload, D-360 (5)/D-363, D-494/D-840)", () => {
  // After the 2026-10-16 grandfather epoch + 30 days, so the D-494 30-day rule is live at NOW.
  const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;
  const FRESH_AT = new Date(NOW - 2 * DAY);
  /** A presence-eligible referrer with an in-window work-email verification at NOW. */
  const joined = (userId: number, domain: string, patch: Partial<ReferrerCandidate> = {}) => referrer(userId, domain, { workEmailVerifiedAt: FRESH_AT, ...patch });
  const presenceOf = async (candidates: ReferrerCandidate[], allocated: Record<number, number> = {}, nowMs: number = NOW) =>
    (await createCompanyDirectory(source({ companies: [acme, beta], domains, candidates, allocated })).get("acme", nowMs))?.referrerPresence;
  const enforce = () => vi.stubEnv("REVERIFY_ENFORCE", "true");
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([
    ["available", joined(10, "acme.com"), 0],
    ["paused", joined(10, "acme.com", { paused: true }), 0],
    ["at capacity", joined(10, "acme.com", { referralCapacity: 2 }), 2],
    ["over capacity", joined(10, "acme.com"), 5],
    ["zero capacity", joined(10, "acme.com", { referralCapacity: 0 }), 0],
    ["verified on an alias domain", joined(10, "ACME.CO.UK"), 0],
  ])("is present for a verified, unsuspended referrer who is %s", async (_label, candidate, allocated) => {
    enforce();
    expect(await presenceOf([candidate], { 10: allocated })).toBe("present");
  });

  it.each([
    ["nobody", []],
    ["an unverified profile", [joined(10, "acme.com", { workEmailVerifiedAt: null })]],
    ["a seeker, not a referrer", [joined(10, "acme.com", { accountType: "job_seeker" })]],
    ["a referrer verified at another company", [joined(10, "beta.io")]],
    ["a referrer verified at an unlisted domain", [joined(10, "acme.org")]],
    ["a suspended account", [joined(10, "acme.com", { userSuspended: true })]],
    ["a suspended canonical person", [joined(10, "acme.com", { personSuspended: true })]],
  ])("is none for %s", async (_label, candidates) => {
    enforce();
    expect(await presenceOf(candidates)).toBe("none");
  });

  it.each([
    ["a work email verified 40 days ago", { workEmailVerifiedAt: new Date(NOW - 40 * DAY) }],
    ["a work email that bounced yesterday", { workEmailVerifiedAt: new Date(NOW - 2 * DAY), workEmailBouncedAt: new Date(NOW - DAY) }],
  ])("is none for %s while REVERIFY_ENFORCE=true (D-494/D-840)", async (_label, patch: Partial<ReferrerCandidate>) => {
    enforce();
    expect(await presenceOf([referrer(10, "acme.com", patch)])).toBe("none");
  });

  it("one joined referrer is enough even when a colleague is suspended", async () => {
    enforce();
    expect(await presenceOf([joined(10, "acme.com", { userSuspended: true }), joined(11, "acme.com", { paused: true })])).toBe("present");
  });

  it("is a single-company fact: the list and admin views never carry it, and no count or name leaks", async () => {
    enforce();
    const directory = createCompanyDirectory(source({ companies: [acme, beta], domains, candidates: [joined(4242, "acme.com"), joined(4343, "acme.com", { paused: true })] }));
    const listed = await directory.list();
    for (const entry of listed.companies) expect(entry).not.toHaveProperty("referrerPresence");
    const detail = await directory.get("acme", NOW);
    expect(detail?.referrerPresence).toBe("present");
    expect(JSON.stringify(detail)).not.toMatch(/4242|4343|:2[,}]|userId|referrerId|capacity|allocated|paused|suspended|openToReferrals/);
    expect((await directory.get("beta", NOW))?.referrerPresence).toBe("none");
  });

  it("reuses the candidates already loaded: one candidate read per lookup, no extra query", async () => {
    enforce();
    const fake = source({ companies: [acme, beta], domains, candidates: [joined(10, "acme.com")] });
    await createCompanyDirectory(fake).get("acme", NOW);
    expect(fake.candidateQueries).toEqual([["acme.com", "acme.co.uk"]]);
  });

  it("presenceForDomain applies the same D-494 freshness to opening-only pages", async () => {
    enforce();
    const stale = referrer(10, "acme.com", { workEmailVerifiedAt: new Date(NOW - 40 * DAY) });
    const bounced = referrer(11, "acme.com", { workEmailVerifiedAt: new Date(NOW - 2 * DAY), workEmailBouncedAt: new Date(NOW - DAY) });
    const fresh = joined(12, "acme.com");
    expect(await createCompanyDirectory(source({ companies: [acme], domains, candidates: [stale, bounced] })).presenceForDomain("acme.com", NOW)).toBe("none");
    expect(await createCompanyDirectory(source({ companies: [acme], domains, candidates: [stale, fresh] })).presenceForDomain("acme.com", NOW)).toBe("present");
  });

  it("the internal record keeps availability for a listed company only", async () => {
    const hidden = company(3, "gamma", { status: "hidden" });
    const directory = createCompanyDirectory(source({ companies: [acme, hidden], domains: [...domains, { companyId: 3, domain: "gamma.dev", isPrimary: true }], candidates: [referrer(10, "acme.com"), referrer(11, "gamma.dev")] }));
    expect(await directory.record("acme")).toMatchObject({ slug: "acme", openToReferrals: true, status: "listed" });
    expect(await directory.record("gamma")).toBeUndefined();
    expect(await directory.record("nope")).toBeUndefined();
  });
});

describe("company directory listing", () => {
  const hidden = company(3, "gamma", { status: "hidden" });
  const corrupt = company(4, "delta", { functions: "not json" });
  const all = [beta, hidden, corrupt, acme];
  const withDomains = [...domains, { companyId: 3, domain: "gamma.dev", isPrimary: true }, { companyId: 4, domain: "delta.dev", isPrimary: true }];

  it("lists listed companies by sortOrder and hides hidden ones from public reads", async () => {
    const directory = createCompanyDirectory(source({ companies: all, domains: withDomains }));
    expect((await directory.list()).companies.map(entry => entry.slug)).toEqual(["acme", "beta"]);
    expect(await directory.get("gamma")).toBeUndefined();
    expect(await directory.get("nope")).toBeUndefined();
    expect((await directory.get("acme"))?.domains).toEqual(["acme.com", "acme.co.uk"]);
  });

  it("gives admins every valid company with status, primary domain and search", async () => {
    const directory = createCompanyDirectory(source({ companies: all, domains: withDomains }));
    const admin = await directory.adminList();
    expect(admin.map(entry => [entry.slug, entry.status, entry.primaryDomain])).toEqual([["acme", "listed", "acme.com"], ["beta", "listed", "beta.io"], ["gamma", "hidden", "gamma.dev"]]);
    expect((await directory.adminList("co.uk")).map(entry => entry.slug)).toEqual(["acme"]);
    expect((await directory.adminGet(3))?.status).toBe("hidden");
  });

  it("leaves out a row whose stored functions fail the contract instead of guessing", async () => {
    const directory = createCompanyDirectory(source({ companies: all, domains: withDomains }));
    expect((await directory.adminList()).some(entry => entry.slug === "delta")).toBe(false);
  });

  it("resolves display identity for any registered domain, hidden included", async () => {
    const directory = createCompanyDirectory(source({ companies: all, domains: withDomains }));
    const identities = await directory.resolveIdentities(["ACME.co.uk", "gamma.dev", "unknown.org", ""]);
    expect(Object.fromEntries(identities)).toEqual({ "acme.co.uk": { slug: "acme", name: "ACME", initials: "A" }, "gamma.dev": { slug: "gamma", name: "GAMMA", initials: "G" } });
    expect(await directory.findByDomain("acme.co.uk")).toEqual({ name: "ACME", domains: ["acme.com", "acme.co.uk"] });
    expect(await directory.findByDomain("unknown.org")).toBeUndefined();
  });

  it("the database-less dev source is the launch seed with nobody open", async () => {
    const directory = createCompanyDirectory(seedCompanySource());
    const listed = await directory.list();
    expect(listed).not.toHaveProperty("openCount");
    expect((await directory.adminList()).every(entry => entry.openToReferrals === false)).toBe(true);
    expect((await directory.get(LAUNCH_COMPANY_SEED[1]!.slug))?.referrerPresence).toBe("none");
    expect(listed.companies.map(entry => ({ slug: entry.slug, name: entry.name, initials: entry.initials, domains: entry.domains }))).toEqual(LAUNCH_COMPANY_SEED.map(seed => ({ slug: seed.slug, name: seed.name, initials: seed.initials, domains: [...seed.domains] })));
  });
});

describe("row company identities", () => {
  it("adds directory names and initials, null outside the directory", async () => {
    const rows = [{ id: 1, companyDomain: "wipro.com" }, { id: 2, companyDomain: "acme.io" }, { id: 3, companyDomain: null }];
    const enriched = await attachCompanyIdentities(rows, row => row.companyDomain, async () => new Map([["wipro.com", { slug: "wipro", name: "Wipro", initials: "W" }]]));
    expect(enriched).toEqual([{ id: 1, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" }, { id: 2, companyDomain: "acme.io", companyName: null, companyInitials: null }, { id: 3, companyDomain: null, companyName: null, companyInitials: null }]);
  });

  it("fails open: a lookup error leaves names null and the rows intact", async () => {
    const enriched = await attachCompanyIdentities([{ id: 1, companyDomain: "wipro.com" }], row => row.companyDomain, async () => { throw new Error("db down"); });
    expect(enriched).toEqual([{ id: 1, companyDomain: "wipro.com", companyName: null, companyInitials: null }]);
  });
});

describe("admin domain changes", () => {
  const owned = [{ domain: "acme.com", isPrimary: true }, { domain: "acme.co.uk", isPrimary: false }];
  it("adds new domains, ignores ones already owned and removes aliases", () => {
    expect(planDomainChanges(owned, ["acme.de", "acme.com", "acme.de"], ["acme.co.uk"])).toEqual({ insert: ["acme.de"], delete: ["acme.co.uk"] });
  });
  it.each([
    ["the primary domain", [], ["acme.com"], /primary domain/],
    ["a domain the company does not own", [], ["beta.io"], /not a domain of this company/],
    ["the same domain added and removed", ["acme.fr"], ["acme.fr"], /added and removed/],
  ])("refuses to remove %s", (_label, add, remove, message) => {
    expect(() => planDomainChanges(owned, add, remove)).toThrow(CompanyInputError);
    expect(() => planDomainChanges(owned, add, remove)).toThrow(message);
  });
});

describe("the public list does not compute what it strips (P0-api-slowdown-no-deploy)", () => {
  it("never asks for referrer candidates or allocated slots", async () => {
    // The public payload carries no availability, no count and no presence (D-176, D-174
    // public-payload), so reading referrer candidates and allocated slots for every listed
    // domain was work whose result toPublicCompany threw away. Measured 235-297 ms of app time
    // per /api/companies call against a 50 ms database round trip before this changed.
    const stub = source({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")], allocated: { 10: 2 } });
    const listed = await createCompanyDirectory(stub).list();
    expect(listed.companies.map(entry => entry.slug)).toEqual(["acme", "beta"]);
    expect(stub.candidateQueries).toEqual([]);
  });
});

// PERF-referral-access-2300: naming one work-email domain used to read and sort both directory tables - 875 companies
// for a 117-byte answer on /api/company-referrals/access. The targeted read answers it directly, and a source that
// predates it still gets the old answer rather than an error.
describe("resolveIdentities", () => {
  it("answers from the targeted read and never loads both directory tables", async () => {
    const base = source({ companies: [acme, beta], domains });
    const calls = { companies: 0, domains: 0 };
    const targeted: CompanyDirectorySource = {
      ...base,
      loadCompanies: async () => { calls.companies += 1; return [acme, beta]; },
      loadDomains: async () => { calls.domains += 1; return domains; },
      loadIdentities: async wanted => domains
        .filter(row => wanted.includes(row.domain))
        .flatMap(row => {
          const record = [acme, beta].find(item => item.id === row.companyId);
          return record ? [{ domain: row.domain, slug: record.slug, name: record.name, initials: record.initials }] : [];
        }),
    };
    const resolved = await createCompanyDirectory(targeted).resolveIdentities(["ACME.com"]);
    expect(resolved.get("acme.com")).toEqual({ slug: "acme", name: "ACME", initials: "A" });
    expect(calls).toEqual({ companies: 0, domains: 0 });
  });

  it("still answers from the two reads for a source that predates the targeted one", async () => {
    const resolved = await createCompanyDirectory(source({ companies: [acme, beta], domains })).resolveIdentities(["beta.io"]);
    expect(resolved.get("beta.io")).toEqual({ slug: "beta", name: "BETA", initials: "B" });
  });

  it("leaves an unknown domain out of the answer", async () => {
    const resolved = await createCompanyDirectory(seedCompanySource()).resolveIdentities(["not-a-registered-domain.example"]);
    expect(resolved.size).toBe(0);
  });
});

// PERF-wordmarks-batch: /api/landing/wordmarks asked get() once per hero wordmark, and get() is loadWithPresence - four
// source reads per call, so six wordmarks cost twenty-four reads on a public endpoint every visitor hits. One pass now
// answers every requested slug, and the two tests below are the before and after on the same fixture: two slugs cost
// two sets of reads through get() and one through presenceForSlugs.
describe("presenceForSlugs", () => {
  const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

  function counted(input: { companies: CompanyRecord[]; domains: CompanyDomainRecord[]; candidates?: ReferrerCandidate[] }) {
    const base = source(input);
    const reads = { companies: 0, domains: 0, candidates: 0, allocated: 0 };
    // The counted source is returned beside the directory: a test that hands these same counting reads to a cache has
    // to be able to name it. Callers already assumed this field existed, so the helper now matches its own contract.
    const countedSource = {
      ...base,
      loadCompanies: async () => { reads.companies += 1; return base.loadCompanies(); },
      loadDomains: async () => { reads.domains += 1; return base.loadDomains(); },
      loadReferrerCandidates: async wanted => { reads.candidates += 1; return base.loadReferrerCandidates(wanted); },
      loadAllocatedSlotCounts: async ids => { reads.allocated += 1; return base.loadAllocatedSlotCounts(ids); },
    };
    const directory = createCompanyDirectory(countedSource);
    return { directory, reads, source: countedSource };
  }

  it("answers several slugs from one set of reads, with the same presence get() gives", async () => {
    const { directory, reads } = counted({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")] });
    const presence = await directory.presenceForSlugs(["acme", "beta"], NOW);
    expect(presence.get("acme")).toBe("present");
    expect(presence.get("beta")).toBe("none");
    expect(reads).toEqual({ companies: 1, domains: 1, candidates: 1, allocated: 1 });
  });

  it("costs one pass where the per-slug path costs one per slug", async () => {
    const perSlug = counted({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")] });
    expect((await perSlug.directory.get("acme", NOW))?.referrerPresence).toBe("present");
    expect((await perSlug.directory.get("beta", NOW))?.referrerPresence).toBe("none");
    const batched = counted({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")] });
    await batched.directory.presenceForSlugs(["acme", "beta"], NOW);
    // READY-probe-directory (2 Jan 2027): this directory is built with the default listing, and the default bound is
    // zero outside production, so these counts are the uncached ones. The claim being pinned is the batching this test
    // was written for - one pass instead of one per slug - and it has to be pinned without the cache, because a cache
    // that answered the second call would satisfy a smaller number without proving anything about batching. The cache
    // has its own test below.
    expect(perSlug.reads).toEqual({ companies: 2, domains: 2, candidates: 2, allocated: 2 });
    expect(batched.reads).toEqual({ companies: 1, domains: 1, candidates: 1, allocated: 1 });
  });

  it("answers the second call from a cached listing without reading the tables again", async () => {
    // The other half of the pair: with a bound, the two whole-table reads happen once and only the referrer rows are
    // read per slug. Separate from the batching test on purpose - one claim per test, so a regression in either shows.
    const { source, reads } = counted({ companies: [acme, beta], domains, candidates: [referrer(10, "acme.com")] });
    const cached = createCompanyDirectory(source, createDirectoryListing(async () => source, { maxAgeMs: 60_000, log: () => undefined }));
    expect((await cached.get("acme", NOW))?.referrerPresence).toBe("present");
    expect((await cached.get("beta", NOW))?.referrerPresence).toBe("none");
    expect(reads).toEqual({ companies: 1, domains: 1, candidates: 2, allocated: 2 });
  });

  it("leaves a slug that is not a listed company out of the answer", async () => {
    const { directory } = counted({ companies: [acme], domains });
    const presence = await directory.presenceForSlugs(["acme", "not-a-company"], NOW);
    expect(presence.get("acme")).toBe("none");
    expect(presence.has("not-a-company")).toBe(false);
  });
});
