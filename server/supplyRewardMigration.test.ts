import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import * as schema from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { supplyRewardGrants as runtimeSupplyRewardGrants } from "./supplyReward";
import { SUPPLY_REWARD_V2_ENABLED, supplyRewardStatusSchema } from "../shared/supplyReward";

const source = () => readFileSync(new URL("../drizzle/deploy/0141_supply_reward_grants.sql", import.meta.url), "utf8");
const compact = (text: string) => text.replace(/--.*$/gm, "").replaceAll("`", "").replace(/\s+/g, " ").trim();

const TABLE = "supplyRewardGrants";
const migration = source();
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
  if (!definition) throw new Error(`Missing immutable 0141 declaration: ${table}`);
  return clauses(definition);
}

describe("supply reward SQL-first storage", () => {
  it("creates only the empty additive table; the release switch is on in its own row", () => {
    const sql = compact(source());
    expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS supplyRewardGrants (");
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|TRUNCATE)\s+(?:INTO|TABLE|FROM|supplyRewardGrants)\b/i);
    expect(SUPPLY_REWARD_V2_ENABLED).toBe(true);
  });

  it("pins every field, signed identity, default, nullable receipt and millisecond date", () => {
    const sql = compact(source());
    for (const name of ["id", "inviterCanonicalPersonId", "inviterUserId", "joinerCanonicalPersonId", "joinerUserId", "invitationId"]) {
      expect(sql).toContain(`${name} INT NOT NULL`);
    }
    expect(sql).toContain("id INT NOT NULL AUTO_INCREMENT");
    for (const name of ["companyKey", "companyDomain"]) {
      expect(sql).toContain(`${name} VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`);
    }
    expect(sql).toContain(`status ENUM(${supplyRewardStatusSchema.options.map(value => `'${value}'`).join(",")}) NOT NULL DEFAULT 'pending_first_decision'`);
    expect(sql).toContain("grantedMonthKey VARCHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL");
    expect(sql).toContain("unitsGranted INT NOT NULL DEFAULT 3");
    expect(sql).toContain("unitsRemaining INT NOT NULL DEFAULT 0");
    expect(sql).toContain("unlockTransitionEventId INT NULL");
    for (const name of ["unlockedAt", "expiresAt"]) expect(sql).toContain(`${name} DATETIME(3) NULL`);
    expect(sql).toContain("createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)");
    expect(sql).toContain("updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)");
  });

  it("independently fences companies, joiners and invitation replay with bounded named keys", () => {
    const sql = compact(source());
    for (const columns of ["inviterCanonicalPersonId, companyKey", "joinerCanonicalPersonId", "invitationId"]) {
      expect(sql).toMatch(new RegExp(`UNIQUE KEY [a-z_]+ \\(${columns}\\)`));
    }
    expect(sql).toContain("KEY supply_reward_available_idx (inviterCanonicalPersonId, status, expiresAt)");
    expect(sql).toContain("KEY supply_reward_month_idx (inviterCanonicalPersonId, grantedMonthKey)");
    for (const [name, column, table] of [
      ["inviter_person", "inviterCanonicalPersonId", "canonicalPeople"],
      ["inviter_user", "inviterUserId", "users"],
      ["joiner_person", "joinerCanonicalPersonId", "canonicalPeople"],
      ["joiner_user", "joinerUserId", "users"],
      ["invitation", "invitationId", "companyCoverageInvitations"],
    ]) expect(sql).toContain(`CONSTRAINT supply_reward_${name}_fk FOREIGN KEY (${column}) REFERENCES ${table} (id) ON DELETE CASCADE ON UPDATE RESTRICT`);
    expect(sql.match(/FOREIGN KEY \(/g)).toHaveLength(5);
    expect(sql).not.toMatch(/FOREIGN KEY \(unlockTransitionEventId\)/);
    for (const name of sql.matchAll(/(?:CONSTRAINT|KEY) (supply_reward_\w+)/g)) expect(name[1].length).toBeLessThanOrEqual(64);
  });

  it("checks complete existing definitions before CREATE and refuses drift without repairs", () => {
    const sql = compact(source());
    for (const table of ["TABLES", "COLUMNS", "STATISTICS", "KEY_COLUMN_USAGE", "REFERENTIAL_CONSTRAINTS", "TABLE_CONSTRAINTS"]) {
      expect(sql).toContain(`information_schema.${table}`);
    }
    expect(sql).toContain("COALESCE(@supply_reward_valid, 0)");
    expect(sql).toContain("JSON_EXTRACT(''supplyRewardGrants incompatible with D-473''");
    expect(sql.indexOf("EXECUTE supply_reward_stmt")).toBeLessThan(sql.indexOf("CREATE TABLE IF NOT EXISTS"));
    expect(sql).toContain("SUB_PART IS NULL");
    expect(sql).toContain("IS_VISIBLE = 'YES'");
  });
});

describe("supplyRewardGrants exact 0141 model and readiness metadata", () => {
  it("implements every migrated column, default, key and foreign key exactly in drizzle/schema.ts", () => {
    const expected = migratedClauses(TABLE);
    const config = getTableConfig(schema.supplyRewardGrants);
    expect(getTableName(schema.supplyRewardGrants)).toBe(TABLE);
    const dialect = new MySqlDialect();
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      definition += column.notNull ? " NOT NULL" : " NULL";
      if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
      if (column.default !== undefined) {
        const value = column.default === false ? "0" : column.default === true ? "1"
          : typeof column.default === "string" ? `'${column.default}'`
          : is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql : String(column.default);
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
      expect(key.onUpdate).toBe("restrict");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE CASCADE ON UPDATE RESTRICT`);
    }).sort();
    expect(foreignKeys).toEqual(expected.filter(clause => clause.includes(" foreign key")).sort());
    expect(config.checks).toEqual([]);
  });

  it("re-exports the same table from server/supplyReward.ts instead of a second model", () => {
    expect(runtimeSupplyRewardGrants).toBe(schema.supplyRewardGrants);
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
      .toEqual(["invitationId->companyCoverageInvitations.id", "inviterCanonicalPersonId->canonicalPeople.id", "inviterUserId->users.id", "joinerCanonicalPersonId->canonicalPeople.id", "joinerUserId->users.id"]);
  });
});
