import { describe, expect, it } from "vitest";
import { createCompanyDirectory, createDirectoryListing } from "./companyDirectory";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";

// READY-probe-directory (2 Jan 2027): /api/health/ready reads the directory twice per probe, and every monitor hits that
// route continuously. These tests hold that the two whole-table reads happen at most once per bound per process, that
// nothing derived from them changed, and that presence is still read live.

const record = (id: number, slug: string, sortOrder: number, status: "listed" | "hidden" = "listed"): CompanyRecord => ({
  id, slug, name: slug.replace(/-/g, " "), initials: slug.slice(0, 2).toUpperCase(), industry: "Technology",
  location: "Global", functions: JSON.stringify(["Engineering"]), blurb: `About ${slug}.`,
  status, sortOrder, updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});
const domain = (companyId: number, value: string, isPrimary = true): CompanyDomainRecord => ({ companyId, domain: value, isPrimary });

const RECORDS: CompanyRecord[] = [record(1, "acme", 10), record(2, "globex", 20), record(3, "hidden-co", 30, "hidden")];
const DOMAINS: CompanyDomainRecord[] = [domain(1, "acme.com"), domain(2, "globex.com"), domain(3, "hidden.example")];
const CANDIDATES = [{ userId: 7, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-12-20T00:00:00.000Z"), workEmailBouncedAt: null, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false }];

function fakeSource() {
  const calls = { companies: 0, domains: 0, candidates: 0, allocated: 0 };
  let fail = false;
  const source: CompanyDirectorySource = {
    loadCompanies: async () => { calls.companies += 1; if (fail) throw new Error("companies read failed"); return RECORDS.map(row => ({ ...row })); },
    loadDomains: async () => { calls.domains += 1; return DOMAINS.map(row => ({ ...row })); },
    loadReferrerCandidates: async () => { calls.candidates += 1; return CANDIDATES.map(row => ({ ...row })); },
    loadAllocatedSlotCounts: async () => { calls.allocated += 1; return new Map<number, number>(); },
  };
  return { source, calls, breakNextReads: () => { fail = true; }, fixReads: () => { fail = false; } };
}

describe("directory listing cache in the company directory", () => {
  it("reads the two whole tables once for a burst of readiness-shaped reads", async () => {
    const { source, calls } = fakeSource();
    const directory = createCompanyDirectory(source, createDirectoryListing(async () => source, { maxAgeMs: 60_000, log: () => undefined }));
    // The readiness probe's own sequence: the public list, then one company entry.
    for (let i = 0; i < 10; i += 1) {
      await directory.list();
      await directory.get("acme");
    }
    expect(calls.companies).toBe(1);
    expect(calls.domains).toBe(1);
  });

  it("still reads referrer rows for every presence question", async () => {
    const { source, calls } = fakeSource();
    const directory = createCompanyDirectory(source, createDirectoryListing(async () => source, { maxAgeMs: 60_000, log: () => undefined }));
    await directory.list();
    await directory.presenceForDomain("acme.com");
    await directory.presenceForDomain("acme.com");
    await directory.presenceForDomain("globex.com");
    // Presence is the part that changes with member activity, so it is read every time; the directory read stays one.
    expect(calls.candidates).toBe(3);
    expect(calls.companies).toBe(1);
  });

  it("answers the same list and entry a caller got before the cache", async () => {
    const cached = fakeSource();
    const uncached = fakeSource();
    const withCache = createCompanyDirectory(cached.source, createDirectoryListing(async () => cached.source, { maxAgeMs: 60_000, log: () => undefined }));
    // maxAgeMs 0 means every read is a fresh pair of table reads: the behaviour before this change.
    const withoutCache = createCompanyDirectory(uncached.source, createDirectoryListing(async () => uncached.source, { maxAgeMs: 0, log: () => undefined }));
    expect(await withCache.list()).toEqual(await withoutCache.list());
    expect(await withCache.get("acme")).toEqual(await withoutCache.get("acme"));
    expect(await withCache.publicListWithTag()).toEqual(await withoutCache.publicListWithTag());
    // A hidden company is still not in the public list.
    expect((await withCache.list()).companies.map(company => company.slug)).toEqual(["acme", "globex"]);
  });

  it("re-reads after the bound", async () => {
    let nowMs = 9_000_000;
    const { source, calls } = fakeSource();
    const directory = createCompanyDirectory(source, createDirectoryListing(async () => source, { maxAgeMs: 1_000, now: () => nowMs, log: () => undefined }));
    await directory.list();
    nowMs += 999;
    await directory.list();
    expect(calls.companies).toBe(1);
    nowMs += 1;
    await directory.list();
    expect(calls.companies).toBe(2);
  });

  it("refuses to answer from a listing older than the bound when the refresh fails", async () => {
    let nowMs = 9_000_000;
    const fake = fakeSource();
    const listing = createDirectoryListing(async () => fake.source, { maxAgeMs: 1_000, now: () => nowMs, log: () => undefined });
    const directory = createCompanyDirectory(fake.source, listing);
    expect((await directory.list()).companies.length).toBe(2);
    nowMs += 1_001;
    fake.breakNextReads();
    // The readiness probe answers "not ready" on this, which is the point: an old company list must not be served.
    await expect(directory.list()).rejects.toThrow("companies read failed");
    fake.fixReads();
    expect((await directory.list()).companies.length).toBe(2);
  });

  it("drops the listing on invalidate so an admin write does not wait out the bound", async () => {
    const { source, calls } = fakeSource();
    const listing = createDirectoryListing(async () => source, { maxAgeMs: 60_000, log: () => undefined });
    const directory = createCompanyDirectory(source, listing);
    await directory.list();
    listing.invalidate();
    await directory.list();
    expect(calls.companies).toBe(2);
  });
});
