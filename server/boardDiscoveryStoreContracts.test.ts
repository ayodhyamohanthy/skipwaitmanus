import { describe, expect, expectTypeOf, it } from "vitest";
import {
  boardDiscoveryAdvanceWalkInputSchema, boardDiscoveryAdvanceWalkResultSchema, boardDiscoveryWalkCollectionSchema,
  boardDiscoveryWalkStateSchema,
  boardDiscoveryCandidateAuthoritySchema, boardDiscoveryCandidateClaimSchema,
  boardDiscoveryCandidateProofAuthoritySchema, boardDiscoveryCandidateProofResultSchema,
  boardDiscoveryClaimDueCandidatesInputSchema, boardDiscoveryCommitPageInputSchema,
  boardDiscoveryCompleteCandidateInputSchema, boardDiscoveryEnqueueBatchInputSchema,
  boardDiscoveryRecordSourceFailureInputSchema, boardDiscoveryRequestAuthoritySchema,
  boardDiscoveryRequestSchema, boardDiscoveryReserveRequestInputSchema,
  boardDiscoveryReserveRequestResultSchema, boardDiscoveryStoreResultSchemas, boardDiscoveryCompleteCandidateResultSchema,
  BoardDiscoveryReadProgressInputSchema, BoardDiscoveryReadProgressResultSchema,
  boardDiscoveryReadProgressInputSchema, boardDiscoveryReadProgressResultSchema,
  type BoardDiscoveryReadProgressInput, type BoardDiscoveryReadProgressResult,
  type BoardDiscoveryStore, type BoardDiscoveryReserveRequestInput, type BoardDiscoveryReserveRequestResult,
} from "./boardDiscoveryStoreContracts";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import { boardDiscoveryFailureCodeSchema } from "./boardDiscoveryRows";

const now = "2026-12-07T12:00:00.000Z";
const emptyWalk = { collections: [], finished: false } as const;
const expiresAt = "2026-12-07T12:01:00.000Z";
const owner = "0123456789abcdef0123456789abcdef";
const scope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collection = { id: "CC-MAIN-2026-47", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" };
const board = { source: "common_crawl", provider: "personio", token: "acme", boardUrl: "https://acme.jobs.personio.de" } as const;
const proof = { domain: "acme.com", name: "Acme", provider: "personio", token: "acme", boardUrl: board.boardUrl } as const;
const request = {
  source: "common_crawl", month: "2026-12", scope, kind: "page", page: 3,
  collection, totalPages: 4, owner, sourceFence: 2, sequence: 104, cursorVersion: 3,
  reservedAt: now, expiresAt, requestsUsed: 100, dataDispatches: 10, attempt: 3,
} as const;
const claim = {
  candidateId: 1, candidate: board, month: "2026-12", owner, candidateFence: 2,
  claimedAt: now, expiresAt,
};

function candidateState() {
  return {
    id: 1, ...board, domain: null, name: null, entityId: null, employeeCount: null,
    conflictBoardUrl: null, conflictEntityId: null, firstSeen: now, lastSeen: now,
    lastTriedMonth: "2026-12", nextEligibleAt: now, outcome: "proving", liveJobCount: null,
    liveJobObservedAt: null, resolvedDomain: null, resolvedName: null, proofProvider: null,
    proofToken: null, proofBoardUrl: null, leaseOwner: owner, leaseUntil: expiresAt,
    fence: 2, lastError: null,
  } as const;
}
function requestAuthority() {
  return {
    request, now, budget: { source: "common_crawl", month: "2026-12", requestsUsed: 100 },
    source: {
      source: "common_crawl", leaseOwner: owner, leaseUntil: expiresAt, fence: 2,
      nextDispatchAt: "2026-12-07T12:00:05.000Z", backoffUntil: null, requestSequence: 104,
      inflightMonth: "2026-12", inflightScope: scope, inflightPage: 3, inflightKind: "page", lastError: null,
    },
    cursor: {
      source: "common_crawl", month: "2026-12", scope, collectionId: collection.id,
      collectionEndpoint: collection.endpoint, totalPages: 4, nextPage: 3,
      dataDispatches: 10, retryCount: 3, version: 3, state: "reading",
    },
  } as const;
}

describe("board discovery durable operation contracts", () => {
  it("reads one explicit canonical progress key and rejects future months, widening fields and malformed scopes", () => {
    const input = { source: "common_crawl", month: "2026-12", scope, now } as const;
    expect(boardDiscoveryReadProgressInputSchema.parse(input)).toEqual(input);
    expect(BoardDiscoveryReadProgressInputSchema.parse({ ...input, month: "2026-11" }).month).toBe("2026-11");
    for (const patch of [
      { month: "2027-01" }, { month: "2026-13" }, { source: "other" }, { now: "invalid" },
      { scope: { host: "jobs.personio.de", matchType: "host" } },
      { scope: { host: "attacker.com", matchType: "host" } },
      { scope: "domain:jobs.personio.de" }, { limit: 100 }, { owner },
    ]) expect(boardDiscoveryReadProgressInputSchema.safeParse({ ...input, ...patch }).success).toBe(false);
    expectTypeOf<Parameters<BoardDiscoveryStore["readProgress"]>[0]>().toEqualTypeOf<BoardDiscoveryReadProgressInput>();
    expectTypeOf<ReturnType<BoardDiscoveryStore["readProgress"]>>().toEqualTypeOf<Promise<BoardDiscoveryReadProgressResult>>();
  });

  it("distinguishes missing progress from a validated stored cursor and admits only closed read outcomes", () => {
    const cursor = requestAuthority().cursor;
    expect(boardDiscoveryReadProgressResultSchema.parse({ status: "progress", cursor: null, walk: emptyWalk }))
      .toEqual({ status: "progress", cursor: null, walk: emptyWalk });
    expect(BoardDiscoveryReadProgressResultSchema.parse({ status: "progress", cursor, walk: emptyWalk }))
      .toEqual({ status: "progress", cursor, walk: emptyWalk });
    for (const outcome of [
      { status: "off" }, { status: "policy_disallowed", source: "wikidata" },
      { status: "invalid_input" }, { status: "storage_error", code: "board_discovery_storage_invalid" },
    ]) expect(boardDiscoveryReadProgressResultSchema.safeParse(outcome).success).toBe(true);
    for (const outcome of [
      { status: "progress", walk: emptyWalk }, { status: "progress", cursor: { ...cursor, source: "wikidata" }, walk: emptyWalk },
      { status: "progress", cursor: { ...cursor, collectionEndpoint: "https://attacker.com/index" }, walk: emptyWalk },
      { status: "progress", cursor, walk: emptyWalk, request }, { status: "off", cursor: null },
    ]) expect(boardDiscoveryReadProgressResultSchema.safeParse(outcome).success).toBe(false);
  });

  it("uses read progress only to choose a reservation expectation and never as dispatch authority", () => {
    const progress = BoardDiscoveryReadProgressResultSchema.parse({ status: "progress", cursor: requestAuthority().cursor, walk: emptyWalk });
    if (progress.status !== "progress" || progress.cursor === null) throw new Error("Expected existing progress");
    const { cursor } = progress;
    expect(boardDiscoveryReserveRequestInputSchema.safeParse({
      source: cursor.source, month: cursor.month, scope: cursor.scope, now,
      kind: "page", page: cursor.nextPage, collection, totalPages: cursor.totalPages,
    }).success).toBe(false);
    expect(boardDiscoveryRequestAuthoritySchema.safeParse({ cursor, now }).success).toBe(false);
    expect(boardDiscoveryRequestAuthoritySchema.safeParse({
      ...requestAuthority(), cursor: { ...cursor, version: cursor.version + 1 },
    }).success).toBe(false);
  });

  it("is released and gives every operation an explicit off and storage outcome", () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
    for (const schema of Object.values(boardDiscoveryStoreResultSchemas)) {
      expect(schema.safeParse({ status: "off" }).success).toBe(true);
      expect(schema.safeParse({ status: "storage_error", code: "board_discovery_storage_invalid" }).success).toBe(true);
      expect(schema.safeParse({ status: "off", providerBody: "secret" }).success).toBe(false);
    }
    expectTypeOf<Parameters<BoardDiscoveryStore["reserveRequest"]>[0]>().toEqualTypeOf<BoardDiscoveryReserveRequestInput>();
    expectTypeOf<ReturnType<BoardDiscoveryStore["reserveRequest"]>>().toEqualTypeOf<Promise<BoardDiscoveryReserveRequestResult>>();
  });

  it("binds enqueue source and requires bounded canonical candidates without granting proof fields", () => {
    expect(boardDiscoveryEnqueueBatchInputSchema.parse({ source: "common_crawl", candidates: [board], now }).candidates).toEqual([board]);
    const company = { source: "wikidata", domain: "acme.com", name: "Acme", entityId: "Q123", employeeCount: null };
    for (const candidates of [[company], [{ ...board, resolvedDomain: "acme.com" }], [{ ...board, boardUrl: `${board.boardUrl}/job/1` }]]) {
      expect(boardDiscoveryEnqueueBatchInputSchema.safeParse({ source: "common_crawl", candidates, now }).success).toBe(false);
    }
    expect(boardDiscoveryEnqueueBatchInputSchema.safeParse({ source: "common_crawl", candidates: Array.from({ length: 3001 }, () => board), now }).success).toBe(false);
  });

  it("requires typed pinned metadata/count/page steps and admits no unbudgeted reserved request", () => {
    const input = { source: "common_crawl", month: "2026-12", scope, owner, now, cursorVersion: 0 } as const;
    expect(boardDiscoveryReserveRequestInputSchema.safeParse({ ...input, kind: "metadata", page: null, collection: null, totalPages: null }).success).toBe(true);
    expect(boardDiscoveryReserveRequestInputSchema.safeParse({ ...input, kind: "count", page: null, collection, totalPages: null }).success).toBe(true);
    expect(boardDiscoveryReserveRequestInputSchema.safeParse({ ...input, kind: "page", page: 1, collection, totalPages: 4 }).success).toBe(true);
    expect(boardDiscoveryRequestSchema.parse(request)).toEqual(request);
    for (const patch of [
      { requestsUsed: 0 }, { requestsUsed: 101 }, { dataDispatches: 0 }, { dataDispatches: 11 },
      { attempt: 0 }, { attempt: 4 }, { source: "wikidata" }, { owner: "abc" }, { owner: owner.toUpperCase() },
      { sourceFence: 0 }, { sequence: 0 }, { cursorVersion: 0 }, { expiresAt: "2026-12-07T12:00:59.999Z" },
      { collection: null }, { totalPages: null }, { page: 4 }, { month: "2026-11" },
      { scope: { host: "jobs.personio.de", matchType: "host" } }, { debug: "secret" },
    ]) expect(boardDiscoveryRequestSchema.safeParse({ ...request, ...patch }).success, JSON.stringify(patch)).toBe(false);
    expect(boardDiscoveryReserveRequestResultSchema.parse({ status: "policy_disallowed", source: "wikidata" }))
      .toEqual({ status: "policy_disallowed", source: "wikidata" });
    expect(boardDiscoveryReserveRequestResultSchema.safeParse({ status: "reserved", request: { ...request, source: "wikidata" } }).success).toBe(false);
  });

  it("commits metadata and counts through the same fenced success boundary and never treats an empty page as end", () => {
    const metadata = { ...request, kind: "metadata", page: null, collection: null, totalPages: null, dataDispatches: 0 };
    const count = { ...request, kind: "count", page: null, totalPages: null, dataDispatches: 0 };
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request: metadata, now, result: { kind: "metadata", collection } }).success).toBe(true);
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request: count, now, result: { kind: "count", count: { pages: 4, blocks: 4, pageSize: 1 } } }).success).toBe(true);
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request, now, result: { kind: "page", candidates: [] } }).success).toBe(true);
    for (const result of [
      { kind: "count", count: { pages: 0, blocks: 0, pageSize: 1 } },
      { kind: "page", candidates: [board], complete: true },
      { kind: "page", candidates: [{ ...board, boardUrl: "https://acme.jobs.personio.com" }] },
      { kind: "page", candidates: [{ source: "wikidata", domain: "acme.com", name: "Acme", entityId: "Q1", employeeCount: null }] },
    ]) expect(boardDiscoveryCommitPageInputSchema.safeParse({ request, now, result }).success).toBe(false);
    expect(boardDiscoveryCommitPageInputSchema.safeParse({
      request: count, now, result: { kind: "count", count: { pages: 0, blocks: 1, pageSize: 1 } },
    }).success).toBe(false);
  });

  it("refuses expired or superseded authority before a new commit, including source/cursor/collection drift", () => {
    expect(boardDiscoveryRequestAuthoritySchema.safeParse(requestAuthority()).success).toBe(true);
    for (const patch of [
      { now: expiresAt }, { source: { ...requestAuthority().source, fence: 3 } },
      { source: { ...requestAuthority().source, requestSequence: 5 } },
      { source: { ...requestAuthority().source, leaseOwner: "f".repeat(32) } },
      { source: { ...requestAuthority().source, inflightPage: 2 } },
      { budget: { ...requestAuthority().budget, requestsUsed: 99 } },
      { budget: { ...requestAuthority().budget, month: "2026-11" } },
      { cursor: { ...requestAuthority().cursor, version: 4 } },
      { cursor: { ...requestAuthority().cursor, nextPage: 2 } },
      { cursor: { ...requestAuthority().cursor, collectionId: "CC-MAIN-2026-43", collectionEndpoint: "https://index.commoncrawl.org/CC-MAIN-2026-43-index" } },
    ]) expect(boardDiscoveryRequestAuthoritySchema.safeParse({ ...requestAuthority(), ...patch }).success).toBe(false);
  });

  it("accepts only immutable closed failure codes and separates replay lookup from fresh write authority", () => {
    for (const code of ["policy_disallowed", "http_403", "http_429", "http_503", "network", "invalid_schema", "over_cap", "storage", "identity_conflict", "no_proof"]) {
      expect(boardDiscoveryFailureCodeSchema.parse(code)).toBe(code);
      expect(boardDiscoveryRecordSourceFailureInputSchema.safeParse({ request, now, code, retryAfter: null }).success).toBe(true);
    }
    for (const patch of [{ code: "provider_body" }, { body: "secret" }, { retryAfter: "2026-12-07T11:00:00.000Z" }]) {
      expect(boardDiscoveryRecordSourceFailureInputSchema.safeParse({ request, now, code: "network", retryAfter: null, ...patch }).success).toBe(false);
    }
    // Expired receipts remain usable only for a matching durable replay lookup. The
    // locked-row authority schema above refuses any new write under that receipt.
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request, now: expiresAt, result: { kind: "page", candidates: [] } }).success).toBe(true);
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request, now: "2026-12-07T11:59:59.999Z", result: { kind: "page", candidates: [] } }).success).toBe(false);
  });

  it("binds candidate proof intent to the claimed identity and retains monthly failure eligibility", () => {
    expect(boardDiscoveryCandidateClaimSchema.parse(claim)).toEqual(claim);
    expect(boardDiscoveryClaimDueCandidatesInputSchema.safeParse({ source: "common_crawl", now, month: "2026-12", owner, limit: 100 }).success).toBe(true);
    expect(boardDiscoveryClaimDueCandidatesInputSchema.safeParse({ source: "common_crawl", now, month: "2026-11", owner, limit: 101 }).success).toBe(false);
    const completion = { claim, now, result: { kind: "proof_intent", proof, liveJobs: { count: 0, observedAt: now } } };
    expect(boardDiscoveryCompleteCandidateInputSchema.safeParse(completion).success).toBe(true);
    for (const changedProof of [
      { ...proof, boardUrl: "https://acme.jobs.personio.com" }, { ...proof, domain: "ACME.COM" },
      { ...proof, boardUrl: `${board.boardUrl}/job/1` }, { ...proof, granted: true },
    ]) expect(boardDiscoveryCompleteCandidateInputSchema.safeParse({ ...completion, result: { ...completion.result, proof: changedProof } }).success).toBe(false);
    expect(boardDiscoveryCompleteCandidateInputSchema.safeParse({ claim, now, result: { kind: "no_proof", code: "no_proof" } }).success).toBe(true);
    expect(boardDiscoveryCompleteCandidateInputSchema.safeParse({ claim, now, result: { kind: "source_unavailable", code: "network" } }).success).toBe(true);
    expect(boardDiscoveryCompleteCandidateInputSchema.safeParse({ ...completion, result: { ...completion.result, liveJobs: { count: 1, observedAt: expiresAt } } }).success).toBe(false);
  });

  it("requires the same live candidate fence, owner, month and canonical identity for proof writes", () => {
    const authority = { claim, candidate: candidateState(), now };
    expect(boardDiscoveryCandidateAuthoritySchema.safeParse(authority).success).toBe(true);
    for (const patch of [
      { now: expiresAt }, { candidate: { ...candidateState(), fence: 3 } },
      { candidate: { ...candidateState(), lastTriedMonth: "2026-11" } },
      { candidate: { ...candidateState(), boardUrl: "https://acme.jobs.personio.com" } },
      { candidate: { ...candidateState(), outcome: "identity_conflict", conflictBoardUrl: "https://acme.jobs.personio.com", leaseOwner: null, leaseUntil: null } },
    ]) expect(boardDiscoveryCandidateAuthoritySchema.safeParse({ ...authority, ...patch }).success).toBe(false);
  });

  it("records each walked collection's candidates, proven boards and admissions, newest first, and only a finished walk says so (D-616)", () => {
    const walkCollection = (id: string, over: Record<string, unknown> = {}) => ({
      collection: { id, endpoint: `https://index.commoncrawl.org/${id}-index` },
      ordinal: Number(id.slice(8, 12)) * 100 + Number(id.slice(13)),
      candidates: 5, provenBoards: 2, admissions: 1, state: "complete", ...over,
    });
    const first = walkCollection("CC-MAIN-2026-47");
    expect(boardDiscoveryWalkCollectionSchema.parse(first)).toEqual(first);
    for (const patch of [
      { ordinal: 202646 }, { provenBoards: 6 }, { admissions: 3 }, { candidates: 1 }, { state: "pending" }, { extra: true },
    ]) expect(boardDiscoveryWalkCollectionSchema.safeParse({ ...first, ...patch }).success, JSON.stringify(patch)).toBe(false);
    const reading = walkCollection("CC-MAIN-2026-46", { state: "reading", candidates: 0, provenBoards: 0, admissions: 0 });
    const empty = { collections: [], finished: false };
    expect(boardDiscoveryWalkStateSchema.parse({ collections: [first, reading], finished: false })).toEqual({ collections: [first, reading], finished: false });
    for (const walk of [
      { collections: [reading, first], finished: false }, { collections: [{ ...first, state: "reading" }, reading], finished: false },
      { ...empty, finished: true }, { collections: [first, first], finished: false }, { collections: [first], finished: false, extra: true },
    ]) expect(boardDiscoveryWalkStateSchema.safeParse(walk).success, JSON.stringify(walk)).toBe(false);

    const input = { source: "common_crawl", month: "2026-12", scope, owner, now, cursorVersion: 3 } as const;
    expect(boardDiscoveryAdvanceWalkInputSchema.parse(input)).toEqual(input);
    expect(boardDiscoveryAdvanceWalkInputSchema.safeParse({ ...input, month: "2026-11" }).success).toBe(false);
    const cursor = requestAuthority().cursor;
    const unpinned = { ...cursor, state: "pending", collectionId: null, collectionEndpoint: null, totalPages: null,
      nextPage: 0, dataDispatches: 0, retryCount: 0 } as const;
    expect(boardDiscoveryAdvanceWalkResultSchema.parse({ status: "waiting" })).toEqual({ status: "waiting" });
    const ready = { status: "ready", join: null, cursor: unpinned, walk: { collections: [first], finished: false } };
    expect(boardDiscoveryAdvanceWalkResultSchema.parse(ready)).toEqual(ready);
    const joined = { status: "ready", join: reading.collection,
      cursor: { ...cursor, state: "pending", collectionId: reading.collection.id, collectionEndpoint: reading.collection.endpoint,
        totalPages: null, nextPage: 0, dataDispatches: 0, retryCount: 0 },
      walk: { collections: [first, reading], finished: false } };
    expect(boardDiscoveryAdvanceWalkResultSchema.parse(joined)).toEqual(joined);
    for (const bad of [
      { ...joined, walk: { collections: [first], finished: false } }, { ...joined, join: null },
      { ...joined, cursor: unpinned }, { ...ready, cursor: { ...unpinned, collectionId: collection.id, collectionEndpoint: collection.endpoint } },
    ]) expect(boardDiscoveryAdvanceWalkResultSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);

    const metadata = { ...request, kind: "metadata", page: null, collection: null, totalPages: null, dataDispatches: 0 };
    expect(boardDiscoveryCommitPageInputSchema.safeParse({ request: metadata, now, result: { kind: "metadata", collection }, walk: { finished: true } }).success).toBe(true);
    for (const walk of [{ finished: false }, { finished: true, extra: true }, true]) {
      expect(boardDiscoveryCommitPageInputSchema.safeParse({ request: metadata, now, result: { kind: "metadata", collection }, walk }).success).toBe(false);
    }
  });

  it("keeps proof preparation distinct from admission and guards the exact persisted proof in the existing transaction", () => {
    const prepared = {
      ...candidateState(), resolvedDomain: proof.domain, resolvedName: proof.name,
      proofProvider: proof.provider, proofToken: proof.token, proofBoardUrl: proof.boardUrl,
    };
    const authority = { claim, candidate: prepared, proof, now };
    expect(boardDiscoveryCandidateProofAuthoritySchema.safeParse(authority).success).toBe(true);
    for (const patch of [
      { candidate: candidateState() }, { candidate: { ...prepared, resolvedDomain: "other.com" } },
      { proof: { ...proof, name: "Other" } }, { now: expiresAt },
    ]) expect(boardDiscoveryCandidateProofAuthoritySchema.safeParse({ ...authority, ...patch }).success).toBe(false);
    expect(boardDiscoveryCompleteCandidateResultSchema.safeParse({ status: "proof_intent_recorded", candidate: prepared }).success).toBe(true);
    expect(boardDiscoveryCompleteCandidateResultSchema.safeParse({ status: "replay", candidate: candidateState() }).success).toBe(false);
    const admitted = { ...prepared, outcome: "proven", leaseOwner: null, leaseUntil: null };
    expect(boardDiscoveryCandidateProofResultSchema.safeParse({ status: "admitted", outcome: "added", candidate: admitted }).success).toBe(true);
    expect(boardDiscoveryCompleteCandidateResultSchema.safeParse({ status: "proof_intent_recorded", candidate: admitted }).success).toBe(false);
    expect(boardDiscoveryCandidateProofResultSchema.safeParse({ status: "admitted", outcome: "daily_cap", candidate: admitted }).success).toBe(false);
    expect(boardDiscoveryCandidateProofResultSchema.safeParse({ status: "replay", outcome: "already_indexed", candidate: admitted }).success).toBe(true);
    expect(boardDiscoveryCandidateProofResultSchema.safeParse({ status: "admitted", outcome: "added", candidate: prepared }).success).toBe(false);
  });
});
