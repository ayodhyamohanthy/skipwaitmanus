import { OPEN_REFERRAL_POLICY_VERSION } from "../shared/openToReferrals";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import {
  openReferralMetricsQuerySchema, openReferralMetricsReportSchema, openReferralMetricsSnapshotSchema,
  type OpenReferralMetric, type OpenReferralMetricsQuery, type OpenReferralMetricsReason,
  type OpenReferralMetricsReport, type OpenReferralMetricsSnapshot, type OpenReferralMetricsTiming,
} from "../shared/openToReferralsMetrics";

/**
 * Load a consistent, canonical-person snapshot. Null means missing/unreadable history, never an empty result.
 * Include consent/target history before endExclusive, all OPEN request links (also before the period),
 * requests and transitions through endExclusive and both pre-pilot weeks. Resolve every user alias and
 * classify the whole person using existing sandbox/operator rules. This interface supplies no release proof.
 */
export interface OpenReferralMetricsSource {
  loadSnapshot(query: OpenReferralMetricsQuery): Promise<OpenReferralMetricsSnapshot>;
}
const WEEK = 7 * 86_400_000;
const distinct = (values: number[]) => new Set(values).size;
function unique<Row>(rows: Row[] | null, key: (row: Row) => number | string): Row[] {
  return Array.from(new Map((rows ?? []).map(row => [key(row), row])).values());
}
function measure(numerator: number | null, denominator: number | null, reasons: OpenReferralMetricsReason[], samplesCount: number,
  gapCount: number, gate: "met" | "below" | "kill"): OpenReferralMetric {
  const missing = Array.from(new Set(reasons));
  if (denominator === 0) missing.push("empty_denominator");
  const fields = { numerator, denominator, samplesCount, gapCount,
    rate: numerator !== null && denominator !== null && denominator > 0 ? numerator / denominator : null };
  return missing.length ? { ...fields, state: "unavailable", reasons: missing, gate: "unavailable" }
    : { ...fields, state: "measured", reasons: [], gate };
}
function timings(origin: OpenReferralMetricsTiming["origin"], pairs: [number | null, number][]): OpenReferralMetricsTiming {
  const values = pairs.flatMap(([start, end]) => start !== null && end >= start ? [end - start] : []).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  const left = values[middle - 1];
  const right = values[middle];
  const medianMs = right === undefined ? null : values.length % 2 || left === undefined ? right : (left + right) / 2;
  return { origin, samplesCount: values.length, gapCount: pairs.length - values.length, medianMs };
}

export function buildOpenReferralMetrics(input: OpenReferralMetricsQuery, snapshot: OpenReferralMetricsSnapshot): OpenReferralMetricsReport {
  const query = openReferralMetricsQuerySchema.parse(input);
  const s = openReferralMetricsSnapshotSchema.parse(snapshot);
  const start = Date.parse(query.startAt), end = Date.parse(query.endExclusive);
  const time = (value: string) => Date.parse(value);
  const inPeriod = (value: string) => time(value) >= start && time(value) < end;
  const scoped = (companyId: number) => query.companyIds.includes(companyId);
  const people = new Map((s.people ?? []).map(row => [row.personId, row.exclusion]));
  const real = (personId: number) => people.get(personId) === "none";
  const referenced = [
    ...(s.consents ?? []).map(row => row.personId), ...(s.requests ?? []).map(row => row.seekerPersonId),
    ...(s.interests ?? []).flatMap(row => [row.seekerPersonId, row.referrerPersonId]),
    ...(s.transitions ?? []).map(row => row.actorPersonId), ...(s.prompts ?? []).map(row => row.personId),
    ...(s.privacyComplaints ?? []).map(row => row.personId),
  ];
  const identityMissing = s.people === null || referenced.some(id => !people.has(id));
  const reasons = (sources: [boolean, OpenReferralMetricsReason][]): OpenReferralMetricsReason[] => [
    ...(identityMissing ? ["identity_unavailable" as const] : []), ...sources.flatMap(([missing, reason]) => missing ? [reason] : []),
  ];
  const consents = unique(s.consents, row => row.id).filter(row => real(row.personId) && time(row.createdAt) < end);
  const targets = s.targets ?? [];
  const targeted = (consentId: number) => targets.some(row => row.consentId === consentId && scoped(row.companyId));
  const latest = (before: number) => {
    const result = new Map<number, typeof consents[number]>();
    for (const row of consents.filter(row => time(row.createdAt) < before)) {
      if (row.id > (result.get(row.personId)?.id ?? 0)) result.set(row.personId, row);
    }
    return Array.from(result.values());
  };
  const granted = (row: typeof consents[number]) => row.granted && row.policyVersion === OPEN_REFERRAL_POLICY_VERSION && targeted(row.id);
  // The cohort includes grants active at the start or made during the period, including later revocations.
  const cohort = [...latest(start), ...consents.filter(row => inPeriod(row.createdAt))].filter(granted);
  const cohortPeople = new Set(cohort.map(row => row.personId));
  const consentById = new Map(consents.map(row => [row.id, row]));
  const consentReasons = reasons([[s.consents === null, "consent_history_unavailable"], [s.targets === null, "targets_unavailable"]]);
  const optedInSeekers = consentReasons.length ? null : cohortPeople.size;
  const requests = unique(s.requests, row => row.id).filter(row => real(row.seekerPersonId) && scoped(row.companyId) && time(row.createdAt) < end);
  const requestById = new Map(requests.map(row => [row.id, row]));
  const rawInterests = unique(s.interests, row => row.id).filter(row => real(row.seekerPersonId) && real(row.referrerPersonId)
    && row.seekerPersonId !== row.referrerPersonId && scoped(row.companyId) && inPeriod(row.createdAt));
  const interests = rawInterests.filter(row => {
    const consent = consentById.get(row.consentId);
    return consent?.personId === row.seekerPersonId && granted(consent) && cohortPeople.has(row.seekerPersonId)
      && time(consent.createdAt) <= time(row.createdAt) && targets.some(target => target.consentId === row.consentId
        && target.companyId === row.companyId && target.catalogJobId === row.catalogJobId);
  });
  const interestReasons = [...consentReasons, ...reasons([[s.interests === null, "interests_unavailable"],
    [rawInterests.length !== interests.length, "cohort_link_missing"]])];
  const recipients = new Set(interests.map(row => row.seekerPersonId));
  const prompts = (s.prompts ?? []).filter(row => real(row.personId) && inPeriod(row.createdAt) && requestById.has(row.requestId));
  const attributed = prompts.filter(row => {
    const consent = row.consentId === null ? undefined : consentById.get(row.consentId);
    return consent?.personId === row.personId && consent.source === "after_request" && granted(consent) && inPeriod(consent.createdAt)
      && requestById.get(row.requestId)?.seekerPersonId === row.personId && time(consent.createdAt) >= time(row.createdAt);
  });
  const brokenAttribution = prompts.some(row => row.consentId !== null && !attributed.includes(row));
  const optInReasons = [...consentReasons, ...reasons([[s.prompts === null, "prompt_exposure_unavailable"],
    [s.requests === null, "requests_unavailable"], [s.prompts === null || brokenAttribution, "request_consent_attribution_missing"]])];
  const optInNumerator = optInReasons.length ? null : distinct(attributed.map(row => row.personId));
  const optInDenominator = optInReasons.length ? null : distinct(prompts.map(row => row.personId));
  const optIn = { ...measure(optInNumerator, optInDenominator, optInReasons, attributed.length, Number(brokenAttribution),
    optInDenominator && optInNumerator !== null && optInNumerator / optInDenominator >= 0.3 ? "met" : "below"), optedInSeekers,
    activeAtEnd: consentReasons.length ? null : latest(end).filter(granted).length,
    afterRequestGrants: consentReasons.length ? null : distinct(cohort.filter(row => row.source === "after_request").map(row => row.personId)) };
  const interest = { ...measure(interestReasons.length ? null : recipients.size, optedInSeekers, interestReasons,
    interests.length, rawInterests.length - interests.length, optedInSeekers && recipients.size / optedInSeekers >= 0.2 ? "met" : "below"),
    interests: interestReasons.length ? null : interests.length };

  const transitions = unique(unique(s.transitions, row => row.id), row => `${row.requestId}:${row.operationKey}`)
    .filter(row => real(row.actorPersonId) && requestById.has(row.requestId) && time(row.createdAt) < end);
  const approvals = transitions.filter(row => (row.action === "approve" || row.action === "review" && row.resultingStatus === "approved")
    && row.actorPersonId !== requestById.get(row.requestId)?.seekerPersonId).sort((a, b) => time(a.createdAt) - time(b.createdAt) || a.id - b.id);
  const firstApproval = new Map<number, typeof approvals[number]>();
  for (const row of approvals) if (!firstApproval.has(row.requestId)) firstApproval.set(row.requestId, row);
  const linked = interests.flatMap(row => {
    const request = row.requestId === null ? undefined : requestById.get(row.requestId);
    return request && request.seekerPersonId === row.seekerPersonId && request.companyId === row.companyId ? [{ interest: row, request }] : [];
  });
  const brokenLinks = interests.filter(row => row.requestId !== null).length - linked.length;
  const accepted = linked.flatMap(row => {
    const approval = firstApproval.get(row.request.id);
    return approval ? [{ ...row, approval }] : [];
  });
  // Exclude every OPEN-linked request, including interests before the reporting period or later revoked.
  const openRequestIds = new Set((s.interests ?? []).flatMap(row => row.requestId === null ? [] : [row.requestId]));
  const ordinary = requests.filter(row => inPeriod(row.createdAt) && !openRequestIds.has(row.id)).flatMap(request => {
    const approval = firstApproval.get(request.id);
    return approval ? [{ request, approval }] : [];
  });
  const interestToAcceptance = timings("interest_created", accepted.map(row => [time(row.interest.createdAt), time(row.approval.createdAt)]));
  const visibilityToAcceptance = timings("first_visibility", accepted.map(row => [row.request.firstVisibleAt === null ? null : time(row.request.firstVisibleAt), time(row.approval.createdAt)]));
  const ordinaryVisibilityToAcceptance = timings("first_visibility", ordinary.map(row => [row.request.firstVisibleAt === null ? null : time(row.request.firstVisibleAt), time(row.approval.createdAt)]));
  const timingGaps = interestToAcceptance.gapCount + visibilityToAcceptance.gapCount + ordinaryVisibilityToAcceptance.gapCount;
  const acceptanceReasons = [...interestReasons, ...reasons([[s.requests === null, "requests_unavailable"], [s.transitions === null, "transitions_unavailable"],
    [brokenLinks > 0, "cohort_link_missing"], [timingGaps > 0, "timing_gaps"], [ordinaryVisibilityToAcceptance.medianMs === null, "baseline_empty"]])];
  const fasterPeople = new Set(accepted.filter(row => {
    const visible = row.request.firstVisibleAt === null ? null : time(row.request.firstVisibleAt);
    const duration = visible === null ? null : time(row.approval.createdAt) - visible;
    return duration !== null && duration >= 0 && ordinaryVisibilityToAcceptance.medianMs !== null && duration < ordinaryVisibilityToAcceptance.medianMs;
  }).map(row => row.interest.seekerPersonId));
  const acceptance = { ...measure(acceptanceReasons.length ? null : fasterPeople.size, interestReasons.length ? null : recipients.size,
    acceptanceReasons, visibilityToAcceptance.samplesCount, timingGaps + brokenLinks, recipients.size && fasterPeople.size / recipients.size >= 0.5 ? "met" : "below"),
    requests: interestReasons.length || s.requests === null ? null : distinct(linked.map(row => row.request.id)),
    acceptedRequests: interestReasons.length || s.requests === null || s.transitions === null ? null : distinct(accepted.map(row => row.request.id)),
    interestToAcceptance, visibilityToAcceptance, ordinaryVisibilityToAcceptance };

  // Cards-viewed outbox rows identify the seeker consent, not a viewing referrer; they are deliberately absent.
  const activityInterests = unique(s.interests, row => row.id).filter(row => real(row.seekerPersonId) && real(row.referrerPersonId)
    && row.seekerPersonId !== row.referrerPersonId && scoped(row.companyId) && time(row.createdAt) < end);
  const actions = [...transitions.filter(row => (REFERRAL_DECISION_ACTIONS as readonly string[]).includes(row.action)).map(row => ({ personId: row.actorPersonId, at: time(row.createdAt) })),
    ...activityInterests.map(row => ({ personId: row.referrerPersonId, at: time(row.createdAt) }))].filter(row => row.at >= start - 2 * WEEK);
  const activityReasons = [...interestReasons, ...reasons([[s.transitions === null, "transitions_unavailable"], [s.requests === null, "requests_unavailable"]])];
  const active = (from: number, to: number) => activityReasons.length ? null : distinct(actions.filter(row => row.at >= from && row.at < to).map(row => row.personId));
  const currentWeek = active(end - WEEK, end), previousWeek = active(end - 2 * WEEK, end - WEEK);
  const prePilotWeek = active(start - WEEK, start), prePilotPreviousWeek = active(start - 2 * WEEK, start - WEEK);
  const baselineWeeklyMean = prePilotWeek === null || prePilotPreviousWeek === null ? null : (prePilotWeek + prePilotPreviousWeek) / 2;
  const activity = { ...measure(currentWeek, null, activityReasons, actions.length, 0,
    currentWeek !== null && baselineWeeklyMean !== null && currentWeek > baselineWeeklyMean ? "met" : "below"),
    currentWeek, previousWeek, prePilotWeek, prePilotPreviousWeek, baselineWeeklyMean };
  const optedOut = new Set(consents.filter(row => !row.granted && inPeriod(row.createdAt)
    && interests.some(interest => interest.seekerPersonId === row.personId && time(interest.createdAt) <= time(row.createdAt))).map(row => row.personId));
  const optOut = measure(interestReasons.length ? null : optedOut.size, interestReasons.length ? null : recipients.size,
    interestReasons, recipients.size, 0, recipients.size && optedOut.size / recipients.size > 0.1 ? "kill" : "met");
  const complaints = unique(s.privacyComplaints, row => row.id).filter(row => real(row.personId) && scoped(row.companyId) && inPeriod(row.createdAt));
  const privacyReasons = reasons([[s.privacyComplaints === null, "privacy_source_unavailable"]]);
  const privacy = measure(privacyReasons.length ? null : complaints.length, null, privacyReasons, complaints.length, 0, complaints.length ? "kill" : "met");
  const metrics = [optIn, interest, acceptance, activity, optOut, privacy];
  const pilotMatches = s.pilot !== null && s.pilot.startAt === query.startAt && s.pilot.companyIds.length === query.companyIds.length
    && s.pilot.companyIds.every(scoped);
  const reportReasons: OpenReferralMetricsReason[] = Array.from(new Set([
    ...metrics.flatMap(metric => metric.reasons), ...reasons([[s.pilot === null, "pilot_not_recorded"], [s.pilot !== null && !pilotMatches, "pilot_period_mismatch"]]),
    "erasure_not_integrated" as const, "release_evidence_unverified" as const,
  ]));
  return openReferralMetricsReportSchema.parse({ version: 1, evidence: "supplied_snapshot", query,
    verdict: metrics.some(metric => metric.gate === "kill") ? "kill" : "unavailable", reasons: reportReasons,
    optIn, interest, acceptance, activity, optOut, privacy });
}

export async function getOpenReferralMetrics(query: OpenReferralMetricsQuery, source: OpenReferralMetricsSource): Promise<OpenReferralMetricsReport> {
  const validated = openReferralMetricsQuerySchema.parse(query);
  return buildOpenReferralMetrics(validated, await source.loadSnapshot(validated));
}
