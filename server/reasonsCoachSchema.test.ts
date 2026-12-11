import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, expectTypeOf, it } from "vitest";
import { reasonsCoachControl, reasonsCoachFundingPools, reasonsCoachGlobalDays, reasonsCoachUserDays, reasonsCoachReceipts } from "../drizzle/schema";
import { REASONS_COACH_STORAGE, type ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import { DESIRED_COLUMNS, DESIRED_TABLES } from "./schemaReconcile";
import { REASONS_COACH_CANONICAL_CHECKS } from "./reasonsCoachSchemaValidation";

const migration = readFileSync(new URL("../drizzle/deploy/0138_reasons_coach_budget.sql", import.meta.url), "utf8");
const dialect = new MySqlDialect();
const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2 ? part
  : part.toLowerCase().replaceAll("`", "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1")).join("").trim();
const models: readonly MySqlTable[] = [reasonsCoachControl, reasonsCoachFundingPools, reasonsCoachGlobalDays, reasonsCoachUserDays, reasonsCoachReceipts];
function migratedClauses(table: string): string[] {
  const statement = migration.split(";").find(value => value.includes(`CREATE TABLE IF NOT EXISTS ${table} (`));
  const body = statement?.match(/CREATE TABLE IF NOT EXISTS \w+ \(\n([\s\S]*)\n\) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin$/)?.[1];
  if (!body) throw new Error(`Missing migrated coach table ${table}`);
  const result: string[] = [];
  let start = 0, depth = 0, quoted = false;
  for (let position = 0; position < body.length; position += 1) {
    const character = body[position];
    if (character === "'") {
      if (quoted && body[position + 1] === "'") { position += 1; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) { result.push(body.slice(start, position).trim()); start = position + 1; }
    }
  }
  result.push(body.slice(start).trim());
  return result.map(normalize);
}

describe("0138 coach Drizzle schema (immutable deploy SQL, not live migration proof)", () => {
  it.each(models.map(table => [getTableName(table), table] as const))("%s matches every migrated column/default/key/check/FK", (name, table) => {
    const config = getTableConfig(table), expected = migratedClauses(name);
    const columns = config.columns.map(column => {
      const value = column.default === undefined ? undefined : is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql
        : typeof column.default === "string" ? `'${column.default}'` : String(column.default);
      expect(column.defaultFn).toBeUndefined();
      expect(column.onUpdateFn).toBeUndefined();
      expect(column.generated).toBeUndefined();
      return normalize(`${column.name} ${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}${value === undefined ? "" : ` DEFAULT ${value}`}`);
    });
    expect(columns).toEqual(expected.filter(clause => /^(\w+) (tinyint|smallint|int|bigint|char|varchar|enum|json|date|datetime)\b/.test(clause)));
    const primary = [...config.columns.filter(column => column.primary).map(column => [column.name]), ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
    expect(primary.map(columns => normalize(`PRIMARY KEY (${columns.join(",")})`))).toEqual(expected.filter(clause => clause.startsWith("primary key")));
    const indexes = config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Coach indexes require columns");
      return column.name;
    }).join(",")})`));
    expect(indexes.sort()).toEqual(expected.filter(clause => /^(unique )?key /.test(clause)).sort());
    const foreignKeys = config.foreignKeys.map(key => {
      const reference = key.reference();
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE ${key.onDelete} ON UPDATE ${key.onUpdate}`);
    });
    expect(foreignKeys.sort()).toEqual(expected.filter(clause => clause.includes(" foreign key(")).sort());
    expect(config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql}) ENFORCED`)).sort())
      .toEqual(expected.filter(clause => clause.includes(" check(")).sort());
    expect(config.uniqueConstraints).toEqual([]);
  });

  it("pins exact MySQL CHECK canonical forms independently to 0138's preflight", () => {
    const entries = [...migration.matchAll(/JSON_ARRAY\('(coach_\w+_ck)', '((?:''|[^'])*)'\)/g)].filter(entry => entry[2] !== "CHECK");
    expect(entries).toHaveLength(Object.keys(REASONS_COACH_CANONICAL_CHECKS).length);
    for (const entry of entries) {
      const name = entry[1], expression = entry[2];
      if (!name || !expression) throw new Error("Malformed migration CHECK fixture");
      expect(REASONS_COACH_CANONICAL_CHECKS[name], name).toBe(expression.replaceAll("''", "'").replaceAll("\\\\", "\\"));
    }
  });


  it("keeps all five tables optional rather than adding always-required readiness or old baseline requirements", () => {
    expect(models.map(getTableName).sort()).toEqual(Object.keys(REASONS_COACH_STORAGE.tables).sort());
    for (const table of models) {
      expect(DESIRED_TABLES.some(value => value.table === getTableName(table))).toBe(false);
      expect(DESIRED_COLUMNS.some(value => value.table === getTableName(table))).toBe(false);
    }
  });

  it("keeps zero liability defaults serializable without binding omitted amounts", () => {
    for (const column of [reasonsCoachFundingPools.lifetimeCeilingMicros, reasonsCoachFundingPools.consumedMicros,
      reasonsCoachFundingPools.dailyCeilingMicros, reasonsCoachGlobalDays.ceilingMicros, reasonsCoachGlobalDays.consumedMicros]) {
      expect(() => JSON.stringify(column.default), column.name).not.toThrow();
      const value = is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql : String(column.default);
      expect(value, column.name).toBe("0");
    }
    const poolId = "12345678-1234-4123-8123-123456789abc", fundingAccountRef = "a".repeat(64);
    const poolInsert = drizzle.mock().insert(reasonsCoachFundingPools).values({ id: poolId, fundingAccountRef }).toSQL();
    expect(poolInsert.sql).toContain("values (?, ?, default, default, default, default, default, default, default, default, default)");
    expect(poolInsert.params).toEqual([poolId, fundingAccountRef]);
    const dayInsert = drizzle.mock().insert(reasonsCoachGlobalDays).values({ dayUtc: "2026-12-08" }).toSQL();
    expect(dayInsert.sql).toBe("insert into `reasonsCoachGlobalDays` (`dayUtc`, `requestCount`, `ceilingMicros`, `consumedMicros`) values (?, default, default, default)");
    expect(dayInsert.params).toEqual(["2026-12-08"]);
  });

  it("preserves unsigned BIGINT precision, numeric switches, UTC days, millisecond dates and typed policy JSON", () => {
    expectTypeOf<typeof reasonsCoachControl.$inferSelect.enabled>().toEqualTypeOf<number>();
    expectTypeOf<typeof reasonsCoachFundingPools.$inferSelect.policyJson>().toEqualTypeOf<ReasonsCoachPolicy | null>();
    expectTypeOf<typeof reasonsCoachReceipts.$inferSelect.liabilityMicros>().toEqualTypeOf<bigint>();
    expectTypeOf<typeof reasonsCoachReceipts.$inferSelect.dayUtc>().toEqualTypeOf<string>();
    expectTypeOf<typeof reasonsCoachReceipts.$inferSelect.reservedAt>().toEqualTypeOf<Date>();
    const maximum = BigInt("18446744073709551615"), now = new Date("2026-12-08T01:02:03.456Z");
    for (const column of [reasonsCoachFundingPools.lifetimeCeilingMicros, reasonsCoachFundingPools.consumedMicros,
      reasonsCoachFundingPools.dailyCeilingMicros, reasonsCoachGlobalDays.ceilingMicros, reasonsCoachGlobalDays.consumedMicros, reasonsCoachReceipts.liabilityMicros]) {
      expect(column.getSQLType()).toBe("bigint unsigned");
      expect(column.mapFromDriverValue(maximum.toString())).toBe(maximum);
      expect(column.mapToDriverValue(maximum)).toBe(maximum);
    }
    const query = drizzle.mock().insert(reasonsCoachReceipts).values({ principal: "account:12", keyDigest: "a".repeat(64), accountId: 12,
      inputHmac: "b".repeat(64), inputVersion: 1, hmacVersion: 1, poolId: "12345678-1234-4123-8123-123456789abc", policyRevision: 1,
      dayUtc: "2026-12-08", liabilityMicros: maximum, reservedAt: now }).toSQL();
    expect(query.params).toContain(maximum);
    expect(query.params).toContain("2026-12-08");
    expect(query.params).toContain("2026-12-08 01:02:03.456");
    expect(query.sql).not.toMatch(/now\(|current_timestamp/i);
    const policy: ReasonsCoachPolicy = { endpoint: "https://example.test/chat", model: "pinned-model", inputTokensMax: 1000,
      billableOutputTokensMax: 240, inputMicrosPerMillion: "1", outputMicrosPerMillion: "1", fixedChargeMicros: "0",
      termsEvidenceRef: "c".repeat(64), pricingEvidenceRef: "d".repeat(64), tokenBoundEvidenceRef: "e".repeat(64),
      freeEntitlementEvidenceRef: null, evidenceExpiresAt: "2026-12-09T00:00:00.000Z" };
    expect(reasonsCoachFundingPools.policyJson.mapToDriverValue(policy)).toBe(JSON.stringify(policy));
  });
});
