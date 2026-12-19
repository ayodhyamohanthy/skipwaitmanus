import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  TRUST_SCORING_ENABLED,
  computeReferrerQualityScore,
  computeSeekerSignalScore,
  type PreAcceptReadinessProjection,
  type TwoSidedScoreSummaryResponse,
} from "../shared/twoSidedScoring";
import { registerTwoSidedScoringRoutes, type TwoSidedScoringRouteDeps } from "./twoSidedScoringRoutes";
import {
  deriveReferrerScoreInput,
  deriveSeekerScoreInput,
  latestSeekerOutcomeByRequest,
  pitchReadinessScoreForRequests,
  toReferrerSnapshotRow,
  toSeekerSnapshotRow,
  type PreAcceptReadinessResult,
  type ScoringEventRow,
  type ScoringOutcomeRow,
  type ScoringRequestRow,
  type TwoSidedScoringService,
  type TwoSidedScoringSummaryResult,
} from "./twoSidedScoringService";

const at = (iso: string) => new Date(iso);
const requestRow = (id: number, patch: Partial<ScoringRequestRow> = {}): ScoringRequestRow => ({
  id, jobSeekerId: 20, referrerId: 10, status: "pending",
  createdAt: at("2026-12-01T00:00:00.000Z"), coverageVisibleAt: at("2026-12-01T00:00:00.000Z"),
  personalPitch: null, ...patch,
});
const eventRow = (requestId: number, action: string, resultingStatus: string, patch: Partial<ScoringEventRow> = {}): ScoringEventRow => ({
  referralRequestId: requestId, action, resultingStatus, actorUserId: 10,
  createdAt: at("2026-12-01T01:00:00.000Z"), ...patch,
});
const outcomeRow = (id: number, requestId: number, value: string | null, patch: Partial<ScoringOutcomeRow> = {}): ScoringOutcomeRow => ({
  id, requestId, reporterPersonId: 200, reporterRole: "seeker", actorUserId: 20, value, ...patch,
});

describe("referrer aggregation from confirmed referrals and corroborated outcomes", () => {
  const requests: ScoringRequestRow[] = [
    requestRow(1, { status: "intro_made" }),
    requestRow(2, { status: "offer", createdAt: at("2026-12-02T00:00:00.000Z"), coverageVisibleAt: at("2026-12-02T00:00:00.000Z") }),
    requestRow(3, { status: "intro_made" }),
    requestRow(4, { status: "pending" }),
    requestRow(5, { status: "pending" }),
    requestRow(6, { status: "approved" }),
    requestRow(7, { status: "declined", coverageVisibleAt: at("2026-12-06T00:00:00.000Z"), createdAt: at("2026-12-06T00:00:00.000Z") }),
  ];
  const events: ScoringEventRow[] = [
    eventRow(1, "approve", "approved"),
    eventRow(1, "progress", "intro_made"),
    eventRow(2, "claim", "pending", { createdAt: at("2026-12-02T01:00:00.000Z") }),
    eventRow(2, "approve", "approved", { createdAt: at("2026-12-02T02:00:00.000Z") }),
    eventRow(2, "progress", "offer", { createdAt: at("2026-12-02T03:00:00.000Z") }),
    eventRow(3, "approve", "approved"),
    eventRow(4, "approve", "approved"),
    eventRow(4, "step_back", "pending", { createdAt: at("2026-12-01T02:00:00.000Z") }),
    eventRow(5, "claim", "pending"),
    eventRow(5, "claim_lapse", "pending", { createdAt: at("2026-12-03T01:00:00.000Z") }),
    eventRow(6, "review", "approved", { createdAt: at("2026-12-04T08:00:00.000Z") }),
    eventRow(7, "decline", "declined", { createdAt: at("2026-12-07T06:00:00.000Z") }),
  ];
  const outcomes: ScoringOutcomeRow[] = [
    outcomeRow(1, 1, "interview"),
    outcomeRow(2, 2, "hired", { reporterRole: "referrer", reporterPersonId: 10, actorUserId: 10 }),
    outcomeRow(3, 3, "interview"),
    outcomeRow(4, 3, null),
  ];
  const canonical = new Map<number, number | null>([[20, 200]]);

  it("counts completed claims, excludes lapsed claims from completion and ignores referrer self-claims", () => {
    const latest = latestSeekerOutcomeByRequest(requests, outcomes, canonical);
    expect(latest.get(1)).toBe("interview");
    expect(latest.get(3)).toBeNull();

    const input = deriveReferrerScoreInput({ requests, events, latestSeekerOutcomeByRequest: latest, accountIds: [10] });
    expect(input).toEqual({
      confirmedReferrals: 3,
      corroboratedInterviews: 2,
      offersOrHires: 1,
      acceptedClaims: 6,
      completedClaims: 3,
      lapsedClaims: 1,
      reviewedTotal: 6,
      repliedWithin3Days: 5,
    });
    expect(input.completedClaims + input.lapsedClaims).toBeLessThanOrEqual(input.acceptedClaims);
    const result = computeReferrerQualityScore(input);
    expect(result.score).not.toBeNull();
    expect(result.band).not.toBe("building_record");
  });

  it("requires the ask to be visible and the decision within 72 hours for a timely reply", () => {
    const input = deriveReferrerScoreInput({
      requests: [requestRow(9, { status: "approved" })],
      events: [eventRow(9, "approve", "approved", { createdAt: at("2026-12-04T00:00:00.001Z") })],
      latestSeekerOutcomeByRequest: new Map(),
      accountIds: [10],
    });
    expect(input.reviewedTotal).toBe(1);
    expect(input.repliedWithin3Days).toBe(0);

    const inside = deriveReferrerScoreInput({
      requests: [requestRow(10, { status: "approved" })],
      events: [eventRow(10, "approve", "approved", { createdAt: at("2026-12-04T00:00:00.000Z") })],
      latestSeekerOutcomeByRequest: new Map(),
      accountIds: [10],
    });
    expect(inside.repliedWithin3Days).toBe(1);
  });

  it("does not count another referrer's requests or accept a seeker report from a different account", () => {
    const input = deriveReferrerScoreInput({
      requests: [requestRow(11, { status: "intro_made", referrerId: 99 })],
      events: [eventRow(11, "approve", "approved", { actorUserId: 99 })],
      latestSeekerOutcomeByRequest: new Map([[11, "interview"]]),
      accountIds: [10],
    });
    expect(input.confirmedReferrals).toBe(0);
    expect(input.acceptedClaims).toBe(0);
    const latest = latestSeekerOutcomeByRequest(
      [requestRow(12, { status: "intro_made" })],
      [outcomeRow(1, 12, "interview", { reporterPersonId: 999, actorUserId: 999 })],
      canonical,
    );
    expect(latest.get(12)).toBeUndefined();
  });
});

describe("seeker aggregation excludes waiting requests (D-457) and requires corroboration", () => {
  const requests: ScoringRequestRow[] = [
    requestRow(1, { jobSeekerId: 30, referrerId: null, status: "pending" }),
    requestRow(2, { jobSeekerId: 30, referrerId: 40, status: "approved" }),
    requestRow(3, { jobSeekerId: 30, referrerId: 40, status: "intro_made" }),
    requestRow(4, { jobSeekerId: 30, referrerId: 40, status: "closed" }),
    requestRow(5, { jobSeekerId: 30, referrerId: 40, status: "declined" }),
    requestRow(6, { jobSeekerId: 30, referrerId: 40, status: "interview" }),
    requestRow(7, { jobSeekerId: 30, referrerId: 40, status: "withdrawn" }),
    requestRow(8, { jobSeekerId: 31, referrerId: 40, status: "offer" }),
  ];
  const events: ScoringEventRow[] = [
    eventRow(2, "approve", "approved", { actorUserId: 40 }),
    eventRow(3, "approve", "approved", { actorUserId: 40 }),
    eventRow(3, "progress", "intro_made", { actorUserId: 40 }),
    eventRow(4, "approve", "approved", { actorUserId: 40 }),
    eventRow(4, "progress", "intro_made", { actorUserId: 40 }),
    eventRow(6, "approve", "approved", { actorUserId: 40 }),
    eventRow(6, "progress", "interview", { actorUserId: 40 }),
    eventRow(8, "approve", "approved", { actorUserId: 40 }),
  ];
  const outcomes: ScoringOutcomeRow[] = [outcomeRow(1, 3, "interview", { reporterPersonId: 300, actorUserId: 30 })];
  const canonical = new Map<number, number | null>([[30, 300], [31, 301]]);

  it("counts decided and referred requests while keeping waiting separate", () => {
    const latest = latestSeekerOutcomeByRequest(requests, outcomes, canonical);
    const input = deriveSeekerScoreInput({
      requests, events, latestSeekerOutcomeByRequest: latest, accountIds: [30], pitchReadinessScore: 2,
    });
    expect(input).toEqual({
      decidedRequests: 5, waitingRequests: 1, confirmedReferrals: 3, corroboratedInterviews: 2, pitchReadinessScore: 2,
    });
    const result = computeSeekerSignalScore(input);
    expect(result.score).not.toBeNull();
    expect(result.band).not.toBe("building_record");

    const manyWaiting = computeSeekerSignalScore({ ...input, waitingRequests: 25 });
    expect(manyWaiting.score).toBe(result.score);
    expect(manyWaiting.interviewYieldPct).toBe(result.interviewYieldPct);
    expect(manyWaiting.summary).not.toContain("25");
  });

  it("merges the latest seeker report per request, including removal tombstones", () => {
    const latest = latestSeekerOutcomeByRequest(
      requests,
      [...outcomes, outcomeRow(2, 3, null, { reporterPersonId: 300, actorUserId: 30 })],
      canonical,
    );
    expect(latest.get(3)).toBeNull();
    const input = deriveSeekerScoreInput({
      requests, events, latestSeekerOutcomeByRequest: latest, accountIds: [30], pitchReadinessScore: 2,
    });
    expect(input.corroboratedInterviews).toBe(1);
  });

  it("derives the pitch readiness score from the newest request pitch", () => {
    const strong = "I built a billing service handling 40k events daily and shipped it with zero downtime last year.";
    const rows = [
      requestRow(1, { personalPitch: "short" }),
      requestRow(2, { personalPitch: strong, createdAt: at("2026-12-03T00:00:00.000Z") }),
    ];
    expect(pitchReadinessScoreForRequests(rows)).toBe(3);
    expect(pitchReadinessScoreForRequests([])).toBe(0);
  });
});

describe("private snapshot rows match the 0146 storage blueprint", () => {
  it("maps referrer checks and keeps seeker-only fields null", () => {
    const input = {
      confirmedReferrals: 6, corroboratedInterviews: 0, offersOrHires: 0,
      acceptedClaims: 10, completedClaims: 5, lapsedClaims: 4, reviewedTotal: 10, repliedWithin3Days: 4,
    };
    const result = computeReferrerQualityScore(input);
    const row = toReferrerSnapshotRow(7, input, result, at("2026-12-17T10:00:00.000Z"));
    expect(row).toMatchObject({
      personId: 7, role: "referrer", scoringVersion: 1, revision: 1,
      confirmedReferrals: 6, corroboratedInterviews: 0, offersOrHires: 0,
      acceptedClaims: 10, completedClaims: 5, lapsedClaims: 4, reviewedTotal: 10, repliedWithin3Days: 4,
      decidedRequests: null, waitingRequests: null, pitchReadinessScore: null,
      completionRatePct: 50, timelyResponsePct: 40, referralAcceptancePct: null,
      perInterviewRatio: null, score: result.score, band: result.band,
      checkLowInterviewYield: true, checkHighClaimLapse: true, checkLowTimelyReply: true, checkWeakPitchReadiness: false,
      computedAt: at("2026-12-17T10:00:00.000Z"),
    });
  });

  it("maps seeker checks, ratio decimal and pitch readiness while keeping referrer-only fields null", () => {
    const input = { decidedRequests: 5, waitingRequests: 2, confirmedReferrals: 1, corroboratedInterviews: 0, pitchReadinessScore: 1 };
    const result = computeSeekerSignalScore(input);
    const row = toSeekerSnapshotRow(8, input, result, at("2026-12-17T10:00:00.000Z"));
    expect(row).toMatchObject({
      personId: 8, role: "seeker", scoringVersion: 1, revision: 1,
      confirmedReferrals: 1, corroboratedInterviews: 0,
      offersOrHires: null, acceptedClaims: null, completedClaims: null, lapsedClaims: null, reviewedTotal: null, repliedWithin3Days: null,
      decidedRequests: 5, waitingRequests: 2, pitchReadinessScore: 1,
      completionRatePct: null, timelyResponsePct: null, referralAcceptancePct: 20,
      perInterviewRatio: null, score: result.score, band: result.band,
      checkLowInterviewYield: true, checkHighClaimLapse: false, checkLowTimelyReply: false, checkWeakPitchReadiness: true,
    });
  });

  it("stores a decimal ratio only when an interview exists", () => {
    const input = { confirmedReferrals: 4, corroboratedInterviews: 2, offersOrHires: 1, acceptedClaims: 4, completedClaims: 4, lapsedClaims: 0, reviewedTotal: 4, repliedWithin3Days: 4 };
    const row = toReferrerSnapshotRow(7, input, computeReferrerQualityScore(input), at("2026-12-17T10:00:00.000Z"));
    expect(row.perInterviewRatio).toBe("2.0");
    expect(row.interviewYieldPct).toBe(50);
  });
});

describe("GET /api/trust/score-summary and pre-accept readiness routes", () => {
  const referrer = computeReferrerQualityScore({
    confirmedReferrals: 4, corroboratedInterviews: 2, offersOrHires: 1,
    acceptedClaims: 4, completedClaims: 4, lapsedClaims: 0, reviewedTotal: 4, repliedWithin3Days: 4,
  });
  const seeker = computeSeekerSignalScore({
    decidedRequests: 4, waitingRequests: 2, confirmedReferrals: 3, corroboratedInterviews: 2, pitchReadinessScore: 3,
  });
  const summary: TwoSidedScoreSummaryResponse = { enabled: true, referrer, seeker };
  const readiness: PreAcceptReadinessProjection = { tag: "strong_readiness", label: "Strong fit signal · 3/3 pitch checks" };

  function harness(options: {
    enabled?: boolean;
    signedIn?: boolean;
    summaryResult?: TwoSidedScoringSummaryResult;
    readinessResult?: PreAcceptReadinessResult;
    summaryError?: Error;
    readinessError?: Error;
    identityError?: Error;
  } = {}) {
    const getScoreSummary = vi.fn(async (): Promise<TwoSidedScoringSummaryResult> => {
      if (options.summaryError) throw options.summaryError;
      return options.summaryResult ?? { ok: true, summary: { referrer, seeker } };
    });
    const getPreAcceptReadiness = vi.fn(async (): Promise<PreAcceptReadinessResult> => {
      if (options.readinessError) throw options.readinessError;
      return options.readinessResult ?? { ok: true, readiness };
    });
    const service: TwoSidedScoringService = { getScoreSummary, getPreAcceptReadiness };
    const resolveIdentity = vi.fn(async () => {
      if (options.identityError) throw options.identityError;
      return options.signedIn === false ? undefined : { account: { id: 55 } };
    });
    const reportError = vi.fn();
    const app = express();
    const deps: TwoSidedScoringRouteDeps = {
      resolveIdentity, service: () => service, reportError,
      ...(options.enabled === undefined ? {} : { enabled: () => options.enabled === true }),
    };
    registerTwoSidedScoringRoutes(app, deps);
    return { app, getScoreSummary, getPreAcceptReadiness, resolveIdentity, reportError };
  }

  it("is released and the rollback switch answers 404 before identity or service work on both routes", async () => {
    expect(TRUST_SCORING_ENABLED).toBe(true);
    const h = harness({ enabled: false });
    for (const path of ["/api/trust/score-summary", "/api/company-referrals/41/readiness-tag"]) {
      const response = await request(h.app).get(path);
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.getScoreSummary).not.toHaveBeenCalled();
    expect(h.getPreAcceptReadiness).not.toHaveBeenCalled();
  });

  it("returns the private canonical-person summary to the signed-in owner", async () => {
    const h = harness({ enabled: true });
    const response = await request(h.app).get("/api/trust/score-summary");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(summary);
    expect(h.getScoreSummary).toHaveBeenCalledWith(55);
    expect(h.resolveIdentity).toHaveBeenCalledTimes(1);
  });

  it("requires sign-in and fails closed without inventing an empty score", async () => {
    const signedOut = harness({ enabled: true, signedIn: false });
    expect((await request(signedOut.app).get("/api/trust/score-summary")).status).toBe(401);
    const missing = harness({ enabled: true, summaryResult: { ok: false, error: "not_available" } });
    const missingResponse = await request(missing.app).get("/api/trust/score-summary");
    expect(missingResponse.status).toBe(404);
    expect(JSON.stringify(missingResponse.body)).not.toContain("building_record");
  });

  it("answers 503 with a sanitized body when storage or identity fails", async () => {
    const failing = harness({ enabled: true, summaryError: new Error("SELECT canary-token FROM trustScoreSnapshots") });
    const response = await request(failing.app).get("/api/trust/score-summary");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(JSON.stringify(response.body)).not.toContain("canary-token");
    expect(response.body.error).toContain("unavailable right now");
    expect(failing.reportError).toHaveBeenCalledTimes(1);

    const identity = harness({ enabled: true, identityError: new Error("session canary-token") });
    const identityResponse = await request(identity.app).get("/api/trust/score-summary");
    expect(identityResponse.status).toBe(503);
    expect(JSON.stringify(identityResponse.body)).not.toContain("canary-token");
  });

  it("returns only the anonymized pre-accept readiness tag", async () => {
    const h = harness({ enabled: true });
    const response = await request(h.app).get("/api/company-referrals/41/readiness-tag");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(readiness);
    expect(Object.keys(response.body).sort()).toEqual(["label", "tag"]);
    expect(JSON.stringify(response.body)).not.toMatch(/\/100|rejected|declined|interview|\bscore\b/i);
    expect(h.getPreAcceptReadiness).toHaveBeenCalledWith(55, 41);
  });

  it("rejects malformed request ids, signed-out callers and unauthorized requests neutrally", async () => {
    const h = harness({ enabled: true });
    expect((await request(h.app).get("/api/company-referrals/abc/readiness-tag")).status).toBe(400);
    expect((await request(h.app).get("/api/company-referrals/0/readiness-tag")).status).toBe(400);
    expect((await request(h.app).get("/api/company-referrals/41/readiness-tag")).status).toBe(200);
    expect(h.getPreAcceptReadiness).toHaveBeenCalledTimes(1);

    const signedOut = harness({ enabled: true, signedIn: false });
    expect((await request(signedOut.app).get("/api/company-referrals/41/readiness-tag")).status).toBe(401);

    const denied = harness({ enabled: true, readinessResult: { ok: false, error: "not_available" } });
    expect((await request(denied.app).get("/api/company-referrals/41/readiness-tag")).status).toBe(404);
  });

  it("answers 503 with a sanitized body when the readiness read fails", async () => {
    const failing = harness({ enabled: true, readinessError: new Error("SELECT canary-token") });
    const response = await request(failing.app).get("/api/company-referrals/41/readiness-tag");
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain("canary-token");
    expect(failing.reportError).toHaveBeenCalledTimes(1);
  });
});
