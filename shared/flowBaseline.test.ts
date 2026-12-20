// D-494/D-724: the coverage rule excludes a stale or bounced referrer when the caller feeds it the shared
// REVERIFY_ENFORCE freshness predicate, matching routing so coverage counts never include supply that cannot act.
import { describe, expect, it } from "vitest";
import { computeCoverageGaps, isVerifiedReferrerProfile, listCoverageGaps, summarizeCoverageGaps, type CoverageReferrerCandidate } from "./flowBaseline";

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
