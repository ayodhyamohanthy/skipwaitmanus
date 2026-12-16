import { describe, expect, it } from "vitest";
import {
  openReferralOptionsSchema, openReferralPreviewSchema, openReferralSeekerStateSchema,
} from "./openReferralSeeker";
import { openReferralConsentInputSchema, OPEN_REFERRAL_POLICY_VERSION } from "./openToReferrals";

const profile = { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" } };
const targets = [{ companySlug: "fictional-company", roleIds: [11] }];
const card = { companySlug: "fictional-company", companyName: "Fictional Company", profile, targetRole: { catalogJobId: 11, title: "Engineer" } };
const options = { companies: [{ slug: "fictional-company", name: "Fictional Company" }], roles: [{ id: 11, title: "Engineer" }], page: 0, hasMore: false };

describe("seeker open-referral response contracts", () => {
  it("round trips only a revoked state or the current approved profile and targets", () => {
    expect(openReferralSeekerStateSchema.parse({ consent: false })).toEqual({ consent: false });
    const state = { consent: true, profile, targets };
    expect(openReferralSeekerStateSchema.parse(state)).toEqual(state);
    expect(openReferralConsentInputSchema.safeParse({
      ...state, policyVersion: OPEN_REFERRAL_POLICY_VERSION, source: "settings",
      idempotencyKey: "7205fd41-1026-4e3e-818d-d006bc468a73",
    }).success).toBe(true);
    expect(openReferralSeekerStateSchema.safeParse({ consent: false, profile }).success).toBe(false);
  });

  it("shares the existing input's controlled profile, distinct targets and 5-by-10 bounds", () => {
    for (const patch of [
      { profile: { ...profile, name: "not allowed" } },
      { profile: { ...profile, preference: { kind: "region", countryCode: "in" } } },
      { targets: [] }, { targets: [...targets, ...targets] },
      { targets: [{ companySlug: "fictional-company", roleIds: [11, 11] }] },
      { targets: [{ companySlug: "fictional-company", roleIds: Array.from({ length: 11 }, (_, i) => i + 1) }] },
    ]) expect(openReferralSeekerStateSchema.safeParse({ consent: true, profile, targets, ...patch }).success).toBe(false);
  });

  it("returns bounded zero-based options including an initial empty role picker", () => {
    expect(openReferralOptionsSchema.parse(options)).toEqual(options);
    expect(openReferralOptionsSchema.safeParse({ companies: [], roles: [], page: 0, hasMore: false }).success).toBe(true);
    for (const patch of [{ page: -1 }, { page: 1.1 }, { page: "0" }, { hasMore: "false" }, { roles: [{ id: 0, title: "Engineer" }] }, { roles: Array.from({ length: 51 }, (_, i) => ({ id: i + 1, title: "Engineer" })) }]) {
      expect(openReferralOptionsSchema.safeParse({ ...options, ...patch }).success).toBe(false);
    }
  });

  it("previews at most 50 unique company-role ceiling cards without a viewer variant", () => {
    expect(openReferralPreviewSchema.parse({ cards: [card] })).toEqual({ cards: [card] });
    expect(openReferralPreviewSchema.safeParse({ cards: [] }).success).toBe(true);
    const cards = Array.from({ length: 50 }, (_, i) => ({ ...card, targetRole: { catalogJobId: i + 1, title: "Engineer" } }));
    expect(openReferralPreviewSchema.safeParse({ cards }).success).toBe(true);
    expect(openReferralPreviewSchema.safeParse({ cards: [...cards, { ...card, targetRole: { catalogJobId: 51, title: "Engineer" } }] }).success).toBe(false);
    expect(openReferralPreviewSchema.safeParse({ cards: [card, card] }).success).toBe(false);
  });

  it.each(["cardRef", "detail", "count", "cohort", "token", "canonicalPersonId", "name", "resume", "email"])("rejects forbidden %s fields rather than stripping them", key => {
    expect(openReferralPreviewSchema.safeParse({ cards: [{ ...card, [key]: "private" }] }).success).toBe(false);
    expect(openReferralPreviewSchema.safeParse({ cards: [card], [key]: "private" }).success).toBe(false);
    expect(openReferralSeekerStateSchema.safeParse({ consent: true, profile, targets, [key]: "private" }).success).toBe(false);
    expect(openReferralOptionsSchema.safeParse({ ...options, [key]: "private" }).success).toBe(false);
  });

  it("strictly checks nested company/role rows and target/profile fields", () => {
    expect(openReferralOptionsSchema.safeParse({ ...options, companies: [{ ...options.companies[0], companyId: 1 }] }).success).toBe(false);
    expect(openReferralOptionsSchema.safeParse({ ...options, roles: [{ ...options.roles[0], url: "https://example.test" }] }).success).toBe(false);
    expect(openReferralPreviewSchema.safeParse({ cards: [{ ...card, targetRole: { ...card.targetRole, count: 3 } }] }).success).toBe(false);
    expect(openReferralPreviewSchema.safeParse({ cards: [{ ...card, profile: { ...profile, freeText: "not allowed" } }] }).success).toBe(false);
    expect(openReferralSeekerStateSchema.safeParse({ consent: true, profile, targets: [{ ...targets[0], companyId: 1 }] }).success).toBe(false);
  });
});
