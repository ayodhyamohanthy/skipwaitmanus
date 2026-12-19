import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { getTableName } from "drizzle-orm";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { referralOutcomeReports, referralRequests } from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import {
  canonicalReferralOutcomeBody, referralOutcomeRecordSchema, referralOutcomeWriteSchema, type ReferralOutcomeRecord,
} from "../shared/referralOutcomes";
import { SCHEDULED_JOB_NAMES } from "../shared/scheduledJobs";
import type { OutcomeEligibilityFacts, OutcomeRequestRow } from "./referralOutcomeEligibility";
import {
  classifyReferralOutcomeWrite, createReferralOutcomeStore, decodeReferralOutcomeRecord, isReferralOutcomeRetryableConflict,
  shouldNotifyOutcomeReferrer, type ReferralOutcomeRow,
} from "./referralOutcomeStore";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const eligibilityLoader = vi.fn();
vi.mock("./referralOutcomeEligibility", async importOriginal => {
  const actual = await importOriginal<typeof import("./referralOutcomeEligibility")>();
  return { ...actual, loadReferralOutcomeEligibilityFacts: (...args: unknown[]) => eligibilityLoader(...args) };
});

const TABLE = "referralOutcomeReports";
const migration = readFileSync(new URL("../drizzle/deploy/0145_referral_outcomes.sql", import.meta.url), "utf8");
const operationId = "f31f8692-9be2-4a12-b130-d714c62fe798";
const createdAt = "2026-12-01T12:00:00.000Z";
const bodyHash = "a".repeat(64);

const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2
  ? part : part.replaceAll("`", "").replace(/_utf8mb4/g, "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").toLowerCase()).join("").trim();
function clauses(text: string): string[] {
  const result: string[] = [];
  let start = 0, depth = 0, quoted = false;
  for (let position = 0; position < text.length; position += 1) {
    const character = text[position];
    if (character === "'") {
      if (quoted && text[position + 1] === "'") { position += 1; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) { result.push(text.slice(start, position).trim()); start = position + 1; }
    }
  }
  result.push(text.slice(start).trim());
  return result.map(normalize);
}
function migratedClauses(table: string): string[] {
  const definition = migration.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)^\\)`, "m"))?.[1];
  if (!definition) throw new Error(`Missing immutable 0145 declaration: ${table}`);
  return clauses(definition);
}

describe("referralOutcomeReports exact 0145 schema and readiness metadata", () => {
  it("implements every migrated column, default, key, foreign key and check exactly", () => {
    const expected = migratedClauses(TABLE);
    const config = getTableConfig(referralOutcomeReports);
    expect(getTableName(referralOutcomeReports)).toBe(TABLE);
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      definition += column.notNull ? " NOT NULL" : " NULL";
      if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
      if (column.default !== undefined) {
        const value = column.default === false ? "0" : column.default === true ? "1" : typeof column.default === "string" ? `'${column.default}'` : String(column.default);
        definition += ` DEFAULT ${value}`;
      }
      return normalize(definition.replace(/\bboolean\b/g, "tinyint(1)"));
    });
    expect(definitions).toEqual(expected.filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
    const indexes = [
      ...config.columns.filter(column => column.primary).map(column => normalize(`PRIMARY KEY (${column.name})`)),
      ...config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
        if (column.name === undefined) throw new Error("Expected a plain column index");
        return column.name;
      }).join(",")})`)),
    ].sort();
    expect(indexes).toEqual(expected.filter(clause => /^(primary key|unique key|key )/.test(clause)).sort());
    const foreignKeys = config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("cascade");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE CASCADE`);
    }).sort();
    expect(foreignKeys).toEqual(expected.filter(clause => clause.includes(" foreign key")).sort());
    const dialect = new MySqlDialect();
    const checks = config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort();
    expect(checks).toEqual(expected.filter(clause => clause.includes(" check(")).map(clause => clause.replace(/enforced$/, "")).sort());
  });

  it("registers the table, columns, indexes and foreign keys with schemaReconcile", () => {
    expect(DESIRED_TABLES.some(item => item.table === TABLE)).toBe(true);
    const desiredSql = DESIRED_TABLES.find(item => item.table === TABLE)?.createSql ?? "";
    expect(clauses(desiredSql.slice(desiredSql.indexOf("(") + 1, desiredSql.lastIndexOf(")"))))
      .toEqual(migratedClauses(TABLE));
    expect(DESIRED_COLUMNS.filter(item => item.table === TABLE).map(item => normalize(`${item.column} ${item.definition}`)))
      .toEqual(migratedClauses(TABLE).filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
    expect(DESIRED_INDEXES.filter(item => item.table === TABLE).map(item => normalize(`${item.nonUnique ? "KEY" : item.name === "PRIMARY" ? "PRIMARY KEY" : "UNIQUE KEY"} ${item.name === "PRIMARY" ? "" : item.name} (${item.columns})`)).sort())
      .toEqual(migratedClauses(TABLE).filter(clause => /^(primary key|unique key|key )/.test(clause)).map(clause => {
        const primary = clause.match(/^primary key\((.+)\)$/);
        if (primary) return normalize(`PRIMARY KEY (${primary[1]})`);
        const match = clause.match(/^(unique key|key) (\w+)\((.+)\)$/);
        if (!match) throw new Error(`Unrecognized migrated index: ${clause}`);
        return normalize(`${match[1].toUpperCase()} ${match[2]} (${match[3]})`);
      }).sort());
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === TABLE).map(item => `${item.column}->${item.referencedTable}.${item.referencedColumn}`).sort())
      .toEqual(["acceptEventId->referralTransitionEvents.id", "actorUserId->users.id", "reporterPersonId->canonicalPeople.id", "requestId->referralRequests.id"]);
  });
});

const record = (patch: Partial<ReferralOutcomeRecord> = {}): ReferralOutcomeRecord => referralOutcomeRecordSchema.parse({
  id: 1, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71,
  reporterRole: "seeker", operationId, bodyHash, revision: 1, value: "interview",
  shareWithPartner: true, includeInCompanyCounts: false, createdAt, ...patch,
});
const write = (patch: Partial<{ expectedRevision: number; value: "interview" | null }> = {}) => referralOutcomeWriteSchema.parse({
  operationId, expectedRevision: 0, value: "interview", shareWithPartner: patch.value !== null, includeInCompanyCounts: false, ...patch,
});

describe("referral outcome write classification and replay", () => {
  const binding = (input = write()) => ({
    requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71,
    reporterRole: "seeker" as const, input,
  });

  it("appends the next revision and rejects a stale expected revision with only the current revision", () => {
    expect(classifyReferralOutcomeWrite({ existingOperation: null, latestRevision: 0, binding: binding(), bodyHash }))
      .toEqual({ action: "append", revision: 1 });
    expect(classifyReferralOutcomeWrite({ existingOperation: null, latestRevision: 2, binding: binding(), bodyHash }))
      .toEqual({ action: "revision_conflict", revision: 2 });
    expect(classifyReferralOutcomeWrite({ existingOperation: null, latestRevision: 2147483647, binding: binding({ expectedRevision: 2147483647 }), bodyHash }))
      .toEqual({ action: "unavailable" });
  });

  it("replays the immutable original result, including removals, without resetting corrections", () => {
    const replay = classifyReferralOutcomeWrite({ existingOperation: record(), latestRevision: 4, binding: binding(), bodyHash });
    expect(replay).toEqual({
      action: "replay",
      result: {
        report: { value: "interview", revision: 1, updatedAt: createdAt, shareWithPartner: true, includeInCompanyCounts: false },
        revision: 1, replayed: true,
      },
    });
    const removed = record({ value: null, shareWithPartner: false, includeInCompanyCounts: false, revision: 3 });
    expect(classifyReferralOutcomeWrite({ existingOperation: removed, latestRevision: 5, binding: binding(write({ expectedRevision: 2, value: null })), bodyHash }))
      .toEqual({ action: "replay", result: { report: null, revision: 3, replayed: true } });
  });

  it.each([
    { name: "body hash", patch: { bodyHash: "b".repeat(64) } },
    { name: "request", patch: { requestId: 20 } },
    { name: "epoch", patch: { acceptEventId: 30 } },
    { name: "person", patch: { reporterPersonId: 8 } },
    { name: "account", patch: { actorUserId: 72 } },
    { name: "role", patch: { reporterRole: "referrer" as const } },
    { name: "operation", patch: { operationId: "a31f8692-9be2-4a12-b130-d714c62fe798" } },
  ])("refuses changed $name on the same operation id", ({ patch }) => {
    const existing = record(patch);
    expect(classifyReferralOutcomeWrite({ existingOperation: existing, latestRevision: 1, binding: binding(), bodyHash }))
      .toEqual({ action: "operation_conflict" });
  });

  it("decodes stored rows strictly and rejects an invalid timestamp", () => {
    const row = {
      id: 5, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71,
      reporterRole: "seeker" as const, operationId, bodyHash, revision: 2, value: "interview" as const,
      shareWithPartner: false, includeInCompanyCounts: false, createdAt: new Date(createdAt),
    };
    expect(decodeReferralOutcomeRecord(row)).toEqual(record({ id: 5, revision: 2, shareWithPartner: false }));
    expect(() => decodeReferralOutcomeRecord({ ...row, createdAt: new Date("not-a-date") })).toThrow();
  });

  it("recognises nested mysql duplicate-key and lock conflict failures for the bounded retry", () => {
    expect(isReferralOutcomeRetryableConflict({ cause: { code: "ER_DUP_ENTRY" } })).toBe(true);
    expect(isReferralOutcomeRetryableConflict({ cause: { errno: 1062 } })).toBe(true);
    expect(isReferralOutcomeRetryableConflict({ cause: { code: "ER_LOCK_DEADLOCK" } })).toBe(true);
    expect(isReferralOutcomeRetryableConflict({ cause: { errno: 1213 } })).toBe(true);
    expect(isReferralOutcomeRetryableConflict(new Error("other"))).toBe(false);
  });
});

describe("referral outcome store fail-closed boundaries", () => {
  it("rejects invalid reads and writes before touching the database", async () => {
    const database = vi.fn(async () => null);
    const store = createReferralOutcomeStore({ database });
    await expect(store.read({ requestId: 0, actorUserId: 7 })).resolves.toEqual({ ok: false, error: "invalid_input" });
    await expect(store.write({ requestId: 19, actorUserId: 7, input: { ...write(), extra: "private" } as never }))
      .resolves.toEqual({ ok: false, error: "invalid_input" });
    expect(database).not.toHaveBeenCalled();
  });

  it("returns unavailable, never an empty success, when the database is missing", async () => {
    const store = createReferralOutcomeStore({ database: async () => null });
    await expect(store.read({ requestId: 19, actorUserId: 7 })).resolves.toEqual({ ok: false, error: "temporarily_unavailable" });
    await expect(store.write({ requestId: 19, actorUserId: 7, input: write() })).resolves.toEqual({ ok: false, error: "temporarily_unavailable" });
  });
});

function eligibilityFacts(over: Partial<OutcomeEligibilityFacts> = {}): OutcomeEligibilityFacts {
  return {
    request: { id: 19, jobId: 5, jobSeekerId: 11, referrerId: 21, status: "approved" },
    actorUserId: 11,
    actorAccount: { id: 11, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
    actorPerson: { id: 7, suspended: false },
    seekerAccount: { id: 11, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
    seekerPerson: { id: 7, suspended: false },
    acceptedReferrerAccount: { id: 21, canonicalPersonId: 8, suspended: false, email: "referrer@acme.test", role: "user" },
    acceptedReferrerPerson: { id: 8, suspended: false },
    epoch: { acceptEventId: 29, acceptedReferrerUserId: 21 },
    referredProof: true,
    blocked: false,
    ...over,
  };
}

type StoreWorld = {
  request: OutcomeRequestRow | null;
  existingOperation: ReferralOutcomeRow | null;
  latestRevision: number;
  insertId: number;
  insertError: Error | null;
  inTransaction: boolean;
  transactionCommitted: boolean;
  inserted: Array<Record<string, unknown>>;
};

function storeWorld(patch: Partial<StoreWorld> = {}) {
  const world: StoreWorld = {
    request: { id: 19, jobId: 5, jobSeekerId: 11, referrerId: 21, status: "approved" },
    existingOperation: null,
    latestRevision: 0,
    insertId: 41,
    insertError: null,
    inTransaction: false,
    transactionCommitted: false,
    inserted: [],
    ...patch,
  };
  const select = (projection?: unknown) => ({
    from: (table: unknown) => {
      const chain = {
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => chain,
        then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => {
          let rows: unknown[] = [];
          if (table === referralRequests) rows = world.request ? [world.request] : [];
          else if (table === referralOutcomeReports) {
            if (projection && typeof projection === "object" && "revision" in projection) rows = [{ revision: world.latestRevision }];
            else rows = world.existingOperation ? [world.existingOperation] : [];
          }
          return Promise.resolve(rows).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
  });
  const insert = (table: unknown) => ({
    values: (row: Record<string, unknown>) => {
      if (table !== referralOutcomeReports) return Promise.resolve([{ insertId: 1 }]);
      if (world.insertError) return Promise.reject(world.insertError);
      world.inserted.push(row);
      return Promise.resolve([{ insertId: world.insertId }]);
    },
  });
  const db = {
    select,
    insert,
    transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => {
      world.inTransaction = true;
      try {
        const result = await run(db);
        world.transactionCommitted = true;
        return result;
      } finally {
        world.inTransaction = false;
      }
    },
  };
  return { world, db };
}

function storeWithNotifier(patch: Partial<StoreWorld> = {}, facts: OutcomeEligibilityFacts = eligibilityFacts()) {
  const { world, db } = storeWorld(patch);
  const calls: Array<{ reportId: number; inTransaction: boolean; committed: boolean }> = [];
  const notifyOutcomeReferrer = vi.fn(async (input: { reportId: number }) => {
    calls.push({ reportId: input.reportId, inTransaction: world.inTransaction, committed: world.transactionCommitted });
    return { ok: true as const, notified: true as const, replayed: false as const, notificationId: 500, email: "sent" as const, pushEligible: false };
  });
  const captureError = vi.fn();
  eligibilityLoader.mockReset();
  eligibilityLoader.mockImplementation(async () => facts);
  const store = createReferralOutcomeStore({
    database: async () => db as never,
    notifyOutcomeReferrer,
    captureError,
  });
  return { world, store, calls, notifyOutcomeReferrer, captureError };
}

const sharedWrite = (patch: Partial<{ operationId: string; expectedRevision: number; value: "interview" | "offer" | "hired" | "referred" | "no_news" | null; shareWithPartner: boolean }> = {}) =>
  referralOutcomeWriteSchema.parse({
    operationId, expectedRevision: 0, value: "interview", shareWithPartner: true, includeInCompanyCounts: false, ...patch,
  });

describe("OUTCOME-referrer-notify-wire store wiring", () => {
  it("only a new shared seeker interview, offer or hire report can notify the referrer", () => {
    for (const value of ["interview", "offer", "hired"] as const) {
      expect(shouldNotifyOutcomeReferrer({ reporterRole: "seeker", value, shareWithPartner: true })).toBe(true);
    }
    expect(shouldNotifyOutcomeReferrer({ reporterRole: "seeker", value: "interview", shareWithPartner: false })).toBe(false);
    expect(shouldNotifyOutcomeReferrer({ reporterRole: "referrer", value: "interview", shareWithPartner: true })).toBe(false);
    for (const value of ["referred", "no_news", null] as const) {
      expect(shouldNotifyOutcomeReferrer({ reporterRole: "seeker", value, shareWithPartner: true })).toBe(false);
    }
  });

  it("calls notifyOutcomeReferrer with the new report id after the transaction commits", async () => {
    const { store, calls, notifyOutcomeReferrer } = storeWithNotifier();
    const result = await store.write({ requestId: 19, actorUserId: 11, input: sharedWrite({ value: "interview" }) });
    expect(result).toMatchObject({ ok: true, result: { replayed: false, report: { value: "interview", shareWithPartner: true } } });
    expect(notifyOutcomeReferrer).toHaveBeenCalledTimes(1);
    expect(notifyOutcomeReferrer).toHaveBeenCalledWith({ reportId: 41 });
    expect(calls).toEqual([{ reportId: 41, inTransaction: false, committed: true }]);
  });

  it("notifies for shared offer and hire reports too", async () => {
    for (const [value, insertId] of [["offer", 42], ["hired", 43]] as const) {
      const { store, notifyOutcomeReferrer } = storeWithNotifier({ insertId });
      await store.write({ requestId: 19, actorUserId: 11, input: sharedWrite({ value }) });
      expect(notifyOutcomeReferrer).toHaveBeenCalledWith({ reportId: insertId });
    }
  });

  it("sends nothing for a private report, a non-outcome value, a removal or a referrer report", async () => {
    for (const input of [
      sharedWrite({ value: "interview", shareWithPartner: false }),
      sharedWrite({ value: "referred", shareWithPartner: true }),
      sharedWrite({ value: "no_news", shareWithPartner: true }),
      sharedWrite({ value: null, shareWithPartner: false }),
    ]) {
      const { store, notifyOutcomeReferrer } = storeWithNotifier();
      await expect(store.write({ requestId: 19, actorUserId: 11, input })).resolves.toMatchObject({ ok: true });
      expect(notifyOutcomeReferrer).not.toHaveBeenCalled();
    }
    const referrerFacts = eligibilityFacts({
      actorUserId: 21,
      actorAccount: { id: 21, canonicalPersonId: 8, suspended: false, email: "referrer@acme.test", role: "user" },
      actorPerson: { id: 8, suspended: false },
    });
    const { store, notifyOutcomeReferrer } = storeWithNotifier({}, referrerFacts);
    await expect(store.write({
      requestId: 19, actorUserId: 21, referrerSessionFresh: true, input: sharedWrite({ value: "interview" }),
    })).resolves.toMatchObject({ ok: true });
    expect(notifyOutcomeReferrer).not.toHaveBeenCalled();
  });

  it("sends nothing twice on an exact operation replay", async () => {
    const input = sharedWrite({ value: "interview" });
    const replayHash = createHash("sha256").update(canonicalReferralOutcomeBody({
      requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 11, reporterRole: "seeker", input,
    }), "utf8").digest("hex");
    const existing = {
      id: 41, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 11, reporterRole: "seeker" as const,
      operationId, bodyHash: replayHash, revision: 1, value: "interview" as const, shareWithPartner: true,
      includeInCompanyCounts: false, createdAt: new Date(createdAt),
    };
    const { store, notifyOutcomeReferrer } = storeWithNotifier({ existingOperation: existing, latestRevision: 1 });
    const result = await store.write({ requestId: 19, actorUserId: 11, input });
    expect(result).toMatchObject({ ok: true, result: { replayed: true, revision: 1 } });
    expect(notifyOutcomeReferrer).not.toHaveBeenCalled();
  });

  it("sends nothing when the write fails and still returns the write result when the notifier rejects", async () => {
    const failed = storeWithNotifier({ insertError: new Error("insert failed") });
    await expect(failed.store.write({ requestId: 19, actorUserId: 11, input: sharedWrite() }))
      .resolves.toEqual({ ok: false, error: "temporarily_unavailable" });
    expect(failed.notifyOutcomeReferrer).not.toHaveBeenCalled();

    const { store, captureError } = storeWithNotifier();
    const rejecting = createReferralOutcomeStore({
      database: async () => storeWorld().db as never,
      notifyOutcomeReferrer: async () => { throw new Error("notifier down"); },
      captureError,
    });
    await expect(rejecting.write({ requestId: 19, actorUserId: 11, input: sharedWrite() }))
      .resolves.toMatchObject({ ok: true, result: { replayed: false } });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError.mock.calls[0]?.[1]).toEqual({ feature: "referral_outcomes", stage: "notify" });
  });
});

describe("OUTCOME-referrer-notify-wire scheduled reconcile job", () => {
  it("registers one bounded hourly reconcile job before the two search sweeps", async () => {
    const { SCHEDULED_JOBS, createOutcomeReferrerNotifyReconcileJob, OUTCOME_REFERRER_NOTIFY_RECONCILE_LIMIT } = await import("./scheduledJobRegistry");
    expect(SCHEDULED_JOB_NAMES.filter(name => name === "outcome-referrer-notify-reconcile")).toHaveLength(1);
    const names = SCHEDULED_JOBS.map(job => job.name);
    expect(names).toEqual([...SCHEDULED_JOB_NAMES]);
    expect(names.at(-1)).toBe("jobs-index-sweep");
    expect(names.at(-2)).toBe("board-discovery-sweep");
    const job = SCHEDULED_JOBS.find(entry => entry.name === "outcome-referrer-notify-reconcile");
    expect(job).toMatchObject({ name: "outcome-referrer-notify-reconcile", windowMs: 60 * 60_000, leaseMs: 5 * 60_000 });
    expect(job?.description.length).toBeGreaterThan(0);
    expect(job?.description.length).toBeLessThanOrEqual(200);
    expect(OUTCOME_REFERRER_NOTIFY_RECONCILE_LIMIT).toBe(100);

    const reconcile = vi.fn(async () => ({ ok: true as const, processed: 3, notified: 1, replayed: 1, suppressed: 1, failed: 0 }));
    const run = createOutcomeReferrerNotifyReconcileJob(reconcile);
    await expect(run({ nowMs: Date.parse("2026-12-18T12:00:00.000Z"), windowKey: "2026-12-18T12:00Z" }))
      .resolves.toEqual({ processed: 3, failed: 0 });
    expect(reconcile).toHaveBeenCalledWith({ limit: 100 });

    const partial = createOutcomeReferrerNotifyReconcileJob(async () => ({ ok: true, processed: 4, notified: 1, replayed: 1, suppressed: 0, failed: 2 }));
    await expect(partial({ nowMs: 0, windowKey: "2026-12-18T12:00Z" })).resolves.toEqual({ processed: 4, failed: 2 });

    const unavailable = createOutcomeReferrerNotifyReconcileJob(async () => ({ ok: false, error: "temporarily_unavailable" }));
    const output = await unavailable({ nowMs: 0, windowKey: "2026-12-18T12:00Z" });
    expect(output).toMatchObject({ processed: 0, failed: 1 });
    expect(output.firstError).toBeInstanceOf(Error);
    expect(String((output.firstError as Error).message)).toContain("temporarily_unavailable");
  });
});
