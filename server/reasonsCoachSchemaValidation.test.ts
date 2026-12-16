import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { REASONS_COACH_CANONICAL_CHECKS, REASONS_COACH_SCHEMA, validateReasonsCoachSchema } from "./reasonsCoachSchemaValidation";

function fixture() {
  return {
    tables: REASONS_COACH_SCHEMA.map(table => ({ TABLE_NAME: table.name, ENGINE: "InnoDB", TABLE_TYPE: "BASE TABLE", TABLE_COLLATION: "ascii_bin", CREATE_OPTIONS: "" })),
    environment: [{ schemaName: "coach_fixture", lowerCaseTableNames: 0, foreignKeyChecks: 1, uniqueChecks: 1 }],
    columns: REASONS_COACH_SCHEMA.flatMap(table => table.columnMetadata.map(column => ({ TABLE_NAME: table.name, COLUMN_NAME: column.name,
      COLUMN_TYPE: column.type, IS_NULLABLE: column.nullable, COLUMN_DEFAULT: column.defaultValue, EXTRA: "", ORDINAL_POSITION: column.ordinal,
      DATETIME_PRECISION: column.precision, CHARACTER_SET_NAME: column.charset, COLLATION_NAME: column.collation, GENERATION_EXPRESSION: "" }))),
    indexes: REASONS_COACH_SCHEMA.flatMap(table => table.indexes.flatMap(index => index.columns.map((column, position) => ({ TABLE_NAME: table.name,
      INDEX_NAME: index.name, COLUMN_NAME: column, SEQ_IN_INDEX: position + 1, NON_UNIQUE: index.unique ? 0 : 1, SUB_PART: null as number | null,
      INDEX_TYPE: "BTREE", COLLATION: "A", IS_VISIBLE: "YES", EXPRESSION: null as string | null })))),
    foreignKeys: REASONS_COACH_SCHEMA.flatMap(table => table.foreignKeys.flatMap(key => key.columns.map((column, position) => ({ TABLE_NAME: table.name,
      CONSTRAINT_NAME: key.name, COLUMN_NAME: column, REFERENCED_TABLE_NAME: key.table, REFERENCED_COLUMN_NAME: key.references[position] ?? "",
      ORDINAL_POSITION: position + 1, POSITION_IN_UNIQUE_CONSTRAINT: position + 1, DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT", MATCH_OPTION: "NONE",
      REFERENCED_TABLE_SCHEMA: "coach_fixture", UNIQUE_CONSTRAINT_SCHEMA: "coach_fixture", UNIQUE_CONSTRAINT_NAME: "PRIMARY" })))),
    constraints: REASONS_COACH_SCHEMA.flatMap(table => [
      ...table.indexes.filter(index => index.unique).map(index => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: index.name, CONSTRAINT_TYPE: index.name === "PRIMARY" ? "PRIMARY KEY" : "UNIQUE", ENFORCED: "YES" })),
      ...table.foreignKeys.map(key => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: key.name, CONSTRAINT_TYPE: "FOREIGN KEY", ENFORCED: "YES" })),
      ...Object.keys(table.checks).map(name => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: name, CONSTRAINT_TYPE: "CHECK", ENFORCED: "YES" })),
    ]),
    checks: REASONS_COACH_SCHEMA.flatMap(table => Object.keys(table.checks).map(name => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: name, CHECK_CLAUSE: REASONS_COACH_CANONICAL_CHECKS[name] ?? "" }))),
    triggers: [] as Array<{ EVENT_OBJECT_TABLE: string; TRIGGER_NAME: string }>,
    partitions: [] as Array<{ TABLE_NAME: string; PARTITION_NAME: string | null; SUBPARTITION_NAME: string | null }>,
    control: [{ id: 1, enabled: 0, activePoolId: null as string | null, policyRevision: 0, rootKeyCheck: null as string | null, highWaterAt: null as string | null }],
  };
}
type Fixture = ReturnType<typeof fixture>;
function reader(data: Fixture, replace?: (text: string, rows: object[]) => object[]) {
  const calls: string[] = [], dialect = new MySqlDialect();
  return { calls, execute: async (query: SQL): Promise<[object, object]> => {
    const text = dialect.sqlToQuery(query).sql;
    calls.push(text);
    const rows = text.includes("information_schema.TABLES") ? data.tables : text.includes("@@lower_case_table_names") ? data.environment
      : text.includes("information_schema.COLUMNS") ? data.columns : text.includes("information_schema.STATISTICS") ? data.indexes
      : text.includes("information_schema.KEY_COLUMN_USAGE") ? data.foreignKeys : text.includes("information_schema.CHECK_CONSTRAINTS") ? data.checks
      : text.includes("information_schema.TABLE_CONSTRAINTS") ? data.constraints : text.includes("information_schema.TRIGGERS") ? data.triggers
      : text.includes("information_schema.PARTITIONS") ? data.partitions : text.includes("FROM reasonsCoachControl LIMIT 2") ? data.control : null;
    if (!rows) throw new Error("Unexpected schema query");
    return [replace ? replace(text, rows) : rows, []];
  } };
}

const drifts: Array<[string, (data: Fixture) => void]> = [
  ["missing table", data => { data.tables.pop(); }],
  ["wrong engine", data => { data.tables = data.tables.map(row => ({ ...row, ENGINE: "MyISAM" })); }],
  ["wrong table collation", data => { data.tables = data.tables.map(row => ({ ...row, TABLE_COLLATION: "ascii_general_ci" })); }],
  ["unexpected table options", data => { data.tables = data.tables.map(row => ({ ...row, CREATE_OPTIONS: "partitioned" })); }],
  ["wrong bigint signedness", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "liabilityMicros" ? { ...row, COLUMN_TYPE: "bigint" } : row); }],
  ["unsafe default", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "requestCount" ? { ...row, COLUMN_DEFAULT: "1" } : row); }],
  ["relaxed nullability", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "inputHmac" ? { ...row, IS_NULLABLE: "YES" } : row); }],
  ["reordered columns", data => { data.columns = data.columns.map(row => ({ ...row, ORDINAL_POSITION: row.ORDINAL_POSITION + 1 })); }],
  ["wrong text charset", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "keyDigest" ? { ...row, CHARACTER_SET_NAME: "utf8mb4" } : row); }],
  ["case-insensitive identifiers", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "principal" ? { ...row, COLLATION_NAME: "ascii_general_ci" } : row); }],
  ["lost milliseconds", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "reservedAt" ? { ...row, DATETIME_PRECISION: 0 } : row); }],
  ["generated column", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "enabled" ? { ...row, GENERATION_EXPRESSION: "1" } : row); }],
  ["automatic update", data => { data.columns = data.columns.map(row => row.COLUMN_NAME === "highWaterAt" ? { ...row, EXTRA: "on update CURRENT_TIMESTAMP(3)" } : row); }],
  ["extra column", data => { data.columns.push(...data.columns.slice(0, 1).map(row => ({ ...row, COLUMN_NAME: "unexpected" }))); }],
  ["reordered replay key", data => { data.indexes = data.indexes.map(row => row.TABLE_NAME === "reasonsCoachReceipts" && row.INDEX_NAME === "PRIMARY" ? { ...row, SEQ_IN_INDEX: 3 - row.SEQ_IN_INDEX } : row); }],
  ["nonunique funding reference", data => { data.indexes = data.indexes.map(row => row.INDEX_NAME === "coach_funding_account_unique" ? { ...row, NON_UNIQUE: 1 } : row); }],
  ["prefix key", data => { data.indexes = data.indexes.map(row => row.INDEX_NAME === "coach_funding_account_unique" ? { ...row, SUB_PART: 8 } : row); }],
  ["invisible index", data => { data.indexes = data.indexes.map(row => ({ ...row, IS_VISIBLE: "NO" })); }],
  ["descending key", data => { data.indexes = data.indexes.map(row => ({ ...row, COLLATION: "D" })); }],
  ["expression index", data => { data.indexes = data.indexes.map(row => ({ ...row, EXPRESSION: "lower(principal)" })); }],
  ["extra index", data => { data.indexes.push(...data.indexes.slice(0, 1).map(row => ({ ...row, INDEX_NAME: "unexpected" }))); }],
  ["cascading deletion", data => { data.foreignKeys = data.foreignKeys.map(row => ({ ...row, DELETE_RULE: "CASCADE" })); }],
  ["cascading update", data => { data.foreignKeys = data.foreignKeys.map(row => ({ ...row, UPDATE_RULE: "CASCADE" })); }],
  ["reordered composite FK", data => { data.foreignKeys = data.foreignKeys.map(row => row.CONSTRAINT_NAME === "coach_receipt_user_day_fk" ? { ...row, ORDINAL_POSITION: 3 - row.ORDINAL_POSITION } : row); }],
  ["wrong referenced ordinal", data => { data.foreignKeys = data.foreignKeys.map(row => ({ ...row, POSITION_IN_UNIQUE_CONSTRAINT: 2 })); }],
  ["cross-schema FK", data => { data.foreignKeys = data.foreignKeys.map(row => ({ ...row, REFERENCED_TABLE_SCHEMA: "other_fixture" })); }],
  ["nonprimary FK target", data => { data.foreignKeys = data.foreignKeys.map(row => ({ ...row, UNIQUE_CONSTRAINT_NAME: "other_unique" })); }],
  ["missing constraint", data => { data.constraints.pop(); }],
  ["unenforced check", data => { data.constraints = data.constraints.map(row => row.CONSTRAINT_TYPE === "CHECK" ? { ...row, ENFORCED: "NO" } : row); }],
  ["weakened count check", data => { data.checks = data.checks.map(row => row.CONSTRAINT_NAME === "coach_user_count_ck" ? { ...row, CHECK_CLAUSE: "(`requestCount` <= 6)" } : row); }],
  ["changed literal case", data => { data.checks = data.checks.map(row => ({ ...row, CHECK_CLAUSE: row.CHECK_CLAUSE.replace("OBJECT", "object") })); }],
  ["changed check grouping", data => { data.checks = data.checks.map(row => row.CONSTRAINT_NAME === "coach_control_binding_ck" ? { ...row, CHECK_CLAUSE: "1 = 1" } : row); }],
  ["foreign key checks disabled", data => { data.environment = data.environment.map(row => ({ ...row, foreignKeyChecks: 0 })); }],
  ["unique checks disabled", data => { data.environment = data.environment.map(row => ({ ...row, uniqueChecks: 0 })); }],
  ["unexpected trigger", data => { data.triggers.push({ EVENT_OBJECT_TABLE: "reasonsCoachReceipts", TRIGGER_NAME: "unsafe_reset" }); }],
  ["partitioned history", data => { data.partitions.push({ TABLE_NAME: "reasonsCoachReceipts", PARTITION_NAME: "p0", SUBPARTITION_NAME: null }); }],
];

describe("coach SELECT-only storage readiness", () => {
  it("accepts the exact disabled singleton and schema without changing state", async () => {
    const data = fixture(), db = reader(data), before = structuredClone(data);
    const checks = await validateReasonsCoachSchema(db, true);
    expect(checks.every(check => check.ok)).toBe(true);
    expect(checks).toContainEqual({ key: "singleton:reasonsCoachControl", ok: true });
    expect(db.calls.every(text => text.startsWith("SELECT"))).toBe(true);
    expect(data).toEqual(before);
  });
  it("skips absent storage only while disabled, but enabled/partial installations deny", async () => {
    const data = fixture(); data.tables = [];
    const disabled = reader(data);
    expect(await validateReasonsCoachSchema(disabled)).toEqual([]);
    expect(disabled.calls).toHaveLength(1);
    expect((await validateReasonsCoachSchema(reader(data), true)).some(check => !check.ok)).toBe(true);
    data.tables = fixture().tables.slice(0, 1);
    expect((await validateReasonsCoachSchema(reader(data), false)).some(check => !check.ok)).toBe(true);
  });
  it.each(drifts)("denies %s before reading mutable control rows", async (_name, mutate) => {
    const data = fixture(); mutate(data);
    const db = reader(data), checks = await validateReasonsCoachSchema(db, true);
    expect(checks.some(check => !check.ok)).toBe(true);
    expect(db.calls.some(text => text.includes("FROM reasonsCoachControl"))).toBe(false);
    expect(db.calls.every(text => text.startsWith("SELECT"))).toBe(true);
  });
  it("rejects duplicate table metadata before reading mutable control rows", async () => {
    const data = fixture(); data.tables.push(...data.tables.slice(0, 1));
    const db = reader(data);
    await expect(validateReasonsCoachSchema(db, true)).rejects.toThrow();
    expect(db.calls.some(text => text.includes("FROM reasonsCoachControl"))).toBe(false);
  });
  it.each(["missing", "duplicate", "wrong-id", "half-bound", "invalid-switch", "invalid-root", "invalid-date"])("denies %s singleton without reseeding", async kind => {
    const data = fixture();
    if (kind === "missing") data.control = [];
    if (kind === "duplicate") data.control.push(...data.control);
    if (kind === "wrong-id") data.control = data.control.map(row => ({ ...row, id: 2 }));
    if (kind === "half-bound") data.control = data.control.map(row => ({ ...row, enabled: 1 }));
    if (kind === "invalid-switch") data.control = data.control.map(row => ({ ...row, enabled: 2 }));
    if (kind === "invalid-root" || kind === "invalid-date") data.control = data.control.map(row => ({ ...row, enabled: 1,
      activePoolId: "12345678-1234-4123-8123-123456789abc", policyRevision: 1, rootKeyCheck: kind === "invalid-root" ? "bad" : "a".repeat(64),
      highWaterAt: kind === "invalid-date" ? "2026-02-30T00:00:00.000Z" : "2026-12-08T00:00:00.000Z" }));
    const db = reader(data), before = structuredClone(data);
    expect(await validateReasonsCoachSchema(db, true)).toContainEqual({ key: "singleton:reasonsCoachControl", ok: false });
    expect(data).toEqual(before);
    expect(db.calls.every(text => text.startsWith("SELECT"))).toBe(true);
  });
  it("accepts a fully bound enabled or operator-disabled control without requiring reseed", async () => {
    for (const enabled of [0, 1]) {
      const data = fixture(); data.control = data.control.map(row => ({ ...row, enabled, activePoolId: "12345678-1234-4123-8123-123456789abc",
        policyRevision: 4, rootKeyCheck: "a".repeat(64), highWaterAt: "2026-12-08T00:00:00.123Z" }));
      expect((await validateReasonsCoachSchema(reader(data), true)).every(check => check.ok)).toBe(true);
    }
  });
  it("accepts folded table names only on a folding MySQL installation", async () => {
    const data = fixture();
    for (const rows of [data.tables, data.columns, data.indexes, data.constraints, data.checks]) for (const row of rows) row.TABLE_NAME = row.TABLE_NAME.toLowerCase();
    for (const row of data.foreignKeys) { row.TABLE_NAME = row.TABLE_NAME.toLowerCase(); row.REFERENCED_TABLE_NAME = row.REFERENCED_TABLE_NAME.toLowerCase(); }
    data.environment = data.environment.map(row => ({ ...row, lowerCaseTableNames: 1 }));
    expect((await validateReasonsCoachSchema(reader(data), true)).every(check => check.ok)).toBe(true);
    data.environment = data.environment.map(row => ({ ...row, lowerCaseTableNames: 0 }));
    expect((await validateReasonsCoachSchema(reader(data), true)).some(check => !check.ok)).toBe(true);
  });
  it.each(["extra", "missing", "wrong-type"])("strictly rejects %s SQL metadata fields", async kind => {
    const db = reader(fixture(), (text, rows) => !text.includes("information_schema.COLUMNS") ? rows : kind === "extra"
      ? rows.map(row => ({ ...row, unexpected: true })) : kind === "missing" ? [{ TABLE_NAME: "reasonsCoachControl" }]
      : rows.map(row => ({ ...row, ORDINAL_POSITION: "not-an-integer" })));
    await expect(validateReasonsCoachSchema(db, true)).rejects.toThrow();
    expect(db.calls.every(text => text.startsWith("SELECT"))).toBe(true);
  });
});
