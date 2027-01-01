import { describe, expect, it } from "vitest";
import { createDirectorySnapshotLoader } from "./search";
import { assembleCompanies, computePresentCompanyIds } from "./companyDirectory";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";

// DIRECTORY-list-cache (2 Jan 2027): the loader that search now uses must answer exactly what the uncached read answered,
// and must stop reading the two whole directory tables per search. These tests hold both halves: the equality against a
// direct assembly on the same source, and the read counts that make the pool fix real.

const company = (id: number, slug: string, sortOrder: number, status: "listed" | "hidden" = "listed"): CompanyRecord => ({
  id, slug, name: slug.replace(/-/g, " "), initials: slug.slice(0, 2).toUpperCase(), industry: "Technology",
  location: "Global", functions: JSON.stringify(["Engineering", "Product"]), blurb: `About ${slug}.`,
  status, sortOrder, updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});
const domain = (companyId: number, value: string, isPrimary = true): CompanyDomainRecord => ({ companyId, domain: value, isPrimary });

const RECORDS: CompanyRecord[] = [company(1, "acme", 10), company(2, "globex", 20), company(3, "hidden-co", 30, "hidden")];
const DOMAINS: CompanyDomainRecord[] = [domain(1, "acme.com"), domain(1, "acme.co.uk", false), domain(2, "globex.com"), domain(3, "hidden.example")];
const CANDIDATES = [{ userId: 7, accountType: "referrer" as const, workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-12-20T00:00:00.000Z"), workEmailBouncedAt: null, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false }];

function fakeSource(overrides: Partial<CompanyDirectorySource> = {}) {
  const calls = { companies: 0, domains: 0, candidates: 0 };
  const source: CompanyDirectorySource = {
    loadCompanies: async () => { calls.companies += 1; return RECORDS.map(row => ({ ...row })); },
    loadDomains: async () => { calls.domains += 1; return DOMAINS.map(row => ({ ...row })); },
    loadReferrerCandidates: async () => { calls.candidates += 1; return CANDIDATES.map(row => ({ ...row })); },
    loadAllocatedSlotCounts: async () => new Map<number, number>(),
    ...overrides,
  };
  return { source, calls };
}

/** The read this loader replaced: both whole tables on every call. */
const directSnapshot = (nowMs: number) => {
  const listed = RECORDS.filter(record => record.status === "listed");
  const ids = new Set(listed.map(record => record.id));
  const own = DOMAINS.filter(row => ids.has(row.companyId));
  return { companies: assembleCompanies(listed, own, new Set<number>()), presentIds: computePresentCompanyIds(own, CANDIDATES, nowMs) };
};

describe("directory snapshot loader", () => {
  it("answers exactly what the uncached read answered", async () => {
    const { source } = fakeSource();
    const loader = createDirectorySnapshotLoader(async () => source, { maxAgeMs: 60_000, log: () => undefined });
    const nowMs = Date.now();
    const cached = await loader.load();
    const direct = directSnapshot(nowMs);
    expect(cached.companies).toEqual(direct.companies);
    expect(Array.from(cached.presentIds).sort()).toEqual(Array.from(direct.presentIds).sort());
    // A hidden company is not in the answer, which is the same rule the direct read applied.
    expect(cached.companies.map(row => row.slug)).toEqual(["acme", "globex"]);
  });

  it("reads the two whole tables once for a burst of searches, and the referrer rows every time", async () => {
    const { source, calls } = fakeSource();
    const loader = createDirectorySnapshotLoader(async () => source, { maxAgeMs: 60_000, log: () => undefined });
    const answers = await Promise.all(Array.from({ length: 30 }, () => loader.load()));
    expect(answers.every(answer => answer.companies.length === 2)).toBe(true);
    // The pool arithmetic the row is about: thirty searches used to mean ninety acquisitions.
    expect(calls.companies).toBe(1);
    expect(calls.domains).toBe(1);
    // Presence is not cached: the referrer read still happens for every search.
    expect(calls.candidates).toBe(30);
    expect(loader.state().loads).toBe(1);
  });

  it("re-reads the tables after the bound and after an invalidate", async () => {
    let nowMs = 5_000_000;
    const { source, calls } = fakeSource();
    const loader = createDirectorySnapshotLoader(async () => source, { maxAgeMs: 1_000, now: () => nowMs, log: () => undefined });
    await loader.load();
    nowMs += 999;
    await loader.load();
    expect(calls.companies).toBe(1);
    nowMs += 1;
    await loader.load();
    expect(calls.companies).toBe(2);
    loader.invalidate();
    await loader.load();
    expect(calls.companies).toBe(3);
  });

  it("fails instead of answering from a directory older than the bound", async () => {
    let nowMs = 5_000_000;
    let fail = false;
    const base = fakeSource();
    const source: CompanyDirectorySource = {
      ...base.source,
      loadCompanies: async () => { if (fail) throw new Error("companies read failed"); return RECORDS.map(row => ({ ...row })); },
    };
    const loader = createDirectorySnapshotLoader(async () => source, { maxAgeMs: 1_000, now: () => nowMs, log: () => undefined });
    expect((await loader.load()).companies.length).toBe(2);
    nowMs += 1_001;
    fail = true;
    // A copy exists and is past the bound: the failure reaches the caller rather than the old directory being served.
    await expect(loader.load()).rejects.toThrow("companies read failed");
  });

  it("keeps the loader's own source resolution per call so a source that changes is picked up", async () => {
    const first = fakeSource();
    const second = fakeSource();
    let current = first.source;
    const loader = createDirectorySnapshotLoader(async () => current, { maxAgeMs: 1_000, now: () => 0, log: () => undefined });
    await loader.load();
    current = second.source;
    loader.invalidate();
    await loader.load();
    expect(first.calls.companies).toBe(1);
    expect(second.calls.companies).toBe(1);
  });
});
