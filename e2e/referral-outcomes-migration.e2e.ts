import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// OUTCOME-migration (D-426): the locked referralOutcomeReports blueprint in
// docs/plans/OUTCOME-tracking.md §5, proven on real MySQL 8. The expectations
// below are written out by hand from that blueprint, not read from the SQL.
const TABLE = "referralOutcomeReports";
const PARENTS = ["canonicalPeople", "referralRequests", "referralTransitionEvents", "users"] as const;
const OPERATION = "0b6f7a3c-2d1e-4f5a-8b9c-0123456789ab";
const AT = "2026-12-10 01:02:03.456";
const UNICODE = ["utf8mb4", "utf8mb4_unicode_ci"] as const;
const ASCII = ["ascii", "ascii_bin"] as const;
const NONE = [null, null] as const;

// name, type, nullable, default, extra, [charset, collation]
const COLUMNS: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null, string, readonly [string | null, string | null]]> = [
  ["id", "int", "NO", null, "auto_increment", NONE],
  ["requestId", "int", "NO", null, "", NONE],
  ["acceptEventId", "int", "NO", null, "", NONE],
  ["reporterPersonId", "int", "NO", null, "", NONE],
  ["actorUserId", "int", "NO", null, "", NONE],
  ["reporterRole", "enum('seeker','referrer')", "NO", null, "", UNICODE],
  ["operationId", "char(36)", "NO", null, "", ASCII],
  ["bodyHash", "char(64)", "NO", null, "", ASCII],
  ["revision", "int", "NO", null, "", NONE],
  ["value", "enum('referred','interview','offer','hired','no_news')", "YES", null, "", UNICODE],
  ["shareWithPartner", "tinyint(1)", "NO", "0", "", NONE],
  ["includeInCompanyCounts", "tinyint(1)", "NO", "0", "", NONE],
  ["createdAt", "datetime(3)", "NO", null, "", NONE],
];
const INDEXES: ReadonlyArray<readonly [string, 0 | 1, readonly string[]]> = [
  ["PRIMARY", 0, ["id"]],
  ["outcome_operation_uq", 0, ["reporterPersonId", "operationId"]],
  ["outcome_revision_uq", 0, ["requestId", "acceptEventId", "reporterPersonId", "revision"]],
  ["outcome_latest_idx", 1, ["requestId", "acceptEventId", "reporterPersonId", "id"]],
  ["outcome_accept_idx", 1, ["acceptEventId"]],
  ["outcome_actor_idx", 1, ["actorUserId"]],
];
const FOREIGN_KEYS: ReadonlyArray<readonly [string, string, (typeof PARENTS)[number]]> = [
  ["outcome_accept_fk", "acceptEventId", "referralTransitionEvents"],
  ["outcome_actor_fk", "actorUserId", "users"],
  ["outcome_person_fk", "reporterPersonId", "canonicalPeople"],
  ["outcome_request_fk", "requestId", "referralRequests"],
];
// MySQL 8 canonical CHECK text, byte for byte (information_schema keeps \' inside literals).
const CHECKS: ReadonlyArray<readonly [string, string]> = [
  ["outcome_counts_ck", "((`includeInCompanyCounts` = 0) or ((`reporterRole` = _utf8mb4\\'seeker\\') and (`value` is not null) and (`value` <> _utf8mb4\\'no_news\\')))"],
  ["outcome_flags_ck", "((`shareWithPartner` in (0,1)) and (`includeInCompanyCounts` in (0,1)))"],
  ["outcome_removal_ck", "((`value` is not null) or ((`shareWithPartner` = 0) and (`includeInCompanyCounts` = 0)))"],
  ["outcome_revision_ck", "(`revision` > 0)"],
];

interface NameRow extends RowDataPacket { name: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; charset: string | null; collation: string | null }
interface IndexRow extends RowDataPacket { name: string; nonUnique: number; columns: string; kind: string; visible: string }
interface ForeignKeyRow extends RowDataPacket { name: string; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface CheckRow extends RowDataPacket { name: string; clause: string; enforced: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface SnapshotRow extends RowDataPacket { bytes: string }
interface RoleRow extends RowDataPacket { reporterRole: string }
interface ReportRow extends RowDataPacket { id: number; shareWithPartner: number; includeInCompanyCounts: number; value: string | null }
interface Report {
  requestId: number; acceptEventId: number; reporterPersonId: number; actorUserId: number; reporterRole: "seeker" | "referrer";
  operationId: string; bodyHash: string; revision: number; value: string | null; shareWithPartner: number; includeInCompanyCounts: number; createdAt: string;
}

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_referral_outcomes\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_referral_outcomes.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing referral outcomes migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Outcome migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
  const database = `sw_outcome_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    for (const parent of PARENTS) await db.query(`CREATE TABLE \`${parent}\` (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO \`${parent}\` VALUES (1,71),(2,72)`);
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function snapshot(db: Connection) {
  const [names] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  const result: Record<string, { definition: DefinitionRow[]; rows: SnapshotRow[] }> = {};
  for (const { name } of names) {
    const [columns] = await db.execute<NameRow[]>("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name]);
    const [definition] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${name}\``);
    const bytes = columns.map(column => `HEX(CAST(\`${column.name}\` AS BINARY))`).join(",");
    const [rows] = await db.query<SnapshotRow[]>(`SELECT HEX(CAST(JSON_ARRAY(${bytes}) AS BINARY)) AS bytes FROM \`${name}\` ORDER BY bytes`);
    result[name] = { definition, rows };
  }
  const [triggers] = await db.query<NameRow[]>("SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME");
  return { tables: result, triggers };
}

async function assertMetadata(db: Connection) {
  const [tables] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation,CREATE_OPTIONS AS options FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  expect(tables.map(table => table.name)).toEqual([...PARENTS, TABLE].sort());
  expect(tables.find(table => table.name === TABLE)).toEqual({ name: TABLE, engine: "InnoDB", collation: "utf8mb4_unicode_ci", options: "" });
  const [columns] = await db.execute<ColumnRow[]>("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [TABLE]);
  expect(columns).toEqual(COLUMNS.map(([name, type, nullable, defaultValue, extra, [charset, collation]]) => ({ name, type, nullable, defaultValue, extra, charset, collation })));
  const [indexes] = await db.execute<IndexRow[]>("SELECT INDEX_NAME AS name,MAX(NON_UNIQUE) AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns,MAX(INDEX_TYPE) AS kind,MIN(IS_VISIBLE) AS visible FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? GROUP BY INDEX_NAME ORDER BY INDEX_NAME", [TABLE]);
  expect(indexes).toEqual(INDEXES.map(([name, nonUnique, keyColumns]) => ({ name, nonUnique, columns: keyColumns.join(","), kind: "BTREE", visible: "YES" })).sort((a, b) => a.name.localeCompare(b.name)));
  const [keys] = await db.execute<ForeignKeyRow[]>("SELECT k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS columnName,k.REFERENCED_TABLE_NAME AS targetTable,k.REFERENCED_COLUMN_NAME AS targetColumn,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? ORDER BY k.CONSTRAINT_NAME", [TABLE]);
  expect(keys).toEqual(FOREIGN_KEYS.map(([name, columnName, targetTable]) => ({ name, columnName, targetTable, targetColumn: "id", deleteRule: "CASCADE", updateRule: "NO ACTION" })));
  const [checks] = await db.execute<CheckRow[]>("SELECT t.CONSTRAINT_NAME AS name,c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME=? AND t.CONSTRAINT_TYPE='CHECK' ORDER BY t.CONSTRAINT_NAME", [TABLE]);
  expect(checks).toEqual(CHECKS.map(([name, clause]) => ({ name, clause, enforced: "YES" })));
}

function report(db: Connection, changes: Partial<Report> = {}) {
  const row: Report = { requestId: 1, acceptEventId: 1, reporterPersonId: 1, actorUserId: 1, reporterRole: "seeker", operationId: OPERATION, bodyHash: "a".repeat(64), revision: 1, value: "interview", shareWithPartner: 0, includeInCompanyCounts: 0, createdAt: AT, ...changes };
  return db.execute(`INSERT INTO ${TABLE} (requestId,acceptEventId,reporterPersonId,actorUserId,reporterRole,operationId,bodyHash,revision,value,shareWithPartner,includeInCompanyCounts,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [row.requestId, row.acceptEventId, row.reporterPersonId, row.actorUserId, row.reporterRole, row.operationId, row.bodyHash, row.revision, row.value, row.shareWithPartner, row.includeInCompanyCounts, row.createdAt]);
}

const operation = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const refused = { errno: 3141 };

test("discovery finds exactly one nonempty referral outcomes migration", () => {
  expect(migration().trim()).not.toBe("");
});

test("creates exactly the locked table on a fresh schema, touches no parent, and replays unchanged", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    const parents = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const before = await snapshot(db);
    expect(before.tables[TABLE]?.rows).toEqual([]);
    for (const parent of PARENTS) expect(before.tables[parent]).toEqual(parents.tables[parent]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

test("replays twice over stored reports without changing a byte, in another session time zone", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await report(db, { value: "hired", shareWithPartner: 1, includeInCompanyCounts: 1 });
    await report(db, { reporterPersonId: 2, actorUserId: 2, reporterRole: "referrer", operationId: operation(2), value: "no_news", shareWithPartner: 1 });
    await report(db, { operationId: operation(3), revision: 2, value: null });
    const before = await snapshot(db);
    expect(before.tables[TABLE]?.rows).toHaveLength(3);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("consent defaults to false and no database default supplies time, operation, hash, revision or value", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await db.execute(`INSERT INTO ${TABLE} (requestId,acceptEventId,reporterPersonId,actorUserId,reporterRole,operationId,bodyHash,revision,value,createdAt) VALUES (1,1,1,1,'seeker',?,?,1,'offer',?)`, [OPERATION, "b".repeat(64), AT]);
    const [rows] = await db.query<ReportRow[]>(`SELECT id,shareWithPartner,includeInCompanyCounts,value FROM ${TABLE}`);
    expect(rows).toEqual([{ id: 1, shareWithPartner: 0, includeInCompanyCounts: 0, value: "offer" }]);
    const full = "requestId,acceptEventId,reporterPersonId,actorUserId,reporterRole,operationId,bodyHash,revision,createdAt".split(",");
    for (const omitted of ["createdAt", "operationId", "bodyHash", "revision", "actorUserId"]) {
      const columns = full.filter(column => column !== omitted);
      const values: Record<string, string | number> = { requestId: 1, acceptEventId: 1, reporterPersonId: 2, actorUserId: 2, reporterRole: "seeker", operationId: operation(9), bodyHash: "c".repeat(64), revision: 3, createdAt: AT };
      await expect(db.execute(`INSERT INTO ${TABLE} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => values[column] ?? null)), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    // MySQL gives a NOT NULL ENUM its first member when the column is omitted, so the
    // locked reporterRole would silently read 'seeker'. OUTCOME-storage must always
    // bind reporterRole from the verified actor; this pin makes the behaviour visible.
    await db.execute(`INSERT INTO ${TABLE} (requestId,acceptEventId,reporterPersonId,actorUserId,operationId,bodyHash,revision,value,createdAt) VALUES (1,1,2,2,?,?,1,'offer',?)`, [operation(8), "d".repeat(64), AT]);
    const [roles] = await db.query<RoleRow[]>(`SELECT reporterRole FROM ${TABLE} WHERE operationId=?`, [operation(8)]);
    expect(roles).toEqual([{ reporterRole: "seeker" }]);
  });
});

test("the four checks refuse a zero revision, non-boolean flags, consent on a removal and counts outside seeker outcomes", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const invalid: Array<Partial<Report>> = [
      { revision: 0 }, { revision: -1 },
      { shareWithPartner: 2 }, { includeInCompanyCounts: 2 }, { shareWithPartner: -1 },
      { value: null, shareWithPartner: 1 }, { value: null, includeInCompanyCounts: 1 },
      { reporterRole: "referrer", value: "hired", includeInCompanyCounts: 1 },
      { value: "no_news", includeInCompanyCounts: 1 },
    ];
    for (const [n, changes] of Array.from(invalid.entries())) await expect(report(db, { operationId: operation(100 + n), ...changes }), JSON.stringify(changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    const valid: Array<Partial<Report>> = [
      { value: "referred", includeInCompanyCounts: 1, shareWithPartner: 1 },
      { reporterRole: "referrer", reporterPersonId: 2, value: "hired", shareWithPartner: 1 },
      { revision: 2, value: null },
      { revision: 3, value: "no_news", shareWithPartner: 1 },
    ];
    for (const [n, changes] of Array.from(valid.entries())) await report(db, { operationId: operation(200 + n), ...changes });
    const [rows] = await db.query<ReportRow[]>(`SELECT id FROM ${TABLE}`);
    expect(rows).toHaveLength(valid.length);
  });
});

test("an operation id is unique per person and a revision per person per accepted referral", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await report(db);
    await expect(report(db, { revision: 2 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(report(db, { operationId: operation(1) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await report(db, { reporterPersonId: 2, actorUserId: 2, reporterRole: "referrer" });
    await report(db, { acceptEventId: 2, operationId: operation(2) });
    await report(db, { requestId: 2, operationId: operation(3) });
    await report(db, { operationId: operation(4), revision: 2 });
    const [rows] = await db.query<ReportRow[]>(`SELECT id FROM ${TABLE}`);
    expect(rows).toHaveLength(5);
  });
});

test("foreign keys refuse unknown parents and each parent's deletion removes only its own reports", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    for (const [, column] of FOREIGN_KEYS) await expect(report(db, { [column]: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    for (const [n, [, column, parent]] of Array.from(FOREIGN_KEYS.entries())) {
      await report(db, { [column]: 2, operationId: operation(300 + n), revision: 10 + n });
      await report(db, { operationId: operation(400 + n), revision: 20 + n });
      await db.query(`DELETE FROM \`${parent}\` WHERE id=2`);
      const [rows] = await db.query<ReportRow[]>(`SELECT id FROM ${TABLE} WHERE operationId=?`, [operation(300 + n)]);
      expect(rows, parent).toEqual([]);
      const [kept] = await db.query<ReportRow[]>(`SELECT id FROM ${TABLE} WHERE operationId=?`, [operation(400 + n)]);
      expect(kept, parent).toHaveLength(1);
      await db.query(`INSERT INTO \`${parent}\` VALUES (2,72)`);
    }
  });
});

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ["an extra column", `ALTER TABLE ${TABLE} ADD COLUMN note VARCHAR(10) NULL`],
  ["a missing check", `ALTER TABLE ${TABLE} DROP CHECK outcome_counts_ck`],
  ["a changed check", `ALTER TABLE ${TABLE} DROP CHECK outcome_revision_ck, ADD CONSTRAINT outcome_revision_ck CHECK (revision >= 1)`],
  ["an unenforced check", `ALTER TABLE ${TABLE} ALTER CHECK outcome_flags_ck NOT ENFORCED`],
  ["a widened outcome value", `ALTER TABLE ${TABLE} MODIFY value ENUM('referred','interview','offer','hired','no_news','rejected') NULL`],
  ["a different operation id collation", `ALTER TABLE ${TABLE} MODIFY operationId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`],
  ["a consent default of true", `ALTER TABLE ${TABLE} ALTER shareWithPartner SET DEFAULT 1`],
  ["a different table collation", `ALTER TABLE ${TABLE} DEFAULT COLLATE utf8mb4_0900_ai_ci`],
  ["a restricting foreign key", `ALTER TABLE ${TABLE} DROP FOREIGN KEY outcome_actor_fk; ALTER TABLE ${TABLE} ADD CONSTRAINT outcome_actor_fk FOREIGN KEY (actorUserId) REFERENCES users (id) ON DELETE RESTRICT`],
  ["an extra index", `ALTER TABLE ${TABLE} ADD KEY outcome_created_idx (createdAt)`],
  ["a reordered index", `ALTER TABLE ${TABLE} DROP INDEX outcome_latest_idx, ADD KEY outcome_latest_idx (requestId, reporterPersonId, acceptEventId, id)`],
  ["an invisible index", `ALTER TABLE ${TABLE} ALTER INDEX outcome_actor_idx INVISIBLE`],
  ["a trigger", `CREATE TRIGGER outcome_extra_tr BEFORE INSERT ON ${TABLE} FOR EACH ROW SET NEW.revision = NEW.revision`],
];

for (const [drift, statement] of DRIFTS) {
  test(`refuses an existing table with ${drift} and leaves it unchanged`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await report(db);
      await db.query(statement);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("refuses a partial table left by an interrupted install and never completes it", async () => {
  await isolatedDatabase(async db => {
    await db.query(`CREATE TABLE ${TABLE} (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, requestId INT NOT NULL, acceptEventId INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const before = await snapshot(db);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(db.query(migration())).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("refuses to run with foreign key or unique checks switched off and creates nothing", async () => {
  for (const setting of ["foreign_key_checks", "unique_checks"]) {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await db.query(`SET SESSION ${setting}=0`);
      await expect(db.query(migration()), setting).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  }
});
