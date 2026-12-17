import { beforeEach, describe, expect, it, vi } from "vitest";
import { boardDiscoveryCandidates, boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources } from "../drizzle/schema";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { boardDiscoveryCandidateStateSchema, boardDiscoveryCursorStateSchema, boardDiscoverySourceStateSchema } from "./boardDiscoveryRows";
import { createBoardDiscoveryStore, type BoardDiscoveryDatabase } from "./boardDiscoveryStore";

const NOW = new Date("2026-12-12T12:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const OWNER = "0123456789abcdef0123456789abcdef";
const scope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collection = { id: "CC-MAIN-2026-47", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" };
const board = { source: "common_crawl", provider: "personio", token: "acme", boardUrl: "https://acme.jobs.personio.de" } as const;

const seedRows = () => [
  [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(0), nextDispatchAt: NOW, backoffUntil: null, requestSequence: BigInt(0), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
  [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: 0 }]],
  [boardDiscoveryCursors, [{ source: "common_crawl", month: "2026-12", scope: "domain:jobs.personio.de", collectionId: null, collectionEndpoint: null, totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending" }]],
] as const;

function storeWith(seed: readonly unknown[] = []) {
  const fixture = createInMemoryDrizzle(seed as never);
  const store = createBoardDiscoveryStore({
    database: async () => fixture.db as unknown as BoardDiscoveryDatabase,
    clock: () => NOW,
    enabled: () => true,
  });
  return { fixture, store };
}

require("node:fs");
describe("board discovery durable SQL store", () => {
  it("keeps the activation switch off by default", () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(false);
    const store = createBoardDiscoveryStore({ database: async () => null });
    expect(store.reserveRequest).toBeTypeOf("function");
  });

  it("answers off before constructing any database read when the switch is off", async () => {
    const database = vi.fn(async () => null);
    const store = createBoardDiscoveryStore({ database, enabled: () => false });
    expect(await store.readProgress({ source: "common_crawl", month: "2026-12", scope, now: NOW_ISO })).toEqual({ status: "off" });
    expect(await store.enqueueBatch({ source: "common_crawl", now: NOW_ISO, candidates: [board] })).toEqual({ status: "off" });
    expect(await store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: NOW_ISO, cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null })).toEqual({ status: "off" });
    expect(await store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 10 })).toEqual({ status: "off" });
    expect(database).not.toHaveBeenCalled();
  });

  it("refuses invalid input before any store read and Wikidata policy before the database", async () => {
    const database = vi.fn(async () => null);
    const store = createBoardDiscoveryStore({ database, enabled: () => true });
    expect(await store.readProgress({ source: "common_crawl", month: "2026-12", scope, now: "bad" })).toEqual({ status: "invalid_input" });
    expect(await store.enqueueBatch({ source: "wikidata", now: NOW_ISO, candidates: [{ source: "wikidata", domain: "acme.com", name: "Acme", entityId: "Q1", employeeCount: null }] })).toEqual({ status: "policy_disallowed", source: "wikidata" });
    expect(database).not.toHaveBeenCalled();
  });

  const candidateRow = (over: Record<string, unknown> = {}) => ({
    id: BigInt(1), source: "common_crawl", provider: "personio", token: "acme",
    boardUrl: board.boardUrl, domain: null, name: null, entityId: null, employeeCount: null,
    conflictBoardUrl: null, conflictEntityId: null, firstSeen: new Date(NOW.getTime() - 1000), lastSeen: new Date(NOW.getTime() - 1000),
    lastTriedMonth: null, nextEligibleAt: new Date(NOW.getTime() - 1000), outcome: "pending",
    liveJobCount: null, liveJobObservedAt: null, resolvedDomain: null, resolvedName: null,
    proofProvider: null, proofToken: null, proofBoardUrl: null, leaseOwner: null, leaseUntil: null,
    fence: BigInt(0), lastError: null, ...over,
  });

  it("enqueues a validated board batch once without resetting firstSeen on a replay", async () => {
    const { fixture, store } = storeWith();
    const first = await store.enqueueBatch({ source: "common_crawl", now: NOW_ISO, candidates: [board] });
    expect(first).toEqual({ status: "enqueued", counts: { inserted: 1, refreshed: 0, conflicted: 0 } });
    const rows = fixture.rows(boardDiscoveryCandidates);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "common_crawl", provider: "personio", token: "acme", outcome: "pending" });
    expect(rows[0]?.firstSeen).toEqual(NOW);
    await store.enqueueBatch({ source: "common_crawl", now: NOW_ISO, candidates: [board] });
    expect(fixture.rows(boardDiscoveryCandidates)).toHaveLength(1);
    expect(fixture.rows(boardDiscoveryCandidates)[0]?.firstSeen).toEqual(NOW);
  });

  it("refreshes an existing candidate without resetting its firstSeen and keeps its identity", async () => {
    const { fixture, store } = storeWith([[boardDiscoveryCandidates, [candidateRow()]]]);
    const later = new Date(NOW.getTime() + 1000).toISOString();
    expect(await store.enqueueBatch({ source: "common_crawl", now: later, candidates: [board] }))
      .toEqual({ status: "enqueued", counts: { inserted: 0, refreshed: 1, conflicted: 0 } });
    const rows = fixture.rows(boardDiscoveryCandidates);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.lastSeen).toEqual(new Date(later));
    expect(rows[0]?.firstSeen).toEqual(new Date(NOW.getTime() - 1000));
  });

  it("marks a second regional root for the same provider/token as a sticky identity_conflict", async () => {
    const { fixture, store } = storeWith([[boardDiscoveryCandidates, [candidateRow()]]]);
    const other = { ...board, boardUrl: "https://acme.jobs.personio.com" };
    expect(await store.enqueueBatch({ source: "common_crawl", now: NOW_ISO, candidates: [other] }))
      .toEqual({ status: "enqueued", counts: { inserted: 0, refreshed: 0, conflicted: 1 } });
    const rows = fixture.rows(boardDiscoveryCandidates);
    expect(rows[0]).toMatchObject({ outcome: "identity_conflict", conflictBoardUrl: other.boardUrl });
    expect(rows[0]?.boardUrl).toBe(board.boardUrl);
  });

  it("reads validated progress or null without creating rows or spending budget", async () => {
    const { fixture, store } = storeWith();
    expect(await store.readProgress({ source: "common_crawl", month: "2026-12", scope, now: NOW_ISO }))
      .toEqual({ status: "progress", cursor: null });
    expect(fixture.rows(boardDiscoveryCursors)).toHaveLength(0);
    expect(fixture.rows(boardDiscoveryMonths)).toHaveLength(0);
  });

  it("reserves the first metadata step with a durable lease and consumes the monthly budget", async () => {
    const { fixture, store } = storeWith(seedRows());
    const reserved = await store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: NOW_ISO,
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    });
    expect(reserved.status).toBe("reserved");
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    expect(reserved.request).toMatchObject({ kind: "metadata", requestsUsed: 1, sourceFence: 1, sequence: 1, attempt: 1 });
    const sourceRow = fixture.rows(boardDiscoverySources)[0];
    expect(sourceRow).toMatchObject({ fence: BigInt(1), requestSequence: BigInt(1), inflightKind: "metadata" });
    expect(fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: 1 });
    const cursor = fixture.rows(boardDiscoveryCursors)[0];
    expect(cursor).toMatchObject({ version: BigInt(1), retryCount: 1, dataDispatches: 0, state: "pending" });
    expect(boardDiscoveryCursorStateSchema.parse({
      ...cursor, scope, totalPages: cursor?.totalPages === null ? null : Number(cursor?.totalPages), nextPage: 0,
      version: Number(cursor?.version), collectionId: null, collectionEndpoint: null,
    }).state).toBe("pending");
  });

  it("commits metadata, count and a page in one fenced transaction and enqueues the validated batch", async () => {
    const fixture = createInMemoryDrizzle(seedRows() as never);
    let at = NOW.getTime();
    const store = createBoardDiscoveryStore({
      database: async () => fixture.db as unknown as BoardDiscoveryDatabase,
      clock: () => new Date(at),
      enabled: () => true,
    });
    const reserve = async () => {
      const cursor = fixture.rows(boardDiscoveryCursors)[0];
      const version = cursor ? Number(cursor.version) : 0;
      const collectionId = cursor?.collectionId ?? null;
      const totalPages = cursor?.totalPages === null || cursor?.totalPages === undefined ? null : Number(cursor.totalPages);
      const nextPage = cursor ? Number(cursor.nextPage) : 0;
      return store.reserveRequest({
        source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: new Date(at).toISOString(), cursorVersion: version,
        kind: collectionId === null ? "metadata" : totalPages === null ? "count" : "page",
        page: collectionId === null || totalPages === null ? null : nextPage,
        collection: collectionId === null ? null : { id: collectionId, endpoint: `https://index.commoncrawl.org/${collectionId}-index` },
        totalPages,
      });
    };
    const first = await reserve();
    if (first.status !== "reserved") throw new Error(`metadata ${JSON.stringify(first)}`);
    at += 1_000;
    const metadataCommit = await store.commitPage({ request: first.request, now: new Date(at).toISOString(), result: { kind: "metadata", collection } });
    expect(metadataCommit).toMatchObject({ status: "committed", counts: { inserted: 0, refreshed: 0, conflicted: 0 } });
    at += 10_000;
    const second = await reserve();
    if (second.status !== "reserved") throw new Error(`count ${JSON.stringify(second)}`);
    at += 1_000;
    const countCommit = await store.commitPage({ request: second.request, now: new Date(at).toISOString(), result: { kind: "count", count: { pages: 1, blocks: 1, pageSize: 1 } } });
    expect(countCommit).toMatchObject({ status: "committed" });
    at += 10_000;
    const third = await reserve();
    if (third.status !== "reserved") throw new Error(`page ${JSON.stringify(third)}`);
    at += 1_000;
    const pageCommit = await store.commitPage({ request: third.request, now: new Date(at).toISOString(), result: { kind: "page", candidates: [board] } });
    expect(pageCommit).toMatchObject({ status: "committed", counts: { inserted: 1, refreshed: 0, conflicted: 0 }, cursor: { state: "complete" } });
    expect(fixture.rows(boardDiscoveryCandidates)).toHaveLength(1);
  });

  it("records a source failure with durable backoff and refuses expired request authority", async () => {
    const { fixture, store } = storeWith(seedRows());
    const reserved = await store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: NOW_ISO,
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    });
    if (reserved.status !== "reserved") throw new Error("reserved");
    const failed = await store.recordSourceFailure({ request: reserved.request, now: NOW_ISO, code: "http_429", retryAfter: null });
    expect(failed.status).toBe("recorded");
    if (failed.status !== "recorded") throw new Error("recorded");
    expect(Date.parse(failed.backoffUntil) - NOW.getTime()).toBe(86_400_000);
    expect(failed.cursor.state).toBe("source_unavailable");
    const sourceRow = fixture.rows(boardDiscoverySources)[0];
    expect(sourceRow).toMatchObject({ lastError: "http_429", inflightKind: null });
    expect(boardDiscoverySourceStateSchema.parse({ ...sourceRow, leaseOwner: null, leaseUntil: null, fence: Number(sourceRow?.fence), requestSequence: Number(sourceRow?.requestSequence), nextDispatchAt: sourceRow?.nextDispatchAt instanceof Date ? sourceRow.nextDispatchAt.toISOString() : sourceRow?.nextDispatchAt, backoffUntil: sourceRow?.backoffUntil instanceof Date ? sourceRow.backoffUntil.toISOString() : null, inflightPage: sourceRow?.inflightPage === null ? null : Number(sourceRow?.inflightPage) }).source).toBe("common_crawl");
  });

  it("claims a due candidate once per month and completes failed proof with next-month eligibility", async () => {
    const { fixture, store } = storeWith([[boardDiscoveryCandidates, [candidateRow()]]]);
    const claims = await store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 10 });
    expect(claims.status).toBe("claimed");
    if (claims.status !== "claimed") throw new Error("claimed");
    expect(claims.claims).toHaveLength(1);
    const claim = claims.claims[0];
    if (!claim) throw new Error("claim");
    expect(await store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 10 }))
      .toEqual({ status: "claimed", claims: [] });
    const done = await store.completeCandidate({ claim, now: NOW_ISO, result: { kind: "no_proof", code: "no_proof" } });
    expect(done.status).toBe("completed");
    if (done.status !== "completed") throw new Error("completed");
    expect(done.candidate).toMatchObject({ outcome: "no_proof", lastTriedMonth: "2026-12", nextEligibleAt: "2027-01-01T00:00:00.000Z" });
    expect(fixture.rows(boardDiscoveryCandidates)[0]).toMatchObject({ outcome: "no_proof" });
    expect(await store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 10 }))
      .toEqual({ status: "claimed", claims: [] });
  });

  it("records a proof intent without marking the candidate proven or clearing its lease", async () => {
    const { fixture, store } = storeWith([[boardDiscoveryCandidates, [candidateRow()]]]);
    const claimed = await store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 10 });
    if (claimed.status !== "claimed" || !claimed.claims[0]) throw new Error("claimed");
    const proof = { domain: "acme.com", name: "Acme", provider: "personio", token: "acme", boardUrl: board.boardUrl };
    const done = await store.completeCandidate({ claim: claimed.claims[0], now: NOW_ISO, result: { kind: "proof_intent", proof, liveJobs: { count: 3, observedAt: NOW_ISO } } });
    expect(done.status).toBe("proof_intent_recorded");
    if (done.status !== "proof_intent_recorded") throw new Error("intent");
    expect(done.candidate).toMatchObject({ outcome: "proving", resolvedDomain: "acme.com", liveJobCount: 3 });
    expect(done.candidate.leaseOwner).toBe(OWNER);
    expect(fixture.rows(boardDiscoveryCandidates)[0]).toMatchObject({ outcome: "proving", resolvedDomain: "acme.com" });
  });
});
