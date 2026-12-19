import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  openReferralConsents, openReferralTargets, openReferralWeekCounters,
  openReferralCardGrants, openReferralInterests, openReferralOutbox,
} from "../drizzle/schema";
import { OPEN_TO_REFERRALS_ENABLED, OPEN_REFERRAL_PILOT_COMPANIES } from "../shared/openToReferrals";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { healthySessionRevocationRows } from "./testFixtures/sessionRevocationMetadata";

const migration = readFileSync(new URL("../drizzle/deploy/0131_open_to_referrals.sql", import.meta.url), "utf8");
const dialect = new MySqlDialect();
const models = [
  ["openReferralConsents", openReferralConsents], ["openReferralTargets", openReferralTargets],
  ["openReferralWeekCounters", openReferralWeekCounters], ["openReferralCardGrants", openReferralCardGrants],
  ["openReferralInterests", openReferralInterests], ["openReferralOutbox", openReferralOutbox],
] as const;
// Preserve literal bytes, enum ordering and logical grouping; ignore SQL layout only.
const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2
  ? part : part.replaceAll("`", "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").toLowerCase()).join("").trim();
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
  expect(depth).toBe(0);
  expect(quoted).toBe(false);
  return result;
}
function tableClauses(text: string, table: string): string[] {
  const definition = text.match(new RegExp(`^CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)^\\)(?:;|\\s*$)`, "m"))?.[1];
  if (!definition) throw new Error(`Missing immutable 0131 declaration: ${table}`);
  return clauses(definition).map(normalize);
}
const migratedClauses = (table: string) => tableClauses(migration, table);
function primaryColumns(table: MySqlTable): string[][] {
  const config = getTableConfig(table);
  return [...config.columns.filter(column => column.primary).map(column => [column.name]), ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
}

describe("OPEN-schema exact 0131 metadata (not production migration proof)", () => {
  it("parses exactly six immutable CREATEs, including five CHECKs and the generated expression", () => {
    expect([...migration.matchAll(/^CREATE TABLE IF NOT EXISTS openReferral/gm)]).toHaveLength(6);
    expect(models.flatMap(([name]) => migratedClauses(name)).filter(clause => clause.includes(" check("))).toHaveLength(5);
    expect(migratedClauses("openReferralInterests")).toContain("openslot tinyint generated always as(case when state = 'open' then 1 else null end)stored");
  });

  it.each(models)("%s preserves all columns, defaults, keys, named FKs and CHECKs", (name, table) => {
    expect(table, "missing OPEN model").toBeDefined();
    const config = getTableConfig(table);
    const expected = migratedClauses(name);
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      if (column.generated) {
        const expression = column.generated.as;
        if (!is(expression, SQL)) throw new Error("Expected a native SQL generated expression");
        definition += ` GENERATED ALWAYS AS (${dialect.sqlToQuery(expression).sql}) ${column.generated.mode}`;
      } else {
        definition += column.notNull ? " NOT NULL" : " NULL";
        if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
        if (column.default !== undefined) definition += ` DEFAULT ${typeof column.default === "string" ? `'${column.default}'` : String(column.default)}`;
      }
      expect(column.defaultFn, column.name).toBeUndefined();
      expect(column.onUpdateFn, column.name).toBeUndefined();
      return normalize(definition);
    });
    expect(definitions).toEqual(expected.filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
    expect(primaryColumns(table).map(columns => normalize(`PRIMARY KEY (${columns.join(",")})`)))
      .toEqual(expected.filter(clause => clause.startsWith("primary key")));
    expect(config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
      return column.name;
    }).join(",")})`)).sort()).toEqual(expected.filter(clause => /^(unique )?key /.test(clause)).sort());
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("restrict");
      expect(key.onUpdate ?? "restrict").toBe("restrict");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE RESTRICT`);
    }).sort()).toEqual(expected.filter(clause => clause.includes(" foreign key")).sort());
    expect(config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort())
      .toEqual(expected.filter(clause => clause.includes(" check(")).sort());
    expect(config.uniqueConstraints).toEqual([]);
    expect(DESIRED_TABLES.some(item => item.table === name)).toBe(true);
    expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`))).toEqual(definitions);
  });

  it.each(models)("%s has exact read-only table/key/FK manifests, including InnoDB supporting indexes", (name) => {
    const declaration = DESIRED_TABLES.find(item => item.table === name);
    expect(declaration, "missing OPEN table manifest").toBeDefined();
    const expected = migratedClauses(name);
    expect(tableClauses(declaration?.createSql ?? "", name)).toEqual(expected);
    const keys = expected.filter(clause => /^(primary key|(?:unique )?key )/.test(clause)).map(clause => {
      const match = clause.match(/^(primary key|unique key (\w+)|key (\w+))\(([^)]+)\)$/);
      if (!match?.[4]) throw new Error(`Invalid migrated index: ${clause}`);
      return { name: match[1] === "primary key" ? "primary" : match[2] ?? match[3], columns: match[4].split(","), unique: !clause.startsWith("key ") };
    });
    const foreignKeys = expected.filter(clause => clause.includes(" foreign key(")).map(clause => {
      const match = clause.match(/^constraint (\w+) foreign key\((\w+)\)references (\w+)\(id\)on delete restrict$/);
      if (!match?.[1] || !match[2] || !match[3]) throw new Error(`Invalid migrated FK: ${clause}`);
      if (!keys.some(key => key.columns[0] === match[2])) keys.push({ name: match[1], columns: [match[2]], unique: false });
      return { table: name.toLowerCase(), column: match[2], referencedTable: match[3], referencedColumn: "id" };
    });
    expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => ({
      name: item.name.toLowerCase(), columns: normalize(item.columns).split(","), unique: !item.nonUnique,
    })).sort((a, b) => String(a.name).localeCompare(String(b.name))))
      .toEqual(keys.sort((a, b) => String(a.name).localeCompare(String(b.name))));
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === name).map(item => ({
      table: item.table.toLowerCase(), column: item.column.toLowerCase(), referencedTable: item.referencedTable.toLowerCase(), referencedColumn: item.referencedColumn.toLowerCase(),
    }))).toEqual(foreignKeys);
  });

  it("omits stored openSlot from inserts and preserves explicit UTC milliseconds", () => {
    expect(openReferralInterests, "missing OPEN interest model").toBeDefined();
    expectTypeOf<"openSlot">().not.toMatchTypeOf<keyof typeof openReferralInterests.$inferInsert>();
    expectTypeOf<typeof openReferralInterests.$inferSelect.openSlot>().toEqualTypeOf<number | null>();
    const createdAt = new Date("2026-12-02T03:04:05.123Z");
    const query = drizzle.mock().insert(openReferralInterests).values({
      publicRef: "12345678-1234-4123-8123-123456789abc", referrerPersonId: 1, seekerPersonId: 2,
      consentId: 3, companyId: 4, catalogJobId: 5, cardTokenHash: "a".repeat(64),
      idempotencyKey: "22345678-1234-4123-8123-123456789abc", createdAt,
      expiresAt: new Date("2026-12-16T03:04:05.123Z"),
    }).toSQL();
    expect(query.sql).not.toContain("openSlot");
    expect(query.params).toContain("2026-12-02 03:04:05.123");
    expect(openReferralInterests.createdAt.mapFromDriverValue("2026-12-02 03:04:05.123")).toEqual(createdAt);
  });

  it("ships the released switch on with the allowlist retired for every listed company", () => {
    expect(OPEN_TO_REFERRALS_ENABLED).toBe(true);
    expect(OPEN_REFERRAL_PILOT_COMPANIES).toEqual([]);
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.doUnmock("./db"); vi.doUnmock("./bandedSchemaValidation"); vi.doUnmock("./groupPlanSchema"); });

const presenceRows = () => [
  ...DESIRED_COLUMNS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, INDEX_NAME: null, NON_UNIQUE: null })),
  ...DESIRED_TABLES.filter(item => !DESIRED_COLUMNS.some(column => column.table === item.table))
    .map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: "id", INDEX_NAME: null, NON_UNIQUE: null })),
  ...DESIRED_INDEXES.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: null, INDEX_NAME: item.name, NON_UNIQUE: item.nonUnique ? 1 : 0 })),
];
const foreignKeyRows = () => DESIRED_FOREIGN_KEYS.map(item => ({ TABLE_NAME: item.table, COLUMN_NAME: item.column, REFERENCED_TABLE_NAME: item.referencedTable, REFERENCED_COLUMN_NAME: item.referencedColumn }));
async function readiness(rows = presenceRows, foreignKeys = foreignKeyRows) {
  vi.resetModules();
  const calls: string[] = [];
  // Isolate OPEN presence/uniqueness checks from the separately tested banded validator.
  vi.doMock("./bandedSchemaValidation", () => ({ validateBandedSchema: async () => [] }));
  vi.doMock("./groupPlanSchema", () => ({ validateGroupPlanSchema: async () => [] }));
  vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: false }));
  vi.doMock("./db", () => ({ getDb: async () => ({ execute: async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql;
    calls.push(text);
    const sessionRows = healthySessionRevocationRows(text);
    if (sessionRows !== null) return [sessionRows, []];
    if (text.includes("UNION ALL")) return [rows(), []];
    if (text.includes("KEY_COLUMN_USAGE")) return [foreignKeys(), []];
    throw new Error(`Unexpected readiness query: ${text}`);
  } }) }));
  const module = await import("./schemaReconcile");
  expect(await module.reconcileSchema()).toEqual({ applied: [], skipped: expect.any(Array) });
  expect(calls.every(query => query.trimStart().startsWith("SELECT"))).toBe(true);
  return { module, calls };
}

describe("OPEN read-only readiness", () => {
  it("refuses missing OPEN storage with actionable checks and never attempts DDL", async () => {
    const { module } = await readiness(
      () => presenceRows().filter(row => !row.TABLE_NAME.startsWith("openReferral")),
      () => foreignKeyRows().filter(row => !row.TABLE_NAME.startsWith("openReferral")),
    );
    expect(module.isSchemaReconciled()).toBe(false);
    for (const [name] of models) expect(module.getLastReconcileResults()).toContainEqual({ statement: `table:${name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
  });
  it.each(DESIRED_COLUMNS.filter(item => item.table.startsWith("openReferral")))("refuses missing column $table / $column", async item => {
    const { module } = await readiness(() => presenceRows().filter(row => row.TABLE_NAME !== item.table || row.COLUMN_NAME !== item.column));
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `column:${item.table}.${item.column}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
  });
  it.each(DESIRED_INDEXES.filter(item => item.table.startsWith("openReferral")))("refuses missing index $table / $name", async item => {
    const { module } = await readiness(() => presenceRows().filter(row => row.TABLE_NAME !== item.table || row.INDEX_NAME !== item.name));
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `index:${item.table}.${item.name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
  });
  it.each(DESIRED_INDEXES.filter(item => item.table.startsWith("openReferral")))("refuses wrong uniqueness for $table / $name", async item => {
    const { module } = await readiness(() => presenceRows().map(row => row.TABLE_NAME === item.table && row.INDEX_NAME === item.name ? { ...row, NON_UNIQUE: item.nonUnique ? 0 : 1 } : row));
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `index:${item.table}.${item.name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
  });
  it.each(DESIRED_FOREIGN_KEYS.filter(item => item.table.startsWith("openReferral")))("refuses missing FK $table / $column", async item => {
    const { module } = await readiness(presenceRows, () => foreignKeyRows().filter(row => row.TABLE_NAME !== item.table || row.COLUMN_NAME !== item.column));
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `fk:${item.table}.${item.column}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
  });
  it("recovers on a healthy retry after missing storage, using SELECTs only", async () => {
    let missing = true;
    const { module, calls } = await readiness(
      () => presenceRows().filter(row => !missing || !row.TABLE_NAME.startsWith("openReferral")),
      () => foreignKeyRows().filter(row => !missing || !row.TABLE_NAME.startsWith("openReferral")),
    );
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileError()).toMatch(/Schema validation failed/);
    missing = false;
    expect((await module.reconcileSchema()).applied).toEqual([]);
    expect(module.isSchemaReconciled()).toBe(true);
    expect(module.getLastReconcileError()).toBeNull();
    expect(module.getLastReconcileResults().every(result => result.ok)).toBe(true);
    expect(calls.every(query => query.trimStart().startsWith("SELECT"))).toBe(true);
  });
});
