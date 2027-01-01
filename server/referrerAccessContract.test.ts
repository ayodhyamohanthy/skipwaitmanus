import { describe, expect, it } from "vitest";
import { isVerifiedReferrer, referrerAccessResponseSchema, type ReferrerAccessResponse } from "../shared/referrerAccess";

const verified: ReferrerAccessResponse = { verifiedCompanyAccess: true, workEmailDomain: "skipwait.me", companyName: "skipwait.me", companyInitials: "SW" };

describe("referrer access contract", () => {
  it("round-trips the server response unchanged", () => {
    expect(referrerAccessResponseSchema.parse(JSON.parse(JSON.stringify(verified)))).toEqual(verified);
    const unverified: ReferrerAccessResponse = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
    expect(referrerAccessResponseSchema.parse(unverified)).toEqual(unverified);
  });

  it("reads absent directory and domain fields as null and drops unknown fields", () => {
    expect(referrerAccessResponseSchema.parse({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", extra: "ignored" })).toEqual({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: null, companyInitials: null });
    expect(referrerAccessResponseSchema.parse({ verifiedCompanyAccess: false })).toEqual({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
  });

  // BUG-3154: the optional Open to referrals verdict rides the same answer only when the server sent it.
  it("round-trips the Open to referrals verdict, keeps it absent when unsent, and never reads it true unverified", () => {
    const allowed: ReferrerAccessResponse = { ...verified, openReferralsAvailable: true };
    expect(referrerAccessResponseSchema.parse(JSON.parse(JSON.stringify(allowed)))).toEqual(allowed);
    const denied: ReferrerAccessResponse = { ...verified, openReferralsAvailable: false };
    expect(referrerAccessResponseSchema.parse(denied)).toEqual(denied);
    expect(referrerAccessResponseSchema.parse(verified)).toEqual(verified);
    expect(referrerAccessResponseSchema.safeParse({ ...verified, openReferralsAvailable: "yes" }).success).toBe(false);
    expect(referrerAccessResponseSchema.parse({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, openReferralsAvailable: true })).toEqual({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, openReferralsAvailable: false });
  });

  // BUG-3347: the optional candidate-search verdict uses the same strict optional shape.
  it("round-trips the candidate-search verdict, keeps it absent when unsent, and never reads it true unverified", () => {
    const allowed: ReferrerAccessResponse = { ...verified, referrerSearchAvailable: true };
    expect(referrerAccessResponseSchema.parse(JSON.parse(JSON.stringify(allowed)))).toEqual(allowed);
    const denied: ReferrerAccessResponse = { ...verified, referrerSearchAvailable: false };
    expect(referrerAccessResponseSchema.parse(denied)).toEqual(denied);
    expect(referrerAccessResponseSchema.safeParse({ ...verified, referrerSearchAvailable: "yes" }).success).toBe(false);
    expect(referrerAccessResponseSchema.parse({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, referrerSearchAvailable: true })).toEqual({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, referrerSearchAvailable: false });
  });

  // D-31000: the server's work-email freshness verdict rides the answer only when sent and is never true unverified.
  it("round-trips the re-verify verdict, keeps it absent when unsent, and never reads it true unverified", () => {
    const required: ReferrerAccessResponse = { ...verified, reverifyRequired: true };
    expect(referrerAccessResponseSchema.parse(JSON.parse(JSON.stringify(required)))).toEqual(required);
    const current: ReferrerAccessResponse = { ...verified, reverifyRequired: false };
    expect(referrerAccessResponseSchema.parse(current)).toEqual(current);
    expect(referrerAccessResponseSchema.parse(verified)).toEqual(verified);
    expect(referrerAccessResponseSchema.safeParse({ ...verified, reverifyRequired: "yes" }).success).toBe(false);
    expect(referrerAccessResponseSchema.parse({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, reverifyRequired: true })).toEqual({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null, reverifyRequired: false });
  });

  it("rejects a payload that does not say whether access is verified, instead of reading it as not verified", () => {
    expect(referrerAccessResponseSchema.safeParse({}).success).toBe(false);
    expect(referrerAccessResponseSchema.safeParse({ requests: [] }).success).toBe(false);
    expect(referrerAccessResponseSchema.safeParse({ error: "Sign in with your company email to continue" }).success).toBe(false);
    expect(referrerAccessResponseSchema.safeParse({ verifiedCompanyAccess: "true", workEmailDomain: "acme.com" }).success).toBe(false);
    expect(referrerAccessResponseSchema.safeParse({ verifiedCompanyAccess: true, workEmailDomain: 7 }).success).toBe(false);
    expect(referrerAccessResponseSchema.safeParse({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyInitials: "TOOLONG" }).success).toBe(false);
  });

  it("counts a referrer as verified only when the server granted access for a company domain", () => {
    expect(isVerifiedReferrer(verified)).toBe(true);
    expect(isVerifiedReferrer({ verifiedCompanyAccess: false, workEmailDomain: "skipwait.me" })).toBe(false);
    expect(isVerifiedReferrer({ verifiedCompanyAccess: true, workEmailDomain: null })).toBe(false);
    expect(isVerifiedReferrer({ verifiedCompanyAccess: true, workEmailDomain: "" })).toBe(false);
    expect(isVerifiedReferrer(null)).toBe(false);
    expect(isVerifiedReferrer(undefined)).toBe(false);
  });
});
