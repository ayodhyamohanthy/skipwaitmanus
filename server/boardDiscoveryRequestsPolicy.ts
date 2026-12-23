// Pure decisions for source -> month -> cursor locks. The caller owns atomic
// writes, candidate enqueue, and fresh-clock authority checks before commit.
import type { z } from "zod";
import {
  BOARD_DISCOVERY_MAX_DATA_DISPATCHES, BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH, BOARD_DISCOVERY_MAX_STEP_ATTEMPTS,
  boardDiscoveryCursorStateSchema, boardDiscoveryMonthStateSchema, boardDiscoveryScopeKey,
  boardDiscoverySourceStateSchema, boardDiscoveryTimestampSchema,
  type BoardDiscoveryCursorState, type BoardDiscoveryMonthState, type BoardDiscoverySourceState,
} from "./boardDiscoveryRows";
import {
  BOARD_DISCOVERY_BLOCKED_BACKOFF_MS, BOARD_DISCOVERY_LEASE_SAFETY_GAP_MS, BOARD_DISCOVERY_MIN_LEASE_MS,
  BOARD_DISCOVERY_MIN_REQUEST_GAP_MS, BOARD_DISCOVERY_UNKNOWN_FAILURE_BACKOFF_MS,
  boardDiscoveryCommitPageInputSchema, boardDiscoveryCommitPageResultSchema,
  boardDiscoveryRecordSourceFailureInputSchema, boardDiscoveryRecordSourceFailureResultSchema,
  boardDiscoveryRequestAuthoritySchema, boardDiscoveryRequestSchema,
  boardDiscoveryReserveRequestInputSchema, boardDiscoveryReserveRequestResultSchema,
  type BoardDiscoveryCommitPageInput, type BoardDiscoveryCommitPageResult, type BoardDiscoveryRecordSourceFailureInput,
  type BoardDiscoveryRecordSourceFailureResult, type BoardDiscoveryRequest,
  type BoardDiscoveryReserveRequestInput, type BoardDiscoveryReserveRequestResult,
} from "./boardDiscoveryStoreContracts";

export interface BoardDiscoveryRequestStates {
  source: BoardDiscoverySourceState;
  budget: BoardDiscoveryMonthState;
  cursor: BoardDiscoveryCursorState;
}
export interface BoardDiscoveryRequestTransition<Result> { result: Result; next: BoardDiscoveryRequestStates | null }
export type BoardDiscoveryEnqueueCounts = Extract<BoardDiscoveryCommitPageResult, { status: "committed" | "replay" }>["counts"];
const storage = { status: "storage_error", code: "board_discovery_storage_invalid" } as const;
const zero = { inserted: 0, refreshed: 0, conflicted: 0 };
const add = (at: string, milliseconds: number): string => new Date(Date.parse(at) + milliseconds).toISOString();
const maximum = (left: string | null, right: string): string => left !== null && left > right ? left : right;
const sameScope = (left: BoardDiscoveryCursorState["scope"], right: BoardDiscoveryCursorState["scope"]): boolean => boardDiscoveryScopeKey(left) === boardDiscoveryScopeKey(right);
function states(source: BoardDiscoverySourceState, budget: BoardDiscoveryMonthState, cursor: BoardDiscoveryCursorState): BoardDiscoveryRequestStates | null {
  const s = boardDiscoverySourceStateSchema.safeParse(source);
  const b = boardDiscoveryMonthStateSchema.safeParse(budget);
  const c = boardDiscoveryCursorStateSchema.safeParse(cursor);
  return s.success && b.success && c.success ? { source: s.data, budget: b.data, cursor: c.data } : null;
}
function transition<Result>(schema: z.ZodType<Result>, result: Result, next: BoardDiscoveryRequestStates | null = null): BoardDiscoveryRequestTransition<Result | typeof storage> {
  const checked = schema.safeParse(result);
  const rows = next === null ? null : states(next.source, next.budget, next.cursor);
  return !checked.success || (next !== null && rows === null) ? { result: storage, next: null } : { result: checked.data, next: rows };
}
function stepMatches(input: BoardDiscoveryReserveRequestInput, cursor: BoardDiscoveryCursorState): boolean {
  if (cursor.collectionId === null) return input.kind === "metadata";
  if (input.collection === null || input.collection.id !== cursor.collectionId || input.collection.endpoint !== cursor.collectionEndpoint) return false;
  return cursor.totalPages === null ? input.kind === "count"
    : input.kind === "page" && input.totalPages === cursor.totalPages && input.page === cursor.nextPage;
}
function released(source: BoardDiscoverySourceState, at: string): BoardDiscoverySourceState {
  return { ...source, leaseOwner: null, leaseUntil: null, inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null,
    nextDispatchAt: maximum(source.nextDispatchAt, add(at, BOARD_DISCOVERY_MIN_REQUEST_GAP_MS)) };
}

/** next:null means no write. Capped/crash-recovery transitions must be persisted
 * atomically too; a refusal never consumes another request. */
export function reserveBoardDiscoveryRequest(input: BoardDiscoveryReserveRequestInput, source: BoardDiscoverySourceState,
  budget: BoardDiscoveryMonthState, cursor: BoardDiscoveryCursorState, at: string): BoardDiscoveryRequestTransition<BoardDiscoveryReserveRequestResult> {
  const done = (result: BoardDiscoveryReserveRequestResult, next: BoardDiscoveryRequestStates | null = null) => transition(boardDiscoveryReserveRequestResultSchema, result, next);
  const parsed = boardDiscoveryReserveRequestInputSchema.safeParse(input);
  if (!parsed.success || !boardDiscoveryTimestampSchema.safeParse(at).success) return done({ status: "invalid_input" });
  input = parsed.data;
  if (input.source !== "common_crawl") return done({ status: "policy_disallowed", source: input.source });
  const rows = states(source, budget, cursor);
  if (rows === null) return done(storage);
  if (at < input.now || at.slice(0, 7) !== input.month || source.source !== input.source || budget.source !== input.source
    || budget.month !== input.month || cursor.source !== input.source || cursor.month !== input.month
    || !sameScope(input.scope, cursor.scope) || input.cursorVersion !== cursor.version) return done({ status: "stale" });
  if (cursor.state !== "complete" && !stepMatches(input, cursor)) return done({ status: "stale" });
  if (source.leaseUntil !== null && source.leaseUntil > at) return done({ status: "busy", retryAt: source.leaseUntil });
  // An unknown send remains consumed. Its source-wide cooldown starts at lease
  // expiry, even when this reservation targets a different month or scope.
  if (source.leaseUntil !== null) {
    source = { ...source, nextDispatchAt: maximum(source.nextDispatchAt, add(source.leaseUntil, BOARD_DISCOVERY_LEASE_SAFETY_GAP_MS)),
      backoffUntil: maximum(source.backoffUntil, add(source.leaseUntil, BOARD_DISCOVERY_UNKNOWN_FAILURE_BACKOFF_MS)), lastError: "network" };
  }
  const retryAt = maximum(source.backoffUntil, source.nextDispatchAt);
  if (retryAt > at) return done({ status: "backoff", retryAt }, source.leaseUntil === null ? null : { ...rows, source });
  if (cursor.state === "complete") return done({ status: "complete", cursor });
  const limit = budget.requestsUsed >= BOARD_DISCOVERY_MAX_REQUESTS_PER_MONTH ? "monthly_requests"
    : input.kind === "page" && cursor.dataDispatches >= BOARD_DISCOVERY_MAX_DATA_DISPATCHES ? "scope_pages"
      : cursor.retryCount >= BOARD_DISCOVERY_MAX_STEP_ATTEMPTS ? "step_attempts" : null;
  if (limit !== null) return done({ status: "capped", limit, month: input.month, scope: input.scope },
    { source, budget, cursor: { ...cursor, state: "capped", version: cursor.state === "capped" ? cursor.version : cursor.version + 1 } });
  if (cursor.state === "capped") return done(storage);
  const next: BoardDiscoveryRequestStates = {
    source: { ...source, leaseOwner: input.owner, leaseUntil: add(at, BOARD_DISCOVERY_MIN_LEASE_MS), fence: source.fence + 1,
      requestSequence: source.requestSequence + 1, inflightMonth: input.month, inflightScope: input.scope, inflightPage: input.page,
      inflightKind: input.kind, nextDispatchAt: add(at, BOARD_DISCOVERY_MIN_REQUEST_GAP_MS) },
    budget: { ...budget, requestsUsed: budget.requestsUsed + 1 },
    cursor: { ...cursor, retryCount: cursor.retryCount + 1, version: cursor.version + 1,
      dataDispatches: cursor.dataDispatches + (input.kind === "page" ? 1 : 0), state: cursor.totalPages === null ? "pending" : "reading" },
  };
  const { now: observation, ...expectation } = input;
  const request = boardDiscoveryRequestSchema.safeParse({ ...expectation, reservedAt: at, expiresAt: next.source.leaseUntil,
    sourceFence: next.source.fence, sequence: next.source.requestSequence, cursorVersion: next.cursor.version,
    requestsUsed: next.budget.requestsUsed, dataDispatches: next.cursor.dataDispatches, attempt: next.cursor.retryCount });
  if (!request.success || !boardDiscoveryRequestAuthoritySchema.safeParse({ request: request.data, ...next, now: at }).success) return done(storage);
  return done({ status: "reserved", request: request.data }, next);
}

/** Current rows can prove only one immediately committed receipt. A later source
 * operation, extra cursor version, live lease, or changed budget denies replay. */
function replayMatches(request: BoardDiscoveryRequest, rows: BoardDiscoveryRequestStates): boolean {
  const { source, budget, cursor } = rows;
  return source.source === request.source && source.fence === request.sourceFence && source.requestSequence === request.sequence
    && source.leaseOwner === null && source.leaseUntil === null && source.inflightKind === null
    && budget.source === request.source && budget.month === request.month && budget.requestsUsed === request.requestsUsed
    && cursor.source === request.source && cursor.month === request.month && sameScope(cursor.scope, request.scope)
    && cursor.version === request.cursorVersion + 1 && cursor.dataDispatches === request.dataDispatches;
}
function pinned(request: BoardDiscoveryRequest, cursor: BoardDiscoveryCursorState): boolean {
  return request.collection === null ? cursor.collectionId === null && cursor.collectionEndpoint === null
    : cursor.collectionId === request.collection.id && cursor.collectionEndpoint === request.collection.endpoint;
}

/** counts must come from enqueueing this page in the SAME transaction. Metadata
 * and count steps change no candidates. Page replay is stale: current-state tables
 * cannot prove the original candidate batch or its enqueue counts. */
export function completeBoardDiscoveryRequest(input: BoardDiscoveryCommitPageInput, source: BoardDiscoverySourceState,
  budget: BoardDiscoveryMonthState, cursor: BoardDiscoveryCursorState, at: string,
  counts: BoardDiscoveryEnqueueCounts): BoardDiscoveryRequestTransition<BoardDiscoveryCommitPageResult> {
  const done = (result: BoardDiscoveryCommitPageResult, next: BoardDiscoveryRequestStates | null = null) => transition(boardDiscoveryCommitPageResultSchema, result, next);
  const parsed = boardDiscoveryCommitPageInputSchema.safeParse(input);
  if (!parsed.success || !boardDiscoveryTimestampSchema.safeParse(at).success) return done({ status: "invalid_input" });
  input = parsed.data;
  const rows = states(source, budget, cursor);
  if (rows === null) return done(storage);
  if (at < input.now) return done({ status: "stale" });
  const { request, result } = input;
  if (!boardDiscoveryCommitPageResultSchema.safeParse({ status: "committed", cursor, counts }).success) return done({ status: "invalid_input" });
  const accounted = counts.inserted + counts.refreshed + counts.conflicted;
  if (result.kind === "page" ? accounted > result.candidates.length : accounted !== 0) return done({ status: "invalid_input" });
  if (replayMatches(request, rows) && source.lastError === null && cursor.retryCount === 0) {
    const matched = result.kind === "metadata" ? cursor.state === "pending" && cursor.collectionId === result.collection.id
      && cursor.collectionEndpoint === result.collection.endpoint && cursor.totalPages === null && cursor.nextPage === 0
      : result.kind === "count" && pinned(request, cursor) && cursor.totalPages === result.count.pages && cursor.nextPage === 0
        && cursor.state === (result.count.pages === 0 ? "complete" : "reading");
    if (matched) return done({ status: "replay", cursor, counts: zero });
  }
  if (!boardDiscoveryRequestAuthoritySchema.safeParse({ request, ...rows, now: at }).success) return done({ status: "stale" });
  const nextCursor: BoardDiscoveryCursorState = { ...cursor, version: cursor.version + 1, retryCount: 0 };
  if (result.kind === "metadata") {
    nextCursor.collectionId = result.collection.id; nextCursor.collectionEndpoint = result.collection.endpoint;
  } else if (result.kind === "count") {
    nextCursor.totalPages = result.count.pages; nextCursor.state = result.count.pages === 0 ? "complete" : "reading";
  } else {
    nextCursor.nextPage += 1; nextCursor.state = nextCursor.nextPage === nextCursor.totalPages ? "complete" : "reading";
  }
  const next = { source: { ...released(source, at), lastError: null }, budget, cursor: nextCursor };
  return done({ status: "committed", cursor: nextCursor, counts }, next);
}

function failureBackoff(code: BoardDiscoveryRecordSourceFailureInput["code"], at: string, retryAfter: string | null): string {
  return maximum(retryAfter, add(at, code === "http_403" || code === "http_429" ? BOARD_DISCOVERY_BLOCKED_BACKOFF_MS : BOARD_DISCOVERY_UNKNOWN_FAILURE_BACKOFF_MS));
}
/** No cursor advance or refunded request on failure. Replay requires the same
 * code and exact cooldown reconstructible from the released response gap; an
 * unprovable longer previous cooldown returns stale instead of inventing a receipt. */
export function failBoardDiscoveryRequest(input: BoardDiscoveryRecordSourceFailureInput, source: BoardDiscoverySourceState,
  budget: BoardDiscoveryMonthState, cursor: BoardDiscoveryCursorState, at: string): BoardDiscoveryRequestTransition<BoardDiscoveryRecordSourceFailureResult> {
  const done = (result: BoardDiscoveryRecordSourceFailureResult, next: BoardDiscoveryRequestStates | null = null) => transition(boardDiscoveryRecordSourceFailureResultSchema, result, next);
  const parsed = boardDiscoveryRecordSourceFailureInputSchema.safeParse(input);
  if (!parsed.success || !boardDiscoveryTimestampSchema.safeParse(at).success) return done({ status: "invalid_input" });
  input = parsed.data;
  const rows = states(source, budget, cursor);
  if (rows === null) return done(storage);
  if (at < input.now) return done({ status: "stale" });
  const { request } = input;
  const responseAt = add(source.nextDispatchAt, -BOARD_DISCOVERY_MIN_REQUEST_GAP_MS);
  if (replayMatches(request, rows) && source.lastError === input.code && source.backoffUntil !== null
    && cursor.state === "source_unavailable" && cursor.retryCount === request.attempt && pinned(request, cursor)
    && cursor.totalPages === request.totalPages && cursor.nextPage === (request.page ?? 0)
    && responseAt >= request.reservedAt && responseAt < request.expiresAt && responseAt <= at
    && source.backoffUntil === failureBackoff(input.code, responseAt, input.retryAfter)) {
    return done({ status: "replay", backoffUntil: source.backoffUntil, cursor });
  }
  if (!boardDiscoveryRequestAuthoritySchema.safeParse({ request, ...rows, now: at }).success) return done({ status: "stale" });
  const backoffUntil = maximum(source.backoffUntil, failureBackoff(input.code, at, input.retryAfter));
  const next: BoardDiscoveryRequestStates = { source: { ...released(source, at), backoffUntil, lastError: input.code }, budget,
    cursor: { ...cursor, version: cursor.version + 1, state: "source_unavailable" } };
  return done({ status: "recorded", backoffUntil, cursor: next.cursor }, next);
}
