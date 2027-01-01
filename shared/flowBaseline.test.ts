// D-494/D-724: the coverage rule excludes a stale or bounced referrer when the caller feeds it the shared
// REVERIFY_ENFORCE freshness predicate, matching routing so coverage counts never include supply that cannot act.
import { describe, expect, it } from "vitest";
import { companyDomainFamily, computeCoverageGaps, isVerifiedReferrerProfile, listCoverageGaps, summarizeCoverageGaps, type CoverageReferrerCandidate } from "./flowBaseline";

const base: CoverageReferrerCandidate = {
  accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-11-01T00:00:00Z"),
  userSuspended: false, personSuspended: false,
};

describe("D-494 verified coverage freshness", () => {
  it("excludes a referrer the caller marked stale with reverifyCurrent=false, keeps a current one", () => {
    expect(isVerifiedReferrerProfile(base)).toBe(true);
    expect(isVerifiedReferrerProfile({ ...base, reverifyCurrent: true })).toBe(true);
    expect(isVerifiedReferrerProfile({ ...base, reverifyCurrent: false })).toBe(false);
    expect(isVerifiedReferrerProfile({ ...base, accountType: "job_seeker", reverifyCurrent: false })).toBe(false);
  });
});

describe("D-828 listed company domain family", () => {
  const neutrinos = [
    { companyId: 3, domain: "neutrinos.com", isPrimary: true },
    { companyId: 3, domain: "goneutrinos.com", isPrimary: false },
  ];
  const verified = (domain: string): CoverageReferrerCandidate => ({ ...base, workEmailDomain: domain });
  const waiting = (companyDomain: string) => ({ companyDomain, status: "pending", referrerId: null });

  it("maps every exact registered domain of a listed company to its primary domain and never guesses siblings", () => {
    const family = companyDomainFamily(neutrinos);
    expect(family.get("neutrinos.com")).toBe("neutrinos.com");
    expect(family.get("goneutrinos.com")).toBe("neutrinos.com");
    // Suffix and subdomain guesses never match: only exact registered domains belong to the family.
    expect(family.get("sub.goneutrinos.com")).toBeUndefined();
    expect(family.get("notgoneutrinos.com")).toBeUndefined();
    expect(family.get("other.example")).toBeUndefined();
    // Normalisation: case and whitespace are the same registered domain.
    expect(companyDomainFamily([{ companyId: 4, domain: " Acme.COM ", isPrimary: true }, { companyId: 4, domain: "acme-alias.com", isPrimary: false }]).get("acme.com")).toBe("acme.com");
    // Without an explicit primary flag, the alphabetically first domain is the company key (same rule as routing).
    const unordered = companyDomainFamily([{ companyId: 5, domain: "z.example" }, { companyId: 5, domain: "a.example" }]);
    expect(unordered.get("z.example")).toBe("a.example");
    expect(unordered.get("a.example")).toBe("a.example");
    // A domain claimed by two companies is ambiguous and stays a singleton, never guessed to a family.
    const ambiguous = companyDomainFamily([
      { companyId: 6, domain: "shared.example", isPrimary: true },
      { companyId: 6, domain: "sixth.example" },
      { companyId: 7, domain: "shared.example", isPrimary: true },
    ]);
    expect(ambiguous.get("shared.example")).toBeUndefined();
    expect(ambiguous.get("sixth.example")).toBe("sixth.example");
  });

  it("counts coverage and waiting across a listed family and falls back to today's exact-domain result without the input", () => {
    const referrers = [verified("neutrinos.com")];
    const requests = [waiting("goneutrinos.com"), waiting("goneutrinos.com"), waiting("neutrinos.com")];

    // The family has a verified referrer on its primary domain: an alias-domain ask is covered, never a false gap.
    expect(computeCoverageGaps(referrers, requests, [], 12, neutrinos)).toEqual([]);
    expect(listCoverageGaps(referrers, requests, [], neutrinos)).toEqual([]);
    // The existing 3-argument call keeps exact-domain behaviour.
    expect(computeCoverageGaps(referrers, requests, [])).toEqual([
      { companyDomain: "goneutrinos.com", waitingRequests: 2, verifiedCoverage: 0 },
    ]);
  });

  it("keys a real family gap by the primary domain and sums waiting requests across the family", () => {
    const family = [
      { companyId: 7, domain: "acme.example", isPrimary: true },
      { companyId: 7, domain: "acme-old.example", isPrimary: false },
    ];
    const requests = [waiting("acme-old.example"), waiting("acme-old.example"), waiting("acme.example")];
    expect(computeCoverageGaps([], requests, [], 12, family)).toEqual([
      { companyDomain: "acme.example", waitingRequests: 3, verifiedCoverage: 0 },
    ]);
  });
});

describe("D-820 coverage gaps summary", () => {
  const requests = Array.from({ length: 15 }, (_, index) => ({ companyDomain: `gap${String(index + 1).padStart(2, "0")}.example`, status: "pending", referrerId: null }));

  it("lists every uncovered company before the top-12 slice and summarizes the total", () => {
    expect(listCoverageGaps([], requests, [])).toHaveLength(15);
    expect(computeCoverageGaps([], requests, [])).toHaveLength(12);
    expect(summarizeCoverageGaps([], requests, [])).toEqual({ totalCompanies: 15, shownCompanies: 12 });
  });

  it("keeps the operator, suspended/admin and covered-company exclusions in the full list", () => {
    const operator = ["skipwait.me"];
    const referrers: CoverageReferrerCandidate[] = [{ ...base, workEmailDomain: "covered.example" }];
    const mixed = [
      ...requests,
      { companyDomain: "skipwait.me", status: "pending", referrerId: null },
      { companyDomain: "covered.example", status: "pending", referrerId: null },
      { companyDomain: "admin.example", status: "pending", referrerId: null, role: "admin", userSuspended: false, personSuspended: false },
      { companyDomain: "suspended.example", status: "pending", referrerId: null, role: "user", userSuspended: true, personSuspended: false },
    ];
    const all = listCoverageGaps(referrers, mixed, operator);
    expect(all).toHaveLength(15);
    for (const excluded of ["skipwait.me", "covered.example", "admin.example", "suspended.example"]) {
      expect(all.map(row => row.companyDomain)).not.toContain(excluded);
    }
    expect(summarizeCoverageGaps(referrers, mixed, operator)).toEqual({ totalCompanies: 15, shownCompanies: 12 });
  });
});

describe("operator-email seeker accounts are not demand (D-900000000000)", () => {
  it("excludes an operator-domain account's waiting request from coverage gaps", () => {
    const operator = ["skipwait.me", "reviewer.skipwait.me"];
    const requests = [
      { companyDomain: "acme.example", status: "pending", referrerId: null, email: "seeker@acme.com" },
      { companyDomain: "acme.example", status: "pending", referrerId: null, email: "ops@skipwait.me" },
      { companyDomain: "acme.example", status: "pending", referrerId: null, email: "qa@reviewer.skipwait.me" },
      { companyDomain: "acme.example", status: "pending", referrerId: null, email: "sub@careers.skipwait.me" },
      { companyDomain: "acme.example", status: "pending", referrerId: null },
    ];
    expect(listCoverageGaps([], requests, operator)).toEqual([{ companyDomain: "acme.example", waitingRequests: 2, verifiedCoverage: 0 }]);
    // Without operator domains the email is ignored, exactly as before.
    expect(listCoverageGaps([], requests, [])).toEqual([{ companyDomain: "acme.example", waitingRequests: 5, verifiedCoverage: 0 }]);
  });
});

describe("operator-domain subdomains are not external supply (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000)", () => {
  it("keeps a company whose only verified referrer is on an operator subdomain in the coverage gaps list", () => {
    const operator = ["skipwait.me", "reviewer.skipwait.me"];
    const referrers: CoverageReferrerCandidate[] = [
      { ...base, workEmailDomain: "careers.skipwait.me" },
      { ...base, workEmailDomain: "qa.reviewer.skipwait.me" },
    ];
    const requests = [
      { companyDomain: "careers.skipwait.me", status: "pending", referrerId: null },
      { companyDomain: "qa.reviewer.skipwait.me", status: "pending", referrerId: null },
    ];
    // Before the fix each operator-subdomain referrer counted as external coverage (verifiedCoverage 1, row filtered out).
    expect(listCoverageGaps(referrers, requests, operator)).toEqual([
      { companyDomain: "careers.skipwait.me", waitingRequests: 1, verifiedCoverage: 0 },
      { companyDomain: "qa.reviewer.skipwait.me", waitingRequests: 1, verifiedCoverage: 0 },
    ]);
  });
});
