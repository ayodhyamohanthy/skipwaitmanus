import { describe, expect, it } from "vitest";
import { OPEN_REFERRAL_POLICY_VERSION, openReferralProfileSchema } from "../shared/openToReferrals";
import {
  evaluateOpenReferralCohort, openReferralCohortSnapshotSchema, projectOpenReferralCard,
  type OpenReferralCohortSnapshot,
} from "./openToReferralsCards";

const cardRef = "7205fd41-1026-4e3e-818d-d006bc468a73";
const verifiedAt = new Date("2026-12-01T12:00:00.000Z");
type Eligibility = OpenReferralCohortSnapshot["viewer"]["eligibility"];
const eligible: NonNullable<Eligibility> = { active: true, suspended: false, exclusion: "none" };
const ineligibleCases: Eligibility[] = [null, { ...eligible, suspended: true }, { ...eligible, active: false },
  { ...eligible, exclusion: "sandbox" }, { ...eligible, exclusion: "operator" }];
const profile = openReferralProfileSchema.parse({ jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" } });
function fixture(count = 3) {
  const people: NonNullable<OpenReferralCohortSnapshot["people"]> = Array.from({ length: count }, (_, index) => ({
    canonicalPersonId: index + 10, userIds: [index + 201], eligibility: eligible, workEmails: [],
  }));
  const consents: OpenReferralCohortSnapshot["consents"] = Array.from({ length: count }, (_, index) => ({
    id: index + 1000, canonicalPersonId: index + 10, policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: true,
    profile, targets: [{ companyId: 7, catalogJobId: 11 }],
  }));
  const blocks: NonNullable<OpenReferralCohortSnapshot["blocks"]> = [];
  return {
    complete: true,
    viewer: {
      canonicalPersonId: 1, userIds: [101, 102], eligibility: eligible,
      company: { companyId: 7, domains: ["fictional.test", "fictional-global.test"], listed: true, pilot: true },
      verification: { verifiedCompanyAccess: true, workEmailDomain: "fictional.test", workEmailVerifiedAt: verifiedAt, current: true, codeRequired: false },
    },
    people, consents,
    roles: [
      { catalogJobId: 11, companyId: 7, title: "Platform engineer", open: true },
      { catalogJobId: 22, companyId: 7, title: "Software engineer", open: true },
      { catalogJobId: 33, companyId: 8, title: "Engineer elsewhere", open: true },
    ],
    blocks,
  } satisfies OpenReferralCohortSnapshot;
}
function result(snapshot: OpenReferralCohortSnapshot, personId = 10) {
  const evaluation = evaluateOpenReferralCohort(snapshot).find(row => row.seekerPersonId === personId);
  if (!evaluation) throw new Error("Expected a consent evaluation");
  return evaluation;
}
const details = (snapshot: OpenReferralCohortSnapshot) => evaluateOpenReferralCohort(snapshot).map(row => row.detail);
const projected = (snapshot: OpenReferralCohortSnapshot) => projectOpenReferralCard(cardRef, result(snapshot));

describe("OPEN shared consent and anonymity evaluator (D-425/D-471)", () => {
  it("shows the approved matched fields at three distinct eligible people", () => {
    expect(details(fixture())).toEqual(["matched", "matched", "matched"]);
    expect(projected(fixture())).toEqual({
      cardRef, detail: "matched", jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" },
      targetRole: { catalogJobId: 11, title: "Platform engineer" },
    });
  });

  it("removes both preference and role when only the function/band cohort reaches three", () => {
    const snapshot = fixture();
    snapshot.consents = snapshot.consents.map((row, index) => ({ ...row,
      profile: openReferralProfileSchema.parse({ ...profile, preference: { kind: "region", countryCode: ["IN", "US", "GB"][index] ?? "IN" } }),
    }));
    expect(details(snapshot)).toEqual(["coarse", "coarse", "coarse"]);
    expect(projected(snapshot)).toEqual({ cardRef, detail: "coarse", jobFunction: "Engineering", levelBand: "mid" });
  });

  it("withholds every field below the coarse floor", () => {
    expect(details(fixture(2))).toEqual(["withheld", "withheld"]);
    expect(projected(fixture(2))).toBeNull();
    expect(evaluateOpenReferralCohort(fixture(0))).toEqual([]);
  });

  it("does not combine different functions or bands to meet either floor", () => {
    const snapshot = fixture();
    snapshot.consents = snapshot.consents.map((row, index) => ({ ...row,
      profile: openReferralProfileSchema.parse({ ...profile, levelBand: index === 2 ? "senior" : "mid" }),
    }));
    expect(details(snapshot)).toEqual(["withheld", "withheld", "withheld"]);
    snapshot.consents = snapshot.consents.map((row, index) => ({ ...row,
      profile: openReferralProfileSchema.parse({ ...profile, jobFunction: index === 2 ? "Design" : "Engineering" }),
    }));
    expect(details(snapshot)).toEqual(["withheld", "withheld", "withheld"]);
  });

  it("counts canonical people once despite aliases, repeated history and duplicate targets", () => {
    const snapshot = fixture(2);
    const first = snapshot.consents[0];
    const person = snapshot.people[0];
    if (!first || !person) throw new Error("Missing fixture");
    snapshot.consents = [...snapshot.consents, first, { ...first, id: 2000,
      targets: [...first.targets, ...first.targets, { companyId: 7, catalogJobId: 22 }],
    }];
    snapshot.people.push({ ...person, userIds: [501] });
    expect(details(snapshot)).toEqual(["withheld", "withheld"]);
    expect(result(snapshot).consentId).toBe(2000);
  });

  it("keeps one deterministic card per person and every eligible target for interest validation", () => {
    const snapshot = fixture();
    snapshot.consents = snapshot.consents.map(row => ({ ...row, targets: [
      { companyId: 7, catalogJobId: 22 }, ...row.targets, ...row.targets,
    ] }));
    const evaluation = result(snapshot);
    expect(evaluateOpenReferralCohort(snapshot)).toHaveLength(3);
    if (evaluation.detail !== "matched") throw new Error("Expected matched card");
    expect(evaluation.targetRole.catalogJobId).toBe(11);
    expect(evaluation.matchedRoles.map(role => role.catalogJobId)).toEqual([11, 22]);
    expect(evaluation.eligibleRoleIds).toEqual([11, 22]);
    expect(evaluation.eligibleRoleIds).not.toContain(33);
    const reversed = { ...snapshot, people: [...snapshot.people].reverse(), consents: [...snapshot.consents].reverse(), roles: [...snapshot.roles].reverse() };
    expect(evaluateOpenReferralCohort(reversed)).toEqual(evaluateOpenReferralCohort(snapshot));
  });

  it("selects a supported matched role even when a lower target has too few peers", () => {
    const snapshot = fixture();
    snapshot.consents = snapshot.consents.map((row, index) => ({ ...row, targets: [
      ...(index === 0 ? row.targets : []), { companyId: 7, catalogJobId: 22 },
    ] }));
    const evaluation = result(snapshot);
    if (evaluation.detail !== "matched") throw new Error("Expected matched card");
    expect(evaluation.targetRole.catalogJobId).toBe(22);
    expect(evaluation.matchedRoles.map(role => role.catalogJobId)).toEqual([22]);
    expect(evaluation.eligibleRoleIds).toEqual([11, 22]);
  });

  it("does not truncate the cohort to a card page before evaluating it", () => {
    const snapshot = fixture(53);
    snapshot.consents = snapshot.consents.map((row, index) => ({ ...row,
      profile: openReferralProfileSchema.parse({ ...profile, levelBand: index < 50 ? "early" : "mid" }),
    }));
    expect(evaluateOpenReferralCohort(snapshot)).toHaveLength(53);
    expect(result(snapshot, 60).detail).toBe("matched");
  });

  it.each(["revoke", "older-policy", "new-target-company"])("uses the greatest consent id over all history: %s", mode => {
    const snapshot = fixture();
    const first = snapshot.consents[0];
    if (!first) throw new Error("Missing fixture");
    const next = { ...first, id: 2000, consent: mode !== "revoke", profile: mode === "revoke" ? null : profile,
      policyVersion: mode === "older-policy" ? "open-referrals-v0" : OPEN_REFERRAL_POLICY_VERSION,
      targets: mode === "revoke" ? [] : mode === "new-target-company" ? [{ companyId: 8, catalogJobId: 33 }] : first.targets,
    };
    expect(details({ ...snapshot, consents: [next, ...snapshot.consents] })).toEqual(["withheld", "withheld", "withheld"]);
    expect(result({ ...snapshot, consents: [next, ...snapshot.consents] }).consentId).toBe(2000);
  });

  it("never substitutes the live profile or a profile from an older grant", () => {
    const snapshot = fixture();
    expect(openReferralCohortSnapshotSchema.safeParse({ ...snapshot, liveProfile: { ...profile, levelBand: "executive" } }).success).toBe(false);
    expect(openReferralCohortSnapshotSchema.safeParse({ ...snapshot, people: snapshot.people.map(person => ({ ...person, profile })) }).success).toBe(false);
    const first = snapshot.consents[0];
    if (!first) throw new Error("Missing fixture");
    expect(details({ ...snapshot, consents: [...snapshot.consents, { ...first, id: 2000, profile: null }] })).toEqual(["withheld", "withheld", "withheld"]);
    expect(projected(snapshot)?.levelBand).toBe("mid");
  });

  it.each([
    { workEmailDomain: "us.fictional-global.test", workEmailVerifiedAt: verifiedAt },
    { workEmailDomain: "FICTIONAL.TEST.", workEmailVerifiedAt: verifiedAt },
  ])("applies own-employer domains on every seeker alias before k: %o", workEmail => {
    const snapshot = fixture();
    const person = snapshot.people[0];
    if (!person) throw new Error("Missing fixture");
    snapshot.people.push({ ...person, userIds: [501], workEmails: [workEmail] });
    expect(details(snapshot)).toEqual(["withheld", "withheld", "withheld"]);
    snapshot.people = snapshot.people.map(row => ({ ...row, workEmails: row.workEmails?.map(email => ({ ...email, workEmailVerifiedAt: null })) ?? null }));
    expect(details(snapshot)).toEqual(["matched", "matched", "matched"]);
  });

  it.each([
    { blockerUserId: 102, blockedUserId: 501 }, { blockerUserId: 501, blockedUserId: 102 },
  ])("applies blocks in either direction across both people's aliases before k: %o", block => {
    const snapshot = fixture();
    const person = snapshot.people[0];
    if (!person) throw new Error("Missing fixture");
    snapshot.people.push({ ...person, userIds: [501] });
    expect(details({ ...snapshot, blocks: [block] })).toEqual(["withheld", "withheld", "withheld"]);
    expect(details({ ...snapshot, blocks: [{ blockerUserId: 1, blockedUserId: 10 }] })).toEqual(["matched", "matched", "matched"]);
  });

  it.each(ineligibleCases)("denies an ineligible viewer and removes ineligible seekers before k: %o", eligibility => {
    const snapshot = fixture();
    expect(details({ ...snapshot, viewer: { ...snapshot.viewer, eligibility } })).toEqual(["withheld", "withheld", "withheld"]);
    expect(details({ ...snapshot, people: snapshot.people.map((row, index) => index === 0 ? { ...row, eligibility } : row) })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it.each([
    { verifiedCompanyAccess: false }, { current: false }, { codeRequired: true },
    { workEmailVerifiedAt: null }, { workEmailDomain: "other.test" }, { workEmailDomain: null },
  ])("denies missing or stale company verification: %o", change => {
    const snapshot = fixture();
    expect(details({ ...snapshot, viewer: { ...snapshot.viewer, verification: { ...snapshot.viewer.verification, ...change } } })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it.each([{ listed: false }, { pilot: false }, { domains: [] }])("denies a company outside the current listed pilot: %o", change => {
    const snapshot = fixture();
    expect(details({ ...snapshot, viewer: { ...snapshot.viewer, company: { ...snapshot.viewer.company, ...change } } })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it("withholds the viewer's own canonical person despite another alias", () => {
    const snapshot = fixture();
    const person = snapshot.people[0];
    if (!person) throw new Error("Missing fixture");
    snapshot.viewer.canonicalPersonId = person.canonicalPersonId;
    snapshot.viewer.userIds = person.userIds;
    expect(details(snapshot)).toEqual(["withheld", "withheld", "withheld"]);
  });

  it.each(["closed", "wrong-company", "missing"])("removes %s catalog roles before either cohort count", mode => {
    const snapshot = fixture();
    const roles = snapshot.roles.flatMap(role => role.catalogJobId !== 11 ? [role] : mode === "missing" ? [] : [
      { ...role, open: mode !== "closed", companyId: mode === "wrong-company" ? 8 : 7 },
    ]);
    expect(details({ ...snapshot, roles })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it.each([{ complete: false }, { blocks: null }, { people: null }, { roles: null }])("fails closed on unavailable snapshot data: %o", change => {
    expect(details({ ...fixture(), ...change })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it("requires explicit eligibility and complete work-email data", () => {
    const snapshot = fixture();
    const { eligibility, ...viewer } = snapshot.viewer;
    expect(eligibility).toEqual(eligible);
    expect(openReferralCohortSnapshotSchema.safeParse({ ...snapshot, viewer }).success).toBe(false);
    expect(details({ ...snapshot, people: snapshot.people.map((row, index) => index === 0 ? { ...row, workEmails: null } : row) })).toEqual(["withheld", "withheld", "withheld"]);
  });

  it("projects an explicit allowlist and rejects invalid references or nested extra fields", () => {
    const evaluation = result(fixture());
    if (evaluation.detail !== "matched") throw new Error("Expected matched card");
    const extra = { ...evaluation, name: "must not escape", email: "must not escape", count: 3 };
    const extraRole = { ...evaluation, targetRole: { ...evaluation.targetRole, url: "private" } };
    const extraPreference = { ...evaluation, preference: { ...evaluation.preference, city: "private" } };
    expect(projectOpenReferralCard(cardRef, extra)).toEqual(projected(fixture()));
    expect(() => projectOpenReferralCard("person-10", evaluation)).toThrow();
    expect(() => projectOpenReferralCard(cardRef, extraRole)).toThrow();
    expect(() => projectOpenReferralCard(cardRef, extraPreference)).toThrow();
  });
});
