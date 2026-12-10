import { describe, expect, it } from "vitest";
import { DEFAULT_REFERRAL_CAPACITY, isOpenReferrer, isVerifiedEmployeeOfCompany, referralCapacityRemaining, type ReferrerAvailability } from "./referrerAvailability";

const VERIFIED_AT = new Date("2026-12-01T00:00:00.000Z");
const FAMILY = ["brand.example", "legacy-brand.example", "jobs.brand.example"] as const;
const employee = (patch: Partial<ReferrerAvailability> = {}): ReferrerAvailability => ({ accountType: "referrer", workEmailDomain: "brand.example", workEmailVerifiedAt: VERIFIED_AT, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false, ...patch });

describe("exact company domain verification", () => {
  it.each(FAMILY)("accepts the explicitly registered %s domain", workEmailDomain => {
    const candidate = employee({ workEmailDomain });
    expect(isVerifiedEmployeeOfCompany(candidate, FAMILY)).toBe(true);
    expect(isOpenReferrer(candidate, FAMILY, 0)).toBe(true);
    expect(candidate.workEmailDomain).toBe(workEmailDomain);
  });

  it("normalizes both candidate and family members without rewriting either", () => {
    const candidate = employee({ workEmailDomain: "  LEGACY-BRAND.EXAMPLE " });
    const domains: readonly string[] = [" BRAND.EXAMPLE ", " legacy-brand.EXAMPLE ", "legacy-brand.example"];
    expect(isVerifiedEmployeeOfCompany(candidate, domains)).toBe(true);
    expect(isOpenReferrer(candidate, domains, 0)).toBe(true);
    expect(candidate.workEmailDomain).toBe("  LEGACY-BRAND.EXAMPLE ");
    expect(domains).toEqual([" BRAND.EXAMPLE ", " legacy-brand.EXAMPLE ", "legacy-brand.example"]);
  });

  it.each(["unrelated.example", "unlisted.brand.example", "brand.example.attacker.example", "notbrand.example", "legacy-brand.example.attacker.example"])("denies %s even when its suffix resembles a listed domain", workEmailDomain => {
    const candidate = employee({ workEmailDomain });
    expect(isVerifiedEmployeeOfCompany(candidate, FAMILY)).toBe(false);
    expect(isOpenReferrer(candidate, FAMILY, 0)).toBe(false);
  });

  it("accepts no employee when the family list is empty", () => {
    expect(isVerifiedEmployeeOfCompany(employee(), [])).toBe(false);
    expect(isOpenReferrer(employee(), [], 0)).toBe(false);
  });

  it.each([
    { label: "unverified", patch: { workEmailVerifiedAt: null } },
    { label: "a seeker", patch: { accountType: "job_seeker" } },
    { label: "missing an account type", patch: { accountType: null } },
    { label: "missing a work domain", patch: { workEmailDomain: null } },
  ] satisfies ReadonlyArray<{ label: string; patch: Partial<ReferrerAvailability> }>)("denies a profile that is $label", ({ patch }) => {
    expect(isVerifiedEmployeeOfCompany(employee(patch), FAMILY)).toBe(false);
    expect(isOpenReferrer(employee(patch), FAMILY, 0)).toBe(false);
  });

  it.each([
    { workEmailDomain: "brand.example", companyDomain: " BRAND.EXAMPLE ", expected: true },
    { workEmailDomain: " BRAND.EXAMPLE ", companyDomain: "brand.example", expected: true },
    { workEmailDomain: "legacy-brand.example", companyDomain: "brand.example", expected: false },
    { workEmailDomain: "jobs.brand.example", companyDomain: "brand.example", expected: false },
    { workEmailDomain: "unrelated.example", companyDomain: "brand.example", expected: false },
  ])("preserves the existing string check for $workEmailDomain against $companyDomain", ({ workEmailDomain, companyDomain, expected }) => {
    const candidate = employee({ workEmailDomain });
    expect(isVerifiedEmployeeOfCompany(candidate, companyDomain)).toBe(expected);
    expect(isOpenReferrer(candidate, companyDomain, 0)).toBe(expected);
  });
});

describe("availability preserves all existing gates for a domain family", () => {
  it.each([
    { label: "paused", patch: { paused: true }, allocated: 0 },
    { label: "account suspended", patch: { userSuspended: true }, allocated: 0 },
    { label: "canonical person suspended", patch: { personSuspended: true }, allocated: 0 },
    { label: "full", patch: { referralCapacity: 2 }, allocated: 2 },
    { label: "over capacity", patch: { referralCapacity: 2 }, allocated: 3 },
    { label: "zero capacity", patch: { referralCapacity: 0 }, allocated: 0 },
  ] satisfies ReadonlyArray<{ label: string; patch: Partial<ReferrerAvailability>; allocated: number }>)("denies an employee who is $label without losing their verification", ({ patch, allocated }) => {
    const candidate = employee({ workEmailDomain: "legacy-brand.example", ...patch });
    expect(isVerifiedEmployeeOfCompany(candidate, FAMILY)).toBe(true);
    expect(isOpenReferrer(candidate, FAMILY, allocated)).toBe(false);
  });

  it("keeps the default capacity and nullable legacy preferences", () => {
    const candidate = employee({ workEmailDomain: "legacy-brand.example", referralCapacity: null, paused: null, userSuspended: null, personSuspended: null });
    expect(isOpenReferrer(candidate, FAMILY, DEFAULT_REFERRAL_CAPACITY - 1)).toBe(true);
    expect(isOpenReferrer(candidate, FAMILY, DEFAULT_REFERRAL_CAPACITY)).toBe(false);
    expect(referralCapacityRemaining(candidate, DEFAULT_REFERRAL_CAPACITY - 1)).toBe(1);
    expect(referralCapacityRemaining(candidate, DEFAULT_REFERRAL_CAPACITY + 1)).toBe(0);
  });
});
