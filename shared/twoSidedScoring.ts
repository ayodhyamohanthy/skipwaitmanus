// D-478 (TRUST-scoring-contracts): mutual quality rating & referral-to-interview
// check for referrers (confirmed referrals -> corroborated landed interviews)
// and seekers (decided referral requests -> corroborated landed interviews).
// Strictly private by default (D-019(e)); never ranks publicly or sells boost
// (D-104); never penalizes waiting requests or <3 samples (D-457); never
// implies guaranteed interviews or outcomes (D-323).
import { z } from "zod";

/** On: shared/twoSidedScoring.ts:10, TRUST_SCORING_ENABLED = true (TRUST-scoring-release is done); false is the one-line rollback. */
export const TRUST_SCORING_ENABLED = true;
/** Minimum decided/confirmed sample before computing a numeric 0-100 score. */
export const TRUST_SCORING_MIN_SAMPLE = 3;
/** Minimum decided/confirmed sample with 0 landed interviews before flagging a check. */
export const TRUST_CHECK_LOW_YIELD_MIN = 5;
export const TRUST_LAPSE_MIN_COUNT = 2;
export const TRUST_LAPSE_MAX_COMPLETION_PCT = 60;
export const TRUST_LOW_TIMELY_MAX_PCT = 50;

const nonNegInt = z.number().int().min(0).max(1_000_000);

export const trustRatingBandSchema = z.enum([
  "building_record",
  "needs_check",
  "establishing",
  "strong_signal",
  "standout",
]);
export type TrustRatingBand = z.infer<typeof trustRatingBandSchema>;

export const referrerCheckCodeSchema = z.enum([
  "low_interview_yield",
  "high_claim_lapse",
  "low_timely_reply",
]);
export type ReferrerCheckCode = z.infer<typeof referrerCheckCodeSchema>;

export const seekerCheckCodeSchema = z.enum([
  "low_interview_yield",
  "weak_pitch_readiness",
]);
export type SeekerCheckCode = z.infer<typeof seekerCheckCodeSchema>;

export const preAcceptReadinessTagSchema = z.enum([
  "unrated_new",
  "developing",
  "strong_readiness",
]);
export type PreAcceptReadinessTag = z.infer<typeof preAcceptReadinessTagSchema>;

export const referrerScoreInputSchema = z
  .strictObject({
    confirmedReferrals: nonNegInt,
    corroboratedInterviews: nonNegInt,
    offersOrHires: nonNegInt.default(0),
    acceptedClaims: nonNegInt,
    completedClaims: nonNegInt,
    lapsedClaims: nonNegInt,
    reviewedTotal: nonNegInt,
    repliedWithin3Days: nonNegInt,
  })
  .superRefine((v, ctx) => {
    if (v.corroboratedInterviews > v.confirmedReferrals) {
      ctx.addIssue({
        code: "custom",
        path: ["corroboratedInterviews"],
        message: "Landed interviews cannot exceed confirmed referrals",
      });
    }
    if (v.offersOrHires > v.corroboratedInterviews) {
      ctx.addIssue({
        code: "custom",
        path: ["offersOrHires"],
        message: "Offers cannot exceed landed interviews",
      });
    }
    if (v.completedClaims + v.lapsedClaims > v.acceptedClaims) {
      ctx.addIssue({
        code: "custom",
        path: ["completedClaims"],
        message: "Completed plus lapsed claims cannot exceed accepted claims",
      });
    }
    if (v.repliedWithin3Days > v.reviewedTotal) {
      ctx.addIssue({
        code: "custom",
        path: ["repliedWithin3Days"],
        message: "Timely replies cannot exceed reviewed decisions",
      });
    }
  });
export type ReferrerScoreInput = z.input<typeof referrerScoreInputSchema>;

export const referrerQualityResultSchema = z.strictObject({
  confirmedReferrals: nonNegInt,
  corroboratedInterviews: nonNegInt,
  interviewYieldPct: z.number().int().min(0).max(100).nullable(),
  referralsPerInterview: z.number().min(1).nullable(),
  completionRatePct: z.number().int().min(0).max(100).nullable(),
  timelyResponsePct: z.number().int().min(0).max(100).nullable(),
  ratioLabel: z.string().min(1),
  score: z.number().int().min(0).max(100).nullable(),
  band: trustRatingBandSchema,
  checks: z.array(referrerCheckCodeSchema),
  summary: z.string().min(1),
});
export type ReferrerQualityResult = z.infer<typeof referrerQualityResultSchema>;

export const seekerScoreInputSchema = z
  .strictObject({
    decidedRequests: nonNegInt,
    waitingRequests: nonNegInt.default(0),
    confirmedReferrals: nonNegInt,
    corroboratedInterviews: nonNegInt,
    pitchReadinessScore: z.number().int().min(0).max(3),
  })
  .superRefine((v, ctx) => {
    if (v.confirmedReferrals > v.decidedRequests) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmedReferrals"],
        message: "Confirmed referrals cannot exceed decided referral requests",
      });
    }
    if (v.corroboratedInterviews > v.confirmedReferrals) {
      ctx.addIssue({
        code: "custom",
        path: ["corroboratedInterviews"],
        message: "Landed interviews cannot exceed confirmed referrals",
      });
    }
  });
export type SeekerScoreInput = z.input<typeof seekerScoreInputSchema>;

export const seekerSignalResultSchema = z.strictObject({
  decidedRequests: nonNegInt,
  waitingRequests: nonNegInt,
  confirmedReferrals: nonNegInt,
  corroboratedInterviews: nonNegInt,
  interviewYieldPct: z.number().int().min(0).max(100).nullable(),
  requestsPerInterview: z.number().min(1).nullable(),
  referralAcceptancePct: z.number().int().min(0).max(100).nullable(),
  ratioLabel: z.string().min(1),
  score: z.number().int().min(0).max(100).nullable(),
  band: trustRatingBandSchema,
  checks: z.array(seekerCheckCodeSchema),
  summary: z.string().min(1),
});
export type SeekerSignalResult = z.infer<typeof seekerSignalResultSchema>;

export const preAcceptReadinessProjectionSchema = z.strictObject({
  tag: preAcceptReadinessTagSchema,
  label: z.string().min(1),
});
export type PreAcceptReadinessProjection = z.infer<typeof preAcceptReadinessProjectionSchema>;

export const twoSidedScoreSummaryResponseSchema = z.strictObject({
  enabled: z.boolean(),
  referrer: referrerQualityResultSchema.nullable(),
  seeker: seekerSignalResultSchema.nullable(),
});
export type TwoSidedScoreSummaryResponse = z.infer<typeof twoSidedScoreSummaryResponseSchema>;

function bandForScore(score: number, hasCheck: boolean): TrustRatingBand {
  if (hasCheck || score < 45) return "needs_check";
  if (score < 65) return "establishing";
  if (score < 85) return "strong_signal";
  return "standout";
}

/**
 * Computes a private referrer effectiveness rating from confirmed referrals vs
 * corroborated landed interviews, claim follow-through, and reply responsiveness.
 */
export function computeReferrerQualityScore(raw: ReferrerScoreInput): ReferrerQualityResult {
  const input = referrerScoreInputSchema.parse(raw);
  const { confirmedReferrals, corroboratedInterviews, acceptedClaims, completedClaims, lapsedClaims, reviewedTotal, repliedWithin3Days } = input;

  const interviewYieldPct = confirmedReferrals > 0 ? Math.round((corroboratedInterviews / confirmedReferrals) * 100) : null;
  const referralsPerInterview = corroboratedInterviews > 0 ? Number((confirmedReferrals / corroboratedInterviews).toFixed(1)) : null;
  const completionRatePct = acceptedClaims > 0 ? Math.round((completedClaims / acceptedClaims) * 100) : null;
  const timelyResponsePct = reviewedTotal > 0 ? Math.round((repliedWithin3Days / reviewedTotal) * 100) : null;
  const ratioLabel = `${corroboratedInterviews} landed ${corroboratedInterviews === 1 ? "interview" : "interviews"} / ${confirmedReferrals} ${confirmedReferrals === 1 ? "referral" : "referrals"}`;

  const checks: ReferrerCheckCode[] = [];
  if (confirmedReferrals >= TRUST_CHECK_LOW_YIELD_MIN && corroboratedInterviews === 0) {
    checks.push("low_interview_yield");
  }
  if (lapsedClaims >= TRUST_LAPSE_MIN_COUNT && completionRatePct !== null && completionRatePct < TRUST_LAPSE_MAX_COMPLETION_PCT) {
    checks.push("high_claim_lapse");
  }
  if (reviewedTotal >= TRUST_CHECK_LOW_YIELD_MIN && timelyResponsePct !== null && timelyResponsePct < TRUST_LOW_TIMELY_MAX_PCT) {
    checks.push("low_timely_reply");
  }

  if (confirmedReferrals < TRUST_SCORING_MIN_SAMPLE) {
    return referrerQualityResultSchema.parse({
      confirmedReferrals,
      corroboratedInterviews,
      interviewYieldPct,
      referralsPerInterview,
      completionRatePct,
      timelyResponsePct,
      ratioLabel,
      score: null,
      band: "building_record",
      checks,
      summary: `Building your record (${confirmedReferrals}/${TRUST_SCORING_MIN_SAMPLE} confirmed referrals). Refer only candidates you can genuinely vouch for.`,
    });
  }

  // 55 pts interview conversion (normalized at 50% realistic interview yield benchmark),
  // 25 pts claim completion, 20 pts timely 3-day responsiveness.
  const yieldScore = Math.min(1, corroboratedInterviews / confirmedReferrals / 0.5) * 55;
  const completionScore = ((completionRatePct ?? 100) / 100) * 25;
  const timelyScore = ((timelyResponsePct ?? 100) / 100) * 20;
  const score = Math.max(0, Math.min(100, Math.round(yieldScore + completionScore + timelyScore)));
  const band = bandForScore(score, checks.length > 0);

  const summary =
    checks.includes("low_interview_yield")
      ? `Check: ${confirmedReferrals} referrals confirmed with 0 corroborated interviews yet. Review role alignment and intro notes.`
      : checks.includes("high_claim_lapse")
        ? `Check: ${lapsedClaims} accepted claims timed out before marking Referred.`
        : `Private track record: ${ratioLabel}${interviewYieldPct !== null ? ` (${interviewYieldPct}% interview yield)` : ""}.`;

  return referrerQualityResultSchema.parse({
    confirmedReferrals,
    corroboratedInterviews,
    interviewYieldPct,
    referralsPerInterview,
    completionRatePct,
    timelyResponsePct,
    ratioLabel,
    score,
    band,
    checks,
    summary,
  });
}

/**
 * Computes a private seeker signal rating from decided referral requests vs
 * corroborated landed interviews. Waiting/unclaimed requests never reduce score (D-457).
 */
export function computeSeekerSignalScore(raw: SeekerScoreInput): SeekerSignalResult {
  const input = seekerScoreInputSchema.parse(raw);
  const { decidedRequests, waitingRequests, confirmedReferrals, corroboratedInterviews, pitchReadinessScore } = input;

  const interviewYieldPct = decidedRequests > 0 ? Math.round((corroboratedInterviews / decidedRequests) * 100) : null;
  const requestsPerInterview = corroboratedInterviews > 0 ? Number((decidedRequests / corroboratedInterviews).toFixed(1)) : null;
  const referralAcceptancePct = decidedRequests > 0 ? Math.round((confirmedReferrals / decidedRequests) * 100) : null;
  const ratioLabel = `${corroboratedInterviews} landed ${corroboratedInterviews === 1 ? "interview" : "interviews"} / ${decidedRequests} decided ${decidedRequests === 1 ? "referral request" : "referral requests"}`;

  const checks: SeekerCheckCode[] = [];
  if (decidedRequests >= TRUST_CHECK_LOW_YIELD_MIN && corroboratedInterviews === 0) {
    checks.push("low_interview_yield");
  }
  if (pitchReadinessScore < 2) {
    checks.push("weak_pitch_readiness");
  }

  if (decidedRequests < TRUST_SCORING_MIN_SAMPLE) {
    return seekerSignalResultSchema.parse({
      decidedRequests,
      waitingRequests,
      confirmedReferrals,
      corroboratedInterviews,
      interviewYieldPct,
      requestsPerInterview,
      referralAcceptancePct,
      ratioLabel,
      score: null,
      band: "building_record",
      checks,
      summary: `Building your record (${decidedRequests}/${TRUST_SCORING_MIN_SAMPLE} decided referral requests). Waiting requests do not affect your score.`,
    });
  }

  // 45 pts interview yield (normalized at 35% decided->interview benchmark),
  // 30 pts referral acceptance (normalized at 65% benchmark), 25 pts pitch readiness.
  const yieldScore = Math.min(1, corroboratedInterviews / decidedRequests / 0.35) * 45;
  const acceptanceScore = Math.min(1, confirmedReferrals / decidedRequests / 0.65) * 30;
  const pitchScore = (pitchReadinessScore / 3) * 25;
  const score = Math.max(0, Math.min(100, Math.round(yieldScore + acceptanceScore + pitchScore)));
  const band = bandForScore(score, checks.includes("low_interview_yield"));

  const summary = checks.includes("low_interview_yield")
    ? `Ready check: ${decidedRequests} decided referral requests with 0 landed interviews yet. Tighten fit evidence with Pitch Builder before sending next.`
    : `Private request signal: ${ratioLabel}${interviewYieldPct !== null ? ` (${interviewYieldPct}% interview yield)` : ""}.`;

  return seekerSignalResultSchema.parse({
    decidedRequests,
    waitingRequests,
    confirmedReferrals,
    corroboratedInterviews,
    interviewYieldPct,
    requestsPerInterview,
    referralAcceptancePct,
    ratioLabel,
    score,
    band,
    checks,
    summary,
  });
}

/**
 * Returns ONLY a safe anonymized readiness label for a pre-accept referrer view,
 * hiding exact numeric scores, request counts, and company rejection history (D-019(e)).
 */
export function buildPreAcceptReadinessTag(input: {
  pitchReadinessScore: number;
  decidedRequests: number;
  band: TrustRatingBand;
}): PreAcceptReadinessProjection {
  if (input.decidedRequests >= TRUST_SCORING_MIN_SAMPLE && (input.band === "strong_signal" || input.band === "standout")) {
    return { tag: "strong_readiness", label: "Strong fit signal · 3/3 pitch checks" };
  }
  if (input.pitchReadinessScore >= 2) {
    return { tag: "strong_readiness", label: "Structured pitch ready" };
  }
  if (input.pitchReadinessScore === 1 || input.decidedRequests > 0) {
    return { tag: "developing", label: "Developing pitch" };
  }
  return { tag: "unrated_new", label: "New request · no prior history needed" };
}
