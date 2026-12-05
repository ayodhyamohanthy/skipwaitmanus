import { readFileSync } from "node:fs";
import { getTableName, is, type SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { canonicalPeople, referralRequests, requestShareLinks, requestShareQuotas } from "../drizzle/schema";
import { BANDED_CHECK_CONSTRAINTS, BANDED_PLAN_COLUMNS } from "./bandedSchemaValidation";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

vi.mock("./db", () => ({ getDb: vi.fn() }));

const migration = readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8");
const dialect = new MySqlDialect();
// Ignore SQL layout/keyword case, never bytes inside string literals.
const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, index) => index % 2
  ? part : part.replaceAll("`", "").replace(/\s+/g, "").toLowerCase()).join("");

function clauses(statement: string): string[] {
  const start = statement.indexOf("("), end = statement.lastIndexOf(")");
  if (start < 0 || end <= start) throw new Error("Missing table declaration");
  const body = statement.slice(start + 1, end), result: string[] = [];
  let depth = 0, quoted = false, offset = 0;
  for (let position = 0; position < body.length; position += 1) {
    const character = body[position];
    if (character === "'") {
      if (quoted && body[position + 1] === "'") { position += 1; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) { result.push(body.slice(offset, position).trim()); offset = position + 1; }
    }
  }
  if (depth !== 0 || quoted) throw new Error("Unbalanced table declaration");
  return [...result, body.slice(offset).trim()];
}
function migrated(table: string): string[] {
  const statement = migration.split(";").find(text => text.trimStart().startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`));
  if (!statement) throw new Error(`Missing migration table: ${table}`);
  return clauses(statement);
}
const models = [["requestShareQuotas", requestShareQuotas], ["requestShareLinks", requestShareLinks]] as const;
const migratedColumns = (table: string) => migrated(table).filter(clause => /^\w+ (?:INT|CHAR|VARCHAR|ENUM|DATETIME)\b/.test(clause));
function columnDeclaration(column: MySqlColumn): string {
  const increment = "autoIncrement" in column && column.autoIncrement === true;
  return `${column.name} ${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}${increment ? " AUTO_INCREMENT" : ""}`;
}
function primaryColumns(table: MySqlTable): string[][] {
  const config = getTableConfig(table);
  return [...config.columns.filter(column => column.primary).map(column => [column.name]),
    ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
}
function indexColumns(columns: readonly (MySqlColumn | SQL)[]): string[] {
  return columns.map(column => {
    if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
    return column.name;
  });
}

describe("request-sharing models match immutable migration 0134 (not live MySQL proof)", () => {
  it.each(models)("%s has exact columns, independent keys, restrictive FKs and checks", (name, table) => {
    expect(table, "missing sharing model").toBeDefined();
    const config = getTableConfig(table), expected = migrated(name);
    expect(config.name).toBe(name);
    expect(config.columns.map(column => normalize(columnDeclaration(column)))).toEqual(migratedColumns(name).map(normalize));
    expect(primaryColumns(table).map(columns => normalize(`PRIMARY KEY (${columns.join(",")})`)))
      .toEqual(expected.filter(clause => clause.startsWith("PRIMARY KEY")).map(normalize));
    expect(config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${indexColumns(index.config.columns).join(",")})`)).sort())
      .toEqual(expected.filter(clause => /^(UNIQUE )?KEY /.test(clause)).map(normalize).sort());
    expect(config.uniqueConstraints).toEqual([]);
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(reference.foreignColumns).toEqual([reference.foreignTable === canonicalPeople ? canonicalPeople.id : referralRequests.id]);
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE ${key.onDelete} ON UPDATE ${key.onUpdate}`);
    }).sort()).toEqual(expected.filter(clause => clause.includes(" FOREIGN KEY ")).map(normalize).sort());
    expect(config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort())
      .toEqual(expected.filter(clause => clause.includes(" CHECK (")).map(normalize).sort());
    for (const column of config.columns) {
      expect(column.hasDefault).toBe(name === "requestShareLinks" && column.name === "id");
      expect([column.default, column.defaultFn, column.onUpdateFn, column.generated]).toEqual([undefined, undefined, undefined, undefined]);
    }
    const declaration = DESIRED_TABLES.find(item => item.table === name);
    expect(declaration, "missing SELECT-only declaration").toBeDefined();
    expect(clauses(declaration?.createSql ?? "").map(normalize)).toEqual(expected.map(normalize));
    expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`)))
      .toEqual(migratedColumns(name).map(normalize));
    expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => ({ name: item.name, columns: item.columns.replaceAll("`", "").split(","), unique: !item.nonUnique })))
      .toEqual([{ name: "PRIMARY", columns: primaryColumns(table)[0], unique: true },
        ...config.indexes.map(index => ({ name: index.config.name, columns: indexColumns(index.config.columns), unique: index.config.unique }))]);
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === name)).toEqual(config.foreignKeys.map(key => {
      const reference = key.reference();
      return { table: name, column: reference.columns[0]?.name, referencedTable: getTableName(reference.foreignTable), referencedColumn: reference.foreignColumns[0]?.name };
    }));
  });

  it("keeps all dates UTC millisecond-precise with explicit app-clock values", () => {
    const instant = new Date("2026-12-05T23:59:59.123Z");
    for (const [, table] of models) {
      expect(table).toBeDefined();
      for (const column of getTableConfig(table).columns.filter(column => column.getSQLType() === "datetime(3)")) {
        expect(column.mapToDriverValue(instant)).toBe("2026-12-05 23:59:59.123");
        expect(column.mapFromDriverValue("2026-12-05 23:59:59.123")).toEqual(instant);
      }
    }
    expectTypeOf<typeof requestShareLinks.$inferSelect.state>().toEqualTypeOf<"active" | "revoked" | "expired">();
    expectTypeOf<typeof requestShareLinks.$inferSelect.revokedAt>().toEqualTypeOf<Date | null>();
    expectTypeOf<typeof requestShareLinks.$inferSelect.activeRequestKey>().toEqualTypeOf<string | null>();
  });
});

interface MetadataRow {
  TABLE_NAME: string;
  COLUMN_NAME?: string | null;
  INDEX_NAME?: string | null;
  NON_UNIQUE?: number | null;
  REFERENCED_TABLE_NAME?: string;
  REFERENCED_COLUMN_NAME?: string;
}
function validRows(): MetadataRow[] {
  return [...DESIRED_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column })),
    ...DESIRED_TABLES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: "id" })),
    ...DESIRED_INDEXES.map(item => ({ TABLE_NAME: item.table, INDEX_NAME: item.name, NON_UNIQUE: item.nonUnique ? 1 : 0 }))];
}
const validForeignKeys = (): MetadataRow[] => DESIRED_FOREIGN_KEYS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column,
  REFERENCED_TABLE_NAME: item.referencedTable, REFERENCED_COLUMN_NAME: item.referencedColumn }));
function bandedRows(text: string) {
  if (text.includes("TABLE_CONSTRAINTS")) return BANDED_CHECK_CONSTRAINTS.map(item => ({ TABLE_NAME: item.table, CONSTRAINT_NAME: item.name, ENFORCED: "YES" }));
  if (text.includes("SEQ_IN_INDEX")) return DESIRED_INDEXES.filter(item => item.table.startsWith("banded")).flatMap(item => item.columns.replaceAll("`", "").split(",").map((column, index) => ({ TABLE_NAME: item.table, INDEX_NAME: item.name, COLUMN_NAME: column, SEQ_IN_INDEX: index + 1, NON_UNIQUE: item.nonUnique ? 1 : 0, SUB_PART: null })));
  if (text.includes("COLUMN_TYPE")) return BANDED_PLAN_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, COLUMN_TYPE: `enum(${item.values.map(value => `'${value}'`).join(",")})`, IS_NULLABLE: "NO", COLUMN_DEFAULT: item.defaultValue }));
  return null;
}
async function reconcile(rows: MetadataRow[], foreignKeys = validForeignKeys()) {
  vi.resetModules();
  const calls: string[] = [];
  vi.doMock("./db", () => ({ getDb: async () => ({ execute: async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql;
    calls.push(text);
    return [bandedRows(text) ?? (text.includes("KEY_COLUMN_USAGE") ? foreignKeys : rows), []];
  } }) }));
  const module = await import("./schemaReconcile");
  const result = await module.reconcileSchema();
  expect(result.applied).toEqual([]);
  expect(calls).toHaveLength(5);
  expect(calls.every(text => text.trimStart().startsWith("SELECT"))).toBe(true);
  expect(calls.join(" ")).not.toMatch(/\b(?:CREATE|ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
  return module;
}
async function expectMismatch(rows: MetadataRow[], statement: string, foreignKeys = validForeignKeys()) {
  const module = await reconcile(rows, foreignKeys);
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual({ statement, ok: false, errorCode: "SCHEMA_MISMATCH" });
}
afterEach(() => { vi.restoreAllMocks(); vi.doUnmock("./db"); });

describe("request-sharing SELECT-only readiness", () => {
  it("accepts complete migrated metadata, including Azure-folded table identifiers", async () => {
    const module = await reconcile(validRows().map(row => ({ ...row, TABLE_NAME: row.TABLE_NAME.toLowerCase() })),
      validForeignKeys().map(row => ({ ...row, TABLE_NAME: row.TABLE_NAME.toLowerCase(), REFERENCED_TABLE_NAME: row.REFERENCED_TABLE_NAME?.toLowerCase() })));
    expect(module.isSchemaReconciled()).toBe(true);
  });
  it.each(models.map(([name]) => name))("refuses missing %s without creating it", async table => {
    await expectMismatch(validRows().filter(row => row.TABLE_NAME !== table), `table:${table}`);
  });
  it.each(models.flatMap(([table]) => migratedColumns(table).map(clause => [table, clause.split(" ")[0]] as const)))
  ("refuses missing %s.%s without repairing it", async (table, column) => {
    await expectMismatch(validRows().filter(row => row.TABLE_NAME !== table || row.COLUMN_NAME !== column), `column:${table}.${column}`);
  });
  it.each([
    ["requestShareQuotas", "PRIMARY", false], ["requestShareLinks", "PRIMARY", false],
    ["requestShareLinks", "requestShareLinks_tokenHash_uq", false], ["requestShareLinks", "requestShareLinks_activeRequest_uq", false],
    ["requestShareLinks", "requestShareLinks_operation_uq", false], ["requestShareLinks", "requestShareLinks_person_created_idx", true],
    ["requestShareLinks", "requestShareLinks_request_idx", true], ["requestShareLinks", "requestShareLinks_expiry_idx", true],
  ] as const)("refuses missing/nonunique drift on %s.%s", async (table, name, nonUnique) => {
    const matches = (row: MetadataRow) => row.TABLE_NAME === table && row.INDEX_NAME === name;
    await expectMismatch(validRows().filter(row => !matches(row)), `index:${table}.${name}`);
    await expectMismatch(validRows().map(row => matches(row) ? { ...row, NON_UNIQUE: nonUnique ? 0 : 1 } : row), `index:${table}.${name}`);
  });
  it.each([["requestShareQuotas", "canonicalPersonId"], ["requestShareLinks", "requestId"], ["requestShareLinks", "canonicalPersonId"]] as const)
  ("refuses missing/wrong-parent FK %s.%s without DDL", async (table, column) => {
    const matches = (row: MetadataRow) => row.TABLE_NAME === table && row.COLUMN_NAME === column;
    await expectMismatch(validRows(), `fk:${table}.${column}`, validForeignKeys().filter(row => !matches(row)));
    await expectMismatch(validRows(), `fk:${table}.${column}`, validForeignKeys().map(row => matches(row) ? { ...row, REFERENCED_TABLE_NAME: "wrongParent" } : row));
  });
});
