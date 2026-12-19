// REACH-invite-backend (D-450 (5), D-532): the private invitation-arrival store, its strict reads and the
// fail-soft completion recorder. No real MySQL is needed here: SQL is compiled to prove parameters and order,
// and the canonical-person resolver runs the real DB helper over the in-memory drizzle client.
import { DrizzleQueryError, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { canonicalPeople, users } from "../drizzle/schema";
import type { ReachInviteArrivalEvent } from "../shared/reachInvites";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import {
  createReachInviteStore, ReachInviteStoreError, recordReachInviteArrivalSafely, recordReachInviteArrivalTx,
  type ReachInviteTx, type ReachInviteWriteTx,
} from "./reachInviteStore";
import type { ReachDb } from "./reachStore";

const dialect = new MySqlDialect();
const NOW = new Date("2026-12-15T09:30:00.000Z");
const REFERRER_EVENT: ReachInviteArrivalEvent = {
  canonicalPersonId: 42, channel: "company_coverage_invite", role: "referrer", roleEvidence: "verified_work_email",
  arrivedAt: "2026-12-15T09:30:00.000Z",
};

function writeTx(onExecute?: (call: { sql: string; params: unknown[]; index: number }) => unknown) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const tx = {
    execute: async (query: SQL) => {
      const compiled = dialect.sqlToQuery(query);
      const params = (compiled.params ?? []) as unknown[];
      const index = calls.length;
      calls.push({ sql: compiled.sql, params });
      return onExecute ? onExecute({ sql: compiled.sql, params, index }) : [{ affectedRows: 1 }];
    },
  } as unknown as ReachInviteWriteTx;
  return { tx, calls };
}

function readHarness(responses: Array<{ rows?: unknown; error?: Error }>) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let options: unknown;
  const tx = {
    execute: async (query: SQL) => {
      const compiled = dialect.sqlToQuery(query);
      queries.push({ sql: compiled.sql, params: (compiled.params ?? []) as unknown[] });
      const response = responses[queries.length - 1];
      if (!response) throw new Error("unexpected query");
      if (response.error) throw response.error;
      return [response.rows ?? [], []];
    },
  };
  const db = {
    transaction: async (run: (tx: unknown) => Promise<unknown>, config?: unknown) => { options = config; return run(tx); },
  };
  return { db: db as unknown as ReachDb, queries, options: () => options };
}

describe("recording an invitation arrival", () => {
  it("writes the channel coverage start first, then the canonical-person arrival, with no contact or query columns", async () => {
    const w = writeTx();
    expect(await recordReachInviteArrivalTx(w.tx, REFERRER_EVENT)).toBe("recorded");
    expect(w.calls).toHaveLength(2);
    expect(w.calls[0]!.sql).toContain("reachInviteChannelCoverage");
    expect(w.calls[0]!.sql).toContain("COALESCE");
    expect(w.calls[0]!.params).toEqual(["company_coverage_invite", "2026-12-15 09:30:00.000", "2026-12-15 09:30:00.000"]);
    expect(w.calls[1]!.sql).toContain("reachInviteArrivals");
    expect(w.calls[1]!.params).toEqual([42, "company_coverage_invite", "referrer", "verified_work_email", "2026-12-15 09:30:00.000"]);
    const visible = JSON.stringify(w.calls);
    for (const forbidden of ["canary@example.com", "canary-query", "203.0.113.9", "canary-token", "inviteCode", "userAgent", "@"]) {
      expect(visible).not.toContain(forbidden);
    }
  });

  it("treats a duplicate canonical person as a neutral replay, even when Drizzle wraps the driver error", async () => {
    const bareDuplicate = () => Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
    for (const makeError of [bareDuplicate, () => new DrizzleQueryError("insert into reachInviteArrivals", [], bareDuplicate())]) {
      const w = writeTx(call => { if (call.index === 1) throw makeError(); return [{ affectedRows: 1 }]; });
      expect(await recordReachInviteArrivalTx(w.tx, REFERRER_EVENT)).toBe("replayed");
      expect(w.calls).toHaveLength(2); // coverage was still committed before the deduped arrival
    }
  });

  it.each([0, 1])("wraps a driver failure at statement %i as a closed code without the raw exception", async index => {
    const w = writeTx(call => { if (call.index === index) throw new Error("SQL canary SELECT secret FROM person"); return [{ affectedRows: 1 }]; });
    const error = await recordReachInviteArrivalTx(w.tx, REFERRER_EVENT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ReachInviteStoreError);
    expect((error as ReachInviteStoreError).code).toBe("reach_invite_store_write_failed");
    expect(String(error)).not.toMatch(/canary|SELECT|person/i);
  });

  it("propagates an InnoDB deadlock (1213) unwrapped so the enclosing transaction fails instead of committing empty", async () => {
    const deadlock = Object.assign(new Error("Deadlock found"), { errno: 1213 });
    for (const thrown of [deadlock, new Error("wrapped", { cause: deadlock })]) {
      const w = writeTx(call => { if (call.index === 0) throw thrown; return [{ affectedRows: 1 }]; });
      await expect(recordReachInviteArrivalTx(w.tx, REFERRER_EVENT)).rejects.toBe(thrown);
    }
  });

  it.each([
    ["an extra query field", { ...REFERRER_EVENT, query: "canary-query" }],
    ["a mismatched role pair", { ...REFERRER_EVENT, roleEvidence: "verified_primary_email" }],
    ["a non-positive person", { ...REFERRER_EVENT, canonicalPersonId: 0 }],
    ["a non-UTC arrival time", { ...REFERRER_EVENT, arrivedAt: "2026-12-15T09:30:00Z" }],
  ])("refuses %s with a closed error before any statement", async (_label, event) => {
    const w = writeTx();
    await expect(recordReachInviteArrivalTx(w.tx, event as ReachInviteArrivalEvent)).rejects.toMatchObject({ code: "reach_invite_store_write_failed" });
    expect(w.calls).toEqual([]);
  });
});

describe("reading the weekly invitation rows", () => {
  it("reads coverage and distinct arrivals for the exact half-open UTC week in one snapshot", async () => {
    const h = readHarness([
      { rows: [
        { channel: "company_coverage_invite", coveredFrom: "2026-12-01 00:00:00.000" },
        { channel: "personal_referral_invite", coveredFrom: null },
      ] },
      { rows: [
        { channel: "company_coverage_invite", count: "2" },
        { channel: "personal_referral_invite", count: "0" },
      ] },
    ]);
    const rows = await createReachInviteStore(h.db).readWeek({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z" });
    expect(rows).toEqual({
      coverage: [
        { channel: "company_coverage_invite", coveredFrom: "2026-12-01T00:00:00.000Z" },
        { channel: "personal_referral_invite", coveredFrom: null },
      ],
      counts: [{ channel: "company_coverage_invite", count: 2 }, { channel: "personal_referral_invite", count: 0 }],
    });
    expect(h.queries).toHaveLength(2);
    expect(h.queries[0]!.sql).toContain("reachInviteChannelCoverage");
    expect(h.queries[0]!.sql).toContain("coveredFrom");
    expect(h.queries[1]!.sql).toContain("reachInviteArrivals");
    expect(h.queries[1]!.sql).toContain("GROUP BY `channel`");
    expect(h.queries[1]!.params).toEqual(["2026-12-14 00:00:00.000", "2026-12-17 12:00:00.000"]);
    expect(h.options()).toEqual({ isolationLevel: "repeatable read", withConsistentSnapshot: true });
  });

  it("returns an empty record before any arrival exists and honours the exact window at the week's first instant", async () => {
    const h = readHarness([{ rows: [] }, { rows: [] }]);
    expect(await createReachInviteStore(h.db).readWeek({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-14T00:00:00.000Z" }))
      .toEqual({ coverage: [], counts: [] });
    expect(h.queries[1]!.params).toEqual(["2026-12-14 00:00:00.000", "2026-12-14 00:00:00.000"]);
  });

  it.each([
    ["an unknown coverage channel", [{ channel: "colleague_invite", coveredFrom: null }], []],
    ["duplicate coverage channels", [{ channel: "company_coverage_invite", coveredFrom: null }, { channel: "company_coverage_invite", coveredFrom: null }], []],
    ["a malformed coverage datetime", [{ channel: "company_coverage_invite", coveredFrom: "2026-12-01T00:00:00.000" }], []],
    ["an impossible coverage day", [{ channel: "company_coverage_invite", coveredFrom: "2026-02-30 00:00:00.000" }], []],
    ["a missing coveredFrom field", [{ channel: "company_coverage_invite" }], []],
    ["a non-numeric count", [{ channel: "company_coverage_invite", coveredFrom: null }], [{ channel: "company_coverage_invite", count: "nope" }]],
    ["a negative count", [{ channel: "company_coverage_invite", coveredFrom: null }], [{ channel: "company_coverage_invite", count: "-1" }]],
    ["an unsafe count", [{ channel: "company_coverage_invite", coveredFrom: null }], [{ channel: "company_coverage_invite", count: "99999999999999999999" }]],
    ["an unknown count channel", [{ channel: "company_coverage_invite", coveredFrom: null }], [{ channel: "other", count: "1" }]],
    ["duplicate count channels", [{ channel: "company_coverage_invite", coveredFrom: null }], [{ channel: "company_coverage_invite", count: "1" }, { channel: "company_coverage_invite", count: "1" }]],
  ])("rejects %s as corrupt rather than clamping or reporting zero", async (_label, coverage, counts) => {
    const h = readHarness([{ rows: coverage }, { rows: counts }]);
    await expect(createReachInviteStore(h.db).readWeek({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z" }))
      .rejects.toMatchObject({ code: "reach_invite_store_corrupt" });
  });

  it("maps a driver failure to read_failed, preserves a corrupt error and refuses a bad window before any query", async () => {
    const failed = readHarness([{ error: new Error("SELECT canary FROM private") }, { rows: [] }]);
    const error = await createReachInviteStore(failed.db).readWeek({ weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00.000Z" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ReachInviteStoreError);
    expect((error as ReachInviteStoreError).code).toBe("reach_invite_store_read_failed");
    expect(String(error)).not.toMatch(/canary|SELECT/i);

    for (const window of [
      { weekStart: "2026-12-1", weekEndExclusive: "2026-12-17T12:00:00.000Z" },
      { weekStart: "2026-12-14", weekEndExclusive: "2026-12-17T12:00:00Z" },
      { weekStart: "2026-12-14", weekEndExclusive: "2026-12-13T23:59:59.999Z" },
    ]) {
      const h = readHarness([]);
      await expect(createReachInviteStore(h.db).readWeek(window)).rejects.toMatchObject({ code: "reach_invite_store_read_failed" });
      expect(h.queries).toEqual([]);
    }
  });
});

describe("fail-soft completion recording", () => {
  const input = { joinerUserId: 7, channel: "company_coverage_invite" as const, now: NOW };
  const makeTx = () => {
    const tx = { transaction: async (run: (nested: unknown) => Promise<unknown>) => run(tx) } as unknown as ReachInviteTx;
    return tx;
  };
  const tx = makeTx();

  it("does nothing while collection is switched off (the rollback)", async () => {
    const record = vi.fn(async () => "recorded" as const);
    const resolveCanonicalPerson = vi.fn(async () => 42);
    const captured: string[] = [];
    const result = await recordReachInviteArrivalSafely(tx, input, { enabled: () => false, record, resolveCanonicalPerson, capture: code => captured.push(code) });
    expect(result).toBe("skipped");
    expect(record).not.toHaveBeenCalled();
    expect(resolveCanonicalPerson).not.toHaveBeenCalled();
    expect(captured).toEqual([]);
  });

  it("records the canonical-person arrival with the app clock, paired role and evidence", async () => {
    const record = vi.fn(async () => "recorded" as const);
    const resolveCanonicalPerson = vi.fn(async () => 42);
    const captured: string[] = [];
    expect(await recordReachInviteArrivalSafely(tx, { joinerUserId: 7, channel: "personal_referral_invite", now: NOW }, { enabled: () => true, resolveCanonicalPerson, record, capture: code => captured.push(code) }))
      .toBe("recorded");
    expect(resolveCanonicalPerson).toHaveBeenCalledWith(tx, 7, NOW);
    expect(record).toHaveBeenCalledWith(tx, {
      canonicalPersonId: 42, channel: "personal_referral_invite", role: "seeker", roleEvidence: "verified_primary_email", arrivedAt: "2026-12-15T09:30:00.000Z",
    });
    expect(captured).toEqual([]);
  });

  it("resolves the canonical person with the shared helper, creating one for a legacy account without merging anyone", async () => {
    const memory = createInMemoryDrizzle();
    memory.reset([[users, [
      { id: 7, openId: "u7", canonicalPersonId: 42, email: "canary@example.com", suspended: false },
      { id: 8, openId: "u8", canonicalPersonId: null, email: null, suspended: false },
    ]]]);
    const record = vi.fn(async () => "recorded" as const);
    const capture = vi.fn();
    const opts = { enabled: () => true, record, capture };
    const memoryTx = memory.db as unknown as ReachInviteTx;
    expect(await recordReachInviteArrivalSafely(memoryTx, { joinerUserId: 7, channel: "company_coverage_invite", now: NOW }, opts)).toBe("recorded");
    expect(record.mock.calls[0]![1]).toMatchObject({ canonicalPersonId: 42, channel: "company_coverage_invite", role: "referrer", roleEvidence: "verified_work_email" });
    expect(await recordReachInviteArrivalSafely(memoryTx, { joinerUserId: 8, channel: "company_coverage_invite", now: NOW }, opts)).toBe("recorded");
    const created = memory.rows(canonicalPeople).length === 1 ? memory.rows(canonicalPeople)[0] : undefined;
    expect(created).toBeDefined();
    const legacyUser = memory.rows(users).find(row => row.id === 8);
    expect(legacyUser?.canonicalPersonId).toBe(created?.id);
    expect(record.mock.calls[1]![1]).toMatchObject({ canonicalPersonId: created?.id });
    expect(JSON.stringify(capture.mock.calls)).not.toMatch(/canary|@example/);
  });

  it("reports a closed code and skips when the canonical person cannot be resolved", async () => {
    for (const resolveCanonicalPerson of [
      vi.fn(async () => { throw new Error("SELECT canary person"); }),
      vi.fn(async () => 0),
      vi.fn(async () => Number.NaN),
    ]) {
      const record = vi.fn(async () => "recorded" as const);
      const captured: string[] = [];
      expect(await recordReachInviteArrivalSafely(tx, input, { enabled: () => true, resolveCanonicalPerson, record, capture: code => captured.push(code) })).toBe("skipped");
      expect(record).not.toHaveBeenCalled();
      expect(captured).toEqual(["reach_invite_person_unavailable"]);
    }
  });

  it("reports a closed code and skips on an invalid channel or clock with no identity text captured", async () => {
    for (const bad of [
      { joinerUserId: 7, channel: "colleague_invite" as never, now: NOW },
      { joinerUserId: 7, channel: "company_coverage_invite" as const, now: new Date(Number.NaN) },
    ]) {
      const record = vi.fn(async () => "recorded" as const);
      const captured: string[] = [];
      expect(await recordReachInviteArrivalSafely(tx, bad, { enabled: () => true, resolveCanonicalPerson: async () => 42, record, capture: code => captured.push(code) })).toBe("skipped");
      expect(record).not.toHaveBeenCalled();
      expect(captured).toEqual(["reach_invite_unexpected"]);
    }
  });

  it("reports only a closed write failure code when the store write fails, and never breaks the completion", async () => {
    for (const [thrown, expected] of [
      [new ReachInviteStoreError("reach_invite_store_write_failed"), "reach_invite_store_write_failed"],
      [new Error("SQL canary SELECT secret"), "reach_invite_unexpected"],
    ] as const) {
      const captured: string[] = [];
      const record = vi.fn(async () => { throw thrown; });
      const result = await recordReachInviteArrivalSafely(tx, input, { enabled: () => true, resolveCanonicalPerson: async () => 42, record, capture: code => captured.push(code) });
      expect(result).toBe("skipped");
      expect(captured).toEqual([expected]);
      expect(captured.join(" ")).not.toMatch(/canary|SELECT|@/);
    }
  });

  it("propagates a deadlock or transaction-level failure instead of reporting a rolled-back completion as done", async () => {
    const deadlock = Object.assign(new Error("Deadlock found"), { errno: 1213 });
    const captured: string[] = [];
    const record = vi.fn(async () => { throw deadlock; });
    await expect(recordReachInviteArrivalSafely(tx, input, { enabled: () => true, resolveCanonicalPerson: async () => 42, record, capture: code => captured.push(code) }))
      .rejects.toBe(deadlock);
    expect(captured).toEqual([]);
  });

  it("passes through the store's replay result without alerting", async () => {
    const captured: string[] = [];
    const result = await recordReachInviteArrivalSafely(tx, input, {
      enabled: () => true, resolveCanonicalPerson: async () => 42, record: async () => "replayed", capture: code => captured.push(code),
    });
    expect(result).toBe("replayed");
    expect(captured).toEqual([]);
  });
});
