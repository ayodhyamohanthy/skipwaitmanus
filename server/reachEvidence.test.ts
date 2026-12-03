// REACH-backend (D-429): company re-resolution, real supply evidence and the current-presence outreach list.
import { describe, expect, it, vi } from "vitest";
import { reachReportSchema } from "../shared/reach";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord, ReferrerCandidate } from "./companyDirectorySource";
import { loadReachDirectory, measureReachEvidence, rankReachOutreach, ReachDirectoryUnavailableError, resolveReachCompany, type ReachDirectory } from "./reachEvidence";

const record = (id: number, slug: string, name: string, status: "listed" | "hidden" = "listed"): CompanyRecord => ({
  id, slug, name, initials: name.slice(0, 2), industry: "Technology", location: "Global", functions: "[]", blurb: "", status, sortOrder: id, updatedAt: new Date("2026-11-01T00:00:00.000Z"),
});
const records = [record(1, "acme", "Acme"), record(2, "globex", "Globex"), record(3, "skipwait", "SkipWait"), record(4, "hidden", "Hidden Co", "hidden"), record(5, "initech", "Initech"), record(6, "wayne", "Wayne")];
const domains: CompanyDomainRecord[] = [
  { companyId: 1, domain: "ACME.com", isPrimary: true }, { companyId: 1, domain: "acme.io", isPrimary: false },
  { companyId: 2, domain: "globex.com", isPrimary: true }, { companyId: 3, domain: "skipwait.me", isPrimary: true },
  { companyId: 4, domain: "hidden.example", isPrimary: true }, { companyId: 5, domain: "initech.com", isPrimary: true },
  { companyId: 6, domain: "wayne.com", isPrimary: true }, { companyId: 6, domain: "reviewer.skipwait.me", isPrimary: false },
];
const verified = new Date("2026-11-01T00:00:00.000Z");
const referrer = (userId: number, workEmailDomain: string, over: Partial<ReferrerCandidate> = {}): ReferrerCandidate => ({
  userId, accountType: "referrer", workEmailDomain, workEmailVerifiedAt: verified, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false, ...over,
});

function source(candidates: ReferrerCandidate[] = [], allocated: Record<number, number> = {}, fail: Partial<Record<keyof CompanyDirectorySource, boolean>> = {}) {
  const calls = { candidates: [] as string[][], allocated: [] as number[][] };
  const value: CompanyDirectorySource = {
    loadCompanies: async () => { if (fail.loadCompanies) throw new Error("SELECT * FROM companies -- secret"); return records; },
    loadDomains: async () => { if (fail.loadDomains) throw new Error("domains down"); return domains; },
    loadReferrerCandidates: async wanted => { calls.candidates.push([...wanted]); if (fail.loadReferrerCandidates) throw new Error("candidates down"); return candidates.filter(candidate => wanted.includes(candidate.workEmailDomain ?? "")); },
    loadAllocatedSlotCounts: async ids => { calls.allocated.push([...ids]); if (fail.loadAllocatedSlotCounts) throw new Error("slots down"); return new Map(ids.map(id => [id, allocated[id] ?? 0])); },
  };
  return { value, calls };
}
const OPERATOR = ["skipwait.me"];
const directoryOf = async (candidates: ReferrerCandidate[] = [], allocated: Record<number, number> = {}) => {
  const fake = source(candidates, allocated);
  return { directory: await loadReachDirectory(fake.value, OPERATOR), fake };
};

describe("loadReachDirectory", () => {
  it("keeps listed companies with normalized domains, primary first", async () => {
    const { directory } = await directoryOf();
    expect(directory.companies.map(company => company.slug)).toEqual(["acme", "globex", "skipwait", "initech", "wayne"]);
    expect(directory.companies[0]?.primaryDomain).toBe("acme.com");
    expect(directory.companies[0]?.domains.map(row => row.domain)).toEqual(["acme.com", "acme.io"]);
  });
  it.each(["loadCompanies", "loadDomains"] as const)("refuses to measure when %s fails, without leaking the cause", async method => {
    const error = await loadReachDirectory(source([], {}, { [method]: true }).value, OPERATOR).catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(ReachDirectoryUnavailableError);
    expect(String(error)).not.toMatch(/SELECT|secret|down/);
  });
});

describe("resolveReachCompany", () => {
  it("re-resolves picks against the current directory", async () => {
    const { directory } = await directoryOf();
    expect(resolveReachCompany(directory, { kind: "directory", slug: "acme" })).toMatchObject({ kind: "directory", companyKey: "directory:acme" });
    expect(resolveReachCompany(directory, { kind: "directory", slug: "hidden" })).toEqual({ kind: "unlisted" });
    expect(resolveReachCompany(directory, { kind: "directory", slug: "gone" })).toEqual({ kind: "unlisted" });
    expect(resolveReachCompany(directory, { kind: "discovered", domain: "umbrella.com" })).toEqual({ kind: "discovered", companyKey: "discovered:umbrella.com", domain: "umbrella.com" });
  });
  it("uses the directory key for a discovered domain promoted since, across aliases and subdomains", async () => {
    const { directory } = await directoryOf();
    expect(resolveReachCompany(directory, { kind: "discovered", domain: "acme.io" })).toMatchObject({ companyKey: "directory:acme" });
    expect(resolveReachCompany(directory, { kind: "discovered", domain: "careers.acme.com" })).toMatchObject({ companyKey: "directory:acme" });
  });
  it("never measures the operator's own company", async () => {
    const { directory } = await directoryOf();
    expect(resolveReachCompany(directory, { kind: "directory", slug: "skipwait" })).toEqual({ kind: "operator" });
    expect(resolveReachCompany(directory, { kind: "discovered", domain: "skipwait.me" })).toEqual({ kind: "operator" });
  });
});

describe("measureReachEvidence", () => {
  const evidence = async (candidates: ReferrerCandidate[], allocated: Record<number, number> = {}, fail: Partial<Record<keyof CompanyDirectorySource, boolean>> = {}, slug = "acme") => {
    const { directory } = await directoryOf();
    const resolved = resolveReachCompany(directory, { kind: "directory", slug });
    if (resolved.kind !== "directory") throw new Error("fixture");
    return measureReachEvidence(source(candidates, allocated, fail).value, directory, resolved);
  };
  it("is reachable when one real employee on any domain is open now", async () => {
    expect(await evidence([referrer(10, "acme.io")])).toBe("reachable");
  });
  it.each([
    ["paused", [referrer(10, "acme.com", { paused: true })], {}],
    ["full", [referrer(10, "acme.com")], { 10: 3 }],
    ["zero capacity", [referrer(10, "acme.com", { referralCapacity: 0 })], {}],
  ])("keeps a %s employee present but not reachable", async (_label, candidates, allocated) => {
    expect(await evidence(candidates, allocated)).toBe("present_unavailable");
  });
  it.each([
    ["no employee", []],
    ["a suspended account", [referrer(10, "acme.com", { userSuspended: true })]],
    ["a suspended person", [referrer(10, "acme.com", { personSuspended: true })]],
    ["an unverified email", [referrer(10, "acme.com", { workEmailVerifiedAt: null })]],
    ["a seeker profile", [referrer(10, "acme.com", { accountType: "job_seeker" })]],
  ])("records none for %s", async (_label, candidates) => {
    expect(await evidence(candidates)).toBe("none");
  });
  it("never counts the sandbox referrer as real supply, even on a listed alias", async () => {
    const fake = source([referrer(11, "reviewer.skipwait.me")]);
    const directory = await loadReachDirectory(fake.value, ["operator.example"]);
    const resolved = resolveReachCompany(directory, { kind: "directory", slug: "wayne" });
    if (resolved.kind !== "directory") throw new Error("fixture");
    expect(await measureReachEvidence(fake.value, directory, resolved)).toBe("none");
  });
  it("treats a company on an operator subdomain as the operator", async () => {
    const { directory } = await directoryOf();
    expect(resolveReachCompany(directory, { kind: "directory", slug: "wayne" })).toEqual({ kind: "operator" });
  });
  it.each(["loadReferrerCandidates", "loadAllocatedSlotCounts"] as const)("is unknown, never none, when %s fails", async method => {
    expect(await evidence([referrer(10, "acme.com")], {}, { [method]: true })).toBe("unknown");
  });
  it("gives a discovered company no directory supply without reading referrers", async () => {
    const { directory, fake } = await directoryOf([referrer(10, "umbrella.com")]);
    const resolved = resolveReachCompany(directory, { kind: "discovered", domain: "umbrella.com" });
    if (resolved.kind !== "discovered") throw new Error("fixture");
    expect(await measureReachEvidence(fake.value, directory, resolved)).toBe("none");
    expect(fake.calls.candidates).toEqual([]);
  });
});

describe("rankReachOutreach", () => {
  const totals = [
    { companyKey: "directory:globex", resolvedSearches: 4, noReferrerSearches: 4 },
    { companyKey: "discovered:umbrella.com", resolvedSearches: 4, noReferrerSearches: 4 },
    { companyKey: "directory:acme", resolvedSearches: 2, noReferrerSearches: 1 },
    { companyKey: "discovered:acme.io", resolvedSearches: 3, noReferrerSearches: 3 },
    { companyKey: "directory:initech", resolvedSearches: 9, noReferrerSearches: 0 },
    { companyKey: "directory:skipwait", resolvedSearches: 50, noReferrerSearches: 50 },
    { companyKey: "directory:hidden", resolvedSearches: 7, noReferrerSearches: 7 },
    { companyKey: "directory:wayne", resolvedSearches: 8, noReferrerSearches: 8 },
  ];
  it("coalesces aliases onto the current company, drops present ones, and ranks by count then key", async () => {
    const { directory, fake } = await directoryOf([referrer(10, "initech.com", { paused: true })]);
    const outreach = await rankReachOutreach(fake.value, directory, totals);
    expect(outreach).toEqual({ state: "ok", companies: [
      { companyKey: "directory:acme", companyName: "Acme", companySlug: "acme", domain: "acme.com", resolvedSearches: 5, noReferrerSearches: 4 },
      { companyKey: "directory:globex", companyName: "Globex", companySlug: "globex", domain: "globex.com", resolvedSearches: 4, noReferrerSearches: 4 },
      { companyKey: "discovered:umbrella.com", companyName: "umbrella.com", companySlug: null, domain: "umbrella.com", resolvedSearches: 4, noReferrerSearches: 4 },
    ] });
  });
  it("removes a company the moment a real employee joins, whatever its history", async () => {
    const { directory, fake } = await directoryOf([referrer(12, "globex.com")]);
    const outreach = await rankReachOutreach(fake.value, directory, totals);
    expect(outreach.state === "ok" && outreach.companies.map(company => company.companyKey)).not.toContain("directory:globex");
  });
  it("says unavailable, never an empty list, when current presence cannot be read", async () => {
    const { directory } = await directoryOf();
    expect(await rankReachOutreach(source([], {}, { loadReferrerCandidates: true }).value, directory, totals)).toEqual({ state: "unavailable" });
  });
  it("caps the list at 25 and keeps it valid for the report contract", async () => {
    const { directory, fake } = await directoryOf();
    const many = Array.from({ length: 30 }, (_, index) => ({ companyKey: `discovered:company${String(index).padStart(2, "0")}.com`, resolvedSearches: 1, noReferrerSearches: 1 }));
    const outreach = await rankReachOutreach(fake.value, directory, many);
    if (outreach.state !== "ok") throw new Error("expected a list");
    expect(outreach.companies).toHaveLength(25);
    expect(outreach.companies[0]?.companyKey).toBe("discovered:company00.com");
    const report = { version: 1, generatedAt: "2026-12-01T12:00:00.000Z", weekStart: "2026-11-30", weekEndExclusive: "2026-12-01T12:00:00.000Z", collectionStartedAt: "2026-11-30T00:00:00.000Z",
      resolvedSearches: 30, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 30, unknownSearches: 0, reach: 0, reachLowerBound: 0, reachUpperBound: 0,
      dailySignedInSearchers: [], outreachState: "ok", topCompaniesWithoutReferrers: outreach.companies };
    expect(reachReportSchema.safeParse(report).success).toBe(true);
  });
  it("reads presence once for all observed directory companies", async () => {
    const { directory, fake } = await directoryOf();
    const spy = vi.spyOn(fake.value, "loadReferrerCandidates");
    await rankReachOutreach(fake.value, directory, totals);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("evidence fixtures", () => {
  it("never treats a directory without any listed company as supply", async () => {
    const empty: ReachDirectory = { companies: [], operatorDomains: OPERATOR };
    expect(resolveReachCompany(empty, { kind: "directory", slug: "acme" })).toEqual({ kind: "unlisted" });
  });
});
