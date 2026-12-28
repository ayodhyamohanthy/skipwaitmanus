// @vitest-environment jsdom
// PLANS-claim-signin-return (D-776): the pure claim return helpers.
import { describe, expect, it } from "vitest";
import { claimReturnTo, isPlanFamilyId, readClaim, withoutClaim } from "./claimReturn";

describe("claimReturnTo", () => {
  it("carries a valid plan id on the same-origin /plans path", () => {
    expect(claimReturnTo("https://skipwait.me/plans", "mid_to_senior")).toBe("/plans?claim=mid_to_senior");
    expect(claimReturnTo("http://localhost:3000/plans", "early_to_mid")).toBe("/plans?claim=early_to_mid");
    expect(claimReturnTo("https://skipwait.me/plans?claim=early_to_mid", "senior_to_executive")).toBe("/plans?claim=senior_to_executive");
  });

  it("keeps the existing offer and role query", () => {
    expect(claimReturnTo("https://skipwait.me/plans?offer=early-bird", "early_to_mid")).toBe("/plans?offer=early-bird&claim=early_to_mid");
    expect(claimReturnTo("https://skipwait.me/plans?role=referrer&offer=early-bird", "mid_to_senior")).toBe("/plans?role=referrer&offer=early-bird&claim=mid_to_senior");
  });

  it("never builds another origin or keeps a foreign path", () => {
    expect(claimReturnTo("https://evil.example/plans?offer=early-bird", "mid_to_senior")).toBe("/plans?offer=early-bird&claim=mid_to_senior");
    expect(claimReturnTo("https://evil.example/steal?x=1", "mid_to_senior")).toBe("/plans?claim=mid_to_senior");
    expect(claimReturnTo("not a url", "mid_to_senior")).toBe("/plans?claim=mid_to_senior");
  });

  it("rejects malformed and foreign plan ids", () => {
    expect(claimReturnTo("https://skipwait.me/plans?offer=early-bird", "free" as never)).toBe("/plans?offer=early-bird");
    expect(claimReturnTo("https://skipwait.me/plans?claim=mid_to_senior", "" as never)).toBe("/plans");
    expect(isPlanFamilyId("mid_to_senior")).toBe(true);
    expect(isPlanFamilyId("free")).toBe(false);
    expect(isPlanFamilyId(null)).toBe(false);
  });
});

describe("readClaim and withoutClaim", () => {
  it("reads a valid claim and reports malformed ones without a plan", () => {
    expect(readClaim("?claim=mid_to_senior")).toEqual({ present: true, plan: "mid_to_senior" });
    expect(readClaim("?offer=early-bird&claim=early_to_mid")).toEqual({ present: true, plan: "early_to_mid" });
    expect(readClaim("?claim=free")).toEqual({ present: true, plan: null });
    expect(readClaim("?claim=")).toEqual({ present: true, plan: null });
    expect(readClaim("?offer=early-bird")).toEqual({ present: false, plan: null });
  });

  it("strips only the claim marker and keeps the rest of the address", () => {
    expect(withoutClaim("https://skipwait.me/plans?offer=early-bird&claim=mid_to_senior")).toBe("/plans?offer=early-bird");
    expect(withoutClaim("https://skipwait.me/plans?claim=mid_to_senior")).toBe("/plans");
    expect(withoutClaim("https://skipwait.me/plans?role=referrer&claim=free#top")).toBe("/plans?role=referrer#top");
    expect(withoutClaim("https://skipwait.me/plans")).toBe("/plans");
  });
});
