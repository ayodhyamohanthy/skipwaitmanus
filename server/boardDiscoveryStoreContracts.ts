// Contract only: no database, provider transport, activation, or second admission writer.
import { z } from "zod";
import { boardDiscoveryBoardCandidateSchema, boardDiscoveryCandidateSchema, boardDiscoverySourceSchema, type BoardDiscoveryBoardCandidate, type BoardDiscoveryCandidate } from "../shared/boardDiscovery";
import { jobsIndexStatusSchema } from "../shared/jobsIndex";
import {
  COMMON_CRAWL_MAX_COLLECTIONS, COMMON_CRAWL_MAX_LINES, boardDiscoveryWalkCollectionSchema, boardDiscoveryWalkStateSchema,
  commonCrawlCollectionSchema, commonCrawlPageCountSchema, commonCrawlScopeSchema,
  type BoardDiscoveryWalkCollection, type BoardDiscoveryWalkState, type CommonCrawlCollection, type CommonCrawlScope,
} from "./boardDiscovery";
import {
  BOARD_DISCOVERY_MAX_DATA_DISPATCHES, BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH, BOARD_DISCOVERY_MAX_STEP_ATTEMPTS,
  boardDiscoveryCandidateStateSchema, boardDiscoveryCollectionIsObservable, boardDiscoveryCursorStateSchema,
  boardDiscoveryFailureCodeSchema, boardDiscoveryIdSchema, boardDiscoveryLiveJobsSchema, boardDiscoveryMonthSchema, boardDiscoveryMonthStateSchema,
  boardDiscoveryOwnerSchema, boardDiscoveryProofIntentSchema, boardDiscoverySafeIntegerSchema,
  boardDiscoveryScopeKey, boardDiscoverySourceStateSchema, boardDiscoveryTimestampSchema, type BoardDiscoveryProofIntent,
} from "./boardDiscoveryRows";

export const BOARD_DISCOVERY_REQUEST_TIMEOUT_MS = 15_000;
export const BOARD_DISCOVERY_MIN_LEASE_MS = 60_000;
export const BOARD_DISCOVERY_MIN_REQUEST_GAP_MS = 5_000;
export const BOARD_DISCOVERY_LEASE_SAFETY_GAP_MS = 5_000;
export const BOARD_DISCOVERY_UNKNOWN_FAILURE_BACKOFF_MS = 3_600_000;
export const BOARD_DISCOVERY_BLOCKED_BACKOFF_MS = 86_400_000;
export const BOARD_DISCOVERY_MAX_CLAIM_BATCH = 100;
/** Inject at factory construction; never compare application leases with DB NOW(). */
export type BoardDiscoveryClock = () => Date;
const count = boardDiscoverySafeIntegerSchema;
const at = boardDiscoveryTimestampSchema;
const source = boardDiscoverySourceSchema;
const owner = boardDiscoveryOwnerSchema;
const month = boardDiscoveryMonthSchema;
const scope = commonCrawlScopeSchema;
const off = z.strictObject({ status: z.literal("off") });
const policy = z.strictObject({ status: z.literal("policy_disallowed"), source });
const storage = z.strictObject({ status: z.literal("storage_error"), code: z.literal("board_discovery_storage_invalid") });
const invalidInput = z.strictObject({ status: z.literal("invalid_input") });
const stale = z.strictObject({ status: z.literal("stale") });
const refused = [off, policy, storage, invalidInput] as const;
const wait = z.strictObject({ status: z.enum(["busy", "backoff"]), retryAt: at });
const capped = z.strictObject({ status: z.literal("capped"), limit: z.enum(["monthly_requests", "scope_pages", "step_attempts"]), month, scope });
const enqueueCounts = z.strictObject({ inserted: count.max(COMMON_CRAWL_MAX_LINES), refreshed: count.max(COMMON_CRAWL_MAX_LINES), conflicted: count.max(COMMON_CRAWL_MAX_LINES) })
  .refine(value => value.inserted + value.refreshed + value.conflicted <= COMMON_CRAWL_MAX_LINES);
const sameScope = (left: CommonCrawlScope, right: CommonCrawlScope): boolean => boardDiscoveryScopeKey(left) === boardDiscoveryScopeKey(right);

/** D-616 (4): the walk records, per collection, its candidates, proven boards and admissions.
 * The stored walk row is a reserved `boardDiscoveryCursors` row (`collection:<id>`): its own
 * `collectionId` is the collection, `collectionEndpoint` holds the candidate id range its pages
 * inserted (`first-last`, `0-0` while none), `totalPages` its candidates, `nextPage` its proven
 * boards and `version` its admissions. `dataDispatches` is 1 on the row that records the month's
 * walk finished (nothing older from 2023 is left). Its state is `reading` (the walk reads it
 * now), `complete` (every scope finished it) or `capped` (its proven yield stopped the rest). */
export { boardDiscoveryWalkCollectionSchema, boardDiscoveryWalkStateSchema };
export type { BoardDiscoveryWalkCollection, BoardDiscoveryWalkState };
export const boardDiscoveryWalkStateEmpty: BoardDiscoveryWalkState = { collections: [], finished: false };

/** One collection's reserved cursor scope: never a `matchType:host` scope key. */
export const BOARD_DISCOVERY_WALK_SCOPE_PREFIX = "collection:";

/** Bounded restart read: select only this source/month/canonical scope, with no
 * upsert, lease, budget charge or other write. Off/policy checks precede store/DB
 * construction and every operational read. A missing row returns cursor:null.
 * The snapshot chooses metadata/count/page expectations only; it grants no
 * dispatch authority. reserveRequest MUST recheck the current locked cursor CAS.
 * `walk` is this month's collection walk (D-616): every collection it chose, newest first.
 */
export const boardDiscoveryReadProgressInputSchema = z.strictObject({ source, month, scope, now: at })
  .refine(value => value.month <= value.now.slice(0, 7));
export type BoardDiscoveryReadProgressInput = z.infer<typeof boardDiscoveryReadProgressInputSchema>;
export const boardDiscoveryReadProgressResultSchema = z.union([...refused,
  z.strictObject({ status: z.literal("progress"), cursor: boardDiscoveryCursorStateSchema.nullable(), walk: boardDiscoveryWalkStateSchema }),
]);
export type BoardDiscoveryReadProgressResult = z.infer<typeof boardDiscoveryReadProgressResultSchema>;
// Also expose the exact schema names in the restart-read handoff; both spellings
// reference the same validators, with no additional runtime path or side effect.
export const BoardDiscoveryReadProgressInputSchema = boardDiscoveryReadProgressInputSchema;
export const BoardDiscoveryReadProgressResultSchema = boardDiscoveryReadProgressResultSchema;

/** Canonicalization may replace an archived Greenhouse/Workable host; preserve that source scope. */
export function boardDiscoveryCandidateMatchesScope(candidate: BoardDiscoveryBoardCandidate, value: CommonCrawlScope): boolean {
  if (!boardDiscoveryBoardCandidateSchema.safeParse(candidate).success || !scope.safeParse(value).success) return false;
  switch (value.host) {
    case "boards.greenhouse.io": case "job-boards.greenhouse.io": return candidate.provider === "greenhouse";
    case "jobs.lever.co": return candidate.provider === "lever";
    case "jobs.ashbyhq.com": return candidate.provider === "ashby";
    case "apply.workable.com": case "workable.com": return candidate.provider === "workable";
    default: return new URL(candidate.boardUrl).hostname.endsWith(`.${value.host}`);
  }
}
export const boardDiscoveryEnqueueBatchInputSchema = z.strictObject({ source, now: at, candidates: z.array(boardDiscoveryCandidateSchema).max(COMMON_CRAWL_MAX_LINES) })
  .refine(value => value.candidates.every(candidate => candidate.source === value.source));
export type BoardDiscoveryEnqueueBatchInput = z.infer<typeof boardDiscoveryEnqueueBatchInputSchema>;
export const boardDiscoveryEnqueueBatchResultSchema = z.union([...refused,
  z.strictObject({ status: z.literal("enqueued"), counts: enqueueCounts }),
]);
export type BoardDiscoveryEnqueueBatchResult = z.infer<typeof boardDiscoveryEnqueueBatchResultSchema>;

const metadataStep = { kind: z.literal("metadata"), page: z.null(), collection: z.null(), totalPages: z.null() };
const countStep = { kind: z.literal("count"), page: z.null(), collection: commonCrawlCollectionSchema, totalPages: z.null() };
const pageStep = { kind: z.literal("page"), page: count, collection: commonCrawlCollectionSchema, totalPages: count.min(1) };
const reserveFields = { source, month, scope, owner, now: at, cursorVersion: count };
/** The requested step is a CAS expectation, never permission to skip the locked cursor's next step. */
export const boardDiscoveryReserveRequestInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...reserveFields, ...metadataStep }), z.strictObject({ ...reserveFields, ...countStep }), z.strictObject({ ...reserveFields, ...pageStep }),
]).refine(value => value.month === value.now.slice(0, 7) && (value.kind !== "page" || value.page < value.totalPages)
  && (value.collection === null || boardDiscoveryCollectionIsObservable(value.collection, value.now)));
export type BoardDiscoveryReserveRequestInput = z.infer<typeof boardDiscoveryReserveRequestInputSchema>;
/** Counters/version are AFTER reservation: retryCount includes the first dispatch attempt.
 * Every metadata/count/page attempt consumes the monthly budget before network I/O.
 * Unknown send outcomes remain consumed. No renewal, crash or month rollover clears
 * source backoff; expired inflight work requires the safety gap AND unknown-failure cooldown.
 */
const requestFields = {
  source: z.literal("common_crawl"), month, scope, owner,
  sourceFence: boardDiscoveryIdSchema, sequence: boardDiscoveryIdSchema, cursorVersion: boardDiscoveryIdSchema,
  reservedAt: at, expiresAt: at, requestsUsed: count.min(1).max(BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH),
  dataDispatches: count.max(BOARD_DISCOVERY_MAX_DATA_DISPATCHES), attempt: count.min(1).max(BOARD_DISCOVERY_MAX_STEP_ATTEMPTS),
};
export const boardDiscoveryRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...requestFields, ...metadataStep }), z.strictObject({ ...requestFields, ...countStep }), z.strictObject({ ...requestFields, ...pageStep }),
]).refine(value => value.month === value.reservedAt.slice(0, 7) && (value.kind !== "page" || value.page < value.totalPages)
  && Date.parse(value.expiresAt) - Date.parse(value.reservedAt) >= BOARD_DISCOVERY_MIN_LEASE_MS
  && (value.kind === "page" ? value.dataDispatches > 0 : value.dataDispatches === 0)
  && value.requestsUsed >= value.dataDispatches && value.requestsUsed >= value.attempt && value.sequence >= value.requestsUsed
  && (value.collection === null || boardDiscoveryCollectionIsObservable(value.collection, value.reservedAt)));
export type BoardDiscoveryRequest = z.infer<typeof boardDiscoveryRequestSchema>;
export const boardDiscoveryReserveRequestResultSchema = z.union([...refused, stale, wait, capped,
  z.strictObject({ status: z.literal("complete"), cursor: boardDiscoveryCursorStateSchema }).refine(value => value.cursor.state === "complete"),
  z.strictObject({ status: z.literal("reserved"), request: boardDiscoveryRequestSchema }),
]);
export type BoardDiscoveryReserveRequestResult = z.infer<typeof boardDiscoveryReserveRequestResultSchema>;

/** D-616 (3): a scope done with its collection (complete or capped) asks the month's walk to
 * advance. Every scope must finish one collection before the next starts, so the answer waits
 * until they have; then the finished collection is recorded (or skipped for its proven yield),
 * the next newer crawl pre-empts, and this scope is reset for the walk's collection, or joins
 * another scope's (`join`, its cursor pinned for the count step). No request is reserved here. */
export const boardDiscoveryAdvanceWalkInputSchema = z.strictObject({
  source, month, scope, owner, now: at, cursorVersion: count,
}).refine(value => value.month === value.now.slice(0, 7));
export type BoardDiscoveryAdvanceWalkInput = z.infer<typeof boardDiscoveryAdvanceWalkInputSchema>;
export const boardDiscoveryAdvanceWalkResultSchema = z.union([...refused, stale,
  z.strictObject({ status: z.literal("waiting") }),
  z.strictObject({
    status: z.literal("ready"), cursor: boardDiscoveryCursorStateSchema, walk: boardDiscoveryWalkStateSchema,
    join: commonCrawlCollectionSchema.nullable(),
  }).refine(value => value.join === null
    ? value.cursor.state === "pending" && value.cursor.collectionId === null && value.cursor.collectionEndpoint === null
    : value.cursor.state === "pending" && value.cursor.collectionId === value.join.id && value.cursor.collectionEndpoint === value.join.endpoint
      && value.walk.collections.some(entry => entry.state === "reading" && entry.collection.id === value.join?.id)),
]);
export type BoardDiscoveryAdvanceWalkResult = z.infer<typeof boardDiscoveryAdvanceWalkResultSchema>;

/** Validate under source -> month -> cursor locks immediately before a NEW mutation
 * or dispatch, using a fresh injected application clock AFTER lock acquisition.
 * Recheck immediately before transaction completion; crossing expiry rolls back
 * every cursor/queue mutation. input.now is an observation, never lease authority.
 * Expired/superseded receipts confer no authority. The operation input
 * itself permits old well-formed receipts solely to look up an already committed
 * replay; replay is matched to durable cursor/proof state before this live check.
 */
export const boardDiscoveryRequestAuthoritySchema = z.strictObject({ request: boardDiscoveryRequestSchema, source: boardDiscoverySourceStateSchema, budget: boardDiscoveryMonthStateSchema, cursor: boardDiscoveryCursorStateSchema, now: at })
  .refine(({ request, source: row, budget, cursor, now }) => {
    if (now < request.reservedAt || now >= request.expiresAt || row.source !== request.source || cursor.source !== request.source
      || row.leaseOwner !== request.owner || row.leaseUntil !== request.expiresAt || row.fence !== request.sourceFence
      || row.requestSequence !== request.sequence || row.inflightMonth !== request.month || row.inflightKind !== request.kind
      || row.inflightPage !== request.page || row.inflightScope === null || !sameScope(row.inflightScope, request.scope)
      || budget.source !== request.source || budget.month !== request.month || budget.requestsUsed !== request.requestsUsed
      || cursor.month !== request.month || !sameScope(cursor.scope, request.scope) || cursor.version !== request.cursorVersion
      || cursor.dataDispatches !== request.dataDispatches || cursor.retryCount !== request.attempt) return false;
    if (request.kind === "metadata") return cursor.state === "pending" && cursor.collectionId === null && cursor.collectionEndpoint === null && cursor.totalPages === null;
    if (request.collection === null || cursor.collectionId !== request.collection.id || cursor.collectionEndpoint !== request.collection.endpoint) return false;
    return request.kind === "count" ? cursor.state === "pending" && cursor.totalPages === null
      : cursor.state === "reading" && cursor.totalPages === request.totalPages && cursor.nextPage === request.page;
  });
export type BoardDiscoveryRequestAuthority = z.infer<typeof boardDiscoveryRequestAuthoritySchema>;
const successSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("metadata"), collection: commonCrawlCollectionSchema }),
  z.strictObject({ kind: z.literal("count"), count: commonCrawlPageCountSchema }),
  z.strictObject({ kind: z.literal("page"), candidates: z.array(boardDiscoveryBoardCandidateSchema).max(COMMON_CRAWL_MAX_LINES) }),
]);
/** One transactional success path pins metadata, stores validated counts, OR enqueues
 * a complete validated page and advances it. Empty pages still advance one known page;
 * only totalPages establishes completion. Success resets attempts for the NEXT step.
 */
export const boardDiscoveryCommitPageInputSchema = z.strictObject({ request: boardDiscoveryRequestSchema, now: at, result: successSchema,
  /** D-616 (3): a metadata step found no older collection left from 2023: the month's walk is done. */
  walk: z.strictObject({ finished: z.literal(true) }).optional() })
  .refine(value => value.now >= value.request.reservedAt && value.request.kind === value.result.kind
    && (value.result.kind !== "metadata" || boardDiscoveryCollectionIsObservable(value.result.collection, value.now))
    && (value.result.kind !== "page" || value.result.candidates.every(candidate => boardDiscoveryCandidateMatchesScope(candidate, value.request.scope))));
export type BoardDiscoveryCommitPageInput = z.infer<typeof boardDiscoveryCommitPageInputSchema>;
export const boardDiscoveryCommitPageResultSchema = z.union([...refused, stale,
  z.strictObject({ status: z.enum(["committed", "replay"]), cursor: boardDiscoveryCursorStateSchema, counts: enqueueCounts }),
]);
export type BoardDiscoveryCommitPageResult = z.infer<typeof boardDiscoveryCommitPageResultSchema>;
export const boardDiscoveryRecordSourceFailureInputSchema = z.strictObject({ request: boardDiscoveryRequestSchema, now: at, code: boardDiscoveryFailureCodeSchema, retryAfter: at.nullable() })
  .refine(value => value.now >= value.request.reservedAt && (value.retryAfter === null || value.retryAfter >= value.now));
export type BoardDiscoveryRecordSourceFailureInput = z.infer<typeof boardDiscoveryRecordSourceFailureInputSchema>;
export const boardDiscoveryRecordSourceFailureResultSchema = z.union([...refused, stale,
  z.strictObject({ status: z.enum(["recorded", "replay"]), backoffUntil: at, cursor: boardDiscoveryCursorStateSchema }),
]);
export type BoardDiscoveryRecordSourceFailureResult = z.infer<typeof boardDiscoveryRecordSourceFailureResultSchema>;

export const boardDiscoveryClaimDueCandidatesInputSchema = z.strictObject({ source, now: at, month, owner, limit: count.min(1).max(BOARD_DISCOVERY_MAX_CLAIM_BATCH) })
  .refine(value => value.month === value.now.slice(0, 7));
export type BoardDiscoveryClaimDueCandidatesInput = z.infer<typeof boardDiscoveryClaimDueCandidatesInputSchema>;
export const boardDiscoveryCandidateClaimSchema = z.strictObject({
  candidateId: boardDiscoveryIdSchema, candidate: boardDiscoveryCandidateSchema, month, owner,
  candidateFence: boardDiscoveryIdSchema, claimedAt: at, expiresAt: at,
}).refine(value => value.candidate.source === "common_crawl" && value.month === value.claimedAt.slice(0, 7)
  && Date.parse(value.expiresAt) - Date.parse(value.claimedAt) >= BOARD_DISCOVERY_MIN_LEASE_MS);
export type BoardDiscoveryCandidateClaim = z.infer<typeof boardDiscoveryCandidateClaimSchema>;
export const boardDiscoveryClaimDueCandidatesResultSchema = z.union([...refused,
  z.strictObject({ status: z.literal("claimed"), claims: z.array(boardDiscoveryCandidateClaimSchema).max(BOARD_DISCOVERY_MAX_CLAIM_BATCH) })
    .refine(value => new Set(value.claims.map(claim => claim.candidateId)).size === value.claims.length),
]);
export type BoardDiscoveryClaimDueCandidatesResult = z.infer<typeof boardDiscoveryClaimDueCandidatesResultSchema>;
function sameCandidate(left: BoardDiscoveryCandidate, right: z.infer<typeof boardDiscoveryCandidateStateSchema>): boolean {
  return left.source === right.source && (left.source === "common_crawl"
    ? left.provider === right.provider && left.token === right.token && left.boardUrl === right.boardUrl
    : left.domain === right.domain && left.entityId === right.entityId);
}
function proofMatches(candidate: BoardDiscoveryCandidate, proof: BoardDiscoveryProofIntent): boolean {
  return candidate.source === "common_crawl" ? candidate.provider === proof.provider && candidate.token === proof.token && candidate.boardUrl === proof.boardUrl
    : candidate.domain === proof.domain;
}
/** Use again inside the SAME transaction as existing directory/source admission.
 * A failed proof's nextEligibleAt is next UTC month; replay/enqueue cannot reset it.
 */
export const boardDiscoveryCandidateAuthoritySchema = z.strictObject({ claim: boardDiscoveryCandidateClaimSchema, candidate: boardDiscoveryCandidateStateSchema, now: at })
  .refine(({ claim, candidate, now }) => now >= claim.claimedAt && now < claim.expiresAt && candidate.outcome === "proving"
    && candidate.id === claim.candidateId && candidate.fence === claim.candidateFence && sameCandidate(claim.candidate, candidate)
    && candidate.leaseOwner === claim.owner && candidate.leaseUntil === claim.expiresAt && candidate.lastTriedMonth === claim.month);
export type BoardDiscoveryCandidateAuthority = z.infer<typeof boardDiscoveryCandidateAuthoritySchema>;
/** The admission adapter must recheck the exact saved intent, not just the board key. */
export const boardDiscoveryCandidateProofAuthoritySchema = boardDiscoveryCandidateAuthoritySchema.safeExtend({ proof: boardDiscoveryProofIntentSchema })
  .refine(({ candidate, proof }) => candidate.resolvedDomain === proof.domain && candidate.resolvedName === proof.name
    && candidate.proofProvider === proof.provider && candidate.proofToken === proof.token && candidate.proofBoardUrl === proof.boardUrl);
export type BoardDiscoveryCandidateProofAuthority = z.infer<typeof boardDiscoveryCandidateProofAuthoritySchema>;
const candidateCompletion = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("proof_intent"), proof: boardDiscoveryProofIntentSchema, liveJobs: boardDiscoveryLiveJobsSchema.nullable() }),
  z.strictObject({ kind: z.literal("no_proof"), code: z.literal("no_proof") }),
  z.strictObject({ kind: z.literal("source_unavailable"), code: boardDiscoveryFailureCodeSchema }),
]);
export const boardDiscoveryCompleteCandidateInputSchema = z.strictObject({ claim: boardDiscoveryCandidateClaimSchema, now: at, result: candidateCompletion })
  .refine(value => value.now >= value.claim.claimedAt && (value.result.kind !== "proof_intent"
    || (proofMatches(value.claim.candidate, value.result.proof) && (value.result.liveJobs === null
      || (value.result.liveJobs.observedAt >= value.claim.claimedAt && value.result.liveJobs.observedAt <= value.now)))));
export type BoardDiscoveryCompleteCandidateInput = z.infer<typeof boardDiscoveryCompleteCandidateInputSchema>;
export const boardDiscoveryCompleteCandidateResultSchema = z.union([...refused, stale,
  z.strictObject({ status: z.enum(["proof_intent_recorded", "completed", "replay"]), candidate: boardDiscoveryCandidateStateSchema })
    .refine(value => value.status === "replay" ? value.candidate.outcome === "proven" || value.candidate.outcome === "no_proof"
      || value.candidate.outcome === "source_unavailable" || (value.candidate.outcome === "proving" && value.candidate.resolvedDomain !== null)
      : value.status === "proof_intent_recorded" ? value.candidate.outcome === "proving" && value.candidate.resolvedDomain !== null
        : value.candidate.outcome === "no_proof" || value.candidate.outcome === "source_unavailable"),
]);
export type BoardDiscoveryCompleteCandidateResult = z.infer<typeof boardDiscoveryCompleteCandidateResultSchema>;

/** Implementations check the source switch/policy BEFORE constructing a store or doing
 * operational reads. No provider call is part of this interface. Enqueue preserves
 * cooldown/fence/proof and makes identity conflicts sticky. completeCandidate only
 * prepares proof intent under its live lease or completes failed proof; it NEVER
 * marks proven, admits a source, spends a daily cap or clears a successful proof lease.
 */
export interface BoardDiscoveryStore {
  readProgress(input: BoardDiscoveryReadProgressInput): Promise<BoardDiscoveryReadProgressResult>;
  enqueueBatch(input: BoardDiscoveryEnqueueBatchInput): Promise<BoardDiscoveryEnqueueBatchResult>;
  reserveRequest(input: BoardDiscoveryReserveRequestInput): Promise<BoardDiscoveryReserveRequestResult>;
  commitPage(input: BoardDiscoveryCommitPageInput): Promise<BoardDiscoveryCommitPageResult>;
  recordSourceFailure(input: BoardDiscoveryRecordSourceFailureInput): Promise<BoardDiscoveryRecordSourceFailureResult>;
  advanceWalk(input: BoardDiscoveryAdvanceWalkInput): Promise<BoardDiscoveryAdvanceWalkResult>;
  claimDueCandidates(input: BoardDiscoveryClaimDueCandidatesInput): Promise<BoardDiscoveryClaimDueCandidatesResult>;
  completeCandidate(input: BoardDiscoveryCompleteCandidateInput): Promise<BoardDiscoveryCompleteCandidateResult>;
}
export const boardDiscoveryStoreResultSchemas = Object.freeze({
  readProgress: boardDiscoveryReadProgressResultSchema,
  enqueueBatch: boardDiscoveryEnqueueBatchResultSchema, reserveRequest: boardDiscoveryReserveRequestResultSchema,
  commitPage: boardDiscoveryCommitPageResultSchema, recordSourceFailure: boardDiscoveryRecordSourceFailureResultSchema,
  advanceWalk: boardDiscoveryAdvanceWalkResultSchema,
  claimDueCandidates: boardDiscoveryClaimDueCandidatesResultSchema, completeCandidate: boardDiscoveryCompleteCandidateResultSchema,
});

export const boardDiscoveryCandidateProofInputSchema = z.strictObject({ claim: boardDiscoveryCandidateClaimSchema, proof: boardDiscoveryProofIntentSchema, now: at })
  .refine(value => value.now >= value.claim.claimedAt && proofMatches(value.claim.candidate, value.proof));
export type BoardDiscoveryCandidateProofInput = z.infer<typeof boardDiscoveryCandidateProofInputSchema>;
export const boardDiscoveryAdmissionOutcomeSchema = jobsIndexStatusSchema.extract(["added", "already_indexed", "conflict", "hidden", "daily_cap"]);
export type BoardDiscoveryAdmissionOutcome = z.infer<typeof boardDiscoveryAdmissionOutcomeSchema>;
export const boardDiscoveryCandidateProofResultSchema = z.union([...refused, stale,
  z.strictObject({ status: z.enum(["admitted", "not_admitted", "replay"]), outcome: boardDiscoveryAdmissionOutcomeSchema, candidate: boardDiscoveryCandidateStateSchema })
    .refine(value => value.status === "not_admitted" ? value.outcome !== "added" && value.outcome !== "already_indexed" && value.candidate.outcome !== "proven"
      : (value.outcome === "added" || value.outcome === "already_indexed") && value.candidate.outcome === "proven"),
]);
export type BoardDiscoveryCandidateProofResult = z.infer<typeof boardDiscoveryCandidateProofResultSchema>;
/** Integration-owned adapter seam only; no implementation or alternate business writer.
 * Lock/decode the candidate in the supplied EXISTING admission transaction, check
 * candidateProofAuthority plus exact persisted intent with the fresh factory clock,
 * then invoke its existing admit callback and recheck time before commit (expiry
 * rolls back admission and finalization together, even after waiting on SQL locks).
 * Only its successful atomic admission may mark proven/clear lease. already_indexed
 * requires exact unique-source + official-domain/evidence reconciliation. A durable
 * successful replay skips admit; expired or conflicting workers cannot finalize.
 */
export interface BoardDiscoveryCandidateProofTransaction<Transaction> {
  withLockedCandidateProof(transaction: Transaction, input: BoardDiscoveryCandidateProofInput,
    admit: (proof: BoardDiscoveryProofIntent) => Promise<BoardDiscoveryAdmissionOutcome>): Promise<BoardDiscoveryCandidateProofResult>;
}
