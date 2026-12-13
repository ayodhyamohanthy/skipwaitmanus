import { readFileSync } from "node:fs";
import { type SQL } from "drizzle-orm";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { feedbackScreenshotOperations } from "../drizzle/schema";
import { feedbackSchemaCheckExpression } from "./feedbackSchemaCheckExpression";
import { healthySessionRevocationRows } from "./testFixtures/sessionRevocationMetadata";
import { FEEDBACK_SCHEMA, FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA, validateFeedbackSchema, validateFeedbackUploadSettlementSchema,
  DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_TABLES, DESIRED_FOREIGN_KEYS } from "./schemaReconcile";

const name = "feedbackScreenshotOperations", dialect = new MySqlDialect();
const compact = (text: string) => text.replaceAll("`", "").replace(/\s+/g, " ").trim();
const migration = () => readFileSync(new URL("../drizzle/deploy/0152_feedback_upload_settlement.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
const checkNames = ["feedback_operation_uuid_ck", "feedback_operation_hash_ck", "feedback_operation_key_ck",
  "feedback_operation_opaque_ck", "feedback_operation_terminal_ck", "feedback_operation_time_ck"];
function fixture(schema = FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA) {
  return {
    tables: schema.map(table => ({ TABLE_NAME: table.name, ENGINE: "InnoDB", TABLE_TYPE: "BASE TABLE", TABLE_COLLATION: "utf8mb4_unicode_ci" })),
    columns: schema.flatMap(table => table.columns.map(column => ({ TABLE_NAME: table.name, COLUMN_NAME: column.name,
      COLUMN_TYPE: column.type, IS_NULLABLE: column.nullable, COLUMN_DEFAULT: column.defaultValue, EXTRA: column.extra,
      ORDINAL_POSITION: column.ordinal, DATETIME_PRECISION: column.precision,
      CHARACTER_SET_NAME: column.characterSet, COLLATION_NAME: column.collation }))),
    indexes: schema.flatMap(table => table.indexes.flatMap(index => index.columns.map((column, position) => ({
      TABLE_NAME: table.name, INDEX_NAME: index.name, COLUMN_NAME: column, SEQ_IN_INDEX: position + 1,
      NON_UNIQUE: index.unique ? 0 : 1, SUB_PART: null as number | null })))),
    foreignKeys: schema.flatMap(table => table.foreignKeys.map(key => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: key.name,
      COLUMN_NAME: key.column, REFERENCED_TABLE_NAME: key.referencedTable, REFERENCED_COLUMN_NAME: key.referencedColumn,
      ORDINAL_POSITION: 1, DELETE_RULE: key.deleteRule, UPDATE_RULE: key.updateRule }))),
    checks: schema.flatMap(table => table.checks.map(check => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: check.name,
      ENFORCED: "YES", CHECK_CLAUSE: check.expression }))),
  };
}
type Fixture = ReturnType<typeof fixture>;
const absent = (): Fixture => ({ tables: [], columns: [], indexes: [], foreignKeys: [], checks: [] });
function queryRows(query: SQL, rows: Fixture) {
  const { sql: text, params } = dialect.sqlToQuery(query);
  const data = text.includes("TABLE_CONSTRAINTS") ? rows.checks : text.includes("REFERENTIAL_CONSTRAINTS") ? rows.foreignKeys
    : text.includes("COLUMN_TYPE") ? rows.columns : text.includes("SEQ_IN_INDEX") ? rows.indexes
      : text.includes("information_schema.TABLES") ? rows.tables : null;
  if (data === null) throw new Error(`Unexpected settlement metadata read: ${text}`);
  return data.filter(row => params.includes(row.TABLE_NAME.toLowerCase()));
}
function reader(rows: Fixture, calls: string[] = []) {
  return { execute: async (query: SQL): Promise<readonly [object, object]> => {
    calls.push(dialect.sqlToQuery(query).sql); return [queryRows(query, rows), []];
  } };
}
const failure = async (rows: Fixture, key: string) => expect(await validateFeedbackUploadSettlementSchema(reader(rows)))
  .toContainEqual({ key, ok: false });
async function reconcile(rows: Fixture, enabled = false) {
  vi.resetModules();
  const calls: string[] = [];
  vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: enabled }));
  vi.doMock("./bandedSchemaValidation", () => ({ validateBandedSchema: async () => [] }));
  vi.doMock("./groupPlanSchema", () => ({ validateGroupPlanSchema: async () => [] }));
  vi.doMock("./db", () => ({ getDb: async () => ({ execute: async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql; calls.push(text);
    const sessionRows = healthySessionRevocationRows(text);
    if (sessionRows) return [sessionRows, []];
    if (text.includes("UNION ALL")) return [[
      ...DESIRED_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, INDEX_NAME: null, NON_UNIQUE: null })),
      ...DESIRED_TABLES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
      ...DESIRED_INDEXES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: null, INDEX_NAME: item.name, NON_UNIQUE: item.nonUnique ? 1 : 0 })),
      ...rows.tables.map(row => ({ TABLE_NAME: row.TABLE_NAME, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
    ], []];
    if (text.includes("KEY_COLUMN_USAGE") && !text.includes("REFERENTIAL_CONSTRAINTS")) return [DESIRED_FOREIGN_KEYS.map(item => ({
      TABLE_NAME: item.table, COLUMN_NAME: item.column, REFERENCED_TABLE_NAME: item.referencedTable, REFERENCED_COLUMN_NAME: item.referencedColumn,
    })), []];
    return [queryRows(query, rows), []];
  } }) }));
  const module = await import("./schemaReconcile");
  expect((await module.reconcileSchema()).applied).toEqual([]);
  expect(calls.every(text => text.startsWith("SELECT") && text.includes("information_schema."))).toBe(true);
  return module;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of ["./db", "../shared/feedback", "./bandedSchemaValidation", "./groupPlanSchema"]) vi.doUnmock(path);
});

describe("feedback upload settlement additive foundation", () => {
  it("models exactly nine private receipt columns with explicit collations and defaults", () => {
    expect(FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA.map(table => table.name)).toEqual([name]);
    const columns = getTableConfig(feedbackScreenshotOperations).columns;
    expect(columns.map(column => column.name)).toEqual([
      "uploadId", "objectKey", "payloadHash", "providerUploadId", "partETag", "terminalEvidence", "terminalAt", "createdAt", "updatedAt",
    ]);
    const types = ["char(36)", "varchar(512)", "char(64)", "varchar(2048)", "varchar(256)"];
    for (const [position, type] of types.entries()) expect(columns[position]?.getSQLType()).toBe(`${type} CHARACTER SET ascii COLLATE ascii_bin`);
    expect(columns[5]?.getSQLType()).toBe("ENUM('completed','no_such_upload','never_admitted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    expect(columns.map(column => column.notNull)).toEqual([true, true, true, false, false, false, false, true, true]);
    expect(columns.slice(6).map(column => column.getSQLType())).toEqual(["datetime(3)", "datetime(3)", "datetime(3)"]);
    expect(FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA[0]?.columns.slice(7)).toMatchObject([
      { defaultValue: "current_timestamp(3)", extra: "default_generated" },
      { defaultValue: "current_timestamp(3)", extra: "default_generated on update current_timestamp(3)" },
    ]);
  });
  it("ships only one non-destructive replay-safe CREATE matching all declarations", () => {
    const statements = migration().split(";").map(text => text.trim()).filter(Boolean);
    expect(statements).toHaveLength(1);
    const ddl = compact(statements[0] ?? ""), table = FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA[0];
    expect(table).toBeDefined();
    expect(ddl.startsWith(`CREATE TABLE IF NOT EXISTS ${name} (`)).toBe(true);
    for (const column of table?.columns ?? []) expect(ddl).toContain(`${column.name} ${compact(column.definition)}`);
    for (const index of table?.indexes ?? []) expect(ddl).toContain(index.name === "PRIMARY" ? `PRIMARY KEY (${index.columns.join(", ")})`
      : `${index.unique ? "UNIQUE " : ""}KEY ${index.name} (${index.columns.join(", ")})`);
    for (const key of table?.foreignKeys ?? []) expect(ddl).toContain(`CONSTRAINT ${key.name} FOREIGN KEY (${key.column}) REFERENCES ${key.referencedTable} (${key.referencedColumn}) ON DELETE ${key.deleteRule}`);
    for (const check of table?.checks ?? []) expect(ddl).toContain(`CONSTRAINT ${check.name} CHECK (${compact(check.expression)})`);
    expect(ddl).toContain("ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    expect(ddl).not.toMatch(/\b(?:ALTER|DROP|TRUNCATE|RENAME|INSERT|UPDATE|DELETE)\b(?! CURRENT_TIMESTAMP| RESTRICT)/);
    expect((ddl.match(/CONSTRAINT \w+ CHECK/g) ?? [])).toHaveLength(checkNames.length);
  });
  it("pins the exact primary/unique keys, retained-parent FK and CHECK set", () => {
    const table = FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA[0];
    expect(table?.indexes).toEqual([
      { name: "PRIMARY", columns: ["uploadId"], unique: true },
      { name: "feedback_operation_object_key_unique", columns: ["objectKey"], unique: true },
    ]);
    expect(table?.foreignKeys).toEqual([{ name: "feedback_operation_upload_fk", column: "uploadId",
      referencedTable: "feedbackScreenshotUploads", referencedColumn: "uploadId", deleteRule: "RESTRICT", updateRule: "RESTRICT" }]);
    expect(table?.checks.map(check => check.name)).toEqual(checkNames);
    for (const check of table?.checks ?? []) expect(feedbackSchemaCheckExpression(check.expression)).not.toBeNull();
    expect(FEEDBACK_SCHEMA.map(item => item.name)).toEqual(["userFeedback", "feedbackScreenshotUploads", "feedbackStatusWrites"]);
    for (const desired of [DESIRED_TABLES, DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_FOREIGN_KEYS]) expect(desired.some(item => item.table === name)).toBe(false);
  });
  it("pins lower UUID/hash, exact suffixed keys, opaque admission and terminal/date conditions", () => {
    const checks = Object.fromEntries(FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA.flatMap(table => table.checks.map(check => [check.name, compact(check.expression)])));
    expect(checks.feedback_operation_uuid_ck).toContain("[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    expect(checks.feedback_operation_hash_ck).toBe("REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')");
    expect(checks.feedback_operation_key_ck).toBe("REGEXP_LIKE(objectKey, CONCAT(_ascii'^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/', uploadId, _ascii'_[0-9a-f]{8}[.](png|jpg|webp)$'), 'c') AND REGEXP_LIKE(objectKey, _ascii'[^ -~]', 'c') = 0");
    expect(checks.feedback_operation_opaque_ck).toBe("(providerUploadId IS NULL OR (CHAR_LENGTH(providerUploadId) BETWEEN 1 AND 2048 AND REGEXP_LIKE(providerUploadId, _ascii'[^ -~]', 'c') = 0)) AND (partETag IS NULL OR (CHAR_LENGTH(partETag) BETWEEN 1 AND 256 AND REGEXP_LIKE(partETag, _ascii'[^ -~]', 'c') = 0)) AND (partETag IS NULL OR providerUploadId IS NOT NULL)");
    expect(checks.feedback_operation_terminal_ck).toBe("(terminalEvidence IS NULL) = (terminalAt IS NULL) AND (terminalEvidence IS NULL OR (terminalEvidence = 'completed' AND providerUploadId IS NOT NULL AND partETag IS NOT NULL) OR (terminalEvidence = 'no_such_upload' AND providerUploadId IS NOT NULL) OR (terminalEvidence = 'never_admitted' AND providerUploadId IS NULL AND partETag IS NULL))");
    expect(checks.feedback_operation_time_ck).toBe("updatedAt >= createdAt AND (terminalAt IS NULL OR terminalAt >= createdAt AND terminalAt <= updatedAt)");
  });
});

describe("separate settlement SELECT-only optional group", () => {
  it("skips an absent off group in one read and requires it when enabled", async () => {
    const calls: string[] = [];
    expect(await validateFeedbackUploadSettlementSchema(reader(absent(), calls), false)).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(await validateFeedbackUploadSettlementSchema(reader(absent()), true)).toContainEqual({ key: `table:${name}`, ok: false });
  });
  it("accepts exact metadata in precisely the existing five read shapes, with case-folded identifiers", async () => {
    const calls: string[] = [], rows = fixture();
    expect((await validateFeedbackUploadSettlementSchema(reader(rows, calls))).filter(check => !check.ok)).toEqual([]);
    expect(calls).toHaveLength(5);
    expect(calls.every(text => text.startsWith("SELECT") && text.includes("information_schema.") && !/FROM\s+`?feedback/i.test(text))).toBe(true);
    const lower = { execute: async (query: SQL): Promise<readonly [object, object]> => [queryRows(query, rows).map(row =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "string" && key.endsWith("NAME") ? value.toLowerCase() : value]))), []] };
    expect((await validateFeedbackUploadSettlementSchema(lower)).every(check => check.ok)).toBe(true);
  });
  it("refuses each missing column/index/FK/CHECK", async () => {
    const table = FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA[0]; expect(table).toBeDefined();
    for (const column of table?.columns ?? []) { const rows = fixture(); rows.columns = rows.columns.filter(row => row.COLUMN_NAME !== column.name); await failure(rows, `definition:${name}.${column.name}`); }
    for (const index of table?.indexes ?? []) { const rows = fixture(); rows.indexes = rows.indexes.filter(row => row.INDEX_NAME !== index.name); await failure(rows, `definition:${name}.${index.name}`); }
    for (const key of table?.foreignKeys ?? []) { const rows = fixture(); rows.foreignKeys = []; await failure(rows, `definition:${name}.${key.name}`); }
    for (const check of table?.checks ?? []) { const rows = fixture(); rows.checks = rows.checks.filter(row => row.CONSTRAINT_NAME !== check.name); await failure(rows, `check:${name}.${check.name}`); }
  });
  it("refuses table, column, index and FK drift even when feedback is off", async () => {
    for (const change of [{ ENGINE: "MyISAM" }, { TABLE_TYPE: "VIEW" }, { TABLE_COLLATION: "latin1_bin" }]) {
      const rows = fixture(); Object.assign(rows.tables[0] ?? {}, change); await failure(rows, `table:${name}`);
    }
    for (const change of [{ COLLATION_NAME: "ascii_general_ci" }, { CHARACTER_SET_NAME: "utf8mb4" }, { COLUMN_TYPE: "varchar(2047)" },
      { IS_NULLABLE: "NO" }, { COLUMN_DEFAULT: "invented" }, { EXTRA: "generated" }, { ORDINAL_POSITION: 5 }]) {
      const rows = fixture(); Object.assign(rows.columns.find(row => row.COLUMN_NAME === "providerUploadId") ?? {}, change);
      await failure(rows, `definition:${name}.providerUploadId`);
    }
    for (const change of [{ NON_UNIQUE: 1 }, { SUB_PART: 8 }, { COLUMN_NAME: "payloadHash" }, { SEQ_IN_INDEX: 2 }]) {
      const rows = fixture(); Object.assign(rows.indexes.find(row => row.INDEX_NAME === "feedback_operation_object_key_unique") ?? {}, change);
      await failure(rows, `definition:${name}.feedback_operation_object_key_unique`);
    }
    for (const change of [{ DELETE_RULE: "CASCADE" }, { UPDATE_RULE: "CASCADE" }, { REFERENCED_COLUMN_NAME: "id" }, { REFERENCED_TABLE_NAME: "userFeedback" }]) {
      const rows = fixture(); Object.assign(rows.foreignKeys[0] ?? {}, change); await failure(rows, `definition:${name}.feedback_operation_upload_fk`);
    }
  });
  it("rejects extra columns, indexes, FKs and CHECKs", async () => {
    for (const group of ["columns", "indexes", "foreignKeys", "checks"] as const) {
      const rows = fixture();
      if (group === "columns") rows.columns.push({ ...rows.columns[0], COLUMN_NAME: "userId" } as Fixture["columns"][number]);
      if (group === "indexes") rows.indexes.push({ ...rows.indexes[0], INDEX_NAME: "extra" } as Fixture["indexes"][number]);
      if (group === "foreignKeys") rows.foreignKeys.push({ ...rows.foreignKeys[0], CONSTRAINT_NAME: "extra" } as Fixture["foreignKeys"][number]);
      if (group === "checks") rows.checks.push({ TABLE_NAME: name, CONSTRAINT_NAME: "extra", ENFORCED: "YES", CHECK_CLAUSE: "TRUE" });
      await failure(rows, `definition:${name}.${group}`);
    }
  });
  it("rejects same-name weakened, disabled and altered-literal CHECKs", async () => {
    for (const check of FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA[0]?.checks ?? []) for (const change of [{ CHECK_CLAUSE: "TRUE" }, { ENFORCED: "NO" },
      { CHECK_CLAUSE: `${check.expression} OR TRUE` }]) {
      const rows = fixture(); Object.assign(rows.checks.find(row => row.CONSTRAINT_NAME === check.name) ?? {}, change);
      await failure(rows, `check:${name}.${check.name}`);
    }
    for (const replacement of ["BETWEEN 1 AND 4096", "BETWEEN 0 AND 2048"]) {
      const rows = fixture(), check = rows.checks.find(row => row.CONSTRAINT_NAME === "feedback_operation_opaque_ck");
      if (check) check.CHECK_CLAUSE = check.CHECK_CLAUSE.replace("BETWEEN 1 AND 2048", replacement);
      await failure(rows, `check:${name}.feedback_operation_opaque_ck`);
    }
    const rows = fixture(), key = rows.checks.find(row => row.CONSTRAINT_NAME === "feedback_operation_key_ck");
    if (key) key.CHECK_CLAUSE = key.CHECK_CLAUSE.replace("feedback-screenshots", "Feedback-screenshots");
    await failure(rows, `check:${name}.feedback_operation_key_ck`);
    await expect(validateFeedbackUploadSettlementSchema({ execute: async () => [[{ TABLE_NAME: 9 }], []] })).rejects.toThrow();
  });
  it("preserves off + original-only and requires both complete groups when on", async () => {
    const original = fixture(FEEDBACK_SCHEMA), both = fixture([...FEEDBACK_SCHEMA, ...FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA]);
    expect((await validateFeedbackSchema(reader(original), false)).every(check => check.ok)).toBe(true);
    expect(await validateFeedbackUploadSettlementSchema(reader(original), false)).toEqual([]);
    expect((await reconcile(absent())).isSchemaReconciled()).toBe(true);
    expect((await reconcile(original)).isSchemaReconciled()).toBe(true);
    expect((await reconcile(original, true)).isSchemaReconciled()).toBe(false);
    expect((await reconcile(fixture(), true)).isSchemaReconciled()).toBe(false);
    expect((await reconcile(both, true)).isSchemaReconciled()).toBe(true);
    expect((await reconcile(both)).isSchemaReconciled()).toBe(true);
  });
  it("rejects present operations with missing/partial original parents and present malformed operations", async () => {
    expect(await validateFeedbackSchema(reader(fixture()), false)).toEqual([]);
    for (const original of [[], [FEEDBACK_SCHEMA[0]], [FEEDBACK_SCHEMA[1]]]) {
      const schema = original.filter((table): table is typeof FEEDBACK_SCHEMA[number] => table !== undefined);
      expect((await reconcile(fixture([...schema, ...FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA]))).isSchemaReconciled()).toBe(false);
    }
    const rows = fixture([...FEEDBACK_SCHEMA, ...FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA]);
    Object.assign(rows.columns.find(row => row.TABLE_NAME === name && row.COLUMN_NAME === "partETag") ?? {}, { COLLATION_NAME: "ascii_general_ci" });
    expect((await reconcile(rows)).isSchemaReconciled()).toBe(false);
  });
});
