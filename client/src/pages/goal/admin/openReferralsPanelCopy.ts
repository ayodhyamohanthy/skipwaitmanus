// OPEN-metrics admin panel copy (D-425, D-531): plain labels for the closed
// openReferralMetrics contract. Every missing source and gap is said out loud.
import type {
  OpenReferralMetric, OpenReferralMetricsReason, OpenReferralMetricsReport, OpenReferralMetricsTiming,
} from "@shared/openToReferralsMetrics";

const DAY_MS = 86_400_000;

export const METRIC_REASON_COPY: Record<OpenReferralMetricsReason, string> = {
  identity_unavailable: "Some accounts could not be mapped to a canonical person, so identities are unavailable.",
  consent_history_unavailable: "Consent history could not be read.",
  targets_unavailable: "Consent target history could not be read.",
  interests_unavailable: "Interest history could not be read.",
  requests_unavailable: "Referral request history could not be read.",
  transitions_unavailable: "Request transition history could not be read.",
  prompt_exposure_unavailable: "No durable record of when the opt-in prompt was shown exists yet.",
  request_consent_attribution_missing: "A consent cannot yet be tied to the exact request that prompted it.",
  privacy_source_unavailable: "No structured Open to referrals privacy complaint source exists yet.",
  pilot_not_recorded: "No pilot start and company list is recorded.",
  pilot_period_mismatch: "The recorded pilot period or companies do not match this query.",
  empty_denominator: "The denominator is zero, so no rate can be calculated.",
  timing_gaps: "Some timing samples are missing and are left out of the median.",
  baseline_empty: "There are no ordinary accepted requests in this period for comparison.",
  cohort_link_missing: "An interest's request could not be matched to its directory company or consent.",
  erasure_not_integrated: "Privacy erasure is not yet integrated with the Open tables.",
  release_evidence_unverified: "Release evidence is unverified for this supplied snapshot.",
};

export const GATE_COPY: Record<OpenReferralMetric["gate"], string> = {
  met: "At or above target",
  below: "Below target",
  kill: "Kill threshold reached",
  unavailable: "No verdict possible yet",
};

export const VERDICT_COPY: Record<OpenReferralMetricsReport["verdict"], string> = {
  kill: "Kill threshold reached",
  unavailable: "Not enough evidence for a verdict",
};

export const reasonCopy = (reason: OpenReferralMetricsReason): string => METRIC_REASON_COPY[reason];

export const rateCopy = (rate: number | null): string => rate === null ? "Unavailable" : `${Math.round(rate * 10_000) / 100}%`;

export const countCopy = (value: number | null): string => value === null ? "Unavailable" : String(value);

export const durationCopy = (ms: number | null): string => {
  if (ms === null) return "No timing samples";
  if (ms >= 3_600_000) return `${Math.round(ms / 360_000) / 10} hours`;
  if (ms >= 60_000) return `${Math.round(ms / 6_000) / 10} minutes`;
  return `${Math.max(0, Math.round(ms / 1000))} seconds`;
};

export const timingCopy = (timing: OpenReferralMetricsTiming): string => {
  const label = timing.origin === "interest_created" ? "From interest to acceptance" : "From first visibility to acceptance";
  return `${label}: ${durationCopy(timing.medianMs)} · ${timing.samplesCount} samples · ${timing.gapCount} gaps`;
};

/** The most recent complete 14-day UTC period ending at today's UTC midnight. */
export function defaultStartDate(today: Date): string {
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return new Date(midnight - 14 * DAY_MS).toISOString().slice(0, 10);
}

export function periodFromStartDate(startDate: string): { startAt: string; endExclusive: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return null;
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== startDate) return null;
  return { startAt: `${startDate}T00:00:00.000Z`, endExclusive: new Date(start + 14 * DAY_MS).toISOString() };
}
