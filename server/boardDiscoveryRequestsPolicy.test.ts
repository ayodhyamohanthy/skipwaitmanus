import { describe, expect, it } from "vitest";
import {
  boardDiscoveryCursorStateSchema, boardDiscoveryMonthStateSchema, boardDiscoverySourceStateSchema,
  type BoardDiscoveryCursorState, type BoardDiscoveryMonthState, type BoardDiscoverySourceState,
} from "./boardDiscoveryRows";
import {
  boardDiscoveryCommitPageInputSchema, boardDiscoveryReserveRequestInputSchema,
  type BoardDiscoveryCommitPageInput, type BoardDiscoveryRequest, type BoardDiscoveryReserveRequestInput,
} from "./boardDiscoveryStoreContracts";
import {
  completeBoardDiscoveryRequest, failBoardDiscoveryRequest, reserveBoardDiscoveryRequest,
  type BoardDiscoveryRequestStates,
} from "./boardDiscoveryRequestsPolicy";

const now = "2026-12-12T12:00:00.000Z";
const owner = "0123456789abcdef0123456789abcdef";
const scope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collection = { id: "CC-MAIN-2026-47", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" };
const zero = { inserted: 0, refreshed: 0, conflicted: 0 };
const later = (at: string, milliseconds: number) => new Date(Date.parse(at) + milliseconds).toISOString();
function states(patch: { source?: Partial<BoardDiscoverySourceState>; budget?: Partial<BoardDiscoveryMonthState>; cursor?: Partial<BoardDiscoveryCursorState> } = {}): BoardDiscoveryRequestStates {
  return {
    source: boardDiscoverySourceStateSchema.parse({ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: 0,
      nextDispatchAt: now, backoffUntil: null, requestSequence: 0, inflightMonth: null, inflightScope: null,
      inflightKind: null, inflightPage: null, lastError: null, ...patch.source }),
    budget: boardDiscoveryMonthStateSchema.parse({ source: "common_crawl", month: "2026-12", requestsUsed: 0, ...patch.budget }),
    cursor: boardDiscoveryCursorStateSchema.parse({ source: "common_crawl", month: "2026-12", scope,
      collectionId: null, collectionEndpoint: null, totalPages: null, nextPage: 0, dataDispatches: 0,
      retryCount: 0, version: 0, state: "pending", ...patch.cursor }),
  };
}
function input(rows: BoardDiscoveryRequestStates, at = now): BoardDiscoveryReserveRequestInput {
  const cursor = rows.cursor;
  const common = { source: cursor.source, month: cursor.month, scope: cursor.scope, owner, now: at, cursorVersion: cursor.version };
  return boardDiscoveryReserveRequestInputSchema.parse(cursor.collectionId === null
    ? { ...common, kind: "metadata", collection: null, page: null, totalPages: null }
    : { ...common, kind: cursor.totalPages === null ? "count" : "page", collection: { id: cursor.collectionId, endpoint: cursor.collectionEndpoint },
      page: cursor.totalPages === null ? null : cursor.nextPage, totalPages: cursor.totalPages });
}
function reserve(rows = states(), at = now) {
  const outcome = reserveBoardDiscoveryRequest(input(rows, at), rows.source, rows.budget, rows.cursor, at);
  expect(outcome.result.status).toBe("reserved");
  if (outcome.result.status !== "reserved" || outcome.next === null) throw new Error("Expected reservation");
  return { request: outcome.result.request, rows: outcome.next };
}
function finish(request: BoardDiscoveryRequest, rows: BoardDiscoveryRequestStates, result: BoardDiscoveryCommitPageInput["result"], at = later(request.reservedAt, 1_000)) {
  return completeBoardDiscoveryRequest(boardDiscoveryCommitPageInputSchema.parse({ request, now: at, result }), rows.source, rows.budget, rows.cursor, at, zero);
}
function failure(request: BoardDiscoveryRequest, rows: BoardDiscoveryRequestStates, at = later(request.reservedAt, 1_000)) {
  return failBoardDiscoveryRequest({ request, now: at, code: "network", retryAfter: null }, rows.source, rows.budget, rows.cursor, at);
}
function pageStates(patch: Partial<BoardDiscoveryCursorState> = {}, used = 20) {
  return states({ source: { requestSequence: used, fence: 3 }, budget: { requestsUsed: used }, cursor: {
    collectionId: collection.id, collectionEndpoint: collection.endpoint, totalPages: 20,
    nextPage: 5, dataDispatches: 5, version: 10, state: "reading", ...patch,
  } });
}

describe("board discovery pure request policy", () => {
  it("consumes metadata before dispatch and fences a second worker using the same snapshot", () => {
    const initial = states(); const { request, rows } = reserve(initial);
    expect(request).toMatchObject({ kind: "metadata", requestsUsed: 1, attempt: 1, sourceFence: 1, sequence: 1, cursorVersion: 1, dataDispatches: 0 });
    expect(request.expiresAt).toBe(later(now, 60_000));
    expect(rows.source.nextDispatchAt).toBe(later(now, 5_000));
    expect(initial.budget.requestsUsed).toBe(0);
    const second = reserveBoardDiscoveryRequest(input(initial), rows.source, rows.budget, rows.cursor, now);
    expect(second.result.status).toBe("stale"); expect(second.next).toBeNull();
    expect(reserveBoardDiscoveryRequest(input(rows), rows.source, rows.budget, rows.cursor, now).result)
      .toEqual({ status: "busy", retryAt: request.expiresAt });
  });

  it("requires the exact locked next step, source, month, scope, version and collection/count", () => {
    const rows = pageStates(); const expected = input(rows);
    const other = { id: "CC-MAIN-2026-43", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-43-index" };
    for (const wrong of [
      { ...expected, cursorVersion: rows.cursor.version - 1 }, { ...expected, scope: { host: "jobs.lever.co", matchType: "host" } },
      { ...expected, kind: "metadata", page: null, collection: null, totalPages: null },
      { ...expected, kind: "count", page: null, totalPages: null },
      { ...expected, page: 4 }, { ...expected, totalPages: 21 }, { ...expected, collection: other },
    ]) {
      const outcome = reserveBoardDiscoveryRequest(boardDiscoveryReserveRequestInputSchema.parse(wrong), rows.source, rows.budget, rows.cursor, now);
      expect(outcome.result.status).toBe("stale"); expect(outcome.next).toBeNull();
    }
    expect(reserveBoardDiscoveryRequest(expected, rows.source, { ...rows.budget, month: "2026-11" }, rows.cursor, now).result.status).toBe("stale");
    expect(reserveBoardDiscoveryRequest(expected, { ...rows.source, source: "wikidata" }, rows.budget, rows.cursor, now).result.status).toBe("stale");
  });

  it("refuses a wrong next step before writing expired-lease recovery", () => {
    const { request, rows } = reserve(pageStates()); const at = request.expiresAt;
    const wrong = boardDiscoveryReserveRequestInputSchema.parse({ ...input(rows, at), kind: "count", page: null, totalPages: null });
    const outcome = reserveBoardDiscoveryRequest(wrong, rows.source, rows.budget, rows.cursor, at);
    expect(outcome.result.status).toBe("stale"); expect(outcome.next).toBeNull();
  });

  it("grants only the final monthly slot and records its cap on the next scope", () => {
    const initial = states({ source: { requestSequence: 99 }, budget: { requestsUsed: 99 } });
    const { request, rows } = reserve(initial);
    expect(request.requestsUsed).toBe(100);
    const completed = finish(request, rows, { kind: "metadata", collection });
    if (completed.next === null) throw new Error("Expected completion");
    const next = completed.next; const at = later(now, 6_000);
    const capped = reserveBoardDiscoveryRequest(input(next, at), next.source, next.budget, next.cursor, at);
    expect(capped.result).toMatchObject({ status: "capped", limit: "monthly_requests" });
    expect(capped.next?.cursor.state).toBe("capped"); expect(capped.next?.budget.requestsUsed).toBe(100);
  });

  it("counts page retries toward the ten-dispatch ceiling without advancing a failed page", () => {
    const { request, rows } = reserve(pageStates({ dataDispatches: 9, retryCount: 1, state: "source_unavailable" }));
    expect(request).toMatchObject({ dataDispatches: 10, attempt: 2, page: 5 });
    const failed = failure(request, rows);
    if (failed.next === null || failed.result.status !== "recorded") throw new Error("Expected recorded failure");
    const next = failed.next; const at = failed.result.backoffUntil;
    const outcome = reserveBoardDiscoveryRequest(input(next, at), next.source, next.budget, next.cursor, at);
    expect(outcome.result).toMatchObject({ status: "capped", limit: "scope_pages" });
    expect(outcome.next?.cursor).toMatchObject({ nextPage: 5, dataDispatches: 10, retryCount: 2, state: "capped" });
  });

  it("allows three step attempts including the first, budgets every retry, then persists capped", () => {
    let rows = states(); let at = now;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const reserved = reserve(rows, at);
      expect(reserved.request).toMatchObject({ attempt, requestsUsed: attempt, sequence: attempt });
      const failed = failure(reserved.request, reserved.rows);
      if (failed.next === null || failed.result.status !== "recorded") throw new Error("Expected failure");
      rows = failed.next; at = failed.result.backoffUntil;
    }
    const capped = reserveBoardDiscoveryRequest(input(rows, at), rows.source, rows.budget, rows.cursor, at);
    expect(capped.result).toMatchObject({ status: "capped", limit: "step_attempts" });
    expect(capped.next?.cursor).toMatchObject({ retryCount: 3, state: "capped" });
    expect(capped.next?.budget.requestsUsed).toBe(3);
  });

  it("pins metadata then the count, resetting attempts separately for each step", () => {
    const metadata = reserve(states({ cursor: { retryCount: 2 }, source: { requestSequence: 2 }, budget: { requestsUsed: 2 } }));
    const committed = finish(metadata.request, metadata.rows, { kind: "metadata", collection });
    expect(committed.result.status).toBe("committed");
    expect(committed.next?.cursor).toMatchObject({ collectionId: collection.id, totalPages: null, nextPage: 0, retryCount: 0, version: 2, state: "pending" });
    if (committed.next === null) throw new Error("Expected metadata");
    const count = reserve(committed.next, later(now, 6_000));
    expect(count.request).toMatchObject({ kind: "count", attempt: 1, requestsUsed: 4 });
    const counted = finish(count.request, count.rows, { kind: "count", count: { pages: 2, blocks: 2, pageSize: 1 } });
    expect(counted.next?.cursor).toMatchObject({ totalPages: 2, nextPage: 0, state: "reading", retryCount: 0 });
  });

  it("distinguishes zero known pages from an unknown count and completes only traversal", () => {
    const countRows = states({ cursor: { collectionId: collection.id, collectionEndpoint: collection.endpoint } });
    const count = reserve(countRows);
    const empty = finish(count.request, count.rows, { kind: "count", count: { pages: 0, blocks: 0, pageSize: 1 } });
    expect(empty.next?.cursor).toMatchObject({ totalPages: 0, nextPage: 0, state: "complete" });
    const page = reserve(pageStates({ totalPages: 7 }));
    const advanced = finish(page.request, page.rows, { kind: "page", candidates: [] });
    expect(advanced.next?.cursor).toMatchObject({ nextPage: 6, state: "reading", retryCount: 0 });
    if (advanced.next === null) throw new Error("Expected page advancement");
    const finalPage = reserve(advanced.next, later(now, 6_000));
    expect(finish(finalPage.request, finalPage.rows, { kind: "page", candidates: [] }).next?.cursor)
      .toMatchObject({ nextPage: 7, state: "complete" });
  });

  it("waits five seconds after the response and preserves a longer source backoff", () => {
    const { request, rows } = reserve(); const responseAt = later(now, 40_000);
    const committed = finish(request, { ...rows, source: { ...rows.source, backoffUntil: later(now, 120_000) } }, { kind: "metadata", collection }, responseAt);
    expect(committed.next?.source).toMatchObject({ leaseOwner: null, inflightKind: null, nextDispatchAt: later(responseAt, 5_000), backoffUntil: later(now, 120_000), fence: 1, requestSequence: 1 });
    const ordinary = finish(request, rows, { kind: "metadata", collection }, responseAt);
    if (ordinary.next === null) throw new Error("Expected completion");
    const at = later(responseAt, 4_999); const next = ordinary.next;
    expect(reserveBoardDiscoveryRequest(input(next, at), next.source, next.budget, next.cursor, at).result)
      .toEqual({ status: "backoff", retryAt: later(responseAt, 5_000) });
  });

  it.each(["http_403", "http_429", "http_503", "invalid_schema", "network"] as const)("records %s with the required cooldown and exact failure replay", code => {
    const { request, rows } = reserve(); const at = later(now, 1_000);
    const retryAfter = later(at, code === "http_403" || code === "http_429" ? 172_800_000 : 7_200_000);
    const operation = { request, now: at, code, retryAfter };
    const failed = failBoardDiscoveryRequest(operation, rows.source, rows.budget, rows.cursor, at);
    expect(failed.result).toMatchObject({ status: "recorded", backoffUntil: retryAfter });
    expect(failed.next?.cursor).toMatchObject({ state: "source_unavailable", nextPage: 0, retryCount: 1, version: 2 });
    expect(failed.next?.source).toMatchObject({ leaseOwner: null, inflightKind: null, lastError: code, backoffUntil: retryAfter });
    if (failed.next === null) throw new Error("Expected source failure");
    const next = failed.next;
    expect(failBoardDiscoveryRequest(operation, next.source, next.budget, next.cursor, later(now, 90_000)).result.status).toBe("replay");
    expect(failBoardDiscoveryRequest({ ...operation, code: code === "network" ? "http_503" : "network" }, next.source, next.budget, next.cursor, at).result.status).toBe("stale");
    expect(finish(request, next, { kind: "metadata", collection }).result.status).toBe("stale");
  });

  it.each(["network", "http_403", "http_429", "http_503"] as const)("enforces %s minimum backoff without Retry-After", code => {
    const { request, rows } = reserve(); const at = later(now, 1_000);
    const outcome = failBoardDiscoveryRequest({ request, now: at, code, retryAfter: null }, rows.source, rows.budget, rows.cursor, at);
    expect(outcome.result).toMatchObject({ status: "recorded", backoffUntil: later(at, code === "http_403" || code === "http_429" ? 86_400_000 : 3_600_000) });
  });

  it("replays an exact committed result even after expiry, never a later version or different position", () => {
    const { request, rows } = reserve(); const success = { kind: "metadata", collection } as const;
    const committed = finish(request, rows, success);
    if (committed.next === null) throw new Error("Expected completion");
    const next = committed.next;
    const replay = finish(request, next, success, later(now, 90_000));
    expect(replay.result).toMatchObject({ status: "replay", counts: zero }); expect(replay.next).toBeNull();
    expect(failure(request, next).result.status).toBe("stale");
    for (const changed of [
      { ...next, cursor: { ...next.cursor, version: next.cursor.version + 1 } },
      { ...next, source: { ...next.source, requestSequence: next.source.requestSequence + 1 } },
      { ...next, source: { ...next.source, fence: next.source.fence + 1 } },
    ]) expect(finish(request, changed, success).result.status).toBe("stale");
    expect(finish(request, next, { kind: "metadata", collection: { id: "CC-MAIN-2026-43", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-43-index" } }).result.status).toBe("stale");
    expect(finish(request, rows, success, request.expiresAt).result.status).toBe("stale");
  });

  it("matches durable zero-count replay and refuses page replay without an immutable batch receipt", () => {
    const count = reserve(states({ cursor: { collectionId: collection.id, collectionEndpoint: collection.endpoint } }));
    const zeroCount = { kind: "count", count: { pages: 0, blocks: 0, pageSize: 1 } } as const;
    const counted = finish(count.request, count.rows, zeroCount);
    if (counted.next === null) throw new Error("Expected count");
    expect(finish(count.request, counted.next, zeroCount, later(now, 90_000)).result.status).toBe("replay");
    expect(finish(count.request, counted.next, { kind: "count", count: { pages: 1, blocks: 1, pageSize: 1 } }).result.status).toBe("stale");
    const page = reserve(pageStates()); const result = { kind: "page", candidates: [] } as const;
    const done = finish(page.request, page.rows, result);
    if (done.next === null) throw new Error("Expected page");
    expect(finish(page.request, done.next, result, later(now, 90_000)).result.status).toBe("stale");
    expect(finish(page.request, { ...done.next, cursor: { ...done.next.cursor, nextPage: 5 } }, result).result.status).toBe("stale");
  });

  it("recovers an expired unknown send only after both safety gap and an hour from lease expiry", () => {
    const { request, rows } = reserve(); const cooldown = later(request.expiresAt, 3_600_000);
    for (const at of [request.expiresAt, later(request.expiresAt, 4_999), later(cooldown, -1)]) {
      const outcome = reserveBoardDiscoveryRequest(input(rows, at), rows.source, rows.budget, rows.cursor, at);
      expect(outcome.result).toEqual({ status: "backoff", retryAt: cooldown });
      expect(outcome.next?.source.backoffUntil).toBe(cooldown);
      expect(outcome.next?.budget.requestsUsed).toBe(1);
    }
    const retry = reserve(rows, cooldown);
    expect(retry.request).toMatchObject({ sequence: 2, sourceFence: 2, attempt: 2, requestsUsed: 2 });
    expect(finish(request, retry.rows, { kind: "metadata", collection }).result.status).toBe("stale");
  });

  it("keeps source backoff across midnight/month rollover and rejects a clock crossing month after locks", () => {
    const observed = "2026-12-31T23:59:59.000Z"; const fresh = "2027-01-01T00:00:00.000Z";
    const initial = states(); const crossed = reserveBoardDiscoveryRequest(input(initial, observed), initial.source, initial.budget, initial.cursor, fresh);
    expect(crossed.result.status).toBe("stale"); expect(crossed.next).toBeNull();
    const cooldown = "2027-01-01T01:00:00.000Z";
    const january = states({ source: { backoffUntil: cooldown }, budget: { month: "2027-01" }, cursor: { month: "2027-01" } });
    expect(reserveBoardDiscoveryRequest(input(january, fresh), january.source, january.budget, january.cursor, fresh).result)
      .toEqual({ status: "backoff", retryAt: cooldown });
    const pending = reserve(states(), observed);
    const current = { ...january, source: pending.rows.source };
    expect(reserveBoardDiscoveryRequest(input(current, fresh), current.source, current.budget, current.cursor, fresh).result.status).toBe("busy");
    const expired = later(pending.request.expiresAt, 1);
    expect(reserveBoardDiscoveryRequest(input(current, expired), current.source, current.budget, current.cursor, expired).result)
      .toEqual({ status: "backoff", retryAt: later(pending.request.expiresAt, 3_600_000) });
  });

  it("uses the fresh clock for leases, refuses a backward clock and fails closed on unsafe state", () => {
    const rows = states(); const fresh = later(now, 20_000);
    const outcome = reserveBoardDiscoveryRequest(input(rows), rows.source, rows.budget, rows.cursor, fresh);
    expect(outcome.result).toMatchObject({ status: "reserved", request: { reservedAt: fresh, expiresAt: later(fresh, 60_000) } });
    for (const at of ["", "invalid"]) expect(reserveBoardDiscoveryRequest(input(rows), rows.source, rows.budget, rows.cursor, at).result.status).toBe("invalid_input");
    expect(reserveBoardDiscoveryRequest(input(rows), rows.source, rows.budget, rows.cursor, later(now, -1)).result.status).toBe("stale");
    for (const source of [{ ...rows.source, fence: Number.MAX_SAFE_INTEGER }, { ...rows.source, requestSequence: Number.MAX_SAFE_INTEGER }, { ...rows.source, nextDispatchAt: "" }]) {
      const rejected = reserveBoardDiscoveryRequest(input(rows), source, rows.budget, rows.cursor, now);
      expect(rejected.result.status).toBe("storage_error"); expect(rejected.next).toBeNull();
    }
    const fullVersion = { ...rows.cursor, version: Number.MAX_SAFE_INTEGER };
    expect(reserveBoardDiscoveryRequest({ ...input(rows), cursorVersion: fullVersion.version }, rows.source, rows.budget, fullVersion, now).result.status).toBe("storage_error");
  });

  it("rechecks receipt counters and the fresh lease boundary before any success or failure", () => {
    const { request, rows } = reserve(); const result = { kind: "metadata", collection } as const;
    const success = { request, now: later(now, 1_000), result };
    const failure = { request, now: success.now, code: "network", retryAfter: null } as const;
    for (const fresh of [now, request.expiresAt, later(request.expiresAt, 1)]) {
      expect(completeBoardDiscoveryRequest(success, rows.source, rows.budget, rows.cursor, fresh, zero).result.status).toBe("stale");
      expect(failBoardDiscoveryRequest(failure, rows.source, rows.budget, rows.cursor, fresh).result.status).toBe("stale");
    }
    for (const changed of [
      { ...rows, source: { ...rows.source, fence: request.sourceFence + 1 } },
      { ...rows, source: { ...rows.source, requestSequence: request.sequence + 1 } },
      { ...rows, budget: { ...rows.budget, requestsUsed: request.requestsUsed + 1 } },
      { ...rows, cursor: { ...rows.cursor, version: request.cursorVersion + 1 } },
    ]) expect(finish(request, changed, result).result.status).toBe("stale");
    expect(completeBoardDiscoveryRequest(success, rows.source, rows.budget, rows.cursor, success.now, { inserted: 1, refreshed: 0, conflicted: 0 }).result.status).toBe("invalid_input");
  });

  it("preserves longer crash/failure backoff and refuses unprovable failure replay", () => {
    const { request, rows } = reserve(); const longer = later(now, 172_800_000);
    const waiting = { ...rows.source, backoffUntil: longer };
    const at = request.expiresAt;
    expect(reserveBoardDiscoveryRequest(input(rows, at), waiting, rows.budget, rows.cursor, at).result)
      .toEqual({ status: "backoff", retryAt: longer });
    const failed = failure(request, { ...rows, source: waiting });
    expect(failed.next?.source.backoffUntil).toBe(longer);
    if (failed.next === null) throw new Error("Expected failure");
    expect(failure(request, failed.next).result.status).toBe("stale");
  });
});
