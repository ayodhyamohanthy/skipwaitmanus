import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { boardDiscoveryCandidates, boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources, operationalActivityLogs } from "../drizzle/schema";
import { JOBS_INDEX_SOURCE_ADDED_ACTION } from "../shared/jobsIndex";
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
  it("is released (false is the rollback)", () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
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
      .toEqual({ status: "progress", cursor: null, walk: { collections: [], finished: false } });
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

describe("board discovery older-collection walk (D-616)", () => {
  const collection47 = { id: "CC-MAIN-2026-47", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" };
  const collection48 = { id: "CC-MAIN-2026-48", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-48-index" };
  const cursorRow = (scopeKey: string, over: Record<string, unknown> = {}) => ({
    source: "common_crawl", month: "2026-12", scope: scopeKey, collectionId: null, collectionEndpoint: null,
    totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending", ...over,
  });
  const walkRow = (collectionId: string, over: Record<string, unknown> = {}) => ({
    source: "common_crawl", month: "2026-12", scope: `collection:${collectionId}`, collectionId,
    collectionEndpoint: over.collectionEndpoint ?? "0-0", totalPages: BigInt(Number(over.candidates ?? 0)),
    nextPage: BigInt(Number(over.provenBoards ?? 0)), version: BigInt(Number(over.admissions ?? 0)),
    dataDispatches: 0, retryCount: 0, state: "reading", ...over,
  });
  const seed = (cursors: readonly unknown[], walk: readonly unknown[] = []) => [
    [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(0), nextDispatchAt: NOW, backoffUntil: null, requestSequence: BigInt(0), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
    [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: 0 }]],
    [boardDiscoveryCursors, [...cursors, ...walk]],
  ] as const;
  const harness = (rows: readonly unknown[], scopes: readonly (typeof scope | { host: "jobs.lever.co"; matchType: "host" })[] = [scope]) => {
    const fixture = createInMemoryDrizzle(rows as never);
    let at = NOW.getTime();
    const store = createBoardDiscoveryStore({
      database: async () => fixture.db as unknown as BoardDiscoveryDatabase, clock: () => new Date(at), enabled: () => true, scopes,
    });
    return {
      fixture, store, test_scope: scopes,
      now: () => new Date(at), iso: () => new Date(at).toISOString(), advance: (ms = 10_000) => { at += ms; },
      version: (scopeKey = "domain:jobs.personio.de") => Number(fixture.rows(boardDiscoveryCursors).find(row => row.scope === scopeKey)?.version ?? 0),
    };
  };
  const walkOf = (h: ReturnType<typeof harness>, collectionId: string) =>
    h.fixture.rows(boardDiscoveryCursors).find(row => row.scope === `collection:${collectionId}`);

  it("opens the month's walk on its metadata commit and records candidates, proven boards and admissions per collection", async () => {
    const h = harness(seed([cursorRow("domain:jobs.personio.de")]));
    h.advance(0);
    const metadata = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version(), kind: "metadata", page: null, collection: null, totalPages: null });
    if (metadata.status !== "reserved") throw new Error("metadata");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: metadata.request, now: h.iso(), result: { kind: "metadata", collection: collection47 } }))
      .toMatchObject({ status: "committed" });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({
      collectionId: "CC-MAIN-2026-47", collectionEndpoint: "0-0", totalPages: BigInt(0), nextPage: BigInt(0), version: BigInt(0),
      dataDispatches: 0, retryCount: 0, state: "reading",
    });
    h.advance(10_000);
    const count = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version(), kind: "count", collection: collection47, page: null, totalPages: null });
    if (count.status !== "reserved") throw new Error("count");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: count.request, now: h.iso(), result: { kind: "count", count: { pages: 1, blocks: 1, pageSize: 1 } } }))
      .toMatchObject({ status: "committed" });
    h.advance(10_000);
    const page = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version(), kind: "page", collection: collection47, page: 0, totalPages: 1 });
    if (page.status !== "reserved") throw new Error("page");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: page.request, now: h.iso(), result: { kind: "page", candidates: [board] } }))
      .toMatchObject({ status: "committed" });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({
      totalPages: BigInt(1), nextPage: BigInt(0), version: BigInt(0), collectionEndpoint: "1-1", state: "reading",
    });
    // The candidate it found is proven and admitted (the admission's own log): the walk records both.
    const candidate = h.fixture.rows(boardDiscoveryCandidates)[0];
    await h.fixture.db.update(boardDiscoveryCandidates).set({ outcome: "proven" })
      .where(eq(boardDiscoveryCandidates.id, candidate?.id as bigint));
    await h.fixture.db.insert(operationalActivityLogs).values({
      actorUserId: null, action: JOBS_INDEX_SOURCE_ADDED_ACTION, outcome: "success", resourceType: "company_job_source",
      resourceId: "1", companyDomain: "acme.com", metadata: JSON.stringify({ provider: "personio", boardToken: "acme", origin: "discovery" }),
      createdAt: h.now(),
    });
    h.advance(10_000);
    const advanced = await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version() });
    expect(advanced).toMatchObject({
      status: "ready", join: null, cursor: { state: "pending", collectionId: null, collectionEndpoint: null },
      walk: { finished: false, collections: [{ collection: collection47, candidates: 1, provenBoards: 1, admissions: 1, state: "complete" }] },
    });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({
      totalPages: BigInt(1), nextPage: BigInt(1), version: BigInt(1), state: "complete", collectionEndpoint: "1-1",
    });
  });

  it("waits until every declared scope finished the collection, then joins the one another scope opened", async () => {
    const otherScope = { host: "jobs.lever.co", matchType: "host" } as const;
    const h = harness(seed([
      cursorRow("domain:jobs.personio.de", { collectionId: collection47.id, collectionEndpoint: collection47.endpoint, totalPages: BigInt(1), nextPage: BigInt(1), dataDispatches: 1, version: BigInt(6), state: "complete" }),
      cursorRow("host:jobs.lever.co", { collectionId: collection47.id, collectionEndpoint: collection47.endpoint, totalPages: BigInt(1), nextPage: BigInt(0), version: BigInt(4), state: "reading" }),
    ], [walkRow("CC-MAIN-2026-47", { collectionEndpoint: "1-1", candidates: 1, provenBoards: 1 })]), [scope, otherScope]);
    h.advance(0);
    expect(await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: 6 }))
      .toEqual({ status: "waiting" });
    expect(h.version()).toBe(6);
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({ state: "reading" });
    // The other scope finished it: the walk closes the collection and resets this scope to choose.
    await h.fixture.db.update(boardDiscoveryCursors).set({ state: "complete", nextPage: BigInt(1), dataDispatches: 1, version: BigInt(5) })
      .where(eq(boardDiscoveryCursors.scope, "host:jobs.lever.co"));
    const ready = await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: 6 });
    expect(ready).toMatchObject({ status: "ready", join: null, cursor: { state: "pending", collectionId: null, version: 7 } });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({ state: "complete" });

    // Another scope opened the newest collection first: this scope joins it, pinned for the count step.
    const joinedHarness = harness(seed([
      cursorRow("domain:jobs.personio.de", { collectionId: collection47.id, collectionEndpoint: collection47.endpoint, totalPages: BigInt(1), nextPage: BigInt(1), dataDispatches: 1, version: BigInt(6), state: "complete" }),
    ], [walkRow("CC-MAIN-2026-48"), walkRow("CC-MAIN-2026-47", { collectionEndpoint: "1-1", candidates: 1, provenBoards: 1, state: "complete" })]), [scope]);
    joinedHarness.advance(0);
    const joined = await joinedHarness.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: joinedHarness.iso(), cursorVersion: 6 });
    expect(joined).toMatchObject({
      status: "ready", join: collection48,
      cursor: { state: "pending", collectionId: collection48.id, collectionEndpoint: collection48.endpoint, totalPages: null, nextPage: 0, dataDispatches: 0, version: 7 },
    });
  });

  it("refuses a metadata commit naming another collection than the one the walk is reading", async () => {
    const h = harness(seed([cursorRow("domain:jobs.personio.de")], [walkRow("CC-MAIN-2026-48")]));
    h.advance(0);
    const metadata = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null });
    if (metadata.status !== "reserved") throw new Error("metadata");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: metadata.request, now: h.iso(), result: { kind: "metadata", collection: collection47 } }))
      .toEqual({ status: "stale" });
    expect(h.fixture.rows(boardDiscoveryCursors).find(row => row.scope === "domain:jobs.personio.de"))
      .toMatchObject({ collectionId: null, collectionEndpoint: null, state: "pending", version: BigInt(1) });
    expect(walkOf(h, "CC-MAIN-2026-48")).toMatchObject({ state: "reading" });
    expect(walkOf(h, "CC-MAIN-2026-47")).toBeUndefined();
    // An uncertain send keeps its cooldown: the scope asks again after the lease and hour pass.
    h.advance(3_700_000);
    const retry = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version(), kind: "metadata", page: null, collection: null, totalPages: null });
    if (retry.status !== "reserved") throw new Error("retry");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: retry.request, now: h.iso(), result: { kind: "metadata", collection: collection48 } }))
      .toMatchObject({ status: "committed" });
  });

  it("stops the rest of a collection whose proven boards are under 1 % after 500 candidates and ends a reading scope", async () => {
    // The in-memory kit seeds a numeric id and gives the next insert the id after it (2).
    const prior = {
      id: 1, source: "common_crawl", provider: "personio", token: "prior",
      boardUrl: "https://prior.jobs.personio.de", firstSeen: new Date(NOW.getTime() - 1000), outcome: "proven",
    };
    const h = harness([
      ...seed([
        cursorRow("domain:jobs.personio.de", { collectionId: collection47.id, collectionEndpoint: collection47.endpoint, totalPages: BigInt(2), nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(4), state: "reading" }),
      ], [walkRow("CC-MAIN-2026-47", { collectionEndpoint: "1-1", candidates: 499, provenBoards: 1 })]),
      [boardDiscoveryCandidates, [prior]],
    ] as never, [scope]);
    h.advance(0);
    const page = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: 4, kind: "page", collection: collection47, page: 0, totalPages: 2 });
    if (page.status !== "reserved") throw new Error("page");
    h.advance(1_000);
    // 500 candidates, one proven (1 * 100 < 500 is the stop): the walk caps the rest of the collection.
    expect(await h.store.commitPage({ request: page.request, now: h.iso(), result: { kind: "page", candidates: [board] } }))
      .toMatchObject({ status: "committed", cursor: { state: "reading", nextPage: 1 } });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({ totalPages: BigInt(500), nextPage: BigInt(1), state: "capped", collectionEndpoint: "1-2" });
    h.advance(10_000);
    const advanced = await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version() });
    expect(advanced).toMatchObject({
      status: "ready", join: null, cursor: { state: "pending", collectionId: null, totalPages: null, nextPage: 0, dataDispatches: 0 },
      walk: { collections: [{ collection: collection47, candidates: 500, provenBoards: 1, state: "capped" }], finished: false },
    });
  });

  it("records the month's walk finished and then asks nothing more this month", async () => {
    const h = harness(seed([
      cursorRow("domain:jobs.personio.de", { collectionId: collection47.id, collectionEndpoint: collection47.endpoint, totalPages: BigInt(1), nextPage: BigInt(1), dataDispatches: 1, version: BigInt(6), state: "complete" }),
    ], [walkRow("CC-MAIN-2026-47", { collectionEndpoint: "1-1", candidates: 1, provenBoards: 1, state: "complete" })]), [scope]);
    h.advance(0);
    const advanced = await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: 6 });
    if (advanced.status !== "ready") throw new Error(`advance ${JSON.stringify(advanced)}`);
    h.advance(10_000);
    const metadata = await h.store.reserveRequest({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: advanced.cursor.version, kind: "metadata", page: null, collection: null, totalPages: null });
    if (metadata.status !== "reserved") throw new Error("metadata");
    h.advance(1_000);
    expect(await h.store.commitPage({ request: metadata.request, now: h.iso(), result: { kind: "metadata", collection: collection47 }, walk: { finished: true } }))
      .toMatchObject({ status: "committed", cursor: { state: "pending", collectionId: null, collectionEndpoint: null } });
    expect(walkOf(h, "CC-MAIN-2026-47")).toMatchObject({ dataDispatches: 1, state: "complete" });
    expect(await h.store.readProgress({ source: "common_crawl", month: "2026-12", scope, now: h.iso() }))
      .toMatchObject({ status: "progress", cursor: { state: "pending", collectionId: null }, walk: { finished: true, collections: [{ collection: collection47 }] } });
    expect(await h.store.advanceWalk({ source: "common_crawl", month: "2026-12", scope, owner: OWNER, now: h.iso(), cursorVersion: h.version() }))
      .toEqual({ status: "stale" });
  });
});
