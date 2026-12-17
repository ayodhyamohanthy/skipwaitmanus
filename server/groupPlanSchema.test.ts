import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { groupPlanCheckExpression } from "./groupPlanCheckExpression";
import { validateGroupPlanSchema, type GroupPlanSchemaReader } from "./groupPlanSchema";
import { GROUP_PLAN_SCHEMA } from "./groupPlanSchemaMetadata";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { healthySessionRevocationRows } from "./testFixtures/sessionRevocationMetadata";

const dialect = new MySqlDialect();
// These synthetic driver rows follow model metadata; groupPlanModels.test.ts
// independently compares every metadata input with immutable SQL, including the deferred FK.
function fixture() {
  return {
    tables: GROUP_PLAN_SCHEMA.map(table => ({ TABLE_NAME: table.name, ENGINE: "InnoDB", TABLE_TYPE: "BASE TABLE" })),
    columns: GROUP_PLAN_SCHEMA.flatMap(table => table.columns.map(column => ({ TABLE_NAME: table.name, COLUMN_NAME: column.name,
      COLUMN_TYPE: column.type, IS_NULLABLE: column.nullable, COLUMN_DEFAULT: column.defaultValue, EXTRA: column.extra,
      ORDINAL_POSITION: column.ordinal, DATETIME_PRECISION: column.precision === null ? null : Number(column.precision),
      CHARACTER_SET_NAME: column.characterSet, COLLATION_NAME: column.collation }))),
    indexes: GROUP_PLAN_SCHEMA.flatMap(table => table.indexes.flatMap(index => index.columns.map((column, position) => ({
      TABLE_NAME: table.name, INDEX_NAME: index.name, COLUMN_NAME: column, SEQ_IN_INDEX: position + 1,
      NON_UNIQUE: index.unique ? 0 : 1, SUB_PART: null as number | null })))),
    foreignKeys: GROUP_PLAN_SCHEMA.flatMap(table => table.foreignKeys.flatMap(key => key.columns.map((column, position) => ({
      TABLE_NAME: table.name, CONSTRAINT_NAME: key.name, COLUMN_NAME: column, REFERENCED_TABLE_NAME: key.referencedTable,
      REFERENCED_COLUMN_NAME: key.referencedColumns[position] ?? "", ORDINAL_POSITION: position + 1, DELETE_RULE: key.deleteRule, UPDATE_RULE: key.updateRule })))),
    checks: GROUP_PLAN_SCHEMA.flatMap(table => table.checks.map(check => ({ TABLE_NAME: table.name, CONSTRAINT_NAME: check.name, ENFORCED: "YES", CHECK_CLAUSE: check.expression }))),
  };
}
type Fixture = ReturnType<typeof fixture>;
function queryRows(text: string, rows: Fixture): object[] {
  if (text.includes("CHECK_CLAUSE")) return rows.checks;
  if (text.includes("REFERENTIAL_CONSTRAINTS")) return rows.foreignKeys;
  if (text.includes("COLUMN_TYPE")) return rows.columns;
  if (text.includes("SEQ_IN_INDEX")) return rows.indexes;
  if (text.includes("information_schema.TABLES")) return rows.tables;
  throw new Error(`Unexpected Group validation query: ${text}`);
}
function reader(rows: Fixture, calls: string[] = []): GroupPlanSchemaReader {
  return { execute: async query => { const text = dialect.sqlToQuery(query).sql; calls.push(text); return [queryRows(text, rows), []]; } };
}
const failed = async (rows: Fixture, key: string) => expect(await validateGroupPlanSchema(reader(rows))).toContainEqual({ key, ok: false });
const presence = () => [
  ...DESIRED_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, INDEX_NAME: null, NON_UNIQUE: null })),
  ...DESIRED_TABLES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
  ...DESIRED_INDEXES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: null, INDEX_NAME: item.name, NON_UNIQUE: item.nonUnique ? 1 : 0 })),
];
async function reconcile(rows: Fixture) {
  vi.resetModules();
  const calls: string[] = [];
  vi.doMock("./bandedSchemaValidation", () => ({ validateBandedSchema: async () => [] }));
  // Feedback has its own exhaustive readiness suites; isolate the pre-existing contract from the shipped switch.
  vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: false }));
  vi.doMock("./db", () => ({ getDb: async () => ({ execute: async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql; calls.push(text);
    const sessionRows = healthySessionRevocationRows(text);
    if (sessionRows !== null) return [sessionRows, []];
    if (text.includes("UNION ALL")) return [presence(), []];
    if (text.includes("KEY_COLUMN_USAGE") && !text.includes("REFERENTIAL_CONSTRAINTS")) return [DESIRED_FOREIGN_KEYS.map(item => ({
      TABLE_NAME: item.table, COLUMN_NAME: item.column, REFERENCED_TABLE_NAME: item.referencedTable, REFERENCED_COLUMN_NAME: item.referencedColumn,
    })), []];
    return [queryRows(text, rows), []];
  } }) }));
  const module = await import("./schemaReconcile");
  expect((await module.reconcileSchema()).applied).toEqual([]);
  return { module, calls };
}
afterEach(() => { vi.restoreAllMocks(); vi.doUnmock("./db"); vi.doUnmock("./bandedSchemaValidation"); });

describe("Group 0128 read-only storage validation", () => {
  it("accepts exactly migrated metadata with bounded SELECT-only queries", async () => {
    const calls: string[] = [], checks = await validateGroupPlanSchema(reader(fixture(), calls));
    expect(checks.length).toBeGreaterThan(200);
    expect(checks.every(check => check.ok)).toBe(true);
    expect(calls).toHaveLength(5);
    expect(calls.every(text => text.startsWith("SELECT") && text.includes("LOWER(") && text.includes(" IN ("))).toBe(true);
    expect(calls.join(" ")).not.toMatch(/\b(?:ALTER|CREATE|DROP|INSERT|DELETE|UPDATE)\s/i);
  });
  it.each(GROUP_PLAN_SCHEMA)("$name rejects every missing table, column, key, FK and CHECK", async table => {
    const rows = fixture(); rows.tables = rows.tables.filter(row => row.TABLE_NAME !== table.name);
    await failed(rows, `table:${table.name}`);
    for (const column of table.columns) { const rows = fixture(); rows.columns = rows.columns.filter(row => row.TABLE_NAME !== table.name || row.COLUMN_NAME !== column.name); await failed(rows, `definition:${table.name}.${column.name}`); }
    for (const index of table.indexes) { const rows = fixture(); rows.indexes = rows.indexes.filter(row => row.TABLE_NAME !== table.name || row.INDEX_NAME !== index.name); await failed(rows, `definition:${table.name}.${index.name}`); }
    for (const key of table.foreignKeys) { const rows = fixture(); rows.foreignKeys = rows.foreignKeys.filter(row => row.TABLE_NAME !== table.name || row.CONSTRAINT_NAME !== key.name); await failed(rows, `definition:${table.name}.${key.name}`); }
    for (const check of table.checks) { const rows = fixture(); rows.checks = rows.checks.filter(row => row.TABLE_NAME !== table.name || row.CONSTRAINT_NAME !== check.name); await failed(rows, `check:${table.name}.${check.name}`); }
  });
  it("rejects every changed column dimension, reordered enum and default/auto increment", async () => {
    for (const change of [{ COLUMN_TYPE: "char(35)" }, { IS_NULLABLE: "YES" }, { COLUMN_DEFAULT: "0" }, { EXTRA: "auto_increment" },
      { ORDINAL_POSITION: 2 }, { CHARACTER_SET_NAME: "utf8mb4" }, { COLLATION_NAME: "ascii_general_ci" }]) {
      const rows = fixture(); Object.assign(rows.columns[0] ?? {}, change); await failed(rows, "definition:groupPlanGroups.id");
    }
    for (const [name, change] of [["createdAt", { DATETIME_PRECISION: 0 }], ["environment", { COLUMN_TYPE: "enum('live','test')" }],
      ["buyerUserId", { COLUMN_TYPE: "int unsigned" }]] as const) {
      const rows = fixture(); Object.assign(rows.columns.find(row => row.TABLE_NAME === "groupPlanGroups" && row.COLUMN_NAME === name) ?? {}, change);
      await failed(rows, `definition:groupPlanGroups.${name}`);
    }
    for (const [table, column, change] of [["groupPlanOrders", "total", { COLUMN_TYPE: "bigint" }],
      ["groupPlanProviderEvents", "id", { EXTRA: "" }], ["groupPlanGrantReceipts", "revokedUnits", { COLUMN_DEFAULT: "1" }]] as const) {
      const rows = fixture(); Object.assign(rows.columns.find(row => row.TABLE_NAME === table && row.COLUMN_NAME === column) ?? {}, change); await failed(rows, `definition:${table}.${column}`);
    }
  });
  it("rejects prefix/nonunique/reordered keys and named FK endpoint/actions drift", async () => {
    for (const change of [{ NON_UNIQUE: 1 }, { SUB_PART: 4 }, { SEQ_IN_INDEX: 2 }, { COLUMN_NAME: "id" }]) {
      const rows = fixture(); Object.assign(rows.indexes.find(row => row.INDEX_NAME === "group_plan_orders_idempotency_unique") ?? {}, change);
      await failed(rows, "definition:groupPlanOrders.group_plan_orders_idempotency_unique");
    }
    for (const change of [{ DELETE_RULE: "CASCADE" }, { UPDATE_RULE: "CASCADE" }, { REFERENCED_TABLE_NAME: "users" },
      { REFERENCED_COLUMN_NAME: "other" }, { CONSTRAINT_NAME: "renamed" }, { COLUMN_NAME: "id" }]) {
      const rows = fixture(); Object.assign(rows.foreignKeys.find(row => row.CONSTRAINT_NAME === "group_plan_allocations_component_fk") ?? {}, change);
      await failed(rows, "definition:groupPlanAllocations.group_plan_allocations_component_fk");
    }
  });
  it("refuses weakened, disabled and regrouped CHECKs without changing quoted literals", async () => {
    for (const change of [{ ENFORCED: "NO" }, { CHECK_CLAUSE: "attempts <= 6" }, { CHECK_CLAUSE: "attempts <= 5 OR 1 = 1" }]) {
      const rows = fixture(); Object.assign(rows.checks.find(row => row.CONSTRAINT_NAME === "group_plan_email_attempts_ck") ?? {}, change);
      await failed(rows, "check:groupPlanEmailOutbox.group_plan_email_attempts_ck");
    }
    for (const [name, expression] of [["group_plan_components_term_ck", "(termEnd IS NULL OR termStart IS NOT NULL) AND termEnd > termStart"],
      ["group_plan_send_approval_request_ck", "(state = 'SENT') = (requestId IS NOT NULL)"]] as const) {
      const rows = fixture(); Object.assign(rows.checks.find(row => row.CONSTRAINT_NAME === name) ?? {}, { CHECK_CLAUSE: expression });
      expect((await validateGroupPlanSchema(reader(rows))).find(check => check.key.endsWith(name))?.ok).toBe(false);
    }
  });
  it("accepts lowercase identifiers and numeric string metadata while preserving definition semantics", async () => {
    const rows = fixture();
    const db: GroupPlanSchemaReader = { execute: async query => [queryRows(dialect.sqlToQuery(query).sql, rows).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
      typeof value === "number" ? String(value) : typeof value === "string" && ["TABLE_NAME", "COLUMN_NAME", "INDEX_NAME", "CONSTRAINT_NAME", "REFERENCED_TABLE_NAME", "REFERENCED_COLUMN_NAME"].includes(key) ? value.toLowerCase() : value]))), []] };
    expect((await validateGroupPlanSchema(db)).every(check => check.ok)).toBe(true);
  });
  it("rejects malformed external metadata before trusting definitions", async () => {
    await expect(validateGroupPlanSchema({ execute: async () => [[{ TABLE_NAME: 4 }], []] })).rejects.toThrow();
  });
  it("accepts MySQL's immediate NO ACTION update default and escaped CHECK metadata", async () => {
    const rows = fixture();
    rows.foreignKeys = rows.foreignKeys.map(row => ({ ...row, UPDATE_RULE: "NO ACTION" }));
    rows.checks = rows.checks.map(row => ({ ...row, CHECK_CLAUSE: row.CHECK_CLAUSE.replace(/'([A-Za-z0-9_]+)'/g, "_utf8mb4\\'$1\\'") }));
    expect((await validateGroupPlanSchema(reader(rows))).filter(check => !check.ok)).toEqual([]);
  });
  it("holds actual reconcile readiness on Group drift then recovers with no writes", async () => {
    const rows = fixture(), healthy = rows.checks;
    rows.checks = rows.checks.filter(row => row.CONSTRAINT_NAME !== "group_plan_grants_units_ck");
    const { module, calls } = await reconcile(rows);
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: "check:groupPlanGrantReceipts.group_plan_grants_units_ck", ok: false, errorCode: "SCHEMA_MISMATCH" });
    rows.checks = healthy;
    expect((await module.reconcileSchema()).applied).toEqual([]);
    expect(module.isSchemaReconciled()).toBe(true);
    expect(module.getLastReconcileError()).toBeNull();
    expect(calls.every(text => text.startsWith("SELECT"))).toBe(true);
    for (const table of GROUP_PLAN_SCHEMA) for (const column of table.columns) expect(module.getLastReconcileResults()).toContainEqual({ statement: `definition:${table.name}.${column.name}`, ok: true });
  });
});

describe("Bounded Group CHECK expression grammar", () => {
  it("ignores only presentation and redundant grouping, preserving MySQL precedence", () => {
    expect(groupPlanCheckExpression("((`state` = _utf8mb4'sent')) = ((`requestId` is not null))"))
      .toBe(groupPlanCheckExpression("(state = 'sent') = (requestId IS NOT NULL)"));
    expect(groupPlanCheckExpression("((`state` = _utf8mb4\\'sent\\') = (`requestId` is not null))"))
      .toBe(groupPlanCheckExpression("(state = 'sent') = (requestId IS NOT NULL)"));
    expect(groupPlanCheckExpression("(a OR b) AND c")).not.toBe(groupPlanCheckExpression("a OR b AND c"));
    expect(groupPlanCheckExpression("a - (b - c)")).not.toBe(groupPlanCheckExpression("a - b - c"));
    expect(groupPlanCheckExpression("state = 'SENT'")).not.toBe(groupPlanCheckExpression("state = 'sent'"));
  });
  it.each(["", "a; DROP TABLE t", "a /*comment*/ = 1", "a = RAND()", "a = 'truncated", "(".repeat(65) + "1" + ")".repeat(65)])("fails closed for unsupported input %#", text => {
    expect(groupPlanCheckExpression(text)).toBeNull();
  });
});
