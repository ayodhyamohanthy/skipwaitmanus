// TRUST-scoring-backend (D-478 v1.1): private, two-sided quality aggregation.
// - Reads the corroborated request history and the independent outcome reports
//   owned by the signed-in canonical person, then writes one private snapshot
//   per (person, role) into trustScoreSnapshots (0146).
// - Never exposes exact scores or per-person ratios to another person; the
//   pre-accept projection is the anonymized tag only (D-019(e)).
// - Never counts waiting/unclaimed requests against a seeker (D-457), never
//   ranks publicly or sells visibility (D-104), never guarantees outcomes (D-323).
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  referralOutcomeReports, referralRequests, referralTransitionEvents, trustScoreSnapshots,
  users, verifiedLoginAliases,
} from "../drizzle/schema";
import { evaluatePitchReadiness } from "../shared/pitchBuilder";
import {
  buildPreAcceptReadinessTag,
  computeReferrerQualityScore,
  computeSeekerSignalScore,
  type PreAcceptReadinessProjection,
  type ReferrerQualityResult,
  type ReferrerScoreInput,
  type SeekerScoreInput,
  type SeekerSignalResult,
} from "../shared/twoSidedScoring";
import { getDb, getUnclaimedCompanyReferralPreview } from "./db";

export type ScoringDatabase = MySql2Database<Record<string, unknown>>;

export type ScoringRequestRow = {
  id: number;
  jobSeekerId: number;
  referrerId: number | null;
  status: string;
  createdAt: Date;
  coverageVisibleAt: Date | null;
  personalPitch?: string | null;
};

export type ScoringEventRow = {
  referralRequestId: number;
  action: string;
  resultingStatus: string;
  actorUserId: number;
  createdAt: Date;
};

export type ScoringOutcomeRow = {
  id: number;
  requestId: number;
  reporterPersonId: number;
  reporterRole: "seeker" | "referrer";
  actorUserId: number;
  value: string | null;
};

export type ScoringScopeRows = {
  accountIds: number[];
  requests: ScoringRequestRow[];
  events: ScoringEventRow[];
  outcomes: ScoringOutcomeRow[];
  seekerCanonicalByUserId: Map<number, number | null>;
};

export type TwoSidedScoringSummary = {
  referrer: ReferrerQualityResult;
  seeker: SeekerSignalResult;
};

export type TwoSidedScoringSummaryResult =
  | { ok: true; summary: TwoSidedScoringSummary }
  | { ok: false; error: "not_available" };

export type PreAcceptReadinessResult =
  | { ok: true; readiness: PreAcceptReadinessProjection }
  | { ok: false; error: "not_available" };

export type TwoSidedScoringService = {
  getScoreSummary(accountId: number): Promise<TwoSidedScoringSummaryResult>;
  getPreAcceptReadiness(viewerUserId: number, requestId: number): Promise<PreAcceptReadinessResult>;
};

export type TwoSidedScoringServiceDeps = {
  database?: () => Promise<ScoringDatabase | null>;
  /** Injectable for route/unit tests; production re-checks preview eligibility. */
  loadPreview?: (viewerUserId: number, requestId: number) => Promise<unknown>;
  now?: () => Date;
};

export const TRUST_SCORING_VERSION = 1;
export const TRUST_RESPONSE_WINDOW_MS = 72 * 60 * 60 * 1000;

const REFERRED_STATUSES = ["intro_made", "interview", "offer"] as const;
const INTERVIEW_OUTCOMES = ["interview", "offer", "hired"] as const;
const OFFER_OUTCOMES = ["offer", "hired"] as const;
const DECIDED_SEEKER_STATUSES = ["approved", "declined", "intro_made", "interview", "offer"] as const;
const CLAIM_OR_ACCEPT_ACTIONS = ["claim", "approve", "review"] as const;
const DECISION_ACTIONS = ["approve", "review", "pass", "decline"] as const;
const LAPSE_ACTIONS = ["claim_lapse", "allocation_lapse", "referred_lapse"] as const;
const REFERRER_ACTIVITY_ACTIONS = [
  "claim", "approve", "review", "pass", "decline", "progress", "referred_extension",
  "claim_lapse", "allocation_lapse", "referred_lapse",
] as const;

const includes = (list: readonly string[], value: string | null | undefined): boolean =>
  typeof value === "string" && list.includes(value);

const uniqueSorted = (values: Iterable<number>): number[] =>
  Array.from(new Set(values)).sort((left, right) => left - right);

function eventsByRequestOf(events: readonly ScoringEventRow[]): Map<number, ScoringEventRow[]> {
  const map = new Map<number, ScoringEventRow[]>();
  for (const event of events) {
    const list = map.get(event.referralRequestId);
    if (list) list.push(event);
    else map.set(event.referralRequestId, [event]);
  }
  return map;
}

/** True when the request carries real referred proof, never inferred from a bare acceptance. */
export function hasReferredProof(request: { status: string }, events: readonly ScoringEventRow[]): boolean {
  if (includes(REFERRED_STATUSES, request.status)) return true;
  return events.some(event => event.action === "seeker_confirmed_referred"
    || (event.action === "progress" && includes(REFERRED_STATUSES, event.resultingStatus)));
}

function hasCorroboratedInterview(
  request: { status: string },
  events: readonly ScoringEventRow[],
  seekerOutcome: string | null | undefined,
): boolean {
  if (request.status === "interview" || request.status === "offer") return true;
  if (events.some(event => event.action === "progress" && (event.resultingStatus === "interview" || event.resultingStatus === "offer"))) return true;
  return includes(INTERVIEW_OUTCOMES, seekerOutcome);
}

function hasOfferOrHire(
  request: { status: string },
  events: readonly ScoringEventRow[],
  seekerOutcome: string | null | undefined,
): boolean {
  if (request.status === "offer") return true;
  if (events.some(event => event.action === "progress" && event.resultingStatus === "offer")) return true;
  return includes(OFFER_OUTCOMES, seekerOutcome);
}

/**
 * Reduces the independent seeker reports to each request's latest report
 * (including a removal tombstone). A report counts only when it belongs to the
 * request's own seeker, never the referrer's self-claim.
 */
export function latestSeekerOutcomeByRequest(
  requests: readonly ScoringRequestRow[],
  outcomes: readonly ScoringOutcomeRow[],
  seekerCanonicalByUserId: ReadonlyMap<number, number | null>,
): Map<number, string | null> {
  const requestById = new Map(requests.map(request => [request.id, request]));
  const latest = new Map<number, string | null>();
  const ordered = [...outcomes].sort((left, right) => left.id - right.id);
  for (const report of ordered) {
    const request = requestById.get(report.requestId);
    if (!request || report.reporterRole !== "seeker") continue;
    const canonical = seekerCanonicalByUserId.get(request.jobSeekerId) ?? null;
    const belongsToSeeker = report.actorUserId === request.jobSeekerId
      || (canonical !== null && report.reporterPersonId === canonical);
    if (!belongsToSeeker) continue;
    latest.set(report.requestId, report.value);
  }
  return latest;
}

/** Pure referrer input derivation from the person's requests and their transition history. */
export function deriveReferrerScoreInput(input: {
  requests: readonly ScoringRequestRow[];
  events: readonly ScoringEventRow[];
  latestSeekerOutcomeByRequest: ReadonlyMap<number, string | null>;
  accountIds: readonly number[];
}): ReferrerScoreInput {
  const person = new Set(input.accountIds);
  const eventsByRequest = eventsByRequestOf(input.events);
  const requestById = new Map(input.requests.map(request => [request.id, request]));
  const requestIds = new Set<number>(input.requests.filter(request => request.referrerId !== null && person.has(request.referrerId)).map(request => request.id));
  for (const [requestId, events] of Array.from(eventsByRequest.entries())) {
    if (events.some(event => person.has(event.actorUserId) && includes(REFERRER_ACTIVITY_ACTIONS, event.action))) requestIds.add(requestId);
  }

  const accepted = new Set<number>();
  const completed = new Set<number>();
  const lapsed = new Set<number>();
  let corroboratedInterviews = 0;
  let offersOrHires = 0;
  let reviewedTotal = 0;
  let repliedWithin3Days = 0;

  for (const requestId of Array.from(requestIds)) {
    const request = requestById.get(requestId);
    if (!request) continue;
    const events = eventsByRequest.get(requestId) ?? [];
    const byPerson = events.filter(event => person.has(event.actorUserId));
    const acceptedThisRequest = (request.referrerId !== null && person.has(request.referrerId)
      && includes(["approved", ...REFERRED_STATUSES], request.status))
      || byPerson.some(event => includes(CLAIM_OR_ACCEPT_ACTIONS, event.action));
    if (acceptedThisRequest) accepted.add(requestId);
    if (acceptedThisRequest && hasReferredProof(request, events)) completed.add(requestId);
    else if (acceptedThisRequest && events.some(event => includes(LAPSE_ACTIONS, event.action))) lapsed.add(requestId);
    if (completed.has(requestId)) {
      const outcome = input.latestSeekerOutcomeByRequest.get(requestId) ?? null;
      if (hasCorroboratedInterview(request, events, outcome)) {
        corroboratedInterviews += 1;
        if (hasOfferOrHire(request, events, outcome)) offersOrHires += 1;
      }
    }
    const decisions = byPerson.filter(event => includes(DECISION_ACTIONS, event.action));
    if (decisions.length > 0) {
      reviewedTotal += 1;
      let firstDecisionAt = decisions[0]?.createdAt;
      if (!firstDecisionAt) continue;
      for (const decision of decisions) {
        if (decision.createdAt < firstDecisionAt) firstDecisionAt = decision.createdAt;
      }
      const visibleAt = request.coverageVisibleAt ?? request.createdAt;
      if (firstDecisionAt.getTime() - visibleAt.getTime() <= TRUST_RESPONSE_WINDOW_MS) repliedWithin3Days += 1;
    }
  }

  return {
    confirmedReferrals: completed.size,
    corroboratedInterviews,
    offersOrHires,
    acceptedClaims: accepted.size,
    completedClaims: completed.size,
    lapsedClaims: lapsed.size,
    reviewedTotal,
    repliedWithin3Days,
  };
}

/** Pure seeker input derivation; waiting requests are counted separately and never affect the score (D-457). */
export function deriveSeekerScoreInput(input: {
  requests: readonly ScoringRequestRow[];
  events: readonly ScoringEventRow[];
  latestSeekerOutcomeByRequest: ReadonlyMap<number, string | null>;
  accountIds: readonly number[];
  pitchReadinessScore: number;
}): SeekerScoreInput {
  const person = new Set(input.accountIds);
  const eventsByRequest = eventsByRequestOf(input.events);
  let waitingRequests = 0;
  let decidedRequests = 0;
  let confirmedReferrals = 0;
  let corroboratedInterviews = 0;

  for (const request of input.requests) {
    if (!person.has(request.jobSeekerId)) continue;
    const events = eventsByRequest.get(request.id) ?? [];
    if (request.status === "pending") waitingRequests += 1;
    const referred = hasReferredProof(request, events);
    const decided = includes(DECIDED_SEEKER_STATUSES, request.status) || (request.status === "closed" && referred);
    if (!decided) continue;
    decidedRequests += 1;
    if (!referred) continue;
    confirmedReferrals += 1;
    const outcome = input.latestSeekerOutcomeByRequest.get(request.id) ?? null;
    if (hasCorroboratedInterview(request, events, outcome)) corroboratedInterviews += 1;
  }

  const pitchReadinessScore = Math.max(0, Math.min(3, Math.round(input.pitchReadinessScore)));
  return { decidedRequests, waitingRequests, confirmedReferrals, corroboratedInterviews, pitchReadinessScore };
}

export function pitchReadinessScoreForRequests(requests: readonly ScoringRequestRow[]): number {
  const latest = [...requests].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id - left.id)[0];
  return evaluatePitchReadiness({ note: latest?.personalPitch ?? "" }).score;
}

export function toReferrerSnapshotRow(
  personId: number,
  request: ReferrerScoreInput,
  result: ReferrerQualityResult,
  computedAt: Date,
): typeof trustScoreSnapshots.$inferInsert {
  return {
    personId,
    role: "referrer",
    scoringVersion: TRUST_SCORING_VERSION,
    revision: 1,
    confirmedReferrals: result.confirmedReferrals,
    corroboratedInterviews: result.corroboratedInterviews,
    offersOrHires: request.offersOrHires ?? 0,
    acceptedClaims: request.acceptedClaims,
    completedClaims: request.completedClaims,
    lapsedClaims: request.lapsedClaims,
    reviewedTotal: request.reviewedTotal,
    repliedWithin3Days: request.repliedWithin3Days,
    decidedRequests: null,
    waitingRequests: null,
    pitchReadinessScore: null,
    interviewYieldPct: result.interviewYieldPct,
    perInterviewRatio: result.referralsPerInterview === null ? null : result.referralsPerInterview.toFixed(1),
    completionRatePct: result.completionRatePct,
    timelyResponsePct: result.timelyResponsePct,
    referralAcceptancePct: null,
    score: result.score,
    band: result.band,
    checkLowInterviewYield: result.checks.includes("low_interview_yield"),
    checkHighClaimLapse: result.checks.includes("high_claim_lapse"),
    checkLowTimelyReply: result.checks.includes("low_timely_reply"),
    checkWeakPitchReadiness: false,
    computedAt,
  };
}

export function toSeekerSnapshotRow(
  personId: number,
  request: SeekerScoreInput,
  result: SeekerSignalResult,
  computedAt: Date,
): typeof trustScoreSnapshots.$inferInsert {
  return {
    personId,
    role: "seeker",
    scoringVersion: TRUST_SCORING_VERSION,
    revision: 1,
    confirmedReferrals: result.confirmedReferrals,
    corroboratedInterviews: result.corroboratedInterviews,
    offersOrHires: null,
    acceptedClaims: null,
    completedClaims: null,
    lapsedClaims: null,
    reviewedTotal: null,
    repliedWithin3Days: null,
    decidedRequests: result.decidedRequests,
    waitingRequests: result.waitingRequests,
    pitchReadinessScore: request.pitchReadinessScore,
    interviewYieldPct: result.interviewYieldPct,
    perInterviewRatio: result.requestsPerInterview === null ? null : result.requestsPerInterview.toFixed(1),
    completionRatePct: null,
    timelyResponsePct: null,
    referralAcceptancePct: result.referralAcceptancePct,
    score: result.score,
    band: result.band,
    checkLowInterviewYield: result.checks.includes("low_interview_yield"),
    checkHighClaimLapse: false,
    checkLowTimelyReply: false,
    checkWeakPitchReadiness: result.checks.includes("weak_pitch_readiness"),
    computedAt,
  };
}

async function loadAccountIdsForPerson(db: ScoringDatabase, personId: number): Promise<number[]> {
  const [accounts, aliases] = await Promise.all([
    db.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, personId)),
    db.select({ userId: verifiedLoginAliases.canonicalUserId }).from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalPersonId, personId)),
  ]);
  return uniqueSorted([...accounts.map(row => row.id), ...aliases.map(row => row.userId)]);
}

async function loadScopeRows(
  db: ScoringDatabase,
  personId: number | null,
  accountId: number,
): Promise<ScoringScopeRows> {
  const loadedAccounts = personId === null ? [] : await loadAccountIdsForPerson(db, personId);
  const accountIds = uniqueSorted(loadedAccounts.length > 0 ? [...loadedAccounts, accountId] : [accountId]);
  const [seekerRequests, referrerRequests, ownEvents] = await Promise.all([
    db.select({
      id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
      status: referralRequests.status, createdAt: referralRequests.createdAt,
      coverageVisibleAt: referralRequests.coverageVisibleAt, personalPitch: referralRequests.personalPitch,
    }).from(referralRequests).where(inArray(referralRequests.jobSeekerId, accountIds)),
    db.select({
      id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
      status: referralRequests.status, createdAt: referralRequests.createdAt,
      coverageVisibleAt: referralRequests.coverageVisibleAt, personalPitch: referralRequests.personalPitch,
    }).from(referralRequests).where(inArray(referralRequests.referrerId, accountIds)),
    db.select({
      referralRequestId: referralTransitionEvents.referralRequestId, action: referralTransitionEvents.action,
      resultingStatus: referralTransitionEvents.resultingStatus, actorUserId: referralTransitionEvents.actorUserId,
      createdAt: referralTransitionEvents.createdAt,
    }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.actorUserId, accountIds)),
  ]);

  const requestIds = uniqueSorted([
    ...seekerRequests.map(row => row.id),
    ...referrerRequests.map(row => row.id),
    ...ownEvents.filter(event => includes(REFERRER_ACTIVITY_ACTIONS, event.action)).map(event => event.referralRequestId),
  ]);

  const requests = requestIds.length === 0 ? [] : await db.select({
    id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
    status: referralRequests.status, createdAt: referralRequests.createdAt,
    coverageVisibleAt: referralRequests.coverageVisibleAt, personalPitch: referralRequests.personalPitch,
  }).from(referralRequests).where(inArray(referralRequests.id, requestIds));

  const events = requestIds.length === 0 ? [] : await db.select({
    referralRequestId: referralTransitionEvents.referralRequestId, action: referralTransitionEvents.action,
    resultingStatus: referralTransitionEvents.resultingStatus, actorUserId: referralTransitionEvents.actorUserId,
    createdAt: referralTransitionEvents.createdAt,
  }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, requestIds));

  const outcomes = requestIds.length === 0 ? [] : await db.select({
    id: referralOutcomeReports.id, requestId: referralOutcomeReports.requestId,
    reporterPersonId: referralOutcomeReports.reporterPersonId, reporterRole: referralOutcomeReports.reporterRole,
    actorUserId: referralOutcomeReports.actorUserId, value: referralOutcomeReports.value,
  }).from(referralOutcomeReports).where(and(
    inArray(referralOutcomeReports.requestId, requestIds),
    eq(referralOutcomeReports.reporterRole, "seeker"),
  )).orderBy(asc(referralOutcomeReports.id));

  const seekerUserIds = uniqueSorted(requests.map(request => request.jobSeekerId));
  const seekerAccounts = seekerUserIds.length === 0 ? [] : await db.select({
    id: users.id, canonicalPersonId: users.canonicalPersonId,
  }).from(users).where(inArray(users.id, seekerUserIds));
  const seekerCanonicalByUserId = new Map<number, number | null>(seekerAccounts.map(row => [row.id, row.canonicalPersonId]));

  return { accountIds, requests, events, outcomes, seekerCanonicalByUserId };
}

async function upsertSnapshot(db: ScoringDatabase, row: typeof trustScoreSnapshots.$inferInsert): Promise<void> {
  const mutable = { ...row };
  await db.insert(trustScoreSnapshots).values(row)
    .onDuplicateKeyUpdate({
      set: {
        ...mutable,
        role: row.role,
        scoringVersion: row.scoringVersion,
        revision: sql`${trustScoreSnapshots.revision} + 1`,
      },
    });
}

export function createTwoSidedScoringService(deps: TwoSidedScoringServiceDeps = {}): TwoSidedScoringService {
  const database = deps.database ?? (async () => (await getDb()) as unknown as ScoringDatabase | null);
  const loadPreview = deps.loadPreview ?? getUnclaimedCompanyReferralPreview;
  const now = deps.now ?? (() => new Date());

  async function computeSummary(db: ScoringDatabase, personId: number, accountId: number): Promise<TwoSidedScoringSummary> {
    const scope = await loadScopeRows(db, personId, accountId);
    const latestOutcomes = latestSeekerOutcomeByRequest(scope.requests, scope.outcomes, scope.seekerCanonicalByUserId);

    const referrerInput = deriveReferrerScoreInput({
      requests: scope.requests, events: scope.events,
      latestSeekerOutcomeByRequest: latestOutcomes, accountIds: scope.accountIds,
    });
    const referrerResult = computeReferrerQualityScore(referrerInput);

    const seekerRequests = scope.requests.filter(request => scope.accountIds.includes(request.jobSeekerId));
    const pitchReadinessScore = pitchReadinessScoreForRequests(seekerRequests);
    const seekerInput = deriveSeekerScoreInput({
      requests: scope.requests, events: scope.events,
      latestSeekerOutcomeByRequest: latestOutcomes, accountIds: scope.accountIds, pitchReadinessScore,
    });
    const seekerResult = computeSeekerSignalScore(seekerInput);

    const computedAt = now();
    await upsertSnapshot(db, toReferrerSnapshotRow(personId, referrerInput, referrerResult, computedAt));
    await upsertSnapshot(db, toSeekerSnapshotRow(personId, seekerInput, seekerResult, computedAt));
    return { referrer: referrerResult, seeker: seekerResult };
  }

  return {
    async getScoreSummary(accountId) {
      const db = await database();
      if (!db) throw new Error("Two-sided scoring storage is unavailable");
      const [account] = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
        .from(users).where(eq(users.id, accountId)).limit(1);
      if (!account || account.canonicalPersonId === null) return { ok: false, error: "not_available" };
      const summary = await computeSummary(db, account.canonicalPersonId, accountId);
      return { ok: true, summary };
    },

    async getPreAcceptReadiness(viewerUserId, requestId) {
      const preview = await loadPreview(viewerUserId, requestId);
      if (!preview) return { ok: false, error: "not_available" };
      const db = await database();
      if (!db) throw new Error("Two-sided scoring storage is unavailable");
      const [request] = await db.select({
        id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId,
        status: referralRequests.status,
      }).from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1);
      if (!request || request.status !== "pending") return { ok: false, error: "not_available" };
      const [seeker] = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
        .from(users).where(eq(users.id, request.jobSeekerId)).limit(1);
      if (!seeker) return { ok: false, error: "not_available" };
      const scope = await loadScopeRows(db, seeker.canonicalPersonId, seeker.id);
      const latestOutcomes = latestSeekerOutcomeByRequest(scope.requests, scope.outcomes, scope.seekerCanonicalByUserId);
      const seekerRequests = scope.requests.filter(item => scope.accountIds.includes(item.jobSeekerId));
      const seekerInput = deriveSeekerScoreInput({
        requests: scope.requests, events: scope.events,
        latestSeekerOutcomeByRequest: latestOutcomes, accountIds: scope.accountIds,
        pitchReadinessScore: pitchReadinessScoreForRequests(seekerRequests),
      });
      const seekerResult = computeSeekerSignalScore(seekerInput);
      return {
        ok: true,
        readiness: buildPreAcceptReadinessTag({
          pitchReadinessScore: seekerInput.pitchReadinessScore,
          decidedRequests: seekerInput.decidedRequests,
          band: seekerResult.band,
        }),
      };
    },
  };
}

export const twoSidedScoringService = createTwoSidedScoringService();
