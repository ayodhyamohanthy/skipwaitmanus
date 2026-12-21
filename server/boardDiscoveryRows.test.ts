import { describe, expect, it } from "vitest";
import {
  BoardDiscoveryStorageError, boardDiscoveryCandidateStateSchema, boardDiscoveryCursorStateSchema,
  boardDiscoveryScopeKey, boardDiscoverySourceStateSchema, decodeBoardDiscoveryCandidate, decodeBoardDiscoveryCursor,
  decodeBoardDiscoveryMonth, decodeBoardDiscoverySource,
  type BoardDiscoveryCandidateRow, type BoardDiscoveryCursorRow,
  type BoardDiscoveryMonthRow, type BoardDiscoverySourceRow,
} from "./boardDiscoveryRows";

const now = new Date("2026-12-07T12:00:00.000Z");
const seen = new Date("2026-12-01T00:00:00.000Z");
const owner = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
const scope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collectionId = "CC-MAIN-2026-47";
const collectionEndpoint = `https://index.commoncrawl.org/${collectionId}-index`;

function candidateRow(): BoardDiscoveryCandidateRow {
  return {
    id: BigInt(1), source: "common_crawl", provider: "personio", token: "acme",
    boardUrl: "https://acme.jobs.personio.de", domain: null, name: null, entityId: null,
    employeeCount: null, conflictBoardUrl: null, conflictEntityId: null,
    firstSeen: seen, lastSeen: seen, lastTriedMonth: null, nextEligibleAt: seen,
    outcome: "pending", liveJobCount: null, liveJobObservedAt: null,
    resolvedDomain: null, resolvedName: null, proofProvider: null, proofToken: null,
    proofBoardUrl: null, leaseOwner: null, leaseUntil: null, fence: BigInt(0), lastError: null,
  };
}
function monthRow(): BoardDiscoveryMonthRow {
  return { source: "common_crawl", month: "2026-12", requestsUsed: 100 };
}
function cursorRow(): BoardDiscoveryCursorRow {
  return {
    source: "common_crawl", month: "2026-12", scope: "domain:jobs.personio.de",
    collectionId, collectionEndpoint, totalPages: BigInt(4), nextPage: BigInt(1),
    dataDispatches: 1, retryCount: 0, version: BigInt(3), state: "reading",
  };
}
function sourceRow(): BoardDiscoverySourceRow {
  return {
    source: "common_crawl", leaseOwner: owner, leaseUntil: new Date(now.getTime() + 60_000),
    fence: BigInt(2), nextDispatchAt: new Date(now.getTime() + 5_000), backoffUntil: null,
    requestSequence: BigInt(4), inflightMonth: "2026-12", inflightScope: "domain:jobs.personio.de",
    inflightPage: BigInt(1), inflightKind: "page", lastError: null,
  };
}
function expectStorageFailure(action: () => object): void {
  try { action(); throw new Error("Expected storage refusal"); }
  catch (error) {
    expect(error).toBeInstanceOf(BoardDiscoveryStorageError);
    if (!(error instanceof BoardDiscoveryStorageError)) throw error;
    expect(error.code).toBe("board_discovery_storage_invalid");
    expect(error.message).toBe("Board discovery storage is invalid");
    expect(error).not.toHaveProperty("cause");
    expect(JSON.stringify(error)).not.toMatch(/acme|personio|SELECT|secret|invalid_schema/);
  }
}

describe("board discovery persisted row decoders", () => {
  it("decodes all four Drizzle rows to strict safe numbers, UTC timestamps, hex owners and typed scopes", () => {
    const candidate = decodeBoardDiscoveryCandidate(candidateRow(), now);
    expect(candidate).toMatchObject({ id: 1, fence: 0, firstSeen: seen.toISOString(), leaseOwner: null });
    expect(boardDiscoveryCandidateStateSchema.parse(candidate)).toEqual(candidate);
    expect(decodeBoardDiscoveryMonth(monthRow(), now)).toEqual(monthRow());
    const cursor = decodeBoardDiscoveryCursor(cursorRow(), now);
    expect(cursor).toMatchObject({ scope, totalPages: 4, nextPage: 1, version: 3 });
    expect(boardDiscoveryCursorStateSchema.parse(cursor)).toEqual(cursor);
    expect(decodeBoardDiscoverySource(sourceRow(), now)).toMatchObject({
      leaseOwner: owner.toString("hex"), fence: 2, requestSequence: 4, inflightScope: scope, inflightPage: 1,
    });
    expect(boardDiscoveryScopeKey(scope)).toBe("domain:jobs.personio.de");
  });

  it("keeps unknown live counts distinct from an observed zero and supports canonical Unicode companies", () => {
    const company: BoardDiscoveryCandidateRow = {
      ...candidateRow(), source: "wikidata", provider: null, token: null, boardUrl: null,
      domain: "acme.com", name: "株式会社 Acme", entityId: "Q123", employeeCount: BigInt(0),
      liveJobCount: 0, liveJobObservedAt: now,
    };
    expect(decodeBoardDiscoveryCandidate(company, now)).toMatchObject({
      employeeCount: 0, liveJobCount: 0, liveJobObservedAt: now.toISOString(), name: "株式会社 Acme",
    });
    expect(decodeBoardDiscoveryCandidate(candidateRow(), now).liveJobCount).toBeNull();
  });

  it("rejects every unsafe BIGINT including generated IDs rather than rounding persisted authority", () => {
    for (const value of [BigInt(-1), BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1)]) {
      for (const field of ["id", "fence", "employeeCount"] as const) {
        expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), [field]: value }, now));
      }
      for (const field of ["totalPages", "nextPage", "version"] as const) {
        expectStorageFailure(() => decodeBoardDiscoveryCursor({ ...cursorRow(), [field]: value }, now));
      }
      for (const field of ["fence", "requestSequence", "inflightPage"] as const) {
        expectStorageFailure(() => decodeBoardDiscoverySource({ ...sourceRow(), [field]: value }, now));
      }
    }
    expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), id: BigInt(0) }, now));
    expect(decodeBoardDiscoveryCandidate({ ...candidateRow(), id: BigInt(Number.MAX_SAFE_INTEGER) }, now).id)
      .toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts exact decimal CAST selections while refusing malformed or overflowing values", () => {
    expect(decodeBoardDiscoveryCandidate({ ...candidateRow(), id: "9007199254740991", fence: "0" }, now).id)
      .toBe(Number.MAX_SAFE_INTEGER);
    expect(decodeBoardDiscoveryCursor({ ...cursorRow(), totalPages: "4", nextPage: "1", version: "3" }, now).nextPage).toBe(1);
    expect(decodeBoardDiscoverySource({ ...sourceRow(), fence: "2", requestSequence: "4", inflightPage: "1" }, now).fence).toBe(2);
    for (const value of ["", "01", "+1", "-1", "1.0", "1e1", " 1", "9007199254740992", "9".repeat(100)]) {
      expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), id: value }, now));
    }
    expect(boardDiscoveryCandidateStateSchema.safeParse({ ...decodeBoardDiscoveryCandidate(candidateRow(), now), id: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
  });

  it("rejects invalid or future observations and inconsistent attempt/cooldown timestamps", () => {
    for (const date of [new Date(NaN), new Date("0999-12-31T00:00:00Z"), new Date(now.getTime() + 1)]) {
      expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), lastSeen: date }, now));
    }
    for (const patch of [
      { firstSeen: now, lastSeen: seen }, { nextEligibleAt: new Date(seen.getTime() - 1) },
      { liveJobCount: 1, liveJobObservedAt: new Date(now.getTime() + 1) },
      { lastTriedMonth: "2027-01" }, { lastTriedMonth: "2026-11" },
      { outcome: "no_proof" as const, lastTriedMonth: "2026-12", nextEligibleAt: now },
    ]) expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), ...patch }, now));
    expect(decodeBoardDiscoveryCandidate({
      ...candidateRow(), outcome: "no_proof", lastTriedMonth: "2026-12", lastError: "no_proof",
      nextEligibleAt: new Date("2027-01-01T00:00:00.000Z"), fence: BigInt(1),
    }, now)).toMatchObject({ outcome: "no_proof", nextEligibleAt: "2027-01-01T00:00:00.000Z" });
    expectStorageFailure(() => decodeBoardDiscoveryCandidate(candidateRow(), new Date(NaN)));
  });

  it("rejects mixed branches, noncanonical stored identities and extra authority fields", () => {
    for (const patch of [
      { domain: "acme.com" }, { employeeCount: BigInt(1) }, { token: "other" },
      { boardUrl: "https://acme.jobs.personio.de/job/1" },
      { boardUrl: "https://acme.jobs.personio.de:443" }, { boardUrl: "http://acme.jobs.personio.de" },
      { conflictEntityId: "Q456" }, { debug: "secret SELECT body" },
    ]) expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), ...patch }, now));
    for (const patch of [{ domain: "ACME.COM" }, { name: " Acme " }, { entityId: "Q01" }]) {
      expectStorageFailure(() => decodeBoardDiscoveryCandidate({
        ...candidateRow(), source: "wikidata", provider: null, token: null, boardUrl: null,
        domain: "acme.com", name: "Acme", entityId: "Q123", ...patch,
      }, now));
    }
  });

  it("allows only a matching canonical proof tuple and requires a fenced lease during proof", () => {
    const proving: BoardDiscoveryCandidateRow = {
      ...candidateRow(), outcome: "proving", lastTriedMonth: "2026-12", fence: BigInt(1),
      leaseOwner: owner, leaseUntil: new Date(now.getTime() + 60_000),
      resolvedDomain: "acme.com", resolvedName: "Acme", proofProvider: "personio", proofToken: "acme",
      proofBoardUrl: "https://acme.jobs.personio.de",
    };
    expect(decodeBoardDiscoveryCandidate(proving, now)).toMatchObject({ outcome: "proving", resolvedDomain: "acme.com" });
    for (const patch of [
      { leaseUntil: null }, { leaseOwner: null }, { leaseOwner: Buffer.alloc(15) }, { fence: BigInt(0) },
      { resolvedName: null }, { proofBoardUrl: "https://acme.jobs.personio.com" },
      { proofToken: "other" }, { outcome: "no_proof" as const },
    ]) expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...proving, ...patch }, now));
    expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), outcome: "proven" }, now));
    expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...candidateRow(), liveJobCount: 0 }, now));
  });

  it("requires a different second identity on the same branch and invalidates conflict proof/leases", () => {
    const conflict: BoardDiscoveryCandidateRow = {
      ...candidateRow(), outcome: "identity_conflict", conflictBoardUrl: "https://acme.jobs.personio.com",
      lastError: "identity_conflict",
    };
    expect(decodeBoardDiscoveryCandidate(conflict, now).conflictBoardUrl).toBe("https://acme.jobs.personio.com");
    for (const patch of [
      { conflictBoardUrl: null }, { conflictBoardUrl: conflict.boardUrl },
      { conflictBoardUrl: "https://other.jobs.personio.com" }, { conflictBoardUrl: "https://jobs.lever.co/acme" },
      { outcome: "pending" as const }, { leaseOwner: owner, leaseUntil: now },
    ]) expectStorageFailure(() => decodeBoardDiscoveryCandidate({ ...conflict, ...patch }, now));
  });

  it("rejects unpinned counts, mismatched official collections, future months and invented scope syntax", () => {
    for (const patch of [
      { collectionId: null }, { collectionEndpoint: "https://attacker.com/index" },
      { collectionEndpoint: `${collectionEndpoint}?x=1` }, { scope: "host:jobs.personio.de" },
      { scope: "jobs.personio.de" }, { source: "wikidata" as const }, { month: "2027-01" },
      { collectionId: "CC-MAIN-2027-01", collectionEndpoint: "https://index.commoncrawl.org/CC-MAIN-2027-01-index" },
      { totalPages: null }, { nextPage: BigInt(5) }, { nextPage: BigInt(2) },
      { dataDispatches: 11 }, { retryCount: 4 }, { state: "complete" as const }, { extra: "secret" },
      { dataDispatches: 10, retryCount: 3 },
    ]) expectStorageFailure(() => decodeBoardDiscoveryCursor({ ...cursorRow(), ...patch }, now));
    expect(decodeBoardDiscoveryCursor({
      ...cursorRow(), state: "complete", nextPage: BigInt(0), totalPages: BigInt(0), dataDispatches: 0,
    }, now).state).toBe("complete");
    expectStorageFailure(() => decodeBoardDiscoveryCursor({
      ...cursorRow(), state: "complete", nextPage: BigInt(0), totalPages: BigInt(0), dataDispatches: 0, retryCount: 1,
    }, now));
    expect(decodeBoardDiscoveryCursor({
      ...cursorRow(), state: "pending", collectionId: null, collectionEndpoint: null,
      nextPage: BigInt(0), totalPages: null, dataDispatches: 0, version: BigInt(0),
    }, now).totalPages).toBeNull();
    for (const patch of [{ requestsUsed: 101 }, { month: "2026-13" }, { month: "2027-01" }, { extra: true }]) {
      expectStorageFailure(() => decodeBoardDiscoveryMonth({ ...monthRow(), ...patch }, now));
    }
  });

  it("checks source-wide inflight and lease tuples without losing expired leases or old-month backoff", () => {
    for (const patch of [
      { leaseOwner: null }, { leaseUntil: null }, { inflightScope: null }, { inflightMonth: null },
      { inflightKind: null }, { inflightPage: null }, { inflightKind: "count" as const },
      { inflightScope: "host:attacker.com" }, { inflightMonth: "2027-01" }, { requestSequence: BigInt(0) },
      { source: "wikidata" as const },
    ]) expectStorageFailure(() => decodeBoardDiscoverySource({ ...sourceRow(), ...patch }, now));
    expect(boardDiscoverySourceStateSchema.safeParse({
      ...decodeBoardDiscoverySource(sourceRow(), now), lastError: "secret SELECT body",
    }).success).toBe(false);
    const backoff = new Date("2027-01-01T12:00:00.000Z");
    expect(decodeBoardDiscoverySource({
      ...sourceRow(), leaseUntil: new Date("2026-11-30T23:59:59.000Z"), inflightMonth: "2026-11",
      backoffUntil: backoff, lastError: "http_429",
    }, now)).toMatchObject({ inflightMonth: "2026-11", backoffUntil: backoff.toISOString() });
    expectStorageFailure(() => decodeBoardDiscoverySource({
      ...sourceRow(), leaseOwner: null, leaseUntil: null, inflightMonth: null,
      inflightScope: null, inflightPage: null, inflightKind: null,
    }, new Date(NaN)));
  });
});
