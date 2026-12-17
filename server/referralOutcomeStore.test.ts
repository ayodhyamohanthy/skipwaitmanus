import { readFileSync } from "node:fs";
import { getTableName } from "drizzle-orm";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { referralOutcomeReports } from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { referralOutcomeRecordSchema, referralOutcomeWriteSchema, type ReferralOutcomeRecord } from "../shared/referralOutcomes";
import {
  classifyReferralOutcomeWrite, createReferralOutcomeStore, decodeReferralOutcomeRecord, isReferralOutcomeRetryableConflict,
} from "./referralOutcomeStore";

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
