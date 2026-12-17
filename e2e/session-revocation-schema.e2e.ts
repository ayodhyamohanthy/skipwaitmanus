import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { validateSessionRevocationsSchema } from "../server/schemaReconcile";

// Load during collection: an absent migration must fail even without MySQL.
const migration = readFileSync(new URL("../drizzle/deploy/0135_session_revocations.sql", import.meta.url), "utf8");
const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const chainA = "aaaaaaaa-1111-4111-8111-111111111111";
const chainB = "bbbbbbbb-2222-8222-b222-222222222222";
const chainC = "cccccccc-3333-1333-a333-333333333333";
const revokedAt = "2026-12-02 03:04:05.123";

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Session migration proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
    timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_session_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, sessionsValidAfter TIMESTAMP(3) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NOT NULL, sessionsValidAfter TIMESTAMP(3) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,'2026-11-01 01:02:03.456',11),(2,'2026-11-02 02:03:04.567',22)");
    await db.query("INSERT INTO users VALUES (1,1,'2026-11-03 03:04:05.678',101),(2,1,'2026-11-04 04:05:06.789',202)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function insert(db: Connection, chain: string | null = chainA, userId: number | null = 1, time: string | null = revokedAt, reason: string | null = "logout") {
  return db.execute("INSERT INTO sessionRevocations (sessionChainId,userId,revokedAt,reason) VALUES (?,?,?,?)", [chain, userId, time, reason]);
}

async function identities(db: Connection) {
  const [users] = await db.query<RowDataPacket[]>("SELECT id,canonicalPersonId,UNIX_TIMESTAMP(sessionsValidAfter) AS cutoff,preserved FROM users ORDER BY id");
  const [people] = await db.query<RowDataPacket[]>("SELECT id,UNIX_TIMESTAMP(sessionsValidAfter) AS cutoff,preserved FROM canonicalPeople ORDER BY id");
  return { users, people };
}

async function snapshot(db: Connection) {
  const [revocations] = await db.query<RowDataPacket[]>("SELECT * FROM sessionRevocations ORDER BY sessionChainId");
  const [definition] = await db.query<RowDataPacket[]>("SHOW CREATE TABLE sessionRevocations");
  return { ...await identities(db), revocations, definition };
}

async function expectBootValidation(db: Connection, failingKeys: readonly string[] = []) {
  const before = await snapshot(db);
  const queries: string[] = [];
  const { host, port, user, password, database } = db.config;
  const pool = mysql.createPool({ host, port, user, password, database, connectionLimit: 1, connectTimeout: 5_000 });
  try {
    const reader = drizzle(pool.pool, { logger: { logQuery(query) { queries.push(query); } } });
    const checks = await validateSessionRevocationsSchema(reader);
    expect(checks).toEqual(["table-engine", "columns", "indexes", "constraints", "checks", "user-fk"].map(key => ({
      key: `sessionRevocations:${key}`, ok: !failingKeys.includes(key),
    })));
    expect(queries).toHaveLength(6);
    for (const query of queries) {
      expect(query).toMatch(/^\s*SELECT\b/i);
      expect(query).not.toMatch(/;|\b(?:ALTER|CREATE|DROP|TRUNCATE|INSERT|REPLACE|UPDATE|DELETE)\b/i);
    }
    expect(await snapshot(db)).toEqual(before);
  } finally {
    await pool.end();
  }
}

test("migration source is additive and uses the SDK's exact ssid contract", () => {
  const sql = migration.replace(/--.*$/gm, "");
  const sdk = readFileSync(new URL("../server/_core/sdk.ts", import.meta.url), "utf8");
  expect(sdk).toContain(`&& /${uuidPattern}/.test(value)`);
  expect(sql).toContain(`REGEXP_LIKE(sessionChainId, '${uuidPattern}', 'c')`);
  expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1);
  const mutation = /\b(?:ALTER\s+TABLE|DROP\s+(?:TEMPORARY\s+)?(?:TABLE|DATABASE|COLUMN|INDEX)\b|TRUNCATE\b|INSERT\s+(?:IGNORE\s+)?INTO\b|DELETE\s+FROM\b|REPLACE\s+INTO\b|UPDATE\s+(?!RESTRICT\b)\S+)/i;
  for (const unsafe of ["ALTER TABLE t ADD c INT", "DROP TABLE t", "DROP DATABASE d", "DROP COLUMN c", "DROP INDEX i", "TRUNCATE t", "INSERT INTO t VALUES (1)", "DELETE FROM t", "REPLACE INTO t VALUES (1)", "UPDATE t SET c=1"]) {
    expect(unsafe).toMatch(mutation);
  }
  for (const safe of ["SELECT REPLACE(c, 'a', '')", "ON DELETE RESTRICT ON UPDATE RESTRICT", "ON UPDATE\n  RESTRICT"]) {
    expect(safe).not.toMatch(mutation);
  }
  expect(sql).not.toMatch(mutation);
  expect(sql).not.toMatch(/\b(?:NOW|CURRENT_TIMESTAMP)\b|\bDEFAULT\s+(?!CHARACTER)/i);
  const preflight = sql.slice(0, sql.indexOf("CREATE TABLE"));
  for (const catalog of ["TABLES", "COLUMNS", "STATISTICS", "TABLE_CONSTRAINTS", "KEY_COLUMN_USAGE", "REFERENTIAL_CONSTRAINTS", "CHECK_CONSTRAINTS"]) {
    expect(preflight).toContain(`information_schema.${catalog}`);
  }
  expect(preflight).toContain("COALESCE(@session_revocations_valid, 0)");
});

test("empty and populated migration retries preserve users, cutoffs and UTC milliseconds", async () => {
  await isolatedDatabase(async db => {
    const before = await identities(db);
    await db.query(migration);
    const empty = await snapshot(db);
    expect(empty.revocations).toEqual([]);
    expect(await identities(db)).toEqual(before);
    await db.query(migration);
    expect(await snapshot(db)).toEqual(empty);
    await insert(db);
    await insert(db, chainB);
    await insert(db, chainC, 2);
    const populated = await snapshot(db);
    expect(populated.revocations).toEqual([
      { sessionChainId: chainA, userId: 1, revokedAt, reason: "logout" },
      { sessionChainId: chainB, userId: 1, revokedAt, reason: "logout" },
      { sessionChainId: chainC, userId: 2, revokedAt, reason: "logout" },
    ]);
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration);
    await db.query(migration);
    expect(await snapshot(db)).toEqual(populated);
    expect(await identities(db)).toEqual(before);
    await db.query("SET SESSION time_zone='-07:00'");
    expect(await snapshot(db)).toEqual(populated);
  });
});

test("migration retries pass all six boot checks with SELECT-only validation", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    await expectBootValidation(db);
    await db.query(migration);
    await expectBootValidation(db);
    await insert(db);
    await expectBootValidation(db);
  });
});

test("schema metadata has exact columns, binary UUID, user index and restrictive owner FK", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    const [columns] = await db.query<RowDataPacket[]>("SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,COLLATION_NAME,DATETIME_PRECISION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sessionRevocations' ORDER BY ORDINAL_POSITION");
    expect(columns).toEqual([
      { COLUMN_NAME: "sessionChainId", COLUMN_TYPE: "char(36)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null, EXTRA: "", COLLATION_NAME: "ascii_bin", DATETIME_PRECISION: null },
      { COLUMN_NAME: "userId", COLUMN_TYPE: "int", IS_NULLABLE: "NO", COLUMN_DEFAULT: null, EXTRA: "", COLLATION_NAME: null, DATETIME_PRECISION: null },
      { COLUMN_NAME: "revokedAt", COLUMN_TYPE: "datetime(3)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null, EXTRA: "", COLLATION_NAME: null, DATETIME_PRECISION: 3 },
      { COLUMN_NAME: "reason", COLUMN_TYPE: "enum('logout')", IS_NULLABLE: "NO", COLUMN_DEFAULT: null, EXTRA: "", COLLATION_NAME: "utf8mb4_0900_ai_ci", DATETIME_PRECISION: null },
    ]);
    const [indexes] = await db.query<RowDataPacket[]>("SELECT INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART,INDEX_TYPE,IS_VISIBLE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sessionRevocations' ORDER BY INDEX_NAME,SEQ_IN_INDEX");
    expect(indexes).toEqual([
      { INDEX_NAME: "PRIMARY", COLUMN_NAME: "sessionChainId", SEQ_IN_INDEX: 1, NON_UNIQUE: 0, SUB_PART: null, INDEX_TYPE: "BTREE", IS_VISIBLE: "YES" },
      { INDEX_NAME: "session_revocations_user_idx", COLUMN_NAME: "userId", SEQ_IN_INDEX: 1, NON_UNIQUE: 1, SUB_PART: null, INDEX_TYPE: "BTREE", IS_VISIBLE: "YES" },
    ]);
    const [foreignKeys] = await db.query<RowDataPacket[]>("SELECT k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_SCHEMA,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.DELETE_RULE,r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='sessionRevocations'");
    const [current] = await db.query<RowDataPacket[]>("SELECT DATABASE() AS name");
    expect(foreignKeys).toEqual([{
      CONSTRAINT_NAME: "session_revocations_user_fk", COLUMN_NAME: "userId", REFERENCED_TABLE_SCHEMA: current[0]?.name,
      REFERENCED_TABLE_NAME: "users", REFERENCED_COLUMN_NAME: "id", DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT",
    }]);
    const [checks] = await db.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME,ENFORCED FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sessionRevocations' AND CONSTRAINT_TYPE='CHECK' ORDER BY CONSTRAINT_NAME");
    expect(checks).toEqual(["reason", "user", "uuid"].map(name => ({ CONSTRAINT_NAME: `session_revocations_${name}_ck`, ENFORCED: "YES" })));
  });
});

test("chains are unique across owners and every SDK UUID version and variant is accepted", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    await insert(db);
    const before = await snapshot(db);
    for (const user of [1, 2]) await expect(insert(db, chainA, user)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await snapshot(db)).toEqual(before);
    for (const version of "12345678") await insert(db, `00000000-0000-${version}000-8000-000000000000`);
    for (const variant of "89ab") await insert(db, `00000000-0000-4000-${variant}000-000000000001`);
  });
});

test("nulls, invalid UUIDs, nonpositive users and unknown owners cannot be stored", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    for (const values of [[null, 1, revokedAt, "logout"], [chainA, null, revokedAt, "logout"], [chainA, 1, null, "logout"], [chainA, 1, revokedAt, null]]) {
      await expect(db.execute("INSERT INTO sessionRevocations VALUES (?,?,?,?)", values)).rejects.toMatchObject({ code: "ER_BAD_NULL_ERROR" });
    }
    for (const invalid of ["", chainA.toUpperCase(), chainA.replaceAll("-", ""), chainA.replace("-4111-", "-0111-"), chainA.replace("-4111-", "-9111-"), chainA.replace("-8111-", "-7111-"), "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff", "session_fictional", "not-a-uuid"]) {
      await expect(insert(db, invalid)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    for (const user of [0, -1]) await expect(insert(db, chainA, user)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(db, chainA, 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insert(db, chainA, 1, "not-a-date")).rejects.toMatchObject({ code: "ER_TRUNCATED_WRONG_VALUE" });
    expect((await snapshot(db)).revocations).toEqual([]);
  });
});

test("logout is the only reason, including non-strict ENUM coercion", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    for (const reason of ["", "reset", "suspension", "all_devices"]) {
      await expect(insert(db, chainA, 1, revokedAt, reason)).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    }
    await db.query("SET SESSION sql_mode='NO_ENGINE_SUBSTITUTION'");
    for (const reason of ["", "reset", "suspension", "all_devices"]) {
      await expect(insert(db, chainA, 1, revokedAt, reason)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    await insert(db);
  });
});

test("revocations restrict user deletion and primary-key changes", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration);
    await insert(db);
    const before = await snapshot(db);
    for (const sql of ["DELETE FROM users WHERE id=1", "UPDATE users SET id=3 WHERE id=1"]) {
      await expect(db.query(sql)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
    expect(await snapshot(db)).toEqual(before);
  });
});

const driftCases = [
  ["column precision", "ALTER TABLE sessionRevocations MODIFY revokedAt DATETIME NOT NULL", ["columns"]],
  ["column default", "ALTER TABLE sessionRevocations ALTER COLUMN revokedAt SET DEFAULT '2026-12-02 00:00:00.000'", ["columns"]],
  ["extra column", "ALTER TABLE sessionRevocations ADD preserved INT NULL", ["columns"]],
  ["UUID collation", "ALTER TABLE sessionRevocations MODIFY sessionChainId CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL", ["columns"]],
  ["index columns", "ALTER TABLE sessionRevocations DROP INDEX session_revocations_user_idx, ADD KEY session_revocations_user_idx (userId,revokedAt)", ["indexes"]],
  ["index uniqueness", "ALTER TABLE sessionRevocations DROP INDEX session_revocations_user_idx, ADD UNIQUE KEY session_revocations_user_idx (userId)", ["indexes", "constraints"]],
  ["foreign key target", "ALTER TABLE sessionRevocations DROP FOREIGN KEY session_revocations_user_fk; ALTER TABLE sessionRevocations ADD CONSTRAINT session_revocations_user_fk FOREIGN KEY (userId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT ON UPDATE RESTRICT", ["user-fk"]],
  ["foreign key delete action", "ALTER TABLE sessionRevocations DROP FOREIGN KEY session_revocations_user_fk; ALTER TABLE sessionRevocations ADD CONSTRAINT session_revocations_user_fk FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE ON UPDATE RESTRICT", ["user-fk"]],
  // CASCADE is invalid with CHECK(userId); NO ACTION isolates drift from the exact RESTRICT contract.
  ["foreign key update action", "ALTER TABLE sessionRevocations DROP FOREIGN KEY session_revocations_user_fk; ALTER TABLE sessionRevocations ADD CONSTRAINT session_revocations_user_fk FOREIGN KEY (userId) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION", ["user-fk"]],
  ["missing foreign key", "ALTER TABLE sessionRevocations DROP FOREIGN KEY session_revocations_user_fk", ["constraints", "user-fk"]],
  ["check expression", "ALTER TABLE sessionRevocations DROP CHECK session_revocations_uuid_ck, ADD CONSTRAINT session_revocations_uuid_ck CHECK(CHAR_LENGTH(sessionChainId)=36)", ["checks"]],
  ["missing check", "ALTER TABLE sessionRevocations DROP CHECK session_revocations_reason_ck", ["constraints", "checks"]],
  ["disabled check", "ALTER TABLE sessionRevocations ALTER CHECK session_revocations_user_ck NOT ENFORCED", ["checks"]],
] as const;

for (const [label, drift, failingKeys] of driftCases) {
  test(`migration refuses ${label} drift without rewriting rows or DDL`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration);
      await insert(db);
      await db.query(drift);
      const before = await snapshot(db);
      await expectBootValidation(db, failingKeys);
      await expect(db.query(migration)).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("migration refuses an incompatible existing table without changing its rows", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE sessionRevocations (preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO sessionRevocations VALUES (77)");
    const before = await identities(db);
    await expect(db.query(migration)).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM sessionRevocations");
    expect(rows).toEqual([{ preserved: 77 }]);
    expect(await identities(db)).toEqual(before);
  });
});
