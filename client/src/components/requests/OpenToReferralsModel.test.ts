import { describe, expect, it } from "vitest";
import type { OpenReferralPreview, OpenReferralPreviewInput } from "@shared/openReferralSeeker";
import { openReferralPreviewSchema } from "@shared/openReferralSeeker";
import { OPEN_REFERRAL_POLICY_VERSION } from "@shared/openToReferrals";
import { completeOpenReferralPreview } from "./OpenToReferralsModel";
import { isOpenReferralCountry, openReferralCountries } from "./OpenToReferralsCountries";

const body: OpenReferralPreviewInput = {
  consent: true, source: "settings", policyVersion: OPEN_REFERRAL_POLICY_VERSION,
  idempotencyKey: "11111111-1111-4111-8111-111111111111",
  profile: { jobFunction: "Engineering", levelBand: "senior", preference: { kind: "region", countryCode: "BR" } },
  targets: [{ companySlug: "cedar-labs", roleIds: [101, 102] }, { companySlug: "juniper-systems", roleIds: [201] }],
};
const preview: OpenReferralPreview = { cards: body.targets.flatMap(target => target.roleIds.map(id => ({
  companySlug: target.companySlug, companyName: target.companySlug,
  profile: body.profile, targetRole: { catalogJobId: id, title: "Engineer" },
}))) };
describe("D-471 preview completeness", () => {
  it("accepts exact selected company-role coverage and profile only", () => {
    expect(completeOpenReferralPreview(body, preview)).toBe(true);
    expect(completeOpenReferralPreview(body, { cards: [...preview.cards].reverse() })).toBe(true);
  });
  it("rejects empty or incomplete responses even though the shared transport accepts them", () => {
    const empty = openReferralPreviewSchema.parse({ cards: [] });
    expect(completeOpenReferralPreview(body, empty)).toBe(false);
    expect(completeOpenReferralPreview(body, { cards: preview.cards.slice(1) })).toBe(false);
  });
  it("rejects extra roles, a role at the wrong company and duplicated pairs", () => {
    expect(completeOpenReferralPreview(body, { cards: preview.cards.map((card, index) => index ? card : { ...card, targetRole: { catalogJobId: 999, title: "Engineer" } }) })).toBe(false);
    expect(completeOpenReferralPreview(body, { cards: preview.cards.map((card, index) => index ? card : { ...card, companySlug: "juniper-systems" }) })).toBe(false);
    expect(completeOpenReferralPreview(body, { cards: [preview.cards[0], preview.cards[0], preview.cards[2]] })).toBe(false);
  });
  it("rejects mismatched function, level, country or remote", () => {
    for (const profile of [
      { ...body.profile, jobFunction: "Design" as const }, { ...body.profile, levelBand: "mid" as const },
      { ...body.profile, preference: { kind: "remote" as const } },
      { ...body.profile, preference: { kind: "region" as const, countryCode: "JP" } },
    ]) expect(completeOpenReferralPreview(body, { cards: preview.cards.map(card => ({ ...card, profile })) })).toBe(false);
  });
});
describe("worldwide controlled countries", () => {
  it("contains exactly the 249 ISO country/territory codes with accessible names", () => {
    const countries = openReferralCountries();
    expect(countries).toHaveLength(249); expect(new Set(countries.map(country => country.code)).size).toBe(249);
    expect(countries).toContainEqual({ code: "BR", name: "Brazil" });
    expect(countries).toContainEqual({ code: "JP", name: "Japan" });
    expect(countries).toContainEqual({ code: "ZA", name: "South Africa" });
    expect(isOpenReferralCountry("ZZ")).toBe(false); expect(isOpenReferralCountry("remote")).toBe(false);
  });
});
