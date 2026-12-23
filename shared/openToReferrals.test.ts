import { describe, expect, it } from "vitest";
import {
  OPEN_TO_REFERRALS_ENABLED, OPEN_REFERRAL_PILOT_COMPANIES, OPEN_REFERRAL_LIMITS,
  OPEN_REFERRAL_POLICY_VERSION, OPEN_REFERRAL_EVENTS, OPEN_REFERRAL_TABS,
  OPEN_REFERRAL_SEEKER_INTERESTS_PATH, OPEN_REFERRAL_SEEKER_INBOX_LIMITS,
  openReferralConsentInputSchema, openReferralCardSchema, openReferralCardsSchema,
  openReferralInterestInputSchema, openReferralDecisionInputSchema,
  openReferralInterestSchema, openReferralSeekerInboxSchema, openReferralDecisionResultSchema,
  openReferralSeekerInterestDecisionPath, openReferralEventSchema, openReferralWeekStart,
} from "./openToReferrals";
import { ASK_NOTE_MAX_LENGTH } from "./askNote";

const reference = "7205fd41-1026-4e3e-818d-d006bc468a73";
const profile = { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" } };
const grant = {
  policyVersion: "open-referrals-v1", consent: true, source: "settings", idempotencyKey: reference, profile,
  targets: [{ companySlug: "fictional-company", roleIds: [11] }],
};
const coarse = { detail: "coarse", cardRef: reference, jobFunction: "Engineering", levelBand: "mid" };
const matched = {
  ...coarse, detail: "matched", preference: { kind: "region", countryCode: "IN" },
  targetRole: { catalogJobId: 11, title: "Software engineer" },
};
const allocation = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const seekerSelection = { attachmentIds: [7], personalPitch: "I can refer you for this role." };
const inboxInterest = {
  interestRef: reference, companySlug: "fictional-company", companyName: "Fictional Company",
  targetRole: matched.targetRole, state: "open", createdAt: "2026-12-01T12:00:00.000Z",
  expiresAt: "2026-12-15T12:00:00.000Z", referralRequestId: null,
};
const seekerInbox = { interests: [inboxInterest], resumes: [{ id: 7, fileName: "Avery_CV.pdf" }] };

describe("open-to-referrals contracts (D-425/D-480)", () => {
  it("ships released for every listed company and pins owner caps and terminology", () => {
    expect(OPEN_TO_REFERRALS_ENABLED).toBe(true);
    expect(OPEN_REFERRAL_PILOT_COMPANIES).toEqual([]);
    expect(OPEN_REFERRAL_POLICY_VERSION).toBe("open-referrals-v1");
    expect(OPEN_REFERRAL_LIMITS).toEqual({ companies: 5, rolesPerCompany: 10, anonymity: 3, interestsPerWeek: 5, interestDays: 14 });
    expect(OPEN_REFERRAL_TABS).toEqual(["Interested in you", "Pending", "Shortlisted", "Closed"]);
  });

  it("builds the decision URL from a validated, encoded opaque UUID", () => {
    expect(OPEN_REFERRAL_SEEKER_INTERESTS_PATH).toBe("/api/open-referrals/seeker/interests");
    expect(openReferralSeekerInterestDecisionPath(reference)).toBe(
      `${OPEN_REFERRAL_SEEKER_INTERESTS_PATH}/${encodeURIComponent(reference)}/decision`,
    );
    for (const interestRef of ["", `${reference}/other`, "../admin", `${reference}%2fadmin`]) {
      expect(() => openReferralSeekerInterestDecisionPath(interestRef)).toThrow();
    }
  });

  it("round trips an explicit versioned grant and a separate revocation", () => {
    expect(openReferralConsentInputSchema.parse(JSON.parse(JSON.stringify(grant)))).toEqual(grant);
    const revoke = { policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: false, source: "settings", idempotencyKey: reference };
    expect(openReferralConsentInputSchema.parse(revoke)).toEqual(revoke);
    expect(openReferralConsentInputSchema.safeParse({ ...revoke, profile }).success).toBe(false);
  });

  it.each([
    { ...grant, consent: undefined }, { ...grant, consent: "true" },
    { ...grant, policyVersion: "employer-talent-v1" }, { ...grant, source: "employer" },
    { ...grant, targets: [] }, { ...grant, targets: [{ companySlug: "Uppercase", roleIds: [11] }] },
    { ...grant, targets: [{ companySlug: "fictional-company", roleIds: [] }] },
    { ...grant, targets: [{ companySlug: "fictional-company", roleIds: [11, 11] }] },
    { ...grant, targets: [{ companySlug: "fictional-company", roleIds: [0] }] },
    { ...grant, targets: [{ companySlug: "fictional-company", roleIds: [1.5] }] },
    { ...grant, targets: [{ companySlug: "fictional-company", roleIds: ["11"] }] },
    { ...grant, targets: [grant.targets[0], grant.targets[0]] },
    { ...grant, profile: { ...profile, levelBand: "L3" } },
    { ...grant, profile: { ...profile, jobFunction: "Recruiting" } },
    { ...grant, profile: { ...profile, preference: { kind: "region", countryCode: "India" } } },
    { ...grant, profile: { ...profile, preference: { kind: "region", countryCode: "in" } } },
    { ...grant, profile: { ...profile, preference: { kind: "remote", countryCode: "IN" } } },
  ])("refuses invalid consent, targets and controlled profile values %#", value => {
    expect(openReferralConsentInputSchema.safeParse(value).success).toBe(false);
  });

  it("accepts exactly five distinct companies and ten distinct roles each", () => {
    const targets = Array.from({ length: 5 }, (_, company) => ({ companySlug: `company-${company}`, roleIds: Array.from({ length: 10 }, (_, role) => role + 1) }));
    expect(openReferralConsentInputSchema.safeParse({ ...grant, targets }).success).toBe(true);
    expect(openReferralConsentInputSchema.safeParse({ ...grant, targets: [...targets, { companySlug: "sixth", roleIds: [1] }] }).success).toBe(false);
    expect(openReferralConsentInputSchema.safeParse({ ...grant, targets: [{ companySlug: "company", roleIds: Array.from({ length: 11 }, (_, index) => index + 1) }] }).success).toBe(false);
  });

  it.each(["name", "photo", "resume", "school", "employer", "email", "pitch", "url", "userId", "canonicalPersonId"])("rejects identifying extra field %s at every card boundary", key => {
    expect(openReferralCardSchema.safeParse({ ...coarse, [key]: "private" }).success).toBe(false);
    expect(openReferralCardSchema.safeParse({ ...matched, [key]: "private" }).success).toBe(false);
    expect(openReferralConsentInputSchema.safeParse({ ...grant, [key]: "private" }).success).toBe(false);
    expect(openReferralConsentInputSchema.safeParse({ ...grant, profile: { ...profile, [key]: "private" } }).success).toBe(false);
  });

  it("coarse cards disclose only function, band and opaque scope-bound reference", () => {
    expect(openReferralCardSchema.parse(coarse)).toEqual(coarse);
    expect(openReferralCardSchema.safeParse({ ...coarse, preference: matched.preference }).success).toBe(false);
    expect(openReferralCardSchema.safeParse({ ...coarse, targetRole: matched.targetRole }).success).toBe(false);
    expect(openReferralCardSchema.safeParse({ ...coarse, cardRef: "123" }).success).toBe(false);
    expect(openReferralCardSchema.parse(matched)).toEqual(matched);
    expect(openReferralCardSchema.safeParse({ ...matched, targetRole: { ...matched.targetRole, applyUrl: "https://example.test" } }).success).toBe(false);
  });


  it("keeps card lists bounded and detects duplicate opaque references", () => {
    expect(openReferralCardsSchema.parse({ cards: [coarse], nextCursor: null })).toEqual({ cards: [coarse], nextCursor: null });
    expect(openReferralCardsSchema.safeParse({ cards: [coarse, coarse], nextCursor: null }).success).toBe(false);
    expect(openReferralCardsSchema.safeParse({ cards: [], nextCursor: null, totalPeople: 1 }).success).toBe(false);
    expect(openReferralCardsSchema.parse({ cards: [], nextCursor: "cGF5bG9hZA.c2lnbmF0dXJl" }).nextCursor).toBe("cGF5bG9hZA.c2lnbmF0dXJl");
    expect(openReferralCardsSchema.safeParse({ cards: [], nextCursor: reference }).success).toBe(false);
    expect(openReferralCardsSchema.safeParse({ cards: [], nextCursor: "unsigned" }).success).toBe(false);
    expect(openReferralCardsSchema.safeParse({ cards: [], nextCursor: "a.b.c" }).success).toBe(false);
  });

  it("requires a role and idempotency key for interest, with no seeker identity or message", () => {
    const interest = { cardRef: reference, catalogJobId: 11, idempotencyKey: reference };
    expect(openReferralInterestInputSchema.parse(interest)).toEqual(interest);
    for (const value of [{ ...interest, catalogJobId: undefined }, { ...interest, catalogJobId: -1 }, { ...interest, idempotencyKey: "" }, { ...interest, seekerUserId: 10 }, { ...interest, message: "Hello" }]) {
      expect(openReferralInterestInputSchema.safeParse(value).success).toBe(false);
    }
  });

  it("requires the seeker's selected documents and reason for acceptance", () => {
    const accept = {
      decision: "accept", idempotencyKey: reference, acceptedCost: allocation,
      attachmentIds: [7, 11, 13], personalPitch: "  I can refer you for this role.  ",
    };
    expect(openReferralDecisionInputSchema.parse(accept)).toEqual({ ...accept, personalPitch: "I can refer you for this role." });
    for (const attachmentIds of [[7], [7, 11, 13]]) {
      expect(openReferralDecisionInputSchema.safeParse({ ...accept, attachmentIds }).success).toBe(true);
    }
    expect(openReferralDecisionInputSchema.safeParse({
      decision: "accept", idempotencyKey: reference, acceptedCost: allocation, personalPitch: seekerSelection.personalPitch,
    }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({
      decision: "accept", idempotencyKey: reference, acceptedCost: allocation, attachmentIds: seekerSelection.attachmentIds,
    }).success).toBe(false);
    for (const personalPitch of ["", " \t\n ", "x".repeat(ASK_NOTE_MAX_LENGTH + 1)]) {
      expect(openReferralDecisionInputSchema.safeParse({ ...accept, personalPitch }).success).toBe(false);
    }
    expect(openReferralDecisionInputSchema.safeParse({ ...accept, attachmentIds: [1, 2, 3, 4] }).success).toBe(false);
    for (const attachmentIds of [[1, 1], [0], [-1], [1.5], ["11"]]) {
      expect(openReferralDecisionInputSchema.safeParse({ ...accept, attachmentIds }).success).toBe(false);
    }
    expect(openReferralDecisionInputSchema.safeParse({ ...accept, unexpected: true }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({
      decision: "accept", idempotencyKey: reference, attachmentIds: accept.attachmentIds, personalPitch: accept.personalPitch,
    }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({
      decision: "accept", acceptedCost: allocation, attachmentIds: accept.attachmentIds, personalPitch: accept.personalPitch,
    }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({ ...accept, acceptedCost: { ...allocation, units: 0 } }).success).toBe(false);
    const decline = { decision: "decline", idempotencyKey: reference };
    expect(openReferralDecisionInputSchema.parse(decline)).toEqual(decline);
    expect(openReferralDecisionInputSchema.safeParse({ ...decline, attachmentIds: seekerSelection.attachmentIds }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({ ...decline, personalPitch: seekerSelection.personalPitch }).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse({ ...decline, acceptedCost: allocation }).success).toBe(false);
  });

  it("validates quiet-close timestamps and binds accepted interest to one request", () => {
    const interest = inboxInterest;
    expect(openReferralInterestSchema.parse(JSON.parse(JSON.stringify(interest)))).toEqual(interest);
    expect(openReferralInterestSchema.safeParse({ ...interest, expiresAt: "2026-12-16T12:00:00.000Z" }).success).toBe(false);
    expect(openReferralInterestSchema.safeParse({ ...interest, expiresAt: interest.createdAt }).success).toBe(false);
    expect(openReferralInterestSchema.safeParse({ ...interest, state: "accepted" }).success).toBe(false);
    expect(openReferralInterestSchema.safeParse({ ...interest, state: "accepted", referralRequestId: 20 }).success).toBe(true);
    expect(openReferralInterestSchema.safeParse({ ...interest, state: "closed", closedReason: "declined" }).success).toBe(false);
    expect(openReferralInterestSchema.safeParse({ ...interest, companyName: undefined }).success).toBe(false);
    for (const companyName of [" ", "x".repeat(161)]) {
      expect(openReferralInterestSchema.safeParse({ ...interest, companyName }).success).toBe(false);
    }
  });

  it("validates a bounded strict seeker inbox with only owned resume ids and names", () => {
    expect(OPEN_REFERRAL_SEEKER_INBOX_LIMITS).toEqual({ interests: 100, resumes: 25 });
    expect(openReferralSeekerInboxSchema.parse(seekerInbox)).toEqual(seekerInbox);

    const interests = Array.from({ length: OPEN_REFERRAL_SEEKER_INBOX_LIMITS.interests }, (_, index) => ({
      ...inboxInterest,
      interestRef: `7205fd41-1026-4e3e-818d-${index.toString(16).padStart(12, "0")}`,
    }));
    const resumes = Array.from({ length: OPEN_REFERRAL_SEEKER_INBOX_LIMITS.resumes }, (_, index) => ({
      id: index + 1,
      fileName: `resume-${index + 1}.pdf`,
    }));
    expect(openReferralSeekerInboxSchema.safeParse({ interests, resumes }).success).toBe(true);
    expect(openReferralSeekerInboxSchema.safeParse({ interests: [...interests, inboxInterest], resumes }).success).toBe(false);
    expect(openReferralSeekerInboxSchema.safeParse({ interests: [inboxInterest], resumes: [...resumes, { id: 26, fileName: "extra.pdf" }] }).success).toBe(false);
    expect(openReferralSeekerInboxSchema.safeParse({ ...seekerInbox, email: "seeker@example.test" }).success).toBe(false);
    expect(openReferralSeekerInboxSchema.safeParse({
      ...seekerInbox,
      interests: [{ ...inboxInterest, internalId: 12 }],
    }).success).toBe(false);
    for (const secretField of ["url", "fileUrl", "key", "fileKey", "storageKey"]) {
      expect(openReferralSeekerInboxSchema.safeParse({
        ...seekerInbox,
        resumes: [{ ...seekerInbox.resumes[0], [secretField]: "private-storage-location" }],
      }).success).toBe(false);
    }
    expect(openReferralSeekerInboxSchema.safeParse({
      ...seekerInbox,
      resumes: [{ id: 0, fileName: "resume.pdf" }],
    }).success).toBe(false);
  });

  it("accepts only the typed accepted or declined decision result shapes", () => {
    const accepted = { state: "accepted", requestId: 21, replayed: false };
    const replayed = { state: "accepted", requestId: 21, replayed: true };
    const declined = { state: "closed", requestId: null };
    expect(openReferralDecisionResultSchema.parse(accepted)).toEqual(accepted);
    expect(openReferralDecisionResultSchema.parse(replayed)).toEqual(replayed);
    expect(openReferralDecisionResultSchema.parse(declined)).toEqual(declined);
    for (const value of [
      { state: "accepted", requestId: null, replayed: false },
      { state: "accepted", requestId: 21 },
      { state: "accepted", requestId: 21, replayed: false, extra: true },
      { state: "closed", requestId: 21 },
      { state: "closed", requestId: null, replayed: false },
      { state: "declined", requestId: null },
    ]) {
      expect(openReferralDecisionResultSchema.safeParse(value).success).toBe(false);
    }
  });

  it("uses fixed count-only event names and rejects metadata bags", () => {
    expect(OPEN_REFERRAL_EVENTS).toContain("open_referrals.interest_created");
    for (const name of OPEN_REFERRAL_EVENTS) {
      expect(openReferralEventSchema.parse({ name }).name).toBe(name);
      expect(openReferralEventSchema.safeParse({ name, email: "private" }).success).toBe(false);
    }
    expect(openReferralEventSchema.safeParse({ name: "open_referrals.custom" }).success).toBe(false);
  });

  it.each([
    ["2026-12-06T23:59:59.999Z", "2026-11-30"],
    ["2026-12-07T00:00:00.000Z", "2026-12-07"],
    ["2027-01-01T00:00:00.000Z", "2026-12-28"],
  ])("uses UTC Monday for ISO-week cap keys: %s", (input, monday) => {
    expect(openReferralWeekStart(new Date(input))).toBe(monday);
  });

  it("refuses an invalid clock rather than inventing a cap key", () => {
    expect(() => openReferralWeekStart(new Date("invalid"))).toThrow();
  });

  it("rejects unknown nested target and preference fields without stripping them", () => {
    expect(openReferralConsentInputSchema.safeParse({ ...grant, targets: [{ ...grant.targets[0], seekerUserId: 7 }] }).success).toBe(false);
    expect(openReferralCardSchema.safeParse({ ...matched, preference: { ...matched.preference, city: "Private city" } }).success).toBe(false);
    expect(openReferralCardsSchema.safeParse({ cards: Array.from({ length: 51 }, (_, index) => ({ ...coarse, cardRef: `7205fd41-1026-4e3e-818d-${String(index).padStart(12, "0")}` })), nextCursor: null }).success).toBe(false);
  });

  it.each([null, undefined, [], "grant", 1, true])("refuses a non-object body %#", value => {
    expect(openReferralConsentInputSchema.safeParse(value).success).toBe(false);
    expect(openReferralCardSchema.safeParse(value).success).toBe(false);
    expect(openReferralInterestInputSchema.safeParse(value).success).toBe(false);
    expect(openReferralDecisionInputSchema.safeParse(value).success).toBe(false);
  });

  it.each([0, -1, 1.1, 2_147_483_648, "11", null])("rejects invalid signed database identifiers %#", catalogJobId => {
    expect(openReferralInterestInputSchema.safeParse({ cardRef: reference, catalogJobId, idempotencyKey: reference }).success).toBe(false);
    expect(openReferralCardSchema.safeParse({ ...matched, targetRole: { ...matched.targetRole, catalogJobId } }).success).toBe(false);
  });

  it("normalizes catalog titles while refusing missing, blank and oversized titles", () => {
    expect(openReferralCardSchema.parse({ ...matched, targetRole: { ...matched.targetRole, title: " Engineer " } })).toEqual({ ...matched, targetRole: { ...matched.targetRole, title: "Engineer" } });
    for (const title of [undefined, " ", "x".repeat(301)]) {
      expect(openReferralCardSchema.safeParse({ ...matched, targetRole: { ...matched.targetRole, title } }).success).toBe(false);
    }
  });

  it("keeps all current quote sources and refuses inconsistent allocations", () => {
    for (const bucket of ["included", "free", "purchased"]) {
      const source = [{ bucket, units: 1, cycleKey: bucket === "purchased" ? null : "2026-12" }];
      expect(openReferralDecisionInputSchema.safeParse({ decision: "accept", idempotencyKey: reference, acceptedCost: { ...allocation, source }, ...seekerSelection }).success).toBe(true);
    }
    for (const source of [[], [{ bucket: "purchased", units: 1, cycleKey: "2026-12" }], [{ bucket: "free", units: 1, cycleKey: null }]]) {
      expect(openReferralDecisionInputSchema.safeParse({ decision: "accept", idempotencyKey: reference, acceptedCost: { ...allocation, source }, ...seekerSelection }).success).toBe(false);
    }
  });
});
