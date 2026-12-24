import { readFileSync } from "node:fs";
import { type SQL } from "drizzle-orm";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_TYPES, feedbackStatusSchema } from "../shared/feedback";
import { userFeedback, feedbackScreenshotUploads, feedbackStatusWrites } from "../drizzle/schema";
import { FEEDBACK_SCHEMA, validateFeedbackSchema, DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_TABLES, DESIRED_FOREIGN_KEYS } from "./schemaReconcile";
import { healthySessionRevocationRows } from "./testFixtures/sessionRevocationMetadata";

const dialect = new MySqlDialect();
const migration = () => readFileSync(new URL("../drizzle/deploy/0140_user_feedback.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
const compact = (value: string) => value.replaceAll("`", "").replace(/\s+/g, " ").trim();
function fixture() {
  return {
    tables: FEEDBACK_SCHEMA.map(table => ({ TABLE_NAME: table.name, ENGINE: "InnoDB", TABLE_TYPE: "BASE TABLE", TABLE_COLLATION: "utf8mb4_unicode_ci" })),
    columns: FEEDBACK_SCHEMA.flatMap(table => table.columns.map(column => ({ TABLE_NAME: table.name, COLUMN_NAME: column.name,
      COLUMN_TYPE: column.type, IS_NULLABLE: column.nullable, COLUMN_DEFAULT: column.defaultValue, EXTRA: column.extra,
      ORDINAL_POSITION: column.ordinal, DATETIME_PRECISION: column.precision,
      CHARACTER_SET_NAME: column.characterSet, COLLATION_NAME: column.collation }))),
    indexes: FEEDBACK_SCHEMA.flatMap(table => table.indexes.flatMap(index => index.columns.map((column, position) => ({
      TABLE_NAME: table.name, INDEX_NAME: index.name, COLUMN_NAME: column, SEQ_IN_INDEX: position + 1,
      NON_UNIQUE: index.unique ? 0 : 1, SUB_PART: null as number | null })))),
    foreignKeys: FEEDBACK_SCHEMA.flatMap(table => table.foreignKeys.map(key => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: key.name,
      COLUMN_NAME: key.column, REFERENCED_TABLE_NAME: key.referencedTable, REFERENCED_COLUMN_NAME: key.referencedColumn,
      ORDINAL_POSITION: 1, DELETE_RULE: key.deleteRule, UPDATE_RULE: key.updateRule }))),
    checks: FEEDBACK_SCHEMA.flatMap(table => table.checks.map(check => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: check.name, ENFORCED: "YES", CHECK_CLAUSE: check.expression }))),
  };
}
type Fixture = ReturnType<typeof fixture>;
function queryRows(text: string, rows: Fixture): object[] {
  if (text.includes("TABLE_CONSTRAINTS")) return rows.checks;
  if (text.includes("REFERENTIAL_CONSTRAINTS")) return rows.foreignKeys;
  if (text.includes("COLUMN_TYPE")) return rows.columns;
  if (text.includes("SEQ_IN_INDEX")) return rows.indexes;
  if (text.includes("information_schema.TABLES")) return rows.tables;
  throw new Error(`Unexpected feedback metadata read: ${text}`);
}
function reader(rows: Fixture, calls: string[] = []) {
  return { execute: async (query: SQL): Promise<readonly [object, object]> => {
    const text = dialect.sqlToQuery(query).sql; calls.push(text); return [queryRows(text, rows), []];
  } };
}
const absent = (): Fixture => ({ tables: [], columns: [], indexes: [], foreignKeys: [], checks: [] });
const failure = async (rows: Fixture, key: string) => expect(await validateFeedbackSchema(reader(rows))).toContainEqual({ key, ok: false });
async function reconcile(rows: Fixture, enabled = false) {
  vi.resetModules();
  const calls: string[] = [];
  vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: enabled }));
  vi.doMock("./bandedSchemaValidation", () => ({ validateBandedSchema: async () => [] }));
  vi.doMock("./groupPlanSchema", () => ({ validateGroupPlanSchema: async () => [] }));
  vi.doMock("./db", () => ({ getDb: async () => ({ execute: async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql; calls.push(text);
    const sessionRows = healthySessionRevocationRows(text);
    if (sessionRows !== null) return [sessionRows, []];
    if (text.includes("UNION ALL")) return [[
      ...DESIRED_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, INDEX_NAME: null, NON_UNIQUE: null })),
      ...DESIRED_TABLES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
      ...DESIRED_INDEXES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: null, INDEX_NAME: item.name, NON_UNIQUE: item.nonUnique ? 1 : 0 })),
      ...rows.tables.map(row => ({ TABLE_NAME: row.TABLE_NAME, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
    ], []];
    if (text.includes("KEY_COLUMN_USAGE") && !text.includes("REFERENTIAL_CONSTRAINTS")) return [DESIRED_FOREIGN_KEYS.map(item => ({
      TABLE_NAME: item.table, COLUMN_NAME: item.column, REFERENCED_TABLE_NAME: item.referencedTable, REFERENCED_COLUMN_NAME: item.referencedColumn,
    })), []];
    return [queryRows(text, rows), []];
  } }) }));
  const module = await import("./schemaReconcile");
  expect((await module.reconcileSchema()).applied).toEqual([]);
  return { module, calls };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of ["./db", "../shared/feedback", "./bandedSchemaValidation", "./groupPlanSchema"]) vi.doUnmock(path);
});

describe("feedback 0140 additive storage contract", () => {
  it("ships only the three rerunnable CREATEs, matching every model declaration", () => {
    const statements = migration().split(";").map(value => value.trim()).filter(Boolean);
    expect(statements).toHaveLength(3);
    for (const table of FEEDBACK_SCHEMA) {
      const statement = statements.find(value => compact(value).startsWith(`CREATE TABLE IF NOT EXISTS ${table.name} (`));
      expect(statement).toBeDefined();
      const ddl = compact(statement ?? "");
      for (const column of table.columns) expect(ddl).toContain(`${column.name} ${compact(column.definition)}`);
      for (const index of table.indexes) expect(ddl).toContain(index.name === "PRIMARY" ? `PRIMARY KEY (${index.columns.join(", ")})`
        : `${index.unique ? "UNIQUE " : ""}KEY ${index.name} (${index.columns.join(", ")})`);
      for (const key of table.foreignKeys) expect(ddl).toContain(`CONSTRAINT ${key.name} FOREIGN KEY (${key.column}) REFERENCES ${key.referencedTable} (${key.referencedColumn}) ON DELETE ${key.deleteRule}`);
      for (const check of table.checks) expect(ddl).toContain(`CONSTRAINT ${check.name} CHECK (${compact(check.expression)})`);
      expect(ddl).toContain("ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    }
    expect(statements.every(value => value.startsWith("CREATE TABLE IF NOT EXISTS"))).toBe(true);
  });
  it("preserves contract enums, nullable consent fields, typed JSON and millisecond dates", () => {
    for (const [column, options] of [[userFeedback.feedbackType, FEEDBACK_TYPES], [userFeedback.status, feedbackStatusSchema.options], [feedbackStatusWrites.status, feedbackStatusSchema.options]] as const) {
      expect(column.getSQLType()).toBe(`ENUM(${options.map(value => `'${value}'`).join(",")}) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    }
    for (const column of [userFeedback.userId, userFeedback.canonicalPersonId, userFeedback.contactEmail, userFeedback.screenshotKey,
      feedbackScreenshotUploads.userId, feedbackScreenshotUploads.canonicalPersonId]) expect(column.notNull).toBe(false);
    expect(userFeedback.contactEmailVerified.default).toBe(false);
    expect(userFeedback.diagnosticsJson.getSQLType()).toBe("json");
    for (const table of [userFeedback, feedbackScreenshotUploads, feedbackStatusWrites]) for (const column of getTableConfig(table).columns) {
      if (column.name.endsWith("At")) expect(column.getSQLType()).toBe("datetime(3)");
      expect(() => JSON.stringify(column.default)).not.toThrow();
    }
  });
  it("stores actor/payload bindings and independently unique durable retry keys", () => {
    for (const table of FEEDBACK_SCHEMA) {
      expect(table.indexes.some(index => index.unique && index.columns.join() === (table.name === "feedbackScreenshotUploads" ? "uploadId" : "clientRequestId"))).toBe(true);
      for (const name of ["clientRequestId", "actorDigest", ...(table.name === "feedbackScreenshotUploads" ? [] : ["payloadHash"])]) {
        const column = table.columns.find(value => value.name === name);
        expect(column).toMatchObject({ nullable: "NO", characterSet: "ascii", collation: "ascii_bin" });
      }
    }
    expect(getTableConfig(feedbackStatusWrites).columns.map(column => column.name)).toEqual([
      "clientRequestId", "actorDigest", "payloadHash", "feedbackId", "status", "adminNote", "reviewedByUserId", "reviewedAt",
    ]);
    expect(migration()).not.toMatch(/\b(?:rawIp|screenshotData|base64|lastRequestId)\b/i);
  });
  it("keeps upload cleanup receipts after feedback deletion and avoids SET NULL CHECK restrictions", () => {
    expect(feedbackScreenshotUploads.consumedAt.notNull).toBe(false);
    const upload = FEEDBACK_SCHEMA.find(table => table.name === "feedbackScreenshotUploads");
    expect(upload?.foreignKeys).toContainEqual(expect.objectContaining({ column: "consumedFeedbackId", deleteRule: "SET NULL" }));
    expect(FEEDBACK_SCHEMA.find(table => table.name === "feedbackStatusWrites")?.foreignKeys)
      .toContainEqual(expect.objectContaining({ column: "feedbackId", deleteRule: "CASCADE" }));
    for (const table of FEEDBACK_SCHEMA) for (const key of table.foreignKeys.filter(value => value.deleteRule === "SET NULL")) {
      for (const check of table.checks) expect(check.expression).not.toMatch(new RegExp(`\\b${key.column}\\b`));
    }
    expect(upload?.columns.map(column => column.name)).toEqual(expect.arrayContaining(["intendedKey", "actualKey", "deletePendingAt", "deletedAt", "expiresAt"]));
  });
});

describe("feedback group SELECT-only readiness", () => {
  it("skips only a fully absent group with the switch off; switch on requires all tables", async () => {
    expect(await validateFeedbackSchema(reader(absent()), false)).toEqual([]);
    expect(await validateFeedbackSchema(reader(absent()), true)).toContainEqual({ key: "table:userFeedback", ok: false });
    const { module, calls } = await reconcile(absent());
    expect(module.isSchemaReconciled()).toBe(true);
    expect(calls).toHaveLength(8);
    expect(calls.every(text => text.startsWith("SELECT"))).toBe(true);
    expect(calls.filter(text => healthySessionRevocationRows(text) !== null)).toHaveLength(6);
    for (const key of ["table-engine", "columns", "indexes", "constraints", "checks", "user-fk"]) {
      expect(module.getLastReconcileResults()).toContainEqual({ statement: `sessionRevocations:${key}`, ok: true });
    }
    expect((await reconcile(absent(), true)).module.isSchemaReconciled()).toBe(false);
  });
  it.each(["userFeedback", "feedbackScreenshotUploads", "feedbackStatusWrites"])("refuses a partial install containing only %s", async name => {
    const rows = absent(); rows.tables = fixture().tables.filter(row => row.TABLE_NAME === name);
    const { module, calls } = await reconcile(rows);
    expect(module.isSchemaReconciled()).toBe(false);
    expect(calls.every(text => text.startsWith("SELECT"))).toBe(true);
  });
  it("accepts the full migration and lowercased MySQL identifiers", async () => {
    const { module, calls } = await reconcile(fixture());
    expect(module.isSchemaReconciled()).toBe(true);
    expect(calls.every(text => text.startsWith("SELECT"))).toBe(true);
    const db = { execute: async (query: SQL): Promise<readonly [object, object]> => [queryRows(dialect.sqlToQuery(query).sql, fixture()).map(row =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "string" && key.endsWith("NAME") ? value.toLowerCase() : value]))), []] };
    expect((await validateFeedbackSchema(db)).every(check => check.ok)).toBe(true);
    const rows = fixture();
    rows.columns = rows.columns.map(column => ({ ...column, COLUMN_DEFAULT: column.EXTRA.startsWith("default_generated") ? column.COLUMN_DEFAULT?.toUpperCase() ?? null : column.COLUMN_DEFAULT }));
    expect((await validateFeedbackSchema(reader(rows))).every(check => check.ok)).toBe(true);
  });
  it("rejects each missing field, key, FK and enforced CHECK", async () => {
    for (const table of FEEDBACK_SCHEMA) {
      for (const column of table.columns) { const rows = fixture(); rows.columns = rows.columns.filter(row => row.TABLE_NAME !== table.name || row.COLUMN_NAME !== column.name); await failure(rows, `definition:${table.name}.${column.name}`); }
      for (const index of table.indexes) { const rows = fixture(); rows.indexes = rows.indexes.filter(row => row.TABLE_NAME !== table.name || row.INDEX_NAME !== index.name); await failure(rows, `definition:${table.name}.${index.name}`); }
      for (const key of table.foreignKeys) { const rows = fixture(); rows.foreignKeys = rows.foreignKeys.filter(row => row.TABLE_NAME !== table.name || row.CONSTRAINT_NAME !== key.name); await failure(rows, `definition:${table.name}.${key.name}`); }
      for (const check of table.checks) { const rows = fixture(); rows.checks = rows.checks.filter(row => row.TABLE_NAME !== table.name || row.CONSTRAINT_NAME !== check.name); await failure(rows, `check:${table.name}.${check.name}`); }
    }
  });
  it("rejects mismatched collations, bounds/defaults/nullability, key order/prefixes and FK actions", async () => {
    for (const change of [{ COLLATION_NAME: "ascii_general_ci" }, { COLUMN_TYPE: "char(35)" }, { IS_NULLABLE: "YES" }, { COLUMN_DEFAULT: "invented" }]) {
      const rows = fixture(); Object.assign(rows.columns.find(row => row.TABLE_NAME === "userFeedback" && row.COLUMN_NAME === "clientRequestId") ?? {}, change);
      await failure(rows, "definition:userFeedback.clientRequestId");
    }
    for (const change of [{ NON_UNIQUE: 1 }, { SUB_PART: 8 }, { COLUMN_NAME: "actorDigest" }, { SEQ_IN_INDEX: 2 }]) {
      const rows = fixture(); Object.assign(rows.indexes.find(row => row.INDEX_NAME === "feedback_request_unique") ?? {}, change);
      await failure(rows, "definition:userFeedback.feedback_request_unique");
    }
    for (const change of [{ DELETE_RULE: "CASCADE" }, { UPDATE_RULE: "CASCADE" }, { REFERENCED_COLUMN_NAME: "wrong" }]) {
      const rows = fixture(); Object.assign(rows.foreignKeys.find(row => row.CONSTRAINT_NAME === "feedback_upload_consumed_fk") ?? {}, change);
      await failure(rows, "definition:feedbackScreenshotUploads.feedback_upload_consumed_fk");
    }
    for (const change of [{ ENFORCED: "NO" }, { CHECK_CLAUSE: "TRUE" }, { CHECK_CLAUSE: "CHAR_LENGTH(description) <= 5000" }]) {
      const rows = fixture(); Object.assign(rows.checks.find(row => row.CONSTRAINT_NAME === "feedback_text_ck") ?? {}, change);
      await failure(rows, "check:userFeedback.feedback_text_ck");
    }
    await expect(validateFeedbackSchema({ execute: async () => [[{ TABLE_NAME: 9 }], []] })).rejects.toThrow();
  });
});

