import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as schema from "../drizzle/schema";
import type { GroupPlanOrder, GroupPlanAllocation, SendApproval } from "../shared/groupPlan";
import { GROUP_PLAN_SCHEMA } from "./groupPlanSchemaMetadata";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const migration = readFileSync(new URL("../drizzle/deploy/0128_group_plan.sql", import.meta.url), "utf8");
const dialect = new MySqlDialect();
// Independent SQL scanner: preserve enum/literal bytes and parentheses. Only
// insignificant layout/backtick quoting and unquoted identifier case normalize.
const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, index) => index % 2 ? part
  : part.toLowerCase().replaceAll("`", "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1")).join("").trim();
function splitClauses(text: string): string[] {
  const result: string[] = [];
  let depth = 0, start = 0, quoted = false;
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
  expect([depth, quoted]).toEqual([0, false]);
  result.push(text.slice(start).trim());
  return result;
}
function tableClauses(name: string, source = migration): string[] {
  const body = new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\(([\\s\\S]*?)\\n\\) ENGINE=InnoDB`, "i").exec(source)?.[1];
  if (!body) throw new Error(`Missing 0128 table: ${name}`);
  return splitClauses(body);
}
function migratedClauses(name: string): string[] {
  const result = tableClauses(name);
  if (name === "groupPlanAllocations") {
    const deferred = /ALTER TABLE groupPlanAllocations ADD (CONSTRAINT [^']+)'/.exec(migration)?.[1];
    if (!deferred) throw new Error("Missing guarded deferred FK");
    result.push(deferred);
  }
  return result;
}
function expectedColumn(clause: string) {
  const match = /^(\w+) ((?:char|varchar|timestamp)\(\d+\)(?: CHARACTER SET \w+ COLLATE \w+)?|enum\([^)]*\)|bigint(?: unsigned)?|int(?: unsigned)?|json|text)(?: (NOT NULL|NULL))?(?: (AUTO_INCREMENT))?(?: DEFAULT (\d+))?$/i.exec(clause.replace(/\s+/g, " "));
  if (!match?.[1] || !match[2]) throw new Error(`Unsupported migrated column: ${clause}`);
  return { name: match[1], type: match[2], nullable: match[3] !== "NOT NULL", increment: Boolean(match[4]), defaultValue: match[5] ?? null };
}
const names = ["groupPlanGroups", "groupPlanOrders", "groupPlanAllocations", "groupPlanPaymentComponents",
  "groupPlanProviderEvents", "groupPlanGrantReceipts", "groupPlanEmailOutbox", "groupPlanDelegations", "groupPlanSendApprovals"] as const;
const columnClauses = (clauses: string[]) => clauses.filter(clause => !/^(PRIMARY|UNIQUE|KEY |CONSTRAINT)/i.test(clause));

describe("Group Drizzle models match immutable 0128, independently of runtime metadata", () => {
  it("pins nine migration entities and the separate deferred FK", () => {
    expect(Array.from(migration.matchAll(/^CREATE TABLE IF NOT EXISTS (\w+)/gm), match => match[1])).toEqual(names);
    expect(migratedClauses("groupPlanAllocations").filter(clause => clause.includes(" FOREIGN KEY "))).toHaveLength(6);
  });
  it.each(names)("%s preserves every migrated column, key, named FK and CHECK", name => {
    const table = Object.entries(schema).find(([key]) => key === name)?.[1];
    expect(table, `Missing migrated Group model: ${name}`).toBeDefined();
    if (!is(table, MySqlTable)) throw new Error(`Not a Drizzle table: ${name}`);
    const config = getTableConfig(table), expected = migratedClauses(name);
    expect(config.name).toBe(name);
    expect(config.columns.map(column => {
      expect(column.defaultFn, column.name).toBeUndefined();
      expect(column.onUpdateFn, column.name).toBeUndefined();
      expect(column.generated, column.name).toBeUndefined();
      const defaultValue = column.default === undefined ? null : is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql : String(column.default);
      expect(column.hasDefault).toBe(defaultValue !== null || ("autoIncrement" in column && column.autoIncrement === true));
      return { name: column.name, type: normalize(column.getSQLType()), nullable: !column.notNull,
        increment: "autoIncrement" in column && column.autoIncrement === true, defaultValue };
    })).toEqual(columnClauses(expected).map(clause => { const column = expectedColumn(clause); return { ...column, type: normalize(column.type) }; }));
    const primary = [...config.columns.filter(column => column.primary).map(column => [column.name]), ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
    expect(primary.map(columns => normalize(`PRIMARY KEY (${columns.join(",")})`))).toEqual(expected.filter(clause => clause.startsWith("PRIMARY KEY")).map(normalize));
    expect(config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Expression index is not in 0128");
      return column.name;
    }).join(",")})`)).sort()).toEqual(expected.filter(clause => /^(UNIQUE )?KEY /.test(clause)).map(normalize).sort());
    expect(config.uniqueConstraints).toEqual([]);
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("restrict"); expect(key.onUpdate ?? "restrict").toBe("restrict");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE RESTRICT`);
    }).sort()).toEqual(expected.filter(clause => clause.includes(" FOREIGN KEY ")).map(normalize).sort());
    expect(config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort())
      .toEqual(expected.filter(clause => clause.includes(" CHECK (")).map(normalize).sort());
  });
  it.each(names)("%s read-only manifests independently cover the complete migration", name => {
    const expected = migratedClauses(name), metadata = GROUP_PLAN_SCHEMA.find(table => table.name === name);
    expect(metadata).toBeDefined();
    expect(DESIRED_TABLES.find(table => table.table === name)?.createSql).toBe(metadata?.createSql);
    expect(DESIRED_COLUMNS.filter(column => column.table === name).map(column => normalize(`${column.column} ${column.definition}`)))
      .toEqual(columnClauses(expected).map(clause => { const column = expectedColumn(clause); return normalize(`${column.name} ${column.type} ${column.nullable ? "NULL" : "NOT NULL"}${column.increment ? " AUTO_INCREMENT" : ""}${column.defaultValue === null ? "" : ` DEFAULT ${column.defaultValue}`}`); }));
    const keys = expected.filter(clause => /^(PRIMARY KEY|(?:UNIQUE )?KEY )/.test(clause)).map(clause => {
      const match = /^(PRIMARY KEY|UNIQUE KEY (\w+)|KEY (\w+)) \(([^)]+)\)$/.exec(clause);
      if (!match?.[4]) throw new Error(`Invalid migrated key: ${clause}`);
      return { name: match[1] === "PRIMARY KEY" ? "PRIMARY" : match[2] ?? match[3] ?? "", columns: match[4].split(",").map(value => value.trim()), unique: !clause.startsWith("KEY ") };
    });
    const foreignKeys = expected.filter(clause => clause.includes(" FOREIGN KEY ")).map(clause => {
      const match = /^CONSTRAINT (\w+) FOREIGN KEY \((\w+)\)\s+REFERENCES (\w+) \((\w+)\) ON DELETE RESTRICT$/.exec(clause);
      if (!match?.[1] || !match[2] || !match[3] || !match[4]) throw new Error(`Invalid migrated FK: ${clause}`);
      if (!keys.some(key => key.columns[0] === match[2])) keys.push({ name: match[1], columns: [match[2]], unique: false });
      return { table: name, column: match[2], referencedTable: match[3], referencedColumn: match[4] };
    });
    expect(DESIRED_FOREIGN_KEYS.filter(key => key.table === name)).toEqual(foreignKeys);
    expect(DESIRED_INDEXES.filter(index => index.table === name).map(index => ({ name: index.name, columns: index.columns.replaceAll("`", "").split(","), unique: !index.nonUnique })))
      .toEqual(keys);
  });
  it("keeps all BIGINT driver values lossless and their defaults serializable", () => {
    for (const value of Object.values(schema)) {
      if (!is(value, MySqlTable) || !names.some(name => name === getTableName(value))) continue;
      for (const column of getTableConfig(value).columns) {
        if (column.getSQLType() === "bigint unsigned") {
          expect(column.dataType).toBe("bigint");
          for (const integer of ["0", "9007199254740991", "9007199254740993", "18446744073709551615"]) expect(column.mapFromDriverValue(integer)).toBe(BigInt(integer));
        }
        expect(() => JSON.stringify(column.default)).not.toThrow();
      }
    }
  });
  it("infers shared JSON types and emits caller-owned UTC millisecond timestamps", () => {
    expectTypeOf<typeof schema.groupPlanOrders.$inferSelect.normalizedRecipients>().toEqualTypeOf<GroupPlanOrder["recipients"]>();
    expectTypeOf<typeof schema.groupPlanAllocations.$inferSelect.extras>().toEqualTypeOf<GroupPlanAllocation["extras"]>();
    expectTypeOf<typeof schema.groupPlanSendApprovals.$inferSelect.documentIds>().toEqualTypeOf<SendApproval["documentIds"]>();
    expectTypeOf<typeof schema.groupPlanSendApprovals.$inferSelect.acceptedCost>().toEqualTypeOf<SendApproval["acceptedCost"]>();
    expectTypeOf<typeof schema.groupPlanOrders.$inferSelect.total>().toEqualTypeOf<bigint>();
    const createdAt = new Date("2026-12-06T03:04:05.123Z");
    const query = drizzle.mock().insert(schema.groupPlanGroups).values({ id: "12345678-1234-4123-8123-123456789abc", buyerCanonicalPersonId: 1, buyerUserId: 1,
      site: "fixture", environment: "test", createdAt, updatedAt: createdAt }).toSQL();
    expect(query.sql).not.toMatch(/current_timestamp|now\(/i);
    expect(query.params).toContain("2026-12-06 03:04:05.123");
    expect(schema.groupPlanGroups.createdAt.mapFromDriverValue("2026-12-06 03:04:05.123")).toEqual(createdAt);
  });
});
