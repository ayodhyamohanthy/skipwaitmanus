import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { companyReferralRequestBodySchema } from "./companyReferralRequest";
import {
  REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_POLICY_VERSION, REFERRER_SEARCH_LIMITS,
  REFERRER_SEARCH_INTEREST_STATES, referrerSearchProfileSchema, referrerSearchVisibilityInputSchema,
  referrerSearchCardSchema, referrerSearchFiltersSchema, referrerSearchQuerySchema, referrerSearchResultsSchema,
  referrerSearchAggregateSchema, canViewReferrerSearchCandidate, referrerSearchSendInputSchema,
  referrerSearchDecisionInputSchema, referrerSearchWithdrawInputSchema, referrerSearchInterestSchema,
  referrerSearchSenderInterestSchema, canTransitionReferrerSearchInterest, canSendReferrerSearchInterest,
  referrerSearchDayKey, type ReferrerSearchVisibilityProof, type ReferrerSearchInterestActor,
} from "./referrerSearch";

const reference = "7205fd41-1026-4e3e-818d-d006bc468a73";
const profile = {
  role: "Software engineer", jobFunction: "Engineering", levelBand: "mid", yearsExperience: 4.5,
  skills: ["TypeScript", "SQL"], location: { kind: "remote" }, openTo: ["Platform engineer"],
  pitch: "Built reliable deployment tooling for a distributed team.", noticePeriodDays: 30,
};
const { jobFunction: _jobFunction, noticePeriodDays: _noticePeriodDays, ...cardFacts } = profile;
const card = { ...cardFacts, cardRef: reference };
const grant = { policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: reference, consent: true, profile, chosenCompanySlugs: ["fictional-company"], excludedCompanySlugs: [] };
const cost = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const accept = { decision: "accept", idempotencyKey: reference, request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost } };
const interest = {
  interestRef: reference, companySlug: "fictional-company", companyName: "Fictional Company", role: "Platform engineer",
  job: { kind: "catalog", catalogJobId: 11 }, note: "Your platform experience matches this role.", state: "sent",
  createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2026-12-08T12:00:00.000Z", referralRequestId: null,
};
const proof: ReferrerSearchVisibilityProof = {
  enabled: true, consent: true, policyVersion: REFERRER_SEARCH_POLICY_VERSION, viewerVerified: true,
  viewerCanonicalPersonId: 1, seekerCanonicalPersonId: 2, viewerCompanyId: 3,
  viewerCompanyDomains: ["fictional.test", "alternate.test"], seekerWorkEmails: [], excludedCompanyIds: [], chosenCompanyIds: [3], blocked: false,
};
const protectedFields = ["name", "photo", "email", "phone", "userId", "canonicalPersonId", "referrerId", "employer", "currentEmployer", "resume", "resumeUrl", "age", "gender", "ethnicity", "disability", "religion", "salary", "paidRank", "score"];

describe("referrer candidate search privacy contracts (D-460/D-475)", () => {
  it("ships released with the source-only switch on and no Worker setting", () => {
    expect(REFERRER_SEARCH_ENABLED).toBe(true);
    expect(readFileSync(new URL("../.env.example", import.meta.url), "utf8")).toMatch(/^REFERRER_SEARCH_ENABLED=true$/m);
    expect(readFileSync(new URL("../src/worker.ts", import.meta.url), "utf8")).not.toContain('"REFERRER_SEARCH_ENABLED"');
  });

  it("round trips an explicit approved snapshot and separate revocation, never implicit consent", () => {
    expect(referrerSearchVisibilityInputSchema.parse(JSON.parse(JSON.stringify(grant)))).toEqual(grant);
    const revoke = { policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: reference, consent: false };
    expect(referrerSearchVisibilityInputSchema.parse(revoke)).toEqual(revoke);
    for (const value of [{ ...grant, consent: undefined }, { ...grant, consent: "true" }, { ...grant, policyVersion: "old" }, { ...revoke, profile }, { ...grant, chosenCompanySlugs: ["duplicate", "duplicate"] }, { ...grant, chosenCompanySlugs: [] }]) {
      expect(referrerSearchVisibilityInputSchema.safeParse(value).success).toBe(false);
    }
  });

  it.each(protectedFields)("rejects protected/identity field %s instead of stripping it", field => {
    expect(referrerSearchCardSchema.safeParse({ ...card, [field]: "private" }).success).toBe(false);
    expect(referrerSearchProfileSchema.safeParse({ ...profile, [field]: "private" }).success).toBe(false);
    expect(referrerSearchFiltersSchema.safeParse({ [field]: "private" }).success).toBe(false);
    expect(referrerSearchVisibilityInputSchema.safeParse({ ...grant, [field]: "private" }).success).toBe(false);
    expect(referrerSearchInterestSchema.safeParse({ ...interest, [field]: "private" }).success).toBe(false);
  });

  it("keeps filter-only job function/notice facts out of anonymous cards", () => {
    expect(referrerSearchCardSchema.parse(JSON.parse(JSON.stringify(card)))).toEqual(card);
    expect(referrerSearchCardSchema.safeParse({ ...card, jobFunction: "Engineering" }).success).toBe(false);
    expect(referrerSearchCardSchema.safeParse({ ...card, noticePeriodDays: 30 }).success).toBe(false);
    const minimal = { ...profile, jobFunction: null, levelBand: null, yearsExperience: null, skills: [], location: null, openTo: [], pitch: null, noticePeriodDays: null };
    expect(referrerSearchProfileSchema.parse(minimal)).toEqual(minimal);
  });

  it.each(["me@fictional.test", "https://fictional.test/me", "www.fictional.test", "+1 (202) 555-0123", "<img src=x>", "line\nbreak", "hidden\u202ename"])("refuses direct contact, markup and control text: %s", value => {
    expect(referrerSearchProfileSchema.safeParse({ ...profile, pitch: value }).success).toBe(false);
    expect(referrerSearchFiltersSchema.safeParse({ role: value }).success).toBe(false);
    expect(referrerSearchSendInputSchema.safeParse({ cardRef: reference, job: interest.job, note: value, idempotencyKey: reference }).success).toBe(false);
  });

  it("validates nested location, case-insensitive duplicates, bounds, and job-only filters", () => {
    const filters = { role: "Engineer", jobFunction: "Engineering", levelBand: "mid", minYearsExperience: 0, maxYearsExperience: 80, skills: ["SQL"], location: { kind: "place", label: "Bengaluru, India" }, maxNoticePeriodDays: 365 };
    expect(referrerSearchFiltersSchema.parse(filters)).toEqual(filters);
    for (const value of [{ ...filters, minYearsExperience: 5, maxYearsExperience: 4 }, { ...filters, maxYearsExperience: 81 }, { ...filters, minYearsExperience: -1 }, { ...filters, maxNoticePeriodDays: 1.5 }, { ...filters, skills: ["SQL", "sql"] }, { ...filters, location: { kind: "remote", countryCode: "IN" } }, { ...filters, sort: "paid" }]) {
      expect(referrerSearchFiltersSchema.safeParse(value).success).toBe(false);
    }
    expect(referrerSearchProfileSchema.safeParse({ ...profile, openTo: Array.from({ length: 11 }, (_, i) => `Role ${i}`) }).success).toBe(false);
    expect(referrerSearchProfileSchema.safeParse({ ...profile, pitch: "a".repeat(601) }).success).toBe(false);
    expect(referrerSearchProfileSchema.safeParse({ ...profile, skills: [" "] }).success).toBe(false);
  });

  it("bounds pages and opaque cursors without an exact small-cohort count", () => {
    expect(referrerSearchQuerySchema.parse({ filters: {}, cursor: null, limit: 50 })).toEqual({ filters: {}, cursor: null, limit: 50 });
    expect(referrerSearchQuerySchema.safeParse({ filters: {}, cursor: "unsigned", limit: 50 }).success).toBe(false);
    expect(referrerSearchQuerySchema.safeParse({ filters: {}, cursor: null, limit: 51 }).success).toBe(false);
    expect(referrerSearchResultsSchema.parse({ cards: [card], nextCursor: "payload.signature" }).cards).toEqual([card]);
    expect(referrerSearchResultsSchema.safeParse({ cards: [card, card], nextCursor: null }).success).toBe(false);
    expect(referrerSearchResultsSchema.safeParse({ cards: [], nextCursor: null, totalPeople: 1 }).success).toBe(false);
    for (const count of [0, 1, 2, 2.5]) expect(referrerSearchAggregateSchema.safeParse({ state: "count", count }).success).toBe(false);
    expect(referrerSearchAggregateSchema.parse({ state: "count", count: 3 })).toEqual({ state: "count", count: 3 });
    expect(referrerSearchAggregateSchema.safeParse({ state: "few", count: 2 }).success).toBe(false);
  });

  it("allows only proven, opted-in, unrelated canonical people", () => {
    expect(canViewReferrerSearchCandidate(proof)).toBe(true);
    for (const value of [{ ...proof, enabled: false }, { ...proof, consent: false }, { ...proof, viewerVerified: false }, { ...proof, blocked: true }, { ...proof, blocked: null }, { ...proof, policyVersion: "old" }, { ...proof, seekerCanonicalPersonId: 1 }, { ...proof, viewerCompanyId: 0 }, { ...proof, viewerCompanyDomains: null }, { ...proof, viewerCompanyDomains: [] }, { ...proof, viewerCompanyDomains: ["invalid"] }, { ...proof, seekerWorkEmails: null }, { ...proof, excludedCompanyIds: null }, { ...proof, excludedCompanyIds: [3] },
    { ...proof, chosenCompanyIds: null }, { ...proof, chosenCompanyIds: [] }, { ...proof, chosenCompanyIds: [4] },
    { ...proof, chosenCompanyIds: [0] }, { ...proof, chosenCompanyIds: [3], excludedCompanyIds: [3] }]) {
      expect(canViewReferrerSearchCandidate(value)).toBe(false);
    }
  });

  it("hides every verified alias at every employer domain/subdomain; ignores unverified work", () => {
    const verifiedAt = new Date("2026-12-01T00:00:00Z");
    for (const workEmailDomain of ["fictional.test", "us.fictional.test", "ALTERNATE.TEST", "parent.test"]) {
      const viewerCompanyDomains = workEmailDomain === "parent.test" ? ["sub.parent.test"] : proof.viewerCompanyDomains;
      expect(canViewReferrerSearchCandidate({ ...proof, viewerCompanyDomains, seekerWorkEmails: [{ workEmailDomain: "other.test", workEmailVerifiedAt: verifiedAt }, { workEmailDomain, workEmailVerifiedAt: verifiedAt }] })).toBe(false);
    }
    expect(canViewReferrerSearchCandidate({ ...proof, seekerWorkEmails: [{ workEmailDomain: "fictional.test", workEmailVerifiedAt: null }] })).toBe(true);
    expect(canViewReferrerSearchCandidate({ ...proof, seekerWorkEmails: [{ workEmailDomain: "notfictional.test", workEmailVerifiedAt: verifiedAt }] })).toBe(true);
    expect(canViewReferrerSearchCandidate({ ...proof, seekerWorkEmails: [{ workEmailDomain: null, workEmailVerifiedAt: verifiedAt }] })).toBe(false);
    expect(canViewReferrerSearchCandidate({ ...proof, seekerWorkEmails: [{ workEmailDomain: "other.test", workEmailVerifiedAt: new Date("invalid") }] })).toBe(false);
  });

  it("allows one job plus a one-line note, never a client-supplied company or seeker id", () => {
    const send = { cardRef: reference, job: interest.job, note: interest.note, idempotencyKey: reference };
    expect(referrerSearchSendInputSchema.parse(send)).toEqual(send);
    expect(referrerSearchSendInputSchema.parse({ ...send, job: { kind: "link", url: "https://careers.fictional.test/jobs/1" } }).job.kind).toBe("link");
    expect(referrerSearchSendInputSchema.safeParse({ ...send, job: { kind: "link", url: "not-a-url" } }).success).toBe(false);
    for (const job of [{ kind: "catalog", catalogJobId: 0 }, { kind: "catalog", catalogJobId: "11" }, { kind: "catalog", catalogJobId: 11, url: "https://fictional.test" }, { kind: "link", url: "http://fictional.test/job" }, { kind: "link", url: "https://user:password@fictional.test/job" }]) {
      expect(referrerSearchSendInputSchema.safeParse({ ...send, job }).success).toBe(false);
    }
    for (const extra of [{ companySlug: "other" }, { seekerId: 7 }, { referrerId: 1 }, { free: true }]) {
      expect(referrerSearchSendInputSchema.safeParse({ ...send, ...extra }).success).toBe(false);
    }
  });

  it("requires the existing creator's confirmed allocation and cannot forge an accepted state", () => {
    const parsed = referrerSearchDecisionInputSchema.parse(accept);
    expect(parsed).toEqual(accept);
    if (parsed.decision !== "accept") throw new Error("Expected acceptance");
    expect(companyReferralRequestBodySchema.parse(parsed.request)).toEqual(parsed.request);
    for (const value of [{ ...accept, request: { attachmentIds: [12] } }, { ...accept, referralRequestId: 22 }, { ...accept, state: "accepted" }, { ...accept, request: { ...accept.request, referrerId: 1 } }, { ...accept, request: { ...accept.request, companySlug: "other" } }, { ...accept, request: { ...accept.request, expectedCost: { ...cost, units: 0 } } }]) {
      expect(referrerSearchDecisionInputSchema.safeParse(value).success).toBe(false);
    }
    for (const bucket of ["included", "free", "purchased"]) {
      const source = [{ bucket, units: 1, cycleKey: bucket === "purchased" ? null : "cycle" }];
      expect(referrerSearchDecisionInputSchema.safeParse({ ...accept, request: { ...accept.request, expectedCost: { ...cost, source } } }).success).toBe(true);
    }
    const decline = { decision: "decline", idempotencyKey: reference };
    expect(referrerSearchDecisionInputSchema.parse(decline)).toEqual(decline);
    expect(referrerSearchDecisionInputSchema.safeParse({ ...decline, request: accept.request }).success).toBe(false);
    expect(referrerSearchWithdrawInputSchema.parse({ idempotencyKey: reference })).toEqual({ idempotencyKey: reference });
  });

  it("links accepted state to a real request id and exact seven-day lifetime", () => {
    expect(referrerSearchInterestSchema.parse(JSON.parse(JSON.stringify(interest)))).toEqual(interest);
    expect(referrerSearchInterestSchema.parse({ ...interest, companyName: "3M 1234567" }).companyName).toBe("3M 1234567");
    for (const state of REFERRER_SEARCH_INTEREST_STATES) {
      expect(referrerSearchInterestSchema.safeParse({ ...interest, state, referralRequestId: state === "accepted" ? 22 : null }).success).toBe(true);
      expect(referrerSearchInterestSchema.safeParse({ ...interest, state, referralRequestId: state === "accepted" ? null : 22 }).success).toBe(false);
    }
    expect(referrerSearchInterestSchema.safeParse({ ...interest, expiresAt: "2026-12-08T12:00:00.001Z" }).success).toBe(false);
    expect(referrerSearchSenderInterestSchema.safeParse({ interestRef: reference, state: "closed", referralRequestId: null, reason: "declined" }).success).toBe(false);
    expect(referrerSearchSenderInterestSchema.safeParse({ interestRef: reference, state: "declined", referralRequestId: null }).success).toBe(false);
    expect(referrerSearchSenderInterestSchema.parse({ interestRef: reference, state: "closed", referralRequestId: null }).state).toBe("closed");
  });

  it("exhausts actor/state transitions and denies terminal mutation or late acceptance", () => {
    const actors: ReferrerSearchInterestActor[] = ["seeker", "referrer", "system"];
    const before = new Date("2026-12-08T11:59:59.999Z");
    const expiry = new Date(interest.expiresAt);
    for (const state of REFERRER_SEARCH_INTEREST_STATES) {
      const row = referrerSearchInterestSchema.parse({ ...interest, state, referralRequestId: state === "accepted" ? 22 : null });
      for (const actor of actors) for (const next of REFERRER_SEARCH_INTEREST_STATES) {
        const allowedBefore = state === "sent" && ((actor === "seeker" && (next === "accepted" || next === "declined")) || (actor === "referrer" && next === "withdrawn"));
        expect(canTransitionReferrerSearchInterest(row, actor, next, before)).toBe(allowedBefore);
        expect(canTransitionReferrerSearchInterest(row, actor, next, expiry)).toBe(state === "sent" && actor === "system" && next === "expired");
      }
      expect(canTransitionReferrerSearchInterest(row, "seeker", "accepted", new Date("invalid"))).toBe(false);
    }
  });

  it("enforces the fifth send, live-pair exclusion and exact 90-day decline boundary", () => {
    expect(REFERRER_SEARCH_LIMITS.interestsPerDay).toBe(5);
    const now = new Date("2026-12-06T00:00:00Z");
    const admission = { sentToday: 4, hasLivePairInterest: false, lastDeclinedAt: null, now };
    expect(canSendReferrerSearchInterest(admission)).toBe(true);
    for (const sentToday of [-1, 1.5, 5, Number.NaN]) expect(canSendReferrerSearchInterest({ ...admission, sentToday })).toBe(false);
    expect(canSendReferrerSearchInterest({ ...admission, hasLivePairInterest: true })).toBe(false);
    const boundary = new Date(now.getTime() - 90 * 86_400_000);
    expect(canSendReferrerSearchInterest({ ...admission, lastDeclinedAt: boundary })).toBe(true);
    expect(canSendReferrerSearchInterest({ ...admission, lastDeclinedAt: new Date(boundary.getTime() + 1) })).toBe(false);
    expect(canSendReferrerSearchInterest({ ...admission, lastDeclinedAt: new Date("invalid") })).toBe(false);
    expect(canSendReferrerSearchInterest({ ...admission, now: new Date("invalid") })).toBe(false);
    expect(referrerSearchDayKey(new Date("2026-12-06T23:59:59.999Z"))).toBe("2026-12-06");
    expect(referrerSearchDayKey(new Date("2026-12-07T00:00:00Z"))).toBe("2026-12-07");
    expect(() => referrerSearchDayKey(new Date("invalid"))).toThrow(RangeError);
  });
});
