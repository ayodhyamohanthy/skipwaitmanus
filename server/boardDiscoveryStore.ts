// SEARCH-board-discovery-runtime (D-465, D-504): durable MySQL store for board discovery.
// Pure transition rules live in boardDiscoveryRequestsPolicy.ts; this module only locks and
// persists their validated state. It never performs provider I/O, activation or admission.
import { and, asc, eq, inArray, isNull, lt, lte, or } from "drizzle-orm";
import {
  boardDiscoveryCandidates, boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources,
} from "../drizzle/schema";
import { BOARD_DISCOVERY_ENABLED, boardDiscoveryCandidateSchema, type BoardDiscoveryCandidate } from "../shared/boardDiscovery";
import { isDuplicateKeyError } from "./dbErrors";
import { getDb } from "./db";
import {
  boardDiscoveryCandidateAuthoritySchema, boardDiscoveryCandidateClaimSchema, boardDiscoveryClaimDueCandidatesInputSchema,
  boardDiscoveryCommitPageInputSchema, boardDiscoveryCompleteCandidateInputSchema,
  boardDiscoveryEnqueueBatchInputSchema, boardDiscoveryReadProgressInputSchema,
  boardDiscoveryRecordSourceFailureInputSchema, boardDiscoveryRequestAuthoritySchema,
  boardDiscoveryReserveRequestInputSchema, boardDiscoveryStoreResultSchemas, type BoardDiscoveryStore,
} from "./boardDiscoveryStoreContracts";
import {
  BoardDiscoveryStorageError, boardDiscoveryCandidateStateSchema, boardDiscoveryScopeKey,
  boardDiscoveryTimestampSchema, decodeBoardDiscoveryCandidate, decodeBoardDiscoveryCursor,
  decodeBoardDiscoveryMonth, decodeBoardDiscoverySource,
  type BoardDiscoveryCandidateState, type BoardDiscoveryCursorState, type BoardDiscoveryMonthState, type BoardDiscoverySourceState,
} from "./boardDiscoveryRows";
import {
  completeBoardDiscoveryRequest, failBoardDiscoveryRequest, reserveBoardDiscoveryRequest,
  type BoardDiscoveryEnqueueCounts, type BoardDiscoveryRequestStates,
} from "./boardDiscoveryRequestsPolicy";

export type BoardDiscoveryDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<BoardDiscoveryDatabase["transaction"]>[0]>[0];
type CommonCrawlScope = BoardDiscoveryCursorState["scope"];
type CandidateRow = typeof boardDiscoveryCandidates.$inferSelect;

export type BoardDiscoveryStoreOptions = {
  database?: () => Promise<BoardDiscoveryDatabase | null>;
  clock?: () => Date;
  enabled?: () => boolean;
};

const ZERO: BoardDiscoveryEnqueueCounts = { inserted: 0, refreshed: 0, conflicted: 0 };
const storage = { status: "storage_error", code: "board_discovery_storage_invalid" } as const;
class Rollback extends Error {}

const iso = (date: Date): string => {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new BoardDiscoveryStorageError();
  return boardDiscoveryTimestampSchema.parse(date.toISOString());
};
const addMs = (at: string, ms: number): string => new Date(Date.parse(at) + ms).toISOString();
const nextUtcMonth = (month: string): string => {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return iso(date);
};
const maxAt = (left: string, right: string): string => (left > right ? left : right);
const ownerBuffer = (value: string | null): Buffer | null => (value === null ? null : Buffer.from(value, "hex"));
/** mysql2 returns Buffer; test doubles and some drivers return Uint8Array for BINARY(16). */
const binaryOwner = <Row extends { leaseOwner: Buffer | Uint8Array | null }>(row: Row): Row =>
  row.leaseOwner !== null && !Buffer.isBuffer(row.leaseOwner)
    ? { ...row, leaseOwner: Buffer.from(row.leaseOwner.buffer, row.leaseOwner.byteOffset, row.leaseOwner.byteLength) }
    : row;
const dateOrNull = (value: string | null): Date | null => (value === null ? null : new Date(value));

function isLockConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let level = 0; level < 5 && current && typeof current === "object" && !seen.has(current); level += 1) {
    seen.add(current);
    const typed = current as { errno?: unknown; cause?: unknown };
    if (typed.errno === 1213 || typed.errno === 1205) return true;
    current = typed.cause;
  }
  return false;
}

function sourceValues(state: BoardDiscoverySourceState) {
  return {
    leaseOwner: ownerBuffer(state.leaseOwner),
    leaseUntil: dateOrNull(state.leaseUntil),
    fence: BigInt(state.fence),
    nextDispatchAt: new Date(state.nextDispatchAt),
    backoffUntil: dateOrNull(state.backoffUntil),
    requestSequence: BigInt(state.requestSequence),
    inflightMonth: state.inflightMonth,
    inflightScope: state.inflightScope === null ? null : boardDiscoveryScopeKey(state.inflightScope),
    inflightPage: state.inflightPage === null ? null : BigInt(state.inflightPage),
    inflightKind: state.inflightKind,
    lastError: state.lastError,
  };
}

function cursorValues(cursor: BoardDiscoveryCursorState) {
  return {
    collectionId: cursor.collectionId,
    collectionEndpoint: cursor.collectionEndpoint,
    totalPages: cursor.totalPages === null ? null : BigInt(cursor.totalPages),
    nextPage: BigInt(cursor.nextPage),
    dataDispatches: cursor.dataDispatches,
    retryCount: cursor.retryCount,
    version: BigInt(cursor.version),
    state: cursor.state,
  };
}

function candidateValues(state: BoardDiscoveryCandidateState) {
  return {
    source: state.source, provider: state.provider, token: state.token, boardUrl: state.boardUrl,
    domain: state.domain, name: state.name, entityId: state.entityId,
    employeeCount: state.employeeCount === null ? null : BigInt(state.employeeCount),
    conflictBoardUrl: state.conflictBoardUrl, conflictEntityId: state.conflictEntityId,
    firstSeen: new Date(state.firstSeen), lastSeen: new Date(state.lastSeen), lastTriedMonth: state.lastTriedMonth,
    nextEligibleAt: new Date(state.nextEligibleAt), outcome: state.outcome,
    liveJobCount: state.liveJobCount, liveJobObservedAt: dateOrNull(state.liveJobObservedAt),
    resolvedDomain: state.resolvedDomain, resolvedName: state.resolvedName,
    proofProvider: state.proofProvider, proofToken: state.proofToken, proofBoardUrl: state.proofBoardUrl,
    leaseOwner: ownerBuffer(state.leaseOwner), leaseUntil: dateOrNull(state.leaseUntil),
    fence: BigInt(state.fence), lastError: state.lastError,
  };
}

/** A store row read back as the exact public candidate identity (never includes proof fields). */
function candidateIdentity(state: BoardDiscoveryCandidateState): BoardDiscoveryCandidate {
  return boardDiscoveryCandidateSchema.parse(
    state.source === "common_crawl"
      ? { source: "common_crawl", provider: state.provider, token: state.token, boardUrl: state.boardUrl }
      : { source: "wikidata", domain: state.domain, name: state.name, entityId: state.entityId, employeeCount: state.employeeCount },
  );
}

/** Compare a candidate with a stored state row: provider/token/root or domain/entity must match. */
function sameCandidateIdentity(candidate: BoardDiscoveryCandidate, state: BoardDiscoveryCandidateState): boolean {
  return candidate.source === state.source && (candidate.source === "common_crawl"
    ? candidate.provider === state.provider && candidate.token === state.token && candidate.boardUrl === state.boardUrl
    : candidate.domain === state.domain && candidate.entityId === state.entityId);
}

export function createBoardDiscoveryStore(options: BoardDiscoveryStoreOptions = {}): BoardDiscoveryStore {
  const enabled = options.enabled ?? (() => BOARD_DISCOVERY_ENABLED);
  const clock = options.clock ?? (() => new Date());
  const database = options.database ?? getDb;

  const freshClock = (): Date => {
    const sample = clock();
    if (!(sample instanceof Date) || !Number.isFinite(sample.getTime())) throw new BoardDiscoveryStorageError();
    // Validate the exact persisted timestamp form before using it as authority.
    boardDiscoveryTimestampSchema.parse(sample.toISOString());
    return new Date(sample.getTime());
  };

  /** Run one transaction; a duplicate row creation or a MySQL deadlock/lock timeout retries whole. */
  async function transact<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
    const db = await database();
    if (!db) throw new BoardDiscoveryStorageError();
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await db.transaction(run);
      } catch (error) {
        if ((isDuplicateKeyError(error) || isLockConflict(error)) && attempt < 2) continue;
        throw error;
      }
    }
  }

  const lockSourceRow = async (tx: Tx, source: BoardDiscoverySourceState["source"]): Promise<typeof boardDiscoverySources.$inferSelect> => {
    const seed = freshClock();
    const where = eq(boardDiscoverySources.source, source);
    let [row] = await tx.select().from(boardDiscoverySources).where(where).limit(1).for("update");
    if (!row) {
      await tx.insert(boardDiscoverySources).values({
        source, leaseOwner: null, leaseUntil: null, fence: BigInt(0), nextDispatchAt: seed,
        backoffUntil: null, requestSequence: BigInt(0), inflightMonth: null, inflightScope: null,
        inflightPage: null, inflightKind: null, lastError: null,
      });
      [row] = await tx.select().from(boardDiscoverySources).where(where).limit(1).for("update");
    }
    if (!row) throw new BoardDiscoveryStorageError();
    return row;
  };

  const lockMonthRow = async (tx: Tx, source: BoardDiscoverySourceState["source"], month: string): Promise<typeof boardDiscoveryMonths.$inferSelect> => {
    const where = and(eq(boardDiscoveryMonths.source, source), eq(boardDiscoveryMonths.month, month));
    let [row] = await tx.select().from(boardDiscoveryMonths).where(where).limit(1).for("update");
    if (!row) {
      await tx.insert(boardDiscoveryMonths).values({ source, month, requestsUsed: 0 });
      [row] = await tx.select().from(boardDiscoveryMonths).where(where).limit(1).for("update");
    }
    if (!row) throw new BoardDiscoveryStorageError();
    return row;
  };

  const lockCursorRow = async (tx: Tx, cursor: { source: "common_crawl"; month: string; scope: CommonCrawlScope }): Promise<typeof boardDiscoveryCursors.$inferSelect> => {
    const scope = boardDiscoveryScopeKey(cursor.scope);
    const where = and(
      eq(boardDiscoveryCursors.source, cursor.source), eq(boardDiscoveryCursors.month, cursor.month),
      eq(boardDiscoveryCursors.scope, scope),
    );
    let [row] = await tx.select().from(boardDiscoveryCursors).where(where).limit(1).for("update");
    if (!row) {
      await tx.insert(boardDiscoveryCursors).values({
        source: cursor.source, month: cursor.month, scope, collectionId: null, collectionEndpoint: null,
        totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending",
      });
      [row] = await tx.select().from(boardDiscoveryCursors).where(where).limit(1).for("update");
    }
    if (!row) throw new BoardDiscoveryStorageError();
    return row;
  };

  const findSourceRow = async (tx: Tx, source: BoardDiscoverySourceState["source"]) =>
    (await tx.select().from(boardDiscoverySources).where(eq(boardDiscoverySources.source, source)).limit(1).for("update"))[0];
  const findMonthRow = async (tx: Tx, source: BoardDiscoverySourceState["source"], month: string) =>
    (await tx.select().from(boardDiscoveryMonths).where(and(eq(boardDiscoveryMonths.source, source), eq(boardDiscoveryMonths.month, month))).limit(1).for("update"))[0];
  const findCursorRow = async (tx: Tx, source: "common_crawl", month: string, scope: CommonCrawlScope) =>
    (await tx.select().from(boardDiscoveryCursors).where(and(
      eq(boardDiscoveryCursors.source, source), eq(boardDiscoveryCursors.month, month),
      eq(boardDiscoveryCursors.scope, boardDiscoveryScopeKey(scope)),
    )).limit(1).for("update"))[0];

  async function writeStates(tx: Tx, next: BoardDiscoveryRequestStates): Promise<void> {
    await tx.update(boardDiscoverySources).set(sourceValues(next.source)).where(eq(boardDiscoverySources.source, next.source.source));
    await tx.update(boardDiscoveryMonths).set({ requestsUsed: next.budget.requestsUsed })
      .where(and(eq(boardDiscoveryMonths.source, next.budget.source), eq(boardDiscoveryMonths.month, next.budget.month)));
    await tx.update(boardDiscoveryCursors).set(cursorValues(next.cursor)).where(and(
      eq(boardDiscoveryCursors.source, next.cursor.source), eq(boardDiscoveryCursors.month, next.cursor.month),
      eq(boardDiscoveryCursors.scope, boardDiscoveryScopeKey(next.cursor.scope)),
    ));
  }

  /**
   * Enqueue one validated batch inside the caller's transaction. Replays preserve firstSeen, outcome,
   * lease, fence, lastTriedMonth and cooldown; only lastSeen and same-entity public metadata refresh.
   * A different canonical root/entity for the same key durably marks identity_conflict (sticky).
   */
  async function enqueueCandidates(tx: Tx, source: "common_crawl" | "wikidata", candidates: readonly BoardDiscoveryCandidate[], now: string): Promise<BoardDiscoveryEnqueueCounts> {
    let inserted = 0, refreshed = 0, conflicted = 0;
    const nowDate = new Date(now);
    for (const candidate of candidates) {
      const existingRow = candidate.source === "common_crawl"
        ? (await tx.select().from(boardDiscoveryCandidates).where(and(
          eq(boardDiscoveryCandidates.provider, candidate.provider), eq(boardDiscoveryCandidates.token, candidate.token),
        )).limit(1).for("update"))[0]
        : (await tx.select().from(boardDiscoveryCandidates).where(eq(boardDiscoveryCandidates.domain, candidate.domain)).limit(1).for("update"))[0];
      if (!existingRow) {
        await tx.insert(boardDiscoveryCandidates).values({
          source: candidate.source, provider: candidate.source === "common_crawl" ? candidate.provider : null,
          token: candidate.source === "common_crawl" ? candidate.token : null,
          boardUrl: candidate.source === "common_crawl" ? candidate.boardUrl : null,
          domain: candidate.source === "wikidata" ? candidate.domain : null,
          name: candidate.source === "wikidata" ? candidate.name : null,
          entityId: candidate.source === "wikidata" ? candidate.entityId : null,
          employeeCount: candidate.source === "wikidata" && candidate.employeeCount !== null ? BigInt(candidate.employeeCount) : null,
          conflictBoardUrl: null, conflictEntityId: null,
          firstSeen: nowDate, lastSeen: nowDate, lastTriedMonth: null, nextEligibleAt: nowDate, outcome: "pending",
          liveJobCount: null, liveJobObservedAt: null, resolvedDomain: null, resolvedName: null,
          proofProvider: null, proofToken: null, proofBoardUrl: null,
          leaseOwner: null, leaseUntil: null, fence: BigInt(0), lastError: null,
        });
        inserted += 1;
        continue;
      }
      if (existingRow.source !== candidate.source || !sameCandidateIdentity(candidate, decodeBoardDiscoveryCandidate(binaryOwner(existingRow), nowDate))) {
        // Same unique key but a different regional root or entity: sticky conflict, never rewrite the first identity.
        const state = decodeBoardDiscoveryCandidate(binaryOwner(existingRow), nowDate);
        const conflictBoardUrl = candidate.source === "common_crawl" ? candidate.boardUrl : null;
        const conflictEntityId = candidate.source === "wikidata" ? candidate.entityId : null;
        const already = state.outcome === "identity_conflict"
          && (candidate.source === "common_crawl" ? state.conflictBoardUrl === conflictBoardUrl : state.conflictEntityId === conflictEntityId);
        if (!already) {
          const updated: BoardDiscoveryCandidateState = {
            ...state, lastSeen: maxAt(state.lastSeen, now), outcome: "identity_conflict",
            conflictBoardUrl, conflictEntityId,
            leaseOwner: null, leaseUntil: null,
            resolvedDomain: null, resolvedName: null, proofProvider: null, proofToken: null, proofBoardUrl: null,
            lastError: "identity_conflict",
          };
          boardDiscoveryCandidateStateSchema.parse(updated);
          await tx.update(boardDiscoveryCandidates).set(candidateValues(updated)).where(eq(boardDiscoveryCandidates.id, BigInt(state.id)));
        }
        conflicted += 1;
        continue;
      }
      const state = decodeBoardDiscoveryCandidate(binaryOwner(existingRow), nowDate);
      if (state.outcome === "identity_conflict") { conflicted += 1; continue; }
      const refreshedState: BoardDiscoveryCandidateState = {
        ...state, lastSeen: maxAt(state.lastSeen, now),
        ...(candidate.source === "wikidata" ? { name: candidate.name, employeeCount: candidate.employeeCount } : {}),
      };
      boardDiscoveryCandidateStateSchema.parse(refreshedState);
      await tx.update(boardDiscoveryCandidates).set(candidateValues(refreshedState)).where(eq(boardDiscoveryCandidates.id, BigInt(state.id)));
      refreshed += 1;
    }
    return { inserted, refreshed, conflicted };
  }

  async function completeInTransaction(tx: Tx, input: NonNullable<ReturnType<typeof boardDiscoveryCompleteCandidateInputSchema["safeParse"]>["data"]>) {
    const { claim, result } = input;
    const [row] = await tx.select().from(boardDiscoveryCandidates).where(eq(boardDiscoveryCandidates.id, BigInt(claim.candidateId))).limit(1).for("update");
    if (!row) return boardDiscoveryStoreResultSchemas.completeCandidate.parse({ status: "stale" });
    const nowDate = freshClock();
    const at = iso(nowDate);
    const candidate = decodeBoardDiscoveryCandidate(binaryOwner(row), nowDate);
    // A persisted proof intent (resolved identity present) may only be replayed by the matching intent,
    // never overwritten by a failed completion or re-prepared: admission owns finalization.
    if (candidate.outcome === "proving" && candidate.resolvedDomain !== null) {
      const replayIntent = result.kind === "proof_intent" && candidate.resolvedName === result.proof.name
        && candidate.proofProvider === result.proof.provider && candidate.proofToken === result.proof.token
        && candidate.proofBoardUrl === result.proof.boardUrl && candidate.id === claim.candidateId
        && candidate.fence === claim.candidateFence && candidate.lastTriedMonth === claim.month
        && sameCandidateIdentity(claim.candidate, candidate);
      return boardDiscoveryStoreResultSchemas.completeCandidate.parse(
        replayIntent && at >= claim.claimedAt && at < claim.expiresAt ? { status: "replay", candidate } : { status: "stale" },
      );
    }
    const authority = boardDiscoveryCandidateAuthoritySchema.safeParse({ claim, candidate, now: at });
    if (!authority.success) {
      const matchesRecord = candidate.id === claim.candidateId && sameCandidateIdentity(claim.candidate, candidate)
        && candidate.lastTriedMonth === claim.month;
      const replay = matchesRecord && (
        (result.kind === "proof_intent" && candidate.outcome === "proving" && candidate.resolvedDomain !== null
          && candidate.resolvedName === result.proof.name && candidate.proofProvider === result.proof.provider
          && candidate.proofToken === result.proof.token && candidate.proofBoardUrl === result.proof.boardUrl)
        || (result.kind === "no_proof" && candidate.outcome === "no_proof")
        || (result.kind === "source_unavailable" && candidate.outcome === "source_unavailable" && candidate.lastError === result.code));
      return boardDiscoveryStoreResultSchemas.completeCandidate.parse(
        replay ? { status: "replay", candidate } : { status: "stale" },
      );
    }
    let status: "proof_intent_recorded" | "completed";
    let updated: BoardDiscoveryCandidateState;
    if (result.kind === "proof_intent") {
      // Persist validated proof intent only; proven/admission belongs to the existing admission transaction.
      updated = {
        ...candidate, lastSeen: maxAt(candidate.lastSeen, at),
        resolvedDomain: result.proof.domain, resolvedName: result.proof.name,
        proofProvider: result.proof.provider, proofToken: result.proof.token, proofBoardUrl: result.proof.boardUrl,
        liveJobCount: result.liveJobs?.count ?? candidate.liveJobCount,
        liveJobObservedAt: result.liveJobs?.observedAt ?? candidate.liveJobObservedAt,
      };
      status = "proof_intent_recorded";
    } else {
      updated = {
        ...candidate, lastSeen: maxAt(candidate.lastSeen, at), outcome: result.kind, lastError: result.code,
        nextEligibleAt: nextUtcMonth(claim.month),
        leaseOwner: null, leaseUntil: null,
        resolvedDomain: null, resolvedName: null, proofProvider: null, proofToken: null, proofBoardUrl: null,
        conflictBoardUrl: null, conflictEntityId: null,
      };
      status = "completed";
    }
    boardDiscoveryCandidateStateSchema.parse(updated);
    await tx.update(boardDiscoveryCandidates).set(candidateValues(updated)).where(eq(boardDiscoveryCandidates.id, BigInt(candidate.id)));
    // Crossing lease expiry before commit rolls the whole mutation back.
    if (iso(freshClock()) >= claim.expiresAt) throw new Rollback();
    return boardDiscoveryStoreResultSchemas.completeCandidate.parse({ status, candidate: updated });
  }

  return {
    async readProgress(raw) {
      const parsed = boardDiscoveryReadProgressInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.source !== "common_crawl") return { status: "policy_disallowed", source: input.source };
      try {
        const db = await database();
        if (!db) return storage;
        const nowDate = freshClock();
        const [row] = await db.select().from(boardDiscoveryCursors).where(and(
          eq(boardDiscoveryCursors.source, input.source), eq(boardDiscoveryCursors.month, input.month),
          eq(boardDiscoveryCursors.scope, boardDiscoveryScopeKey(input.scope)),
        )).limit(1);
        if (!row) return boardDiscoveryStoreResultSchemas.readProgress.parse({ status: "progress", cursor: null });
        return boardDiscoveryStoreResultSchemas.readProgress.parse({ status: "progress", cursor: decodeBoardDiscoveryCursor(row, nowDate) });
      } catch (error) {
        return error instanceof BoardDiscoveryStorageError || isLockConflict(error) || isDuplicateKeyError(error) ? storage : storage;
      }
    },

    async enqueueBatch(raw) {
      const parsed = boardDiscoveryEnqueueBatchInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      // D-465/D-504: Wikidata enumeration is policy-disallowed until authoritative permission.
      if (input.source !== "common_crawl") return { status: "policy_disallowed", source: input.source };
      try {
        const counts = await transact(tx => enqueueCandidates(tx, input.source, input.candidates, iso(new Date(input.now))));
        return boardDiscoveryStoreResultSchemas.enqueueBatch.parse({ status: "enqueued", counts });
      } catch {
        return storage;
      }
    },

    async reserveRequest(raw) {
      const parsed = boardDiscoveryReserveRequestInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.source !== "common_crawl") return { status: "policy_disallowed", source: input.source };
      const source = input.source;
      try {
        const result = await transact(async tx => {
          await lockSourceRow(tx, source);
          await lockMonthRow(tx, source, input.month);
          await lockCursorRow(tx, { source, month: input.month, scope: input.scope });
          const nowDate = freshClock();
          const at = iso(nowDate);
          const sourceRow = await findSourceRow(tx, source);
          const monthRow = await findMonthRow(tx, source, input.month);
          const cursorRow = await findCursorRow(tx, source, input.month, input.scope);
          if (!sourceRow || !monthRow || !cursorRow) throw new BoardDiscoveryStorageError();
          const sourceState = decodeBoardDiscoverySource(binaryOwner(sourceRow), nowDate);
          const budget = decodeBoardDiscoveryMonth(monthRow, nowDate);
          const cursor = decodeBoardDiscoveryCursor(cursorRow, nowDate);
          const outcome = reserveBoardDiscoveryRequest(input, sourceState, budget, cursor, at);
          const answer = boardDiscoveryStoreResultSchemas.reserveRequest.parse(outcome.result);
          if (outcome.next) await writeStates(tx, outcome.next);
          if (answer.status === "reserved" && iso(freshClock()) >= answer.request.expiresAt) throw new Rollback();
          return answer;
        });
        return result;
      } catch (error) {
        return error instanceof Rollback ? { status: "stale" } : storage;
      }
    },

    async commitPage(raw) {
      const parsed = boardDiscoveryCommitPageInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.request.source !== "common_crawl") return { status: "policy_disallowed", source: input.request.source };
      try {
        const result = await transact(async tx => {
          const sourceRow = await findSourceRow(tx, input.request.source);
          const monthRow = await findMonthRow(tx, input.request.source, input.request.month);
          const cursorRow = await findCursorRow(tx, input.request.source, input.request.month, input.request.scope);
          if (!sourceRow || !monthRow || !cursorRow) return boardDiscoveryStoreResultSchemas.commitPage.parse({ status: "stale" });
          const nowDate = freshClock();
          const at = iso(nowDate);
          const source = decodeBoardDiscoverySource(binaryOwner(sourceRow), nowDate);
          const budget = decodeBoardDiscoveryMonth(monthRow, nowDate);
          const cursor = decodeBoardDiscoveryCursor(cursorRow, nowDate);
          const live = boardDiscoveryRequestAuthoritySchema.safeParse({ request: input.request, source, budget, cursor, now: at }).success;
          // Compute the policy outcome first with zero counts: only a live committed page then enqueues.
          const tentative = completeBoardDiscoveryRequest(input, source, budget, cursor, at, ZERO);
          if (tentative.result.status !== "committed") return boardDiscoveryStoreResultSchemas.commitPage.parse(tentative.result);
          let counts: BoardDiscoveryEnqueueCounts = ZERO;
          if (live && input.result.kind === "page") {
            counts = await enqueueCandidates(tx, input.request.source, input.result.candidates, at);
          }
          const outcome = completeBoardDiscoveryRequest(input, source, budget, cursor, at, counts);
          const answer = boardDiscoveryStoreResultSchemas.commitPage.parse(outcome.result);
          if (answer.status === "committed") {
            if (!outcome.next) throw new BoardDiscoveryStorageError();
            await writeStates(tx, outcome.next);
            if (iso(freshClock()) >= input.request.expiresAt) throw new Rollback();
          }
          return answer;
        });
        return result;
      } catch (error) {
        return error instanceof Rollback ? { status: "stale" } : storage;
      }
    },

    async recordSourceFailure(raw) {
      const parsed = boardDiscoveryRecordSourceFailureInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.request.source !== "common_crawl") return { status: "policy_disallowed", source: input.request.source };
      try {
        const result = await transact(async tx => {
          const sourceRow = await findSourceRow(tx, input.request.source);
          const monthRow = await findMonthRow(tx, input.request.source, input.request.month);
          const cursorRow = await findCursorRow(tx, input.request.source, input.request.month, input.request.scope);
          if (!sourceRow || !monthRow || !cursorRow) return boardDiscoveryStoreResultSchemas.recordSourceFailure.parse({ status: "stale" });
          const nowDate = freshClock();
          const at = iso(nowDate);
          const outcome = failBoardDiscoveryRequest(
            input, decodeBoardDiscoverySource(binaryOwner(sourceRow), nowDate), decodeBoardDiscoveryMonth(monthRow, nowDate),
            decodeBoardDiscoveryCursor(cursorRow, nowDate), at,
          );
          const answer = boardDiscoveryStoreResultSchemas.recordSourceFailure.parse(outcome.result);
          if (outcome.next) await writeStates(tx, outcome.next);
          return answer;
        });
        return result;
      } catch {
        return storage;
      }
    },

    async claimDueCandidates(raw) {
      const parsed = boardDiscoveryClaimDueCandidatesInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.source !== "common_crawl") return { status: "policy_disallowed", source: input.source };
      try {
        const result = await transact(async tx => {
          const seed = freshClock();
          const rows = await tx.select().from(boardDiscoveryCandidates).where(and(
            eq(boardDiscoveryCandidates.source, "common_crawl"),
            inArray(boardDiscoveryCandidates.outcome, ["pending", "proving", "no_proof", "source_unavailable"]),
            lte(boardDiscoveryCandidates.nextEligibleAt, seed),
            or(isNull(boardDiscoveryCandidates.lastTriedMonth), lt(boardDiscoveryCandidates.lastTriedMonth, input.month)),
          )).orderBy(asc(boardDiscoveryCandidates.nextEligibleAt), asc(boardDiscoveryCandidates.id)).limit(input.limit).for("update");
          const nowDate = freshClock();
          const at = iso(nowDate);
          const expiresAt = addMs(at, 60_000);
          const claims = [];
          for (const row of rows) {
            const state = decodeBoardDiscoveryCandidate(binaryOwner(row), nowDate);
            const candidateFence = state.fence + 1;
            const claimed: BoardDiscoveryCandidateState = boardDiscoveryCandidateStateSchema.parse({
              ...state, outcome: "proving", leaseOwner: input.owner, leaseUntil: expiresAt,
              fence: candidateFence, lastTriedMonth: input.month, lastSeen: maxAt(state.lastSeen, at),
            });
            await tx.update(boardDiscoveryCandidates).set(candidateValues(claimed)).where(and(
              eq(boardDiscoveryCandidates.id, BigInt(state.id)), eq(boardDiscoveryCandidates.fence, BigInt(state.fence)),
            ));
            claims.push(boardDiscoveryCandidateClaimSchema.parse({
              candidateId: state.id, candidate: candidateIdentity(claimed), month: input.month, owner: input.owner,
              candidateFence, claimedAt: at, expiresAt,
            }));
          }
          return boardDiscoveryStoreResultSchemas.claimDueCandidates.parse({ status: "claimed", claims });
        });
        return result;
      } catch {
        return storage;
      }
    },

    async completeCandidate(raw) {
      const parsed = boardDiscoveryCompleteCandidateInputSchema.safeParse(raw);
      if (!parsed.success) return { status: "invalid_input" };
      if (!enabled()) return { status: "off" };
      const input = parsed.data;
      if (input.claim.candidate.source !== "common_crawl") return { status: "policy_disallowed", source: input.claim.candidate.source };
      try {
        return await transact(tx => completeInTransaction(tx, input));
      } catch (error) {
        return error instanceof Rollback ? { status: "stale" } : storage;
      }
    },
  };
}

/** Store-backed readiness helper: the SELECT-only schema validator lives in schemaReconcile.ts. */
export const boardDiscoveryStoreStorageError = storage;
export type { CandidateRow };
