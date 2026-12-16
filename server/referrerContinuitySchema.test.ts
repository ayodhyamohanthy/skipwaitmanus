import { readFileSync } from "node:fs";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  canonicalPeople, identityEmailOwners, referrerContinuityIntents, referrerEmploymentEvents,
  users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  continuityProofReceiptSchema, continuityResultSchema,
  type ContinuityProofReceipt, type ContinuityResult,
} from "../shared/referrerContinuity";
import { DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const migration = readFileSync(new URL("../drizzle/deploy/0129_referrer_continuity.sql", import.meta.url), "utf8");
// SQL layout is irrelevant; quoted regexes, enum values and dates remain byte-exact.
const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2
  ? part : part.replaceAll("`", "").replace(/\s+/g, " ").replace(/\(\s+/g, "(")).join("").trim();
const names = (text: string) => text.split(",").map(value => normalize(value));
const dialect = new MySqlDialect();

// Split only top-level SQL clauses; commas in enums, functions, regexes and CHECKs stay intact.
function clauses(body: string): string[] {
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
  expect(depth).toBe(0);
  expect(quoted).toBe(false);
  return result;
}
function tableClauses(text: string, table: string): string[] {
  const match = normalize(text).match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\((.*)\\) ENGINE=InnoDB`, "i"));
  if (!match?.[1]) throw new Error(`Missing migrated table declaration: ${table}`);
  return clauses(match[1]);
}
function migratedClauses(table: string): string[] {
  // Isolate each CREATE before matching its parenthesized body.
  const statement = migration.split(";").find(value => value.includes(`CREATE TABLE IF NOT EXISTS ${table} (`));
  if (!statement) throw new Error(`Missing migration table: ${table}`);
  return tableClauses(statement, table);
}
function primaryColumns(table: MySqlTable): string[][] {
  const config = getTableConfig(table);
  return [
    ...config.columns.filter(column => column.primary).map(column => [column.name]),
    ...config.primaryKeys.map(key => key.columns.map(column => column.name)),
  ];
}
function foreignKeys(table: MySqlTable): string[] {
  return getTableConfig(table).foreignKeys.map(key => {
    const reference = key.reference();
    return `${key.getName()}: ${reference.columns.map(column => column.name).join(",")} -> ${getTableName(reference.foreignTable)}(${reference.foreignColumns.map(column => column.name).join(",")}) ${key.onDelete}/${key.onUpdate}`;
  }).sort();
}
function checks(table: MySqlTable): string[] {
  return getTableConfig(table).checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort();
}

describe("D-057 models match immutable migration 0129 (metadata, not live MySQL proof)", () => {
  it.each([
    ["identityEmailOwners", identityEmailOwners],
    ["referrerContinuityIntents", referrerContinuityIntents],
    ["referrerEmploymentEvents", referrerEmploymentEvents],
  ] as const)("%s has exact columns, keys, checks and restricted named FKs", (name, table) => {
    expect(table, "missing continuity model").toBeDefined();
    const config = getTableConfig(table);
    const expected = migratedClauses(name);
    expect(config.columns.map(column => `${column.name} ${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}`))
      .toEqual(expected.filter(clause => /^\w+ (?:varchar|char|int|bigint|tinyint|smallint|enum|json|datetime)\b/i.test(clause)));
    for (const column of config.columns) {
      expect(column.hasDefault, column.name).toBe(false);
      expect(column.default, column.name).toBeUndefined();
      expect(column.defaultFn, column.name).toBeUndefined();
      expect(column.onUpdateFn, column.name).toBeUndefined();
      expect(column.generated, column.name).toBeUndefined();
    }
    expect(primaryColumns(table)).toEqual(expected.filter(clause => clause.startsWith("PRIMARY KEY"))
      .map(clause => names(clause.slice(clause.indexOf("(") + 1, -1))));
    const indexes = config.indexes.map(index => `${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
      return column.name;
    }).join(", ")})`).sort();
    expect(indexes).toEqual(expected.filter(clause => /^(UNIQUE )?KEY /.test(clause)).sort());
    const expectedFks = expected.filter(clause => clause.includes(" FOREIGN KEY ")).map(clause => {
      const match = clause.match(/^CONSTRAINT (\w+) FOREIGN KEY \(([^)]+)\) REFERENCES (\w+) \(([^)]+)\) ON DELETE (\w+) ON UPDATE (\w+)$/);
      if (!match) throw new Error(`Invalid FK clause: ${clause}`);
      return `${match[1]}: ${names(match[2] ?? "").join(",")} -> ${match[3]}(${names(match[4] ?? "").join(",")}) ${match[5]?.toLowerCase()}/${match[6]?.toLowerCase()}`;
    }).sort();
    expect(foreignKeys(table)).toEqual(expectedFks);
    expect(checks(table)).toEqual(expected.filter(clause => clause.includes(" CHECK (")).sort());
    expect(config.uniqueConstraints).toEqual([]);

    const declaration = DESIRED_TABLES.find(item => item.table === name);
    expect(declaration, "missing read-only table declaration").toBeDefined();
    expect(tableClauses(declaration?.createSql ?? "", name)).toEqual(expected);
    for (const column of config.columns) expect(DESIRED_COLUMNS).toContainEqual({
      table: name, column: column.name, definition: `${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}`,
    });
    const declaredIndexes = DESIRED_INDEXES.filter(item => item.table === name).map(item => ({
      name: item.name, columns: names(item.columns), unique: !item.nonUnique,
    }));
    expect(declaredIndexes).toEqual([
      { name: "PRIMARY", columns: primaryColumns(table)[0], unique: true },
      ...config.indexes.map(index => ({ name: index.config.name, columns: index.config.columns.map(column => {
        if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
        return column.name;
      }), unique: index.config.unique })),
    ]);
  });

  it("adds only migrated alias retirement metadata, preserving legacy keys and cascading FKs", () => {
    const config = getTableConfig(verifiedLoginAliases);
    const columns = config.columns.filter(column => column.name.startsWith("retir"));
    expect(columns.map(column => [column.name, column.getSQLType(), column.notNull, column.hasDefault])).toEqual([
      ["retiredAt", "datetime(3)", false, false], ["retiredEmploymentVersion", "int unsigned", false, false],
      ["retirementReason", "enum('moved','gap')", false, false],
    ]);
    for (const column of columns) expect(DESIRED_COLUMNS).toContainEqual({
      table: "verifiedLoginAliases", column: column.name, definition: `${column.getSQLType()} NULL`,
    });
    expect(primaryColumns(verifiedLoginAliases)).toEqual([["id"]]);
    expect(config.indexes.map(index => [index.config.name, index.config.unique, index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
      return column.name;
    })])).toEqual([
      ["verified_login_alias_provider_subject_unique", true, ["provider", "subject"]],
      ["verified_login_alias_open_id_unique", true, ["openId"]], ["verified_login_alias_person_idx", false, ["canonicalPersonId"]],
      ["verified_login_alias_retired_event_idx", false, ["canonicalPersonId", "retiredEmploymentVersion"]],
    ]);
    expect(foreignKeys(verifiedLoginAliases)).toEqual([
      "verifiedLoginAliases_canonicalPersonId_canonicalPeople_id_fk: canonicalPersonId -> canonicalPeople(id) cascade/undefined",
      "verifiedLoginAliases_canonicalUserId_users_id_fk: canonicalUserId -> users(id) cascade/undefined",
      "verified_login_alias_retired_event_fk: canonicalPersonId,retiredEmploymentVersion -> referrerEmploymentEvents(canonicalPersonId,employmentVersion) restrict/restrict",
    ]);
    expect(DESIRED_INDEXES).toContainEqual({ table: "verifiedLoginAliases", name: "verified_login_alias_retired_event_idx", columns: "`canonicalPersonId`,`retiredEmploymentVersion`", nonUnique: true });
    const retirement = migration.match(/ADD CONSTRAINT verified_login_alias_retirement_ck CHECK (.*?)', 'SELECT 1'/)?.[1];
    expect(checks(verifiedLoginAliases)).toEqual([normalize(`CONSTRAINT verified_login_alias_retirement_ck CHECK ${retirement?.replaceAll("''", "'")}`)]);
    expect(getTableConfig(canonicalPeople).indexes.map(index => index.config.name)).toEqual(["canonical_people_verified_email_unique"]);
    expect(getTableConfig(users).indexes.map(index => [index.config.name, index.config.unique])).toEqual([["users_canonical_person_idx", false]]);
    expect(foreignKeys(users)).toEqual(["users_canonicalPersonId_canonicalPeople_id_fk: canonicalPersonId -> canonicalPeople(id) restrict/undefined"]);
  });

  it("keeps revocation BIGINT lossless, including unsafe driver values for later boundary rejection", () => {
    const column = referrerContinuityIntents.sourceRevocationEpoch;
    expect(column.dataType).toBe("bigint");
    for (const value of ["0", "9007199254740991", "9007199254740993", "18446744073709551615"]) {
      expect(column.mapFromDriverValue(value)).toBe(BigInt(value));
    }
    expectTypeOf<typeof referrerContinuityIntents.$inferSelect.sourceRevocationEpoch>().toEqualTypeOf<bigint>();
    expectTypeOf<typeof referrerContinuityIntents.$inferSelect.proof>().toEqualTypeOf<ContinuityProofReceipt | null>();
    expectTypeOf<typeof referrerContinuityIntents.$inferSelect.result>().toEqualTypeOf<ContinuityResult | null>();
  });

  it("serializes explicit UTC millisecond times, uint32/uint16 maxima and typed receipt JSON without defaults", () => {
    const createdAt = new Date("2026-12-02T03:04:05.123Z");
    const intentId = "12345678-1234-4123-8123-123456789abc", operationId = "22345678-1234-4123-8123-123456789abc";
    const source = { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: createdAt.getTime(), expectedEmploymentVersion: 4_294_967_295 };
    const proof = continuityProofReceiptSchema.parse({
      version: 1, intentId, operationId, source, stateDigest: "b".repeat(64), provedAt: "2026-12-02T03:04:05.124Z",
      kind: "google", authenticationMethod: "GoogleOAuth", workosUserId: "user_fixture", email: "person@example.test", emailVerified: true, impersonated: false,
    });
    const result = continuityResultSchema.parse({ version: 1, kind: "personal_linked", state: {
      version: 1, personalLogin: "linked", employment: "unverified", companyDomain: null, companyName: null, companyInitials: null,
      employmentVersion: 4_294_967_295, canChangeEmployment: false, history: { acceptedCount: 3, referredCount: 2 },
    } });
    const row: typeof referrerContinuityIntents.$inferInsert = {
      intentId, operationId, version: 1, sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: source.sessionKeyDigest,
      sourceRevocationEpoch: BigInt(source.sourceRevocationEpoch), expectedEmploymentVersion: 4_294_967_295,
      purpose: "personal_login", targetKind: "google", targetEmail: "person@example.test", expectedWorkosUserId: "user_fixture",
      resetTokenDigest: null, workEmailDomain: null, workEmailFingerprint: null, receiptDigest: null, stateDigest: "b".repeat(64),
      state: "committed", attempts: 65_535, proof, result, createdAt, expiresAt: new Date("2026-12-02T03:14:05.123Z"),
      consumedAt: new Date("2026-12-02T03:04:05.125Z"), cancelledAt: null, expiredAt: null,
    };
    const query = drizzle.mock().insert(referrerContinuityIntents).values(row).toSQL();
    expect(query.sql).not.toMatch(/default|current_timestamp|now\(/i);
    expect(query.params).toContain(BigInt(source.sourceRevocationEpoch));
    expect(query.params).toContain(4_294_967_295);
    expect(query.params).toContain(65_535);
    expect(query.params).toContain("2026-12-02 03:04:05.123");
    expect(query.params).toContain(JSON.stringify(proof));
    expect(query.params).toContain(JSON.stringify(result));
    expect(continuityProofReceiptSchema.parse(JSON.parse(String(referrerContinuityIntents.proof.mapToDriverValue(proof))))).toEqual(proof);
    expect(continuityResultSchema.parse(JSON.parse(String(referrerContinuityIntents.result.mapToDriverValue(result))))).toEqual(result);
    for (const table of [identityEmailOwners, referrerContinuityIntents, referrerEmploymentEvents, verifiedLoginAliases]) {
      for (const column of getTableConfig(table).columns.filter(column => column.getSQLType() === "datetime(3)")) {
        expect(column.mapToDriverValue(createdAt)).toBe("2026-12-02 03:04:05.123");
        expect(column.mapFromDriverValue("2026-12-02 03:04:05.123")).toEqual(createdAt);
      }
    }
  });
});
