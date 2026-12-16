import { describe, expect, it } from "vitest";
import {
  TRUST_SCORING_ENABLED,
  TRUST_SCORING_MIN_SAMPLE,
  buildPreAcceptReadinessTag,
  computeReferrerQualityScore,
  computeSeekerSignalScore,
  twoSidedScoreSummaryResponseSchema,
} from "./twoSidedScoring";

describe("twoSidedScoring contracts (D-478)", () => {
  it("keeps TRUST_SCORING_ENABLED false until release verification and preserves building_record under floor", () => {
    expect(TRUST_SCORING_ENABLED).toBe(false);
    expect(TRUST_SCORING_MIN_SAMPLE).toBe(3);

    const earlyReferrer = computeReferrerQualityScore({
      confirmedReferrals: 2,
      corroboratedInterviews: 1,
      acceptedClaims: 2,
      completedClaims: 2,
      lapsedClaims: 0,
      reviewedTotal: 2,
      repliedWithin3Days: 2,
    });
    expect(earlyReferrer.score).toBeNull();
    expect(earlyReferrer.band).toBe("building_record");
    expect(earlyReferrer.checks).toEqual([]);
    expect(earlyReferrer.ratioLabel).toBe("1 landed interview / 2 referrals");

    const earlySeeker = computeSeekerSignalScore({
      decidedRequests: 1,
      waitingRequests: 8,
      confirmedReferrals: 1,
      corroboratedInterviews: 0,
      pitchReadinessScore: 3,
    });
    expect(earlySeeker.score).toBeNull();
    expect(earlySeeker.band).toBe("building_record");
    expect(earlySeeker.waitingRequests).toBe(8);
    expect(earlySeeker.summary).toContain("Waiting requests do not affect your score");
  });

  it("computes referrer score from referrals -> landed interviews and flags low yield or high claim lapse", () => {
    const standout = computeReferrerQualityScore({
      confirmedReferrals: 10,
      corroboratedInterviews: 5,
      offersOrHires: 2,
      acceptedClaims: 10,
      completedClaims: 10,
      lapsedClaims: 0,
      reviewedTotal: 12,
      repliedWithin3Days: 12,
    });
    expect(standout.score).toBe(100);
    expect(standout.band).toBe("standout");
    expect(standout.interviewYieldPct).toBe(50);
    expect(standout.referralsPerInterview).toBe(2);
    expect(standout.checks).toEqual([]);

    const flagged = computeReferrerQualityScore({
      confirmedReferrals: 6,
      corroboratedInterviews: 0,
      acceptedClaims: 10,
      completedClaims: 5,
      lapsedClaims: 4,
      reviewedTotal: 10,
      repliedWithin3Days: 4,
    });
    expect(flagged.band).toBe("needs_check");
    expect(flagged.checks).toEqual(["low_interview_yield", "high_claim_lapse", "low_timely_reply"]);
    expect(flagged.summary).toContain("0 corroborated interviews yet");
  });

  it("excludes waiting requests from seeker rating (D-457) and flags non-blocking readiness check", () => {
    const sameWithManyWaiting = computeSeekerSignalScore({
      decidedRequests: 4,
      waitingRequests: 25,
      confirmedReferrals: 3,
      corroboratedInterviews: 2,
      pitchReadinessScore: 3,
    });
    const zeroWaiting = computeSeekerSignalScore({
      decidedRequests: 4,
      waitingRequests: 0,
      confirmedReferrals: 3,
      corroboratedInterviews: 2,
      pitchReadinessScore: 3,
    });
    expect(sameWithManyWaiting.score).toBe(zeroWaiting.score);
    expect(sameWithManyWaiting.interviewYieldPct).toBe(50);
    expect(sameWithManyWaiting.requestsPerInterview).toBe(2);
    expect(sameWithManyWaiting.band).toBe("standout");

    const needsCheck = computeSeekerSignalScore({
      decidedRequests: 5,
      waitingRequests: 2,
      confirmedReferrals: 1,
      corroboratedInterviews: 0,
      pitchReadinessScore: 1,
    });
    expect(needsCheck.band).toBe("needs_check");
    expect(needsCheck.checks).toEqual(["low_interview_yield", "weak_pitch_readiness"]);
    expect(needsCheck.summary).toContain("Pitch Builder");
  });

  it("rejects impossible self-inflated interview provenance and leaks zero PII in pre-accept readiness tags", () => {
    expect(() =>
      computeReferrerQualityScore({
        confirmedReferrals: 2,
        corroboratedInterviews: 4,
        acceptedClaims: 2,
        completedClaims: 2,
        lapsedClaims: 0,
        reviewedTotal: 2,
        repliedWithin3Days: 2,
      }),
    ).toThrow();

    expect(() =>
      computeSeekerSignalScore({
        decidedRequests: 3,
        confirmedReferrals: 5,
        corroboratedInterviews: 1,
        pitchReadinessScore: 2,
      }),
    ).toThrow();

    const tag = buildPreAcceptReadinessTag({
      pitchReadinessScore: 3,
      decidedRequests: 4,
      band: "strong_signal",
    });
    expect(tag.tag).toBe("strong_readiness");
    expect(tag.label).not.toMatch(/\d+\/100|rejected|declined/i);

    const parsed = twoSidedScoreSummaryResponseSchema.parse({
      enabled: TRUST_SCORING_ENABLED,
      referrer: null,
      seeker: null,
    });
    expect(parsed.enabled).toBe(false);
  });
});
