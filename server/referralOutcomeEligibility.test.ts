import { describe, expect, it } from "vitest";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import {
  decideReferralOutcomeEligibility, hasReferralOutcomeReferredProof, resolveReferralOutcomeEpoch,
  type OutcomeAccountFact, type OutcomeEligibilityFacts, type OutcomePersonFact, type OutcomeTransitionFact,
} from "./referralOutcomeEligibility";

const account = (id: number, personId: number | null, patch: Partial<OutcomeAccountFact> = {}): OutcomeAccountFact => ({
  id, canonicalPersonId: personId, suspended: false, email: `user${id}@example.test`, role: "user", ...patch,
});
const person = (id: number, patch: Partial<OutcomePersonFact> = {}): OutcomePersonFact => ({ id, suspended: false, ...patch });
const request = { id: 19, jobId: 5, jobSeekerId: 11, referrerId: 21, status: "approved" };
const epoch = { acceptEventId: 29, acceptedReferrerUserId: 21 };
const base = (patch: Partial<OutcomeEligibilityFacts> = {}): OutcomeEligibilityFacts => ({
  request,
  actorUserId: 11,
  actorAccount: account(11, 7),
  actorPerson: person(7),
  seekerAccount: account(11, 7),
  seekerPerson: person(7),
  acceptedReferrerAccount: account(21, 8),
  acceptedReferrerPerson: person(8),
  epoch,
  referredProof: true,
  blocked: false,
  ...patch,
});
const referrerActor = (patch: Partial<OutcomeEligibilityFacts> = {}) => base({
  actorUserId: 21, actorAccount: account(21, 8), actorPerson: person(8), ...patch,
});

describe("referral outcome eligibility decision", () => {
  it("authorizes the seeker after a real referred proof and exposes only partner-safe state", () => {
    expect(decideReferralOutcomeEligibility(base(), { requireReferred: true })).toEqual({
      state: "authorized",
      authorization: {
        requestId: 19, acceptEventId: 29, reporterPersonId: 7, partnerPersonId: 8,
        reporterRole: "seeker", actorUserId: 11, acceptedReferrerUserId: 21,
        acceptedReferrerPersonId: 8, canReport: true,
      },
    });
  });

  it("authorizes a linked alias account only as an existing participant", () => {
    const alias = decideReferralOutcomeEligibility(base({
      actorUserId: 12, actorAccount: account(12, 7), actorPerson: person(7),
    }), { requireReferred: true });
    expect(alias.state).toBe("authorized");
    if (alias.state === "authorized") {
      expect(alias.authorization.reporterRole).toBe("seeker");
      expect(alias.authorization.reporterPersonId).toBe(7);
      expect(alias.authorization.actorUserId).toBe(12);
    }
    const referrerAlias = decideReferralOutcomeEligibility(referrerActor({
      actorUserId: 22, actorAccount: account(22, 8), actorPerson: person(8),
    }), { referrerSessionFresh: true, requireReferred: true });
    expect(referrerAlias.state).toBe("authorized");
    if (referrerAlias.state === "authorized") {
      expect(referrerAlias.authorization.reporterRole).toBe("referrer");
      expect(referrerAlias.authorization.reporterPersonId).toBe(8);
    }
  });

  it("denies outsiders, same-company nonparticipants and a former partner", () => {
    expect(decideReferralOutcomeEligibility(base({
      actorUserId: 31, actorAccount: account(31, 9), actorPerson: person(9),
    }))).toEqual({ state: "denied", reason: "not_available" });
    const newEpoch = referrerActor({
      request: { ...request, referrerId: 25 },
      epoch: { acceptEventId: 39, acceptedReferrerUserId: 25 },
      acceptedReferrerAccount: account(25, 9),
      acceptedReferrerPerson: person(9),
    });
    expect(decideReferralOutcomeEligibility(newEpoch, { referrerSessionFresh: true })).toEqual({ state: "denied", reason: "not_available" });
  });

  it("requires fresh referrer session proof and returns the existing work-email code reason while stale", () => {
    for (const fresh of [undefined, false]) {
      const expected = { state: "denied", reason: "work_email_code_required" };
      expect(decideReferralOutcomeEligibility(referrerActor(), { referrerSessionFresh: fresh, requireReferred: true })).toEqual(expected);
      expect(decideReferralOutcomeEligibility(referrerActor({ referredProof: false }), { referrerSessionFresh: fresh })).toEqual(expected);
    }
    expect(decideReferralOutcomeEligibility(referrerActor(), { referrerSessionFresh: true, requireReferred: true }).state).toBe("authorized");
  });

  it("lets an eligible participant read without referred proof but refuses reporting until it exists", () => {
    const read = decideReferralOutcomeEligibility(base({ referredProof: false }), { requireReferred: false });
    expect(read.state).toBe("authorized");
    if (read.state === "authorized") expect(read.authorization.canReport).toBe(false);
    expect(decideReferralOutcomeEligibility(base({ referredProof: false }), { requireReferred: true }))
      .toEqual({ state: "denied", reason: "not_referred" });
    expect(decideReferralOutcomeEligibility(referrerActor({ referredProof: false }), { referrerSessionFresh: true, requireReferred: true }))
      .toEqual({ state: "denied", reason: "not_referred" });
  });

  it.each([
    { name: "either-way block", patch: { blocked: true } },
    { name: "seeker account suspended", patch: { seekerAccount: account(11, 7, { suspended: true }) } },
    { name: "referrer account suspended", patch: { acceptedReferrerAccount: account(21, 8, { suspended: true }) } },
    { name: "actor account suspended", patch: { actorAccount: account(11, 7, { suspended: true }) } },
    { name: "seeker person suspended", patch: { seekerPerson: person(7, { suspended: true }) } },
    { name: "referrer person suspended", patch: { acceptedReferrerPerson: person(8, { suspended: true }) } },
    { name: "actor person suspended", patch: { actorPerson: person(7, { suspended: true }) } },
    { name: "missing referrer person", patch: { acceptedReferrerPerson: null } },
    { name: "missing actor account", patch: { actorAccount: null } },
    { name: "unlinked seeker account", patch: { seekerAccount: account(11, null), seekerPerson: null, actorAccount: account(11, null), actorPerson: null } },
    { name: "self-referral", patch: { acceptedReferrerAccount: account(21, 7), acceptedReferrerPerson: person(7) } },
    { name: "mismatched referrer id", patch: { request: { ...request, referrerId: 22 } } },
    { name: "missing epoch", patch: { epoch: null, referredProof: false } },
    { name: "approved status absent", patch: { request: { ...request, status: "pending" } } },
    { name: "fabricated closed status without an epoch", patch: { request: { ...request, status: "closed" }, epoch: null, referredProof: false } },
  ])("denies with neutral not_available on $name", ({ patch }) => {
    expect(decideReferralOutcomeEligibility(base(patch))).toEqual({ state: "denied", reason: "not_available" });
  });

  it("denies sandbox crossover but allows the fixed sandbox pair to report privately", () => {
    expect(decideReferralOutcomeEligibility(base({
      seekerAccount: account(11, 7, { email: SANDBOX_SEEKER_EMAIL }),
    }))).toEqual({ state: "denied", reason: "not_available" });
    expect(decideReferralOutcomeEligibility(base({
      acceptedReferrerAccount: account(21, 8, { email: SANDBOX_REFERRER_EMAIL }),
    }))).toEqual({ state: "denied", reason: "not_available" });
    expect(decideReferralOutcomeEligibility(base({
      seekerAccount: account(11, 7, { email: SANDBOX_SEEKER_EMAIL }),
      acceptedReferrerAccount: account(21, 8, { email: SANDBOX_REFERRER_EMAIL }),
    }), { requireReferred: true }).state).toBe("authorized");
  });
});

describe("acceptance epoch and referral evidence", () => {
  const event = (id: number, action: string, resultingStatus: string, actorUserId = 21): OutcomeTransitionFact =>
    ({ id, action, resultingStatus, actorUserId });

  it("uses the latest acceptance-cycle event and ignores progress, claim or extension events", () => {
    const events = [
      event(10, "claim", "pending", 21), event(20, "approve", "approved", 21),
      event(30, "progress", "intro_made", 21), event(40, "referred_extension", "approved", 21),
      event(50, "progress", "interview", 11),
    ];
    expect(resolveReferralOutcomeEpoch(events)).toEqual({ acceptEventId: 20, acceptedReferrerUserId: 21 });
    expect(resolveReferralOutcomeEpoch([...events, event(60, "step_back", "pending", 21)])).toBeNull();
    expect(resolveReferralOutcomeEpoch([...events, event(60, "step_back", "pending", 21), event(70, "review", "approved", 22)]))
      .toEqual({ acceptEventId: 70, acceptedReferrerUserId: 22 });
  });

  it("requires a later intro_made progress or seeker_confirmed_referred event in the current epoch", () => {
    const events = [event(20, "approve", "approved", 21), event(40, "progress", "interview", 21)];
    expect(hasReferralOutcomeReferredProof(events, 20)).toBe(false);
    expect(hasReferralOutcomeReferredProof([event(10, "progress", "intro_made", 21), ...events], 20)).toBe(false);
    expect(hasReferralOutcomeReferredProof([...events, event(45, "seeker_confirmed_referred", "intro_made", 11)], 20)).toBe(true);
    expect(hasReferralOutcomeReferredProof([...events, event(45, "progress", "intro_made", 21)], 20)).toBe(true);
  });
});
