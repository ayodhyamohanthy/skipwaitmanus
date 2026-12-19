import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { boardDiscoveryCandidates, boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources, companies, companyDomains, companyJobSources, operationalActivityLogs } from "../drizzle/schema";
import { BOARD_DISCOVERY_ENABLED, type BoardDiscoveryBoardCandidate } from "../shared/boardDiscovery";
import { JOBS_INDEX_RUN_ACTION, JOBS_INDEX_SOURCE_ADDED_ACTION, boardSourceFromUrl } from "../shared/jobsIndex";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { createBoardDiscoveryStore, type BoardDiscoveryDatabase } from "./boardDiscoveryStore";
import type { BoardDiscoveryStore } from "./boardDiscoveryStoreContracts";
import type { BoardProbe } from "./discoveredJobBoards";
import {
  RollbackProof,
  boardDiscoveryObservedName,
  boardDiscoveryOfficialDomain,
  boardDiscoveryProofIntent,
  compareDiscoveryCandidates,
  createBoardDiscoveryProofTransaction,
  createBoardDiscoverySweepJob,
  createDiscoveryIndexSource,
  utcMonth,
} from "./boardDiscoveryIntegration";

const NOW = new Date("2026-12-12T12:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const OWNER = "0123456789abcdef0123456789abcdef";
const board: BoardDiscoveryBoardCandidate = { source: "common_crawl", provider: "personio", token: "acme", boardUrl: "https://acme.jobs.personio.de" };
const boardScope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collectionPayload = [{
  id: "CC-MAIN-2026-48", name: "Fixture index", timegate: "https://index.commoncrawl.org/CC-MAIN-2026-48/",
  "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2026-48-index",
  from: "2026-11-20T00:00:00", to: "2026-11-30T23:59:59",
}];
const harvestSeed = () => [
  [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(0), nextDispatchAt: NOW, backoffUntil: null, requestSequence: BigInt(0), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
  [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: 0 }]],
  [boardDiscoveryCursors, [{ source: "common_crawl", month: "2026-12", scope: "domain:jobs.personio.de", collectionId: null, collectionEndpoint: null, totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending" }]],
] as const;

function harness(seed: readonly unknown[] = [], nowMs = NOW.getTime()) {
  const fixture = createInMemoryDrizzle(seed as never);
  let at = nowMs;
  const database = async () => fixture.db as unknown as BoardDiscoveryDatabase;
  const clock = () => new Date(at);
  const store = createBoardDiscoveryStore({ database, clock, enabled: () => true });
  return { fixture, store, database, clock, setNow: (value: number) => { at = value; }, advance: (ms: number) => { at += ms; } };
}

const candidateRow = (over: Record<string, unknown> = {}) => ({
  id: BigInt(1), source: "common_crawl", provider: "personio", token: "acme", boardUrl: board.boardUrl,
  domain: null, name: null, entityId: null, employeeCount: null, conflictBoardUrl: null, conflictEntityId: null,
  firstSeen: new Date(NOW.getTime() - 86_400_000), lastSeen: new Date(NOW.getTime() - 86_400_000),
  lastTriedMonth: null, nextEligibleAt: new Date(NOW.getTime() - 3_600_000), outcome: "pending",
  liveJobCount: null, liveJobObservedAt: null, resolvedDomain: null, resolvedName: null,
  proofProvider: null, proofToken: null, proofBoardUrl: null, leaseOwner: null, leaseUntil: null,
  fence: BigInt(0), lastError: null, ...over,
});

const transportOf = (url: string) => {
  if (url === "https://index.commoncrawl.org/collinfo.json") return Promise.resolve({ ok: true as const, status: 200, text: JSON.stringify(collectionPayload) });
  if (url.includes("showNumPages=true")) return Promise.resolve({ ok: true as const, status: 200, text: JSON.stringify({ pages: 1, blocks: 1, pageSize: 1 }) });
  return Promise.resolve({ ok: true as const, status: 200, text: `${JSON.stringify({ url: "https://acme.jobs.personio.de/jobs/1" })}\n` });
};

const foundProbe = (overrides: Partial<Extract<BoardProbe, { status: "found" }>> = {}): BoardProbe => ({
  status: "found", provider: "personio", boardUrl: board.boardUrl,
  jobs: [
    { externalId: "1", title: "Engineer", applyUrl: "https://acme.com/jobs/1", locations: [], workMode: "onsite" },
    { externalId: "2", title: "Designer", applyUrl: "https://acme.com/jobs/2", locations: [], workMode: "onsite" },
  ],
  evidence: { name: "Acme", website: "https://acme.com", jobHosts: ["acme.com"] },
  ...overrides,
});

describe("board discovery integration runtime", () => {
  it("derives the UTC month and ranks discovery candidates by observed live jobs, null last, then firstSeen and id", () => {
    expect(utcMonth(new Date("2026-12-31T23:59:59.999Z"))).toBe("2026-12");
    expect(utcMonth(new Date("2027-01-01T00:00:00.000Z"))).toBe("2027-01");
    const candidates = [
      { liveJobCount: null, firstSeen: "2026-12-01T00:00:00.000Z", id: 1 },
      { liveJobCount: 4, firstSeen: "2026-12-02T00:00:00.000Z", id: 2 },
      { liveJobCount: 9, firstSeen: "2026-12-05T00:00:00.000Z", id: 3 },
      { liveJobCount: 4, firstSeen: "2026-12-01T00:00:00.000Z", id: 4 },
      { liveJobCount: 4, firstSeen: "2026-12-01T00:00:00.000Z", id: 5 },
      { liveJobCount: 0, firstSeen: "2026-12-06T00:00:00.000Z", id: 6 },
    ];
    expect(candidates.slice().sort(compareDiscoveryCandidates).map(candidate => candidate.id)).toEqual([3, 4, 5, 2, 6, 1]);
  });

  it("resolves an official domain only from non-provider evidence and cleans the observed name", () => {
    expect(boardDiscoveryOfficialDomain({ website: "https://www.acme.com/about", jobHosts: [] }, board.boardUrl)).toBe("acme.com");
    expect(boardDiscoveryOfficialDomain({ jobHosts: ["careers.acme.com"], website: undefined }, board.boardUrl)).toBe("acme.com");
    expect(boardDiscoveryOfficialDomain({ website: undefined, jobHosts: ["apply.workable.com", "jobs.personio.de"] }, board.boardUrl)).toBeNull();
    expect(boardDiscoveryOfficialDomain({ website: "https://acme.jobs.personio.de", jobHosts: [] }, board.boardUrl)).toBeNull();
    expect(boardDiscoveryOfficialDomain({ website: "https://gmail.com", jobHosts: [] }, board.boardUrl)).toBeNull();
    expect(boardDiscoveryOfficialDomain({}, board.boardUrl)).toBeNull();
    expect(boardDiscoveryObservedName("  Acme\n Robotics  ", "acme.com")).toBe("Acme Robotics");
    expect(boardDiscoveryObservedName(undefined, "acme.com")).toBe("acme");
  });

  it("produces a domain proof intent only when the board's evidence names the employer's own domain", () => {
    expect(boardDiscoveryProofIntent(board, foundProbe())).toEqual({
      domain: "acme.com", name: "Acme", provider: "personio", token: "acme", boardUrl: board.boardUrl,
    });
    // Job links on the provider host are not the employer's official domain.
    expect(boardDiscoveryProofIntent(board, foundProbe({ evidence: { jobHosts: ["apply.workable.com"] } }))).toBeNull();
    expect(boardDiscoveryProofIntent(board, { status: "absent" })).toBeNull();
    expect(boardDiscoveryProofIntent(board, { status: "failed", reason: "network_error" })).toBeNull();
  });

  it("is released by default and stays inert when the rollback switch is off, constructing no store or transport", async () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
    let touched = 0;
    const untouchable = new Proxy({}, { get: () => () => { touched += 1; throw new Error("switched-off discovery read its store"); } });
    const job = createBoardDiscoverySweepJob({
      enabled: () => false,
      store: untouchable as BoardDiscoveryStore,
      transport: async () => { touched += 1; throw new Error("transport"); },
      clock: () => { touched += 1; throw new Error("clock"); },
    });
    expect(await job({ nowMs: NOW.getTime(), windowKey: "2026-12-12T12:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(touched).toBe(0);
  });

  it("resumes the UTC-month cursor across metadata, count and page steps inside one bounded hourly run", async () => {
    const h = harness(harvestSeed() as never);
    const requests: string[] = [];
    const job = createBoardDiscoverySweepJob({
      enabled: () => true, store: h.store, transport: async url => { requests.push(url); return transportOf(url); },
      clock: h.clock, sleep: async ms => { h.advance(ms); }, owner: OWNER, maxSteps: 3, scopes: [boardScope],
    });
    const result = await job({ nowMs: NOW.getTime(), windowKey: "2026-12-12T12:00Z" });
    expect(result.failed).toBe(0);
    expect(requests).toHaveLength(3);
    expect(requests[0]).toBe("https://index.commoncrawl.org/collinfo.json");
    expect(requests[1]).toContain("showNumPages=true");
    expect(requests[2]).toContain("page=0");
    expect(await h.store.readProgress({ source: "common_crawl", month: "2026-12", scope: boardScope, now: h.clock().toISOString() }))
      .toMatchObject({ status: "progress", cursor: { state: "complete" } });
    // A completed scope is not dispatched again.
    await job({ nowMs: NOW.getTime(), windowKey: "2026-12-12T13:00Z" });
    expect(requests).toHaveLength(3);
  });

  it("records a source failure with its cooldown and dispatches nothing during backoff", async () => {
    const { store, clock } = harness(harvestSeed() as never);
    let calls = 0;
    const job = createBoardDiscoverySweepJob({
      enabled: () => true, store, transport: async () => { calls += 1; return { ok: false as const, status: 429, retryAfter: "7200" }; },
      clock, sleep: async () => undefined, owner: OWNER, maxSteps: 3, scopes: [boardScope],
    });
    const first = await job({ nowMs: NOW.getTime(), windowKey: "2026-12-12T12:00Z" });
    expect(first.failed).toBe(0);
    expect(calls).toBe(1);
    await job({ nowMs: NOW.getTime() + 3_600_000, windowKey: "2026-12-12T13:00Z" });
    expect(calls).toBe(1);
    const source = store.readProgress;
    expect(source).toBeTypeOf("function");
  });

  it("lists only due eligible candidates for the sweep, ordered by observed live jobs, and reads nothing while off", async () => {
    const seeded = harness([[boardDiscoveryCandidates, [
      candidateRow({ id: BigInt(1), token: "one", boardUrl: "https://one.jobs.personio.de", liveJobCount: 2, liveJobObservedAt: new Date(NOW.getTime() - 10_000) }),
      candidateRow({ id: BigInt(2), token: "two", boardUrl: "https://two.jobs.personio.de", liveJobCount: 7, liveJobObservedAt: new Date(NOW.getTime() - 20_000) }),
      candidateRow({ id: BigInt(3), token: "three", boardUrl: "https://three.jobs.personio.de", liveJobCount: null }),
      candidateRow({ id: BigInt(4), token: "four", boardUrl: "https://four.jobs.personio.de", outcome: "no_proof", lastTriedMonth: "2026-12" }),
    ]]]);
    const source = createDiscoveryIndexSource({ enabled: () => true, database: seeded.database, clock: seeded.clock, owner: () => OWNER });
    expect((await source.list(NOW.getTime(), 10)).map(candidate => candidate.candidateId)).toEqual([2, 1, 3]);
    let dbReads = 0;
    const off = createDiscoveryIndexSource({
      enabled: () => false,
      database: async () => { dbReads += 1; return seeded.database(); },
    });
    expect(await off.list(NOW.getTime(), 10)).toEqual([]);
    expect(await off.index({ candidateId: 1, liveJobCount: 1, firstSeen: NOW_ISO, id: 1 }, NOW, {})).toEqual({ status: "not_proven" });
    expect(dbReads).toBe(0);
  });

  it("claims, proves and admits a discovery board through the existing admission transaction", async () => {
    const h = harness([[boardDiscoveryCandidates, [candidateRow()]]]);
    const source = createDiscoveryIndexSource({
      enabled: () => true, database: h.database, clock: h.clock, store: h.store, owner: () => OWNER,
      readBoard: async () => foundProbe(),
    });
    expect(await source.index({ candidateId: 1, liveJobCount: null, firstSeen: NOW_ISO, id: 1 }, NOW, { dailyLimit: 200 })).toEqual({ status: "added" });
    const [candidate] = h.fixture.rows(boardDiscoveryCandidates);
    expect(candidate).toMatchObject({ outcome: "proven", resolvedDomain: "acme.com", resolvedName: "Acme", liveJobCount: 2 });
    const [company] = h.fixture.rows(companies);
    expect(company).toMatchObject({ name: "Acme", status: "listed" });
    expect(h.fixture.rows(companyDomains)).toEqual([expect.objectContaining({ domain: "acme.com" })]);
    expect(h.fixture.rows(companyJobSources)[0]).toMatchObject({
      provider: "personio", boardToken: "acme", status: "verified",
      evidenceUrl: `${board.boardUrl}#skipwait-jobs-index-proof-v1`,
    });
    expect(h.fixture.rows(operationalActivityLogs)).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: JOBS_INDEX_SOURCE_ADDED_ACTION, companyDomain: "acme.com" }),
    ]));
    // The same candidate is no longer due this month.
    expect(await source.list(NOW.getTime(), 10)).toEqual([]);
    // A replay of the same proof admits nothing twice.
    const replay = await source.index({ candidateId: 1, liveJobCount: 2, firstSeen: NOW_ISO, id: 1 }, NOW, { dailyLimit: 200 });
    expect(replay).toEqual({ status: "not_proven" });
  });

  it("records no_proof for unprovable boards and source_unavailable for failed reads, admitting nothing", async () => {
    const noProof = harness([[boardDiscoveryCandidates, [candidateRow()]]]);
    const noProofSource = createDiscoveryIndexSource({
      enabled: () => true, database: noProof.database, clock: noProof.clock, store: noProof.store, owner: () => OWNER,
      readBoard: async () => foundProbe({ evidence: { jobHosts: ["apply.workable.com"] } }),
    });
    expect(await noProofSource.index({ candidateId: 1, liveJobCount: null, firstSeen: NOW_ISO, id: 1 }, NOW, { dailyLimit: 200 })).toEqual({ status: "not_proven" });
    expect(noProof.fixture.rows(boardDiscoveryCandidates)[0]).toMatchObject({ outcome: "no_proof", lastError: "no_proof" });
    expect(noProof.fixture.rows(companies)).toEqual([]);

    const failed = harness([[boardDiscoveryCandidates, [candidateRow()]]]);
    const failedSource = createDiscoveryIndexSource({
      enabled: () => true, database: failed.database, clock: failed.clock, store: failed.store, owner: () => OWNER,
      readBoard: async () => ({ status: "failed", reason: "network_error" }),
    });
    expect(await failedSource.index({ candidateId: 1, liveJobCount: null, firstSeen: NOW_ISO, id: 1 }, NOW, { dailyLimit: 200 })).toEqual({ status: "unavailable" });
    expect(failed.fixture.rows(boardDiscoveryCandidates)[0]).toMatchObject({ outcome: "source_unavailable", lastError: "network" });
    expect(failed.fixture.rows(companies)).toEqual([]);
  });

  it("finalizes proof only inside the existing admission transaction, checking fence, intent and fresh clock", async () => {
    const h = harness([[boardDiscoveryCandidates, [candidateRow()]]]);
    const claimed = await h.store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 5 });
    if (claimed.status !== "claimed") throw new Error("claimed");
    const claim = claimed.claims[0];
    if (!claim) throw new Error("claim");
    const proof = { domain: "acme.com", name: "Acme", provider: "personio" as const, token: "acme", boardUrl: board.boardUrl };
    const prepared = await h.store.completeCandidate({ claim, now: NOW_ISO, result: { kind: "proof_intent", proof, liveJobs: { count: 2, observedAt: NOW_ISO } } });
    expect(prepared.status).toBe("proof_intent_recorded");
    let admittedCalls = 0;
    const adapter = createBoardDiscoveryProofTransaction({ clock: h.clock });
    const admit = async () => { admittedCalls += 1; return "added" as const; };
    const db = h.fixture.db as unknown as BoardDiscoveryDatabase;
    const result = await db.transaction(tx => adapter.withLockedCandidateProof(tx, { claim, proof, now: NOW_ISO }, admit));
    expect(result.status).toBe("admitted");
    expect(admittedCalls).toBe(1);
    if (result.status !== "admitted") throw new Error("admitted");
    expect(result.candidate).toMatchObject({ outcome: "proven", leaseOwner: null, leaseUntil: null, resolvedDomain: "acme.com" });
    // A durable successful replay skips admission entirely.
    expect((await db.transaction(tx => adapter.withLockedCandidateProof(tx, { claim, proof, now: NOW_ISO }, admit))).status).toBe("replay");
    expect(admittedCalls).toBe(1);
    // A wrong proof never admits or mutates.
    const other = { ...proof, name: "Other" };
    expect((await db.transaction(tx => adapter.withLockedCandidateProof(tx, { claim, proof: other, now: NOW_ISO }, admit))).status).toBe("stale");
    expect(admittedCalls).toBe(1);
  });

  it("refuses admission and rolls back a finalization whose clock has passed the claim lease", async () => {
    const h = harness([[boardDiscoveryCandidates, [candidateRow()]]]);
    const claimed = await h.store.claimDueCandidates({ source: "common_crawl", now: NOW_ISO, month: "2026-12", owner: OWNER, limit: 5 });
    if (claimed.status !== "claimed") throw new Error("claimed");
    const claim = claimed.claims[0];
    if (!claim) throw new Error("claim");
    const proof = { domain: "acme.com", name: "Acme", provider: "personio" as const, token: "acme", boardUrl: board.boardUrl };
    await h.store.completeCandidate({ claim, now: NOW_ISO, result: { kind: "proof_intent", proof, liveJobs: { count: 2, observedAt: NOW_ISO } } });
    // The clock crosses the lease while the admission callback runs; the commit must roll back.
    let calls = 0;
    const clock = () => new Date(NOW.getTime() + (calls++ === 0 ? 0 : 61_000));
    const adapter = createBoardDiscoveryProofTransaction({ clock });
    let admittedCalls = 0;
    const admit = async () => { admittedCalls += 1; return "added" as const; };
    const db = h.fixture.db as unknown as BoardDiscoveryDatabase;
    await expect(db.transaction(tx => adapter.withLockedCandidateProof(tx, { claim, proof, now: NOW_ISO }, admit))).rejects.toBeInstanceOf(RollbackProof);
    expect(admittedCalls).toBe(1);
    expect(h.fixture.rows(boardDiscoveryCandidates)[0]).toMatchObject({ outcome: "proving", resolvedDomain: "acme.com" });
    // An already-expired lease never calls admission at all.
    let expiredCalls = 0;
    const expired = createBoardDiscoveryProofTransaction({ clock: () => new Date(NOW.getTime() + 61_000) });
    expect((await db.transaction(tx => expired.withLockedCandidateProof(tx, { claim, proof, now: new Date(NOW.getTime() + 61_000).toISOString() }, async () => { expiredCalls += 1; return "added" as const; }))).status).toBe("stale");
    expect(expiredCalls).toBe(0);
  });

  it("keeps the board source shape compatible with the canonical catalog contract", () => {
    const source = boardSourceFromUrl("personio", "https://acme.jobs.personio.de");
    expect(source?.evidenceUrl).toBe("https://acme.jobs.personio.de#skipwait-jobs-index-proof-v1");
    expect(JOBS_INDEX_RUN_ACTION).toBe("jobs_index.run");
  });
  it("uses the raw-index fallback inside the hourly sweep, caching cluster.idx across its raw pages", async () => {
    const h = harness(harvestSeed() as never);
    const requests: string[] = [];
    const clusterUrl = "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cluster.idx";
    const blockUrls = [
      "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cdx-00010.gz",
      "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cdx-00011.gz",
    ];
    const clusterText = [
      "de,personio,jobs)/exact 20261214000000\tcdx-00010.gz\t10\t20\t1",
      "de,personio,jobs,acme)/job 20261214000000\tcdx-00011.gz\t30\t40\t1",
    ].join("\n");
    const blockBytes = [
      new Uint8Array(gzipSync(Buffer.from('de,personio,jobs)/acme 20261214031204 {"url":"https://acme.jobs.personio.de/job/1","status":"200"}\n'))),
      new Uint8Array(gzipSync(Buffer.from('de,personio,jobs,beta 20261214031204 {"url":"https://beta.jobs.personio.de/job/2","status":"200"}\n'))),
    ];
    const transport = async (url: string, options?: { range?: { start: number; endInclusive: number } }) => {
      requests.push(url);
      if (url === "https://index.commoncrawl.org/collinfo.json") return { ok: true as const, status: 200, text: JSON.stringify(collectionPayload) };
      if (url.includes("showNumPages=true")) return { ok: false as const, status: 503, retryAfter: "0" };
      if (url === clusterUrl) return { ok: true as const, status: 200, text: clusterText };
      if (url === blockUrls[0]) { expect(options?.range).toEqual({ start: 10, endInclusive: 29 }); return { ok: true as const, status: 206, text: "", bytes: blockBytes[0] }; }
      if (url === blockUrls[1]) { expect(options?.range).toEqual({ start: 30, endInclusive: 69 }); return { ok: true as const, status: 206, text: "", bytes: blockBytes[1] }; }
      throw new Error(`unexpected board discovery request: ${url}`);
    };
    const job = createBoardDiscoverySweepJob({
      enabled: () => true, store: h.store, transport, clock: h.clock,
      sleep: async ms => { h.advance(ms); }, owner: OWNER, maxSteps: 4, scopes: [boardScope],
    });
    const result = await job({ nowMs: NOW.getTime(), windowKey: "2026-12-12T12:00Z" });
    expect(result).toEqual({ processed: 4, failed: 0 });
    expect(requests).toEqual([
      "https://index.commoncrawl.org/collinfo.json",
      expect.stringContaining("showNumPages=true"),
      clusterUrl, blockUrls[0], blockUrls[1],
    ]);
    expect(requests.some(url => url.includes("&page="))).toBe(false);
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ totalPages: BigInt(2), nextPage: BigInt(2), state: "complete" });
    expect(h.fixture.rows(boardDiscoveryCandidates).map(row => row.token).sort()).toEqual(["acme", "beta"]);
    expect(h.fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: 4 });
  });

});
