import { z } from "zod";

const DAY_MS = 86_400_000;
const id = z.number().int().min(1).max(2_147_483_647);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const utc = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const companyIds = z.array(id).min(1).max(5).refine(ids => new Set(ids).size === ids.length, "Choose each company once");
/** An explicit half-open, two-week pilot observation period; never a deployment date. */
export const openReferralMetricsQuerySchema = z.strictObject({ startAt: utc, endExclusive: utc, companyIds })
  .refine(query => Date.parse(query.startAt) % DAY_MS === 0 && Date.parse(query.endExclusive) - Date.parse(query.startAt) === 14 * DAY_MS,
    "Choose exactly fourteen UTC days starting at midnight");
export type OpenReferralMetricsQuery = z.infer<typeof openReferralMetricsQuerySchema>;

/** These are normalized source projections, not new persistence or client write contracts. */
export const openReferralMetricsSnapshotSchema = z.strictObject({
  people: z.array(z.strictObject({ personId: id, exclusion: z.enum(["none", "sandbox", "operator"]) }))
    .refine(rows => new Set(rows.map(row => row.personId)).size === rows.length, "Classify each canonical person once").nullable(),
  consents: z.array(z.strictObject({
    id, personId: id, granted: z.boolean(), source: z.enum(["after_request", "settings"]),
    policyVersion: z.string().min(1).max(32), createdAt: utc,
  })).nullable(),
  targets: z.array(z.strictObject({ consentId: id, companyId: id, catalogJobId: id })).nullable(),
  interests: z.array(z.strictObject({
    id, consentId: id, seekerPersonId: id, referrerPersonId: id, companyId: id, catalogJobId: id,
    requestId: id.nullable(), createdAt: utc,
  })).nullable(),
  requests: z.array(z.strictObject({ id, seekerPersonId: id, companyId: id, createdAt: utc, firstVisibleAt: utc.nullable() })).nullable(),
  transitions: z.array(z.strictObject({
    id, requestId: id, actorPersonId: id, operationKey: z.string().min(1).max(120),
    action: z.enum(["approve", "review", "pass", "decline", "claim", "other"]), resultingStatus: z.enum(["approved", "other"]), createdAt: utc,
  })).nullable(),
  // No such durable exposure/request-to-consent source exists yet: the real adapter must return null.
  prompts: z.array(z.strictObject({ personId: id, requestId: id, consentId: id.nullable(), createdAt: utc })).nullable(),
  // No OPEN-linked privacy category exists in safetyReports: never derive this from erasure or free text.
  privacyComplaints: z.array(z.strictObject({ id, personId: id, companyId: id, createdAt: utc, kind: z.literal("open_referrals_privacy") })).nullable(),
  pilot: z.strictObject({ startAt: utc, companyIds }).nullable(),
});
export type OpenReferralMetricsSnapshot = z.infer<typeof openReferralMetricsSnapshotSchema>;

export const OPEN_REFERRAL_METRICS_REASONS = [
  "identity_unavailable", "consent_history_unavailable", "targets_unavailable", "interests_unavailable",
  "requests_unavailable", "transitions_unavailable", "prompt_exposure_unavailable", "request_consent_attribution_missing",
  "privacy_source_unavailable", "pilot_not_recorded", "pilot_period_mismatch", "empty_denominator",
  "timing_gaps", "baseline_empty", "cohort_link_missing", "erasure_not_integrated", "release_evidence_unverified",
] as const;
const reason = z.enum(OPEN_REFERRAL_METRICS_REASONS);
export type OpenReferralMetricsReason = z.infer<typeof reason>;
const metricFields = {
  numerator: count.nullable(), denominator: count.nullable(), rate: z.number().min(0).max(1).nullable(),
  samplesCount: count, gapCount: count,
};
function measurement<Fields extends z.ZodRawShape>(fields: Fields) {
  return z.discriminatedUnion("state", [
    z.strictObject({ ...metricFields, ...fields, state: z.literal("measured"), reasons: z.array(reason).max(0), gate: z.enum(["met", "below", "kill"]) }),
    z.strictObject({ ...metricFields, ...fields, state: z.literal("unavailable"), reasons: z.array(reason).min(1), gate: z.literal("unavailable") }),
  ]).superRefine((metric, ctx) => {
    const counts = z.object(metricFields).parse(metric);
    const expected = counts.numerator !== null && counts.denominator !== null && counts.denominator > 0
      ? counts.numerator / counts.denominator : null;
    if (counts.rate !== expected) ctx.addIssue({ code: "custom", path: ["rate"], message: "Rate must match the raw counts" });
  });
}
export const openReferralMetricSchema = measurement({});
export type OpenReferralMetric = z.infer<typeof openReferralMetricSchema>;
const timing = z.strictObject({
  origin: z.enum(["interest_created", "first_visibility"]), samplesCount: count, gapCount: count, medianMs: z.number().min(0).nullable(),
}).refine(value => (value.samplesCount === 0) === (value.medianMs === null), "A median requires actual timing samples");
export type OpenReferralMetricsTiming = z.infer<typeof timing>;
/** Aggregates only. A supplied snapshot never establishes production completeness or release acceptance. */
export const openReferralMetricsReportSchema = z.strictObject({
  version: z.literal(1), evidence: z.literal("supplied_snapshot"), query: openReferralMetricsQuerySchema,
  verdict: z.enum(["unavailable", "kill"]), reasons: z.array(reason),
  optIn: measurement({ optedInSeekers: count.nullable(), activeAtEnd: count.nullable(), afterRequestGrants: count.nullable() }),
  interest: measurement({ interests: count.nullable() }),
  acceptance: measurement({
    requests: count.nullable(), acceptedRequests: count.nullable(),
    interestToAcceptance: timing, visibilityToAcceptance: timing, ordinaryVisibilityToAcceptance: timing,
  }),
  activity: measurement({
    currentWeek: count.nullable(), previousWeek: count.nullable(), prePilotWeek: count.nullable(),
    prePilotPreviousWeek: count.nullable(), baselineWeeklyMean: z.number().min(0).nullable(),
  }),
  optOut: measurement({}), privacy: measurement({}),
});
export type OpenReferralMetricsReport = z.infer<typeof openReferralMetricsReportSchema>;
