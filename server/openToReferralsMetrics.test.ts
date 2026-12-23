import { describe, expect, it } from "vitest";
import { OPEN_REFERRAL_POLICY_VERSION } from "../shared/openToReferrals";
import { openReferralMetricsReportSchema, type OpenReferralMetricsQuery, type OpenReferralMetricsSnapshot } from "../shared/openToReferralsMetrics";
import { buildOpenReferralMetrics, getOpenReferralMetrics } from "./openToReferralsMetrics";

const query: OpenReferralMetricsQuery = { startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: [1] };
const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 10, day, hour)).toISOString();
const consent = (id: number, personId: number, granted = true, createdAt = at(16)): NonNullable<OpenReferralMetricsSnapshot["consents"]>[number] =>
  ({ id, personId, granted, createdAt, source: granted ? "after_request" : "settings", policyVersion: OPEN_REFERRAL_POLICY_VERSION });
const interest = (id: number, seekerPersonId = 1, requestId: number | null = 10): NonNullable<OpenReferralMetricsSnapshot["interests"]>[number] =>
  ({ id, seekerPersonId, referrerPersonId: 3, consentId: seekerPersonId, companyId: 1, catalogJobId: 1, requestId, createdAt: at(17) });
const request = (id: number, seekerPersonId = 1, firstVisibleAt: string | null = at(18)): NonNullable<OpenReferralMetricsSnapshot["requests"]>[number] =>
  ({ id, seekerPersonId, companyId: 1, createdAt: at(18), firstVisibleAt });
const transition = (id: number, requestId: number, createdAt = at(18, 2), action: "approve" | "review" | "pass" | "decline" = "review", resultingStatus: "approved" | "other" = "approved"): NonNullable<OpenReferralMetricsSnapshot["transitions"]>[number] =>
  ({ id, requestId, createdAt, action, resultingStatus, actorPersonId: 3, operationKey: `operation-${id}` });
function snapshot(): OpenReferralMetricsSnapshot {
  return {
    people: [1, 2, 3, 4].map(personId => ({ personId, exclusion: "none" })),
    consents: [consent(1, 1), consent(2, 2)],
    targets: [1, 2].map(consentId => ({ consentId, companyId: 1, catalogJobId: 1 })),
    interests: [interest(1)], requests: [request(10), request(20, 2)],
    transitions: [transition(1, 10), transition(2, 20, at(18, 4))],
    prompts: null, privacyComplaints: null, pilot: null,
  };
}

describe("OPEN aggregate calculation", () => {
  it("separates seeker acceptance, actual approval and matched timing origins", () => {
    const report = buildOpenReferralMetrics(query, snapshot());
    expect(report.interest).toMatchObject({ numerator: 1, denominator: 2, rate: 0.5 });
    expect(report.acceptance).toMatchObject({ requests: 1, acceptedRequests: 1, numerator: 1, denominator: 1, gate: "met" });
    expect(report.acceptance.interestToAcceptance).toEqual({ origin: "interest_created", samplesCount: 1, gapCount: 0, medianMs: 26 * 3_600_000 });
    expect(report.acceptance.visibilityToAcceptance).toMatchObject({ origin: "first_visibility", medianMs: 2 * 3_600_000 });
    expect(report.acceptance.ordinaryVisibilityToAcceptance).toMatchObject({ origin: "first_visibility", medianMs: 4 * 3_600_000 });
    expect(report.verdict).toBe("unavailable");
    expect(report.reasons).toEqual(expect.arrayContaining(["prompt_exposure_unavailable", "privacy_source_unavailable", "pilot_not_recorded", "erasure_not_integrated", "release_evidence_unverified"]));
    expect(openReferralMetricsReportSchema.safeParse(report).success).toBe(true);
  });

  it("deduplicates aliases, targets, roles, requests and replayed transitions", () => {
    const input = snapshot();
    input.consents?.push(consent(5, 1));
    input.targets?.push({ consentId: 5, companyId: 1, catalogJobId: 2 }, { consentId: 5, companyId: 1, catalogJobId: 2 });
    input.interests?.push(interest(1));
    input.requests?.push(request(10));
    input.transitions?.push(transition(1, 10), { ...transition(99, 10), operationKey: "operation-1" });
    const report = buildOpenReferralMetrics(query, input);
    expect(report.optIn.optedInSeekers).toBe(2);
    expect(report.interest).toMatchObject({ numerator: 1, denominator: 2, interests: 1 });
    expect(report.acceptance).toMatchObject({ requests: 1, acceptedRequests: 1 });
    expect(report.acceptance.visibilityToAcceptance.samplesCount).toBe(1);
  });

  it("uses greatest consent id and counts settings revocation after interest", () => {
    const input = snapshot();
    input.consents?.push(consent(7, 1, false, at(19)), consent(6, 1, true, at(20)));
    const report = buildOpenReferralMetrics(query, input);
    expect(report.optIn.activeAtEnd).toBe(1);
    expect(report.optOut).toMatchObject({ numerator: 1, denominator: 1, rate: 1, gate: "kill" });
    expect(report.verdict).toBe("kill");
  });

  it("excludes sandbox and operator people on either side", () => {
    const input = snapshot();
    input.people = [{ personId: 1, exclusion: "operator" }, { personId: 2, exclusion: "sandbox" }, { personId: 3, exclusion: "none" }];
    const report = buildOpenReferralMetrics(query, input);
    expect(report.optIn.optedInSeekers).toBe(0);
    expect(report.interest.interests).toBe(0);
    expect(report.acceptance.requests).toBe(0);
    expect(report.acceptance.ordinaryVisibilityToAcceptance.medianMs).toBeNull();
  });

  it("does not treat a linked request, pass or seeker decision as referrer approval", () => {
    const input = snapshot();
    input.transitions = [transition(1, 10, at(18, 2), "pass"), transition(2, 20, at(18, 4), "review", "other")];
    const report = buildOpenReferralMetrics(query, input);
    expect(report.acceptance).toMatchObject({ requests: 1, acceptedRequests: 0, numerator: null, gate: "unavailable" });
    expect(report.acceptance.ordinaryVisibilityToAcceptance.samplesCount).toBe(0);
    expect(report.acceptance.visibilityToAcceptance.medianMs).toBeNull();
  });

  it("excludes missing and negative clocks with gaps instead of zero samples", () => {
    const input = snapshot();
    input.requests = [request(10, 1, null), request(20, 2)];
    input.transitions = [transition(1, 10), transition(2, 20, at(17))];
    const report = buildOpenReferralMetrics(query, input);
    expect(report.acceptance.visibilityToAcceptance).toMatchObject({ samplesCount: 0, gapCount: 1, medianMs: null });
    expect(report.acceptance.ordinaryVisibilityToAcceptance).toMatchObject({ samplesCount: 0, gapCount: 1, medianMs: null });
    expect(report.acceptance.gate).toBe("unavailable");
  });

  it("requires explicit exposure and request-to-consent attribution for opt-in", () => {
    const input = snapshot();
    input.prompts = [{ personId: 1, requestId: 10, consentId: 1, createdAt: at(16) }, { personId: 2, requestId: 20, consentId: null, createdAt: at(16) }];
    expect(buildOpenReferralMetrics(query, input).optIn).toMatchObject({ numerator: 1, denominator: 2, rate: 0.5, gate: "met" });
    input.prompts[0] = { personId: 1, requestId: 10, consentId: 999, createdAt: at(16) };
    expect(buildOpenReferralMetrics(query, input).optIn).toMatchObject({ state: "unavailable", gate: "unavailable" });
  });

  it("reports current/previous and both pre-pilot weeks using durable referrer actors", () => {
    const input = snapshot();
    input.transitions?.push(transition(3, 20, at(10)), { ...transition(4, 20, at(3)), actorPersonId: 4 });
    const report = buildOpenReferralMetrics(query, input);
    expect(report.activity).toMatchObject({ currentWeek: 0, previousWeek: 1, prePilotWeek: 1, prePilotPreviousWeek: 1, baselineWeeklyMean: 1, gate: "below" });
    expect(report.activity.samplesCount).toBe(5);
  });

  it("counts a rules-post decline as referrer activity beside approve, review and pass (D-757)", () => {
    const input = snapshot();
    input.transitions?.push({ ...transition(3, 20, at(18, 6), "decline", "other"), actorPersonId: 4 });
    const report = buildOpenReferralMetrics(query, input);
    expect(report.activity).toMatchObject({ previousWeek: 2 });
    expect(report.activity.samplesCount).toBe(4);
  });

  it("only kills on structured scoped privacy evidence, never on erasure gaps", () => {
    const input = snapshot();
    expect(buildOpenReferralMetrics(query, input).privacy).toMatchObject({ state: "unavailable", numerator: null });
    input.privacyComplaints = [{ id: 1, personId: 1, companyId: 1, createdAt: at(20), kind: "open_referrals_privacy" }];
    expect(buildOpenReferralMetrics(query, input).verdict).toBe("kill");
    input.privacyComplaints[0] = { ...input.privacyComplaints[0], companyId: 2 };
    expect(buildOpenReferralMetrics(query, input).privacy).toMatchObject({ numerator: 0, gate: "met" });
  });

  it("keeps absent history unavailable and an empty supplied sample denominator null", () => {
    const input: OpenReferralMetricsSnapshot = { people: null, consents: null, targets: null, interests: null, requests: null, transitions: null, prompts: null, privacyComplaints: null, pilot: null };
    const report = buildOpenReferralMetrics(query, input);
    for (const metric of [report.optIn, report.interest, report.acceptance, report.activity, report.optOut, report.privacy]) expect(metric.state).toBe("unavailable");
    expect(report.interest.numerator).toBeNull();
    expect(report.acceptance.visibilityToAcceptance.medianMs).toBeNull();
  });

  it("counts approve transitions and keeps historical OPEN links out of the ordinary baseline", () => {
    const input = snapshot();
    input.transitions = [transition(1, 10, at(18, 2), "approve"), transition(2, 20, at(18, 4))];
    input.interests?.push({ ...interest(2, 2, 20), createdAt: at(15) });
    const report = buildOpenReferralMetrics(query, input);
    expect(report.acceptance.acceptedRequests).toBe(1);
    expect(report.acceptance.ordinaryVisibilityToAcceptance.samplesCount).toBe(0);
    expect(report.acceptance.reasons).toContain("baseline_empty");
  });

  it("does not kill at exactly ten percent opt-out", () => {
    const input = snapshot();
    input.people = Array.from({ length: 11 }, (_, index) => ({ personId: index + 1, exclusion: "none" }));
    input.consents = Array.from({ length: 10 }, (_, index) => consent(index + 1, index + 1));
    input.consents.push(consent(11, 1, false, at(19)));
    input.targets = Array.from({ length: 10 }, (_, index) => ({ consentId: index + 1, companyId: 1, catalogJobId: 1 }));
    input.interests = Array.from({ length: 10 }, (_, index) => ({ ...interest(index + 1, index + 1, null), referrerPersonId: 11 }));
    expect(buildOpenReferralMetrics(query, input).optOut).toMatchObject({ numerator: 1, denominator: 10, rate: 0.1, gate: "met" });
  });

  it("injects the snapshot source and propagates failures without fabricating an empty report", async () => {
    const input = snapshot();
    const report = await getOpenReferralMetrics(query, { loadSnapshot: async actual => { expect(actual).toEqual(query); return input; } });
    expect(report).toEqual(buildOpenReferralMetrics(query, input));
    await expect(getOpenReferralMetrics(query, { loadSnapshot: async () => { throw new Error("database unavailable"); } })).rejects.toThrow("database unavailable");
  });
});
