import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { REASONS_COACH_STORAGE } from "../shared/reasonsCoachBudget";

const tables = Object.keys(REASONS_COACH_STORAGE.tables);
const pool = "00000000-0000-4000-8000-000000000001";
const otherPool = "00000000-0000-4000-8000-000000000002";
const day = "2026-12-01", at = "2026-12-01 01:02:03.123", dispatched = "2026-12-01 01:02:03.456", completed = "2026-12-01 01:02:04.789";
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; charset: string | null; collation: string | null; extra: string; generationExpression: string }
interface IndexRow extends RowDataPacket { name: string; position: number; columnName: string; nonUnique: number; kind: string; prefix: number | null; visible: string; expression: string | null }
interface ForeignKeyRow extends RowDataPacket { name: string; position: number; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface CheckRow extends RowDataPacket { name: string; enforced: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface SnapshotRow extends RowDataPacket { bytes: string }
interface ControlRow extends RowDataPacket { id: number; enabled: number; activePoolId: string | null; policyRevision: number; rootKeyCheck: string | null; highWaterAt: string | null }
interface UserRow extends RowDataPacket { id: number; preserved: number }
interface ReceiptInput {
  principal: string; keyDigest: string; accountId: number; inputHmac: string; inputVersion: number; hmacVersion: number;
  poolId: string; policyRevision: number; dayUtc: string; liabilityMicros: string; state: "reserved" | "succeeded" | "failed" | "unknown";
  reservedAt: string; dispatchedAt: string | null; completedAt: string | null;
}

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d+_reasons_coach_budget\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/*_reasons_coach_budget.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing reasons-coach budget migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Coach migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, connectTimeout: 5_000 };
  const database = `sw_coach_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO users VALUES (1,77)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function snapshot(db: Connection) {
  const [names] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
  const result: Record<string, { definitions: DefinitionRow[]; rows: SnapshotRow[] }> = {};
  for (const { name } of names) {
    const [columns] = await db.execute<ColumnRow[]>("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name]);
    const [definitions] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${name}\``);
    const bytes = columns.map(column => `HEX(CAST(\`${column.name}\` AS BINARY))`).join(",");
    const [rows] = await db.query<SnapshotRow[]>(`SELECT HEX(CAST(JSON_ARRAY(${bytes}) AS BINARY)) AS bytes FROM \`${name}\` ORDER BY bytes`);
    result[name] = { definitions, rows };
  }
  return result;
}

async function assertMetadata(db: Connection) {
  const [actualTables] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  expect(actualTables.map(table => table.name)).toEqual([...tables, "users"].sort());
  for (const [table, contract] of Object.entries(REASONS_COACH_STORAGE.tables)) {
    expect(actualTables.find(row => row.name === table)).toEqual({ name: table, engine: REASONS_COACH_STORAGE.engine, collation: REASONS_COACH_STORAGE.collation });
    const [columns] = await db.execute<ColumnRow[]>("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation,EXTRA AS extra,GENERATION_EXPRESSION AS generationExpression FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [table]);
    expect(columns).toEqual(Object.entries(contract.columns).map(([name, definition]) => {
      const type = definition.match(/^(.+?)(?: CHARACTER SET| NOT NULL| NULL)/)?.[1];
      if (!type) throw new Error(`Unrecognized manifest column: ${table}.${name}`);
      const character = definition.match(/ CHARACTER SET (\w+) COLLATE (\w+)/);
      const defaultMatch = definition.match(/ DEFAULT (?:'([^']*)'|(NULL)|([0-9]+))$/);
      const inheritedCharacter = type.startsWith("enum(") ? [REASONS_COACH_STORAGE.charset, REASONS_COACH_STORAGE.collation] : [];
      return { name, type, nullable: definition.includes("NOT NULL") ? "NO" : "YES", defaultValue: defaultMatch?.[1] ?? defaultMatch?.[3] ?? null, charset: character?.[1] ?? inheritedCharacter[0] ?? null, collation: character?.[2] ?? inheritedCharacter[1] ?? null, extra: "", generationExpression: "" };
    }));
    const [indexes] = await db.execute<IndexRow[]>("SELECT INDEX_NAME AS name,SEQ_IN_INDEX AS position,COLUMN_NAME AS columnName,NON_UNIQUE AS nonUnique,INDEX_TYPE AS kind,SUB_PART AS prefix,IS_VISIBLE AS visible,EXPRESSION AS expression FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY INDEX_NAME,SEQ_IN_INDEX", [table]);
    expect(indexes).toEqual(contract.indexes.flatMap(index => index.columns.map((columnName, position) => ({ name: index.name, position: position + 1, columnName, nonUnique: index.unique ? 0 : 1, kind: "BTREE", prefix: null, visible: "YES", expression: null }))).sort((a, b) => a.name.localeCompare(b.name) || a.position - b.position));
    const [keys] = await db.execute<ForeignKeyRow[]>("SELECT k.CONSTRAINT_NAME AS name,k.ORDINAL_POSITION AS position,k.COLUMN_NAME AS columnName,k.REFERENCED_TABLE_NAME AS targetTable,k.REFERENCED_COLUMN_NAME AS targetColumn,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? ORDER BY k.CONSTRAINT_NAME,k.ORDINAL_POSITION", [table]);
    expect(keys).toEqual(contract.foreignKeys.flatMap(key => key.columns.map((columnName, position) => ({ name: key.name, position: position + 1, columnName, targetTable: key.table, targetColumn: key.references[position], deleteRule: key.onDelete, updateRule: key.onUpdate }))).sort((a, b) => a.name.localeCompare(b.name) || a.position - b.position));
    const [checks] = await db.execute<CheckRow[]>("SELECT CONSTRAINT_NAME AS name,ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_TYPE='CHECK' ORDER BY CONSTRAINT_NAME", [table]);
    expect(checks).toEqual(Object.keys(contract.checks).sort().map(name => ({ name, enforced: "YES" })));
  }
}

async function receipt(db: Connection, changes: Partial<ReceiptInput> = {}) {
  const row: ReceiptInput = { principal: "person:1", keyDigest: "a".repeat(64), accountId: 1, inputHmac: "b".repeat(64), inputVersion: 1, hmacVersion: 1, poolId: pool, policyRevision: 7, dayUtc: day, liabilityMicros: "250", state: "succeeded", reservedAt: at, dispatchedAt: dispatched, completedAt: completed, ...changes };
  await db.execute("INSERT INTO reasonsCoachReceipts (principal,keyDigest,accountId,inputHmac,inputVersion,hmacVersion,poolId,policyRevision,dayUtc,liabilityMicros,state,reservedAt,dispatchedAt,completedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [row.principal, row.keyDigest, row.accountId, row.inputHmac, row.inputVersion, row.hmacVersion, row.poolId, row.policyRevision, row.dayUtc, row.liabilityMicros, row.state, row.reservedAt, row.dispatchedAt, row.completedAt]);
}

async function initialized(db: Connection) {
  await db.execute("INSERT INTO reasonsCoachFundingPools (id,fundingAccountRef,state,lifetimeCeilingMicros,consumedMicros,dailyCeilingMicros,policyRevision,policyJson,fundingEvidenceRef,hardStopEvidenceRef,expiresAt) VALUES (?,?,'authorized',18446744073709551615,9007199254740993,1000,7,'{}',?,?,'2026-12-31 23:59:59.999')", [pool, "c".repeat(64), "d".repeat(64), "e".repeat(64)]);
  await db.execute("UPDATE reasonsCoachControl SET activePoolId=?,policyRevision=7,rootKeyCheck=?,highWaterAt=? WHERE id=1", [pool, "f".repeat(64), at]);
  await db.execute("INSERT INTO reasonsCoachGlobalDays (dayUtc,requestCount,ceilingMicros,consumedMicros) VALUES (?,2,1000,500)", [day]);
  await db.execute("INSERT INTO reasonsCoachUserDays (dayUtc,principal,requestCount) VALUES (?,'person:1',2)", [day]);
  await receipt(db);
}

test("coach budget migration discovery finds exactly one nonempty SQL file", () => {
  expect(migration().trim()).not.toBe("");
});

test("coach budget migration creates five tables and a disabled singleton, then replays unchanged", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await assertMetadata(db);
    const before = await snapshot(db);
    const [control] = await db.query<ControlRow[]>("SELECT * FROM reasonsCoachControl");
    const [users] = await db.query<UserRow[]>("SELECT * FROM users");
    expect(control).toEqual([{ id: 1, enabled: 0, activePoolId: null, policyRevision: 0, rootKeyCheck: null, highWaterAt: null }]);
    expect(users).toEqual([{ id: 1, preserved: 77 }]);
    for (const table of tables.filter(name => name !== "reasonsCoachControl")) expect(before[table]?.rows).toEqual([]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

test("coach budget replay preserves initialized disabled control, funding, counters and receipt bytes twice", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await initialized(db);
    const [control] = await db.query<ControlRow[]>("SELECT * FROM reasonsCoachControl");
    expect(control).toEqual([{ id: 1, enabled: 0, activePoolId: pool, policyRevision: 7, rootKeyCheck: "f".repeat(64), highWaterAt: at }]);
    const before = await snapshot(db);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("coach budget replay never reseeds a missing singleton in an existing control table", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await db.query("DELETE FROM reasonsCoachControl");
    const before = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

for (const table of tables) {
  test(`coach budget preflights incompatible ${table} before creating any absent target`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(`CREATE TABLE \`${table}\` (preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO \`${table}\` VALUES (77)`);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("coach budget checks reject invalid counts, principals, binding, policy, day, versions and receipt times", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await initialized(db);
    const before = await snapshot(db);
    const invalid = [
      "UPDATE reasonsCoachControl SET id=2", "UPDATE reasonsCoachControl SET enabled=2", "UPDATE reasonsCoachControl SET activePoolId=NULL",
      "UPDATE reasonsCoachFundingPools SET consumedMicros=18446744073709551615,lifetimeCeilingMicros=1",
      ...["policyRevision=0", "policyJson=NULL", "policyJson='[]'", "fundingEvidenceRef=NULL", "hardStopEvidenceRef=NULL", "expiresAt=NULL"].map(change => `UPDATE reasonsCoachFundingPools SET ${change}`),
      "UPDATE reasonsCoachGlobalDays SET requestCount=201", "UPDATE reasonsCoachGlobalDays SET consumedMicros=1001", "UPDATE reasonsCoachUserDays SET requestCount=6",
      ...["person:0", "account:01", "person:2147483648", "PERSON:1", "other:1", "person:1\\n", "person:1 "].flatMap(principal => [
        `UPDATE reasonsCoachUserDays SET principal='${principal}'`, `UPDATE reasonsCoachReceipts SET principal='${principal}'`,
      ]),
      ...["inputVersion=0", "inputVersion=2", "hmacVersion=0", "hmacVersion=2", "policyRevision=0", "accountId=0", "dayUtc='2026-12-02'", "reservedAt='2026-11-30 01:02:03.123'", "dispatchedAt='2026-12-01 01:02:03.122'", "completedAt='2026-12-01 01:02:03.455'", "state='reserved'", "dispatchedAt=NULL", "completedAt=NULL", "state='failed',completedAt=NULL"].map(change => `UPDATE reasonsCoachReceipts SET ${change}`),
    ];
    for (const statement of invalid) {
      await expect(db.query(statement), statement).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      expect(await snapshot(db)).toEqual(before);
    }
    for (const [table, column] of [["reasonsCoachFundingPools", "lifetimeCeilingMicros"], ["reasonsCoachFundingPools", "consumedMicros"], ["reasonsCoachFundingPools", "dailyCeilingMicros"], ["reasonsCoachGlobalDays", "ceilingMicros"], ["reasonsCoachGlobalDays", "consumedMicros"], ["reasonsCoachReceipts", "liabilityMicros"], ["reasonsCoachGlobalDays", "requestCount"], ["reasonsCoachUserDays", "requestCount"]]) {
      for (const value of ["-1", "18446744073709551616"]) await expect(db.query(`UPDATE \`${table}\` SET \`${column}\`=${value}`)).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
    }
    expect(await snapshot(db)).toEqual(before);
    await db.query("UPDATE reasonsCoachGlobalDays SET requestCount=200,consumedMicros=1000; UPDATE reasonsCoachUserDays SET requestCount=5; UPDATE reasonsCoachReceipts SET state='unknown',dispatchedAt=NULL,completedAt=NULL");
  });
});

test("coach receipt owner-key uniqueness crosses pools and days; all foreign keys restrict deletion and updates", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await initialized(db);
    await db.execute("INSERT INTO reasonsCoachFundingPools (id,fundingAccountRef) VALUES (?,?)", [otherPool, "9".repeat(64)]);
    await db.query("INSERT INTO reasonsCoachGlobalDays (dayUtc) VALUES ('2026-12-02'); INSERT INTO reasonsCoachUserDays (dayUtc,principal) VALUES ('2026-12-02','person:1'),('2026-12-01','account:1')");
    await expect(receipt(db, { poolId: otherPool })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(receipt(db, { poolId: otherPool, dayUtc: "2026-12-02", reservedAt: "2026-12-02 01:02:03.123", dispatchedAt: null, completedAt: null, state: "reserved" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await receipt(db, { principal: "account:1" });
    await receipt(db, { keyDigest: "A".repeat(64) });
    for (const statement of ["DELETE FROM users WHERE id=1", "UPDATE users SET id=2 WHERE id=1", `DELETE FROM reasonsCoachFundingPools WHERE id='${pool}'`, `UPDATE reasonsCoachFundingPools SET id='00000000-0000-4000-8000-000000000003' WHERE id='${pool}'`, `DELETE FROM reasonsCoachGlobalDays WHERE dayUtc='${day}'`, `UPDATE reasonsCoachGlobalDays SET dayUtc='2026-12-03' WHERE dayUtc='${day}'`, `DELETE FROM reasonsCoachUserDays WHERE dayUtc='${day}' AND principal='person:1'`, `UPDATE reasonsCoachUserDays SET principal='person:3' WHERE dayUtc='${day}' AND principal='person:1'`]) {
      const before = await snapshot(db);
      await expect(db.query(statement)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
      expect(await snapshot(db)).toEqual(before);
    }
    for (const changes of [{ accountId: 999 }, { poolId: "00000000-0000-4000-8000-000000000099" }, { principal: "person:99" }]) await expect(receipt(db, { keyDigest: "8".repeat(64), ...changes })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(db.query("INSERT INTO reasonsCoachUserDays (dayUtc,principal) VALUES ('2026-12-03','person:1')")).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

const driftCases: readonly (readonly [string, string])[] = [
  ["table collation", "ALTER TABLE reasonsCoachControl DEFAULT CHARACTER SET ascii COLLATE ascii_general_ci"],
  ["extra column", "ALTER TABLE reasonsCoachGlobalDays ADD COLUMN unexpected INT NULL"],
  ["invisible index", "ALTER TABLE reasonsCoachUserDays ALTER INDEX coach_user_principal_day_idx INVISIBLE"],
  ["trigger", "CREATE TRIGGER coach_unexpected BEFORE INSERT ON reasonsCoachGlobalDays FOR EACH ROW SET NEW.requestCount=1"],
  ["column type", "ALTER TABLE reasonsCoachFundingPools MODIFY dailyCeilingMicros INT UNSIGNED NOT NULL DEFAULT 0"],
  ["column default", "ALTER TABLE reasonsCoachGlobalDays ALTER requestCount SET DEFAULT 1"],
  ["column nullability", "ALTER TABLE reasonsCoachReceipts MODIFY inputHmac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL"],
  ["column collation", "ALTER TABLE reasonsCoachReceipts MODIFY inputHmac CHAR(64) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL"],
  ["index order", "ALTER TABLE reasonsCoachUserDays DROP INDEX coach_user_principal_day_idx, ADD KEY coach_user_principal_day_idx (dayUtc,principal)"],
  ["missing uniqueness", "ALTER TABLE reasonsCoachFundingPools DROP INDEX coach_funding_account_unique, ADD KEY coach_funding_account_unique (fundingAccountRef)"],
  ["disabled check", "ALTER TABLE reasonsCoachUserDays ALTER CHECK coach_user_count_ck NOT ENFORCED"],
  ["replaced check", "ALTER TABLE reasonsCoachGlobalDays DROP CHECK coach_global_count_ck, ADD CONSTRAINT coach_global_count_ck CHECK (requestCount <= 201)"],
  ["foreign key action", "ALTER TABLE reasonsCoachUserDays DROP FOREIGN KEY coach_user_day_fk; ALTER TABLE reasonsCoachUserDays ADD CONSTRAINT coach_user_day_fk FOREIGN KEY (dayUtc) REFERENCES reasonsCoachGlobalDays(dayUtc) ON DELETE CASCADE ON UPDATE RESTRICT"],
  ["foreign key target", "CREATE TABLE alternateUsers (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB; ALTER TABLE reasonsCoachReceipts DROP FOREIGN KEY coach_receipt_account_fk; ALTER TABLE reasonsCoachReceipts ADD CONSTRAINT coach_receipt_account_fk FOREIGN KEY (accountId) REFERENCES alternateUsers(id) ON DELETE RESTRICT ON UPDATE RESTRICT"],
];
for (const [label, drift] of driftCases) {
  test(`coach budget replay refuses ${label} drift without rewriting schema or rows`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await db.query(drift);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

for (const lastTable of ["reasonsCoachFundingPools", "reasonsCoachControl", "reasonsCoachGlobalDays", "reasonsCoachUserDays", "reasonsCoachReceipts"]) {
  test(`coach budget resumes compatible partial install through ${lastTable} without resetting rows`, async () => {
    const sql = migration();
    const ddl = sql.match(/^CREATE TABLE IF NOT EXISTS \w+ \([\s\S]*?^\) ENGINE=InnoDB[^;]*;/gm);
    if (!ddl || ddl.length !== 5) throw new Error("Expected five bounded CREATE statements");
    await isolatedDatabase(async db => {
      for (const statement of ddl) {
        await db.query(statement);
        if (statement.startsWith(`CREATE TABLE IF NOT EXISTS ${lastTable} (`)) break;
      }
      if (lastTable !== "reasonsCoachFundingPools") await db.query("INSERT INTO reasonsCoachControl (id) VALUES (1)");
      const before = await snapshot(db);
      await db.query(sql);
      const complete = await snapshot(db);
      for (const [table, contents] of Object.entries(before)) expect(complete[table]).toEqual(contents);
      await assertMetadata(db);
      await db.query(sql);
      expect(await snapshot(db)).toEqual(complete);
    });
  });
}

for (const setting of ["foreign_key_checks", "unique_checks"]) {
  test(`coach budget refuses disabled ${setting} before creating tables`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await db.query(`SET SESSION ${setting}=0`);
      try {
        await expect(db.query(sql)).rejects.toThrow();
        expect(await snapshot(db)).toEqual(before);
      } finally { await db.query(`SET SESSION ${setting}=1`); }
    });
  });
}
