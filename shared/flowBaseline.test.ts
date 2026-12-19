// D-494/D-724: the coverage rule excludes a stale or bounced referrer when the caller feeds it the shared
// REVERIFY_ENFORCE freshness predicate, matching routing so coverage counts never include supply that cannot act.
import { describe, expect, it } from "vitest";
import { isVerifiedReferrerProfile, type CoverageReferrerCandidate } from "./flowBaseline";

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
