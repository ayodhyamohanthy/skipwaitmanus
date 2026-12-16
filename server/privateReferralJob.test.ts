import { describe, expect, it } from "vitest";
import { isPrivateReferralJob, omitPrivateReferralFields } from "./privateReferralJob";

describe("isPrivateReferralJob", () => {
  it("uses the explicit privacy bit independently of presentation", () => {
    expect(isPrivateReferralJob({ title: "Staff Engineer", description: "Ordinary catalog snippet", isPrivateReferral: true })).toBe(true);
    expect(isPrivateReferralJob({ isPrivateReferral: true })).toBe(true);
  });

  it.each([
    { title: "Role from shared job link" },
    { description: "Private referral request routed from a Target Role URL." },
    { description: "Private referral request to this company, with no specific job selected." },
  ])("keeps each exact legacy witness private even with a false bit (%j)", row => {
    expect(isPrivateReferralJob({ ...row, isPrivateReferral: false })).toBe(true);
  });

  it.each([
    {},
    { title: null, description: null, isPrivateReferral: null },
    { title: "Staff Engineer", description: "Public careers role", isPrivateReferral: false },
    { title: "Role from shared job link " },
    { title: "role from shared job link" },
    { title: "Private referral request" },
    { description: "Private referral request routed from a Target Role URL. More details" },
    { description: "Private referral request to this company, with no specific job selected" },
    { description: " Private referral request routed from a Target Role URL." },
  ])("does not guess privacy from broad or almost-matching text (%j)", row => {
    expect(isPrivateReferralJob(row)).toBe(false);
  });
});

describe("omitPrivateReferralFields", () => {
  it("removes both internal fields without mutating or changing public fields", () => {
    const row = { id: 9, title: "Engineer", referralRoleTitle: "Internal title", isPrivateReferral: false, company: "example.test" };
    expect(omitPrivateReferralFields(row)).toEqual({ id: 9, title: "Engineer", company: "example.test" });
    expect(row.referralRoleTitle).toBe("Internal title");
    expect(row.isPrivateReferral).toBe(false);
  });

  it("preserves a legacy public shape without adding undefined fields", () => {
    expect(omitPrivateReferralFields({ id: 3, title: "Designer" })).toEqual({ id: 3, title: "Designer" });
  });
});
