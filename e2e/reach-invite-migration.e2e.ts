import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// REACH-invite-migration (D-450 (5), D-532): additive weekly invitation-arrival storage.
// Every expectation is written from the task note and shared/reachInvites.ts, never read
// from the SQL under test.
const TABLE = "reachInviteArrivals";
const COVERAGE = "reachInviteChannelCoverage";
const COMPANY = "company_coverage_invite";
const PERSONAL = "personal_referral_invite";

interface ColumnRow extends RowDataPacket {
  COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; EXTRA: string;
  CHARACTER_SET_NAME: string | null; COLLATION_NAME: string | null;
}
interface IndexRow extends RowDataPacket { INDEX_NAME: string; NON_UNIQUE: number; COLUMN_NAME: string; SEQ_IN_INDEX: number }
interface ConstraintRow extends RowDataPacket { CONSTRAINT_NAME: string; CONSTRAINT_TYPE: string; ENFORCED: string }
interface ForeignKeyRow extends RowDataPacket {
  CONSTRAINT_NAME: string; COLUMN_NAME: string; REFERENCED_TABLE_NAME: string; REFERENCED_COLUMN_NAME: string;
  UPDATE_RULE: string; DELETE_RULE: string;
}
interface TableRow extends RowDataPacket { TABLE_NAME: string; ENGINE: string; TABLE_COLLATION: string }
interface NameRow extends RowDataPacket { name: string }
interface JsonRow extends RowDataPacket { j: string }

const migrationPath = () => {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_reach_invite_arrivals\.sql$/.test(name));
  expect(files, "exactly one reach-invite-arrivals migration").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing reach invite arrivals migration");
  return { filename, sql: readFileSync(new URL(filename, directory), "utf8") };
};

const optionsOf = (url: URL) => ({
  host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, timezone: "Z",
});

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Reach invite migration proof requires local MySQL");
  const options = optionsOf(url);
  const database = `sw_reachinvite_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1),(2),(3),(4),(5)");
    await db.query("CREATE TABLE protectedFixture (id INT NOT NULL PRIMARY KEY, note VARCHAR(64) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO protectedFixture VALUES (1,'untouched')");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

const tableNames = async (db: Connection) => (await db.query<NameRow[]>(
  "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
))[0].map(row => row.name);

async function columnsOf(db: Connection, table: string) {
  const [rows] = await db.execute<ColumnRow[]>(
    `SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION`, [table]);
  return rows.map(row => [
    row.COLUMN_NAME, row.COLUMN_TYPE, row.IS_NULLABLE, row.COLUMN_DEFAULT, row.EXTRA, row.CHARACTER_SET_NAME, row.COLLATION_NAME,
  ]);
}

async function indexesOf(db: Connection, table: string) {
  const [rows] = await db.execute<IndexRow[]>(
    "SELECT INDEX_NAME,NON_UNIQUE,COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY INDEX_NAME,SEQ_IN_INDEX",
    [table]);
  const grouped = new Map<string, { name: string; unique: boolean; columns: string[] }>();
  for (const row of rows) {
    const entry = grouped.get(row.INDEX_NAME) ?? { name: row.INDEX_NAME, unique: Number(row.NON_UNIQUE) === 0, columns: [] };
    entry.columns.push(row.COLUMN_NAME);
    grouped.set(row.INDEX_NAME, entry);
  }
  return [...grouped.values()];
}

async function constraintsOf(db: Connection, table: string) {
  const [rows] = await db.execute<ConstraintRow[]>(
    "SELECT CONSTRAINT_NAME,CONSTRAINT_TYPE,ENFORCED FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY CONSTRAINT_NAME", [table]);
  return rows.map(row => ({ name: row.CONSTRAINT_NAME, type: row.CONSTRAINT_TYPE, enforced: row.ENFORCED }));
}

async function foreignKeysOf(db: Connection, table: string) {
  const [rows] = await db.execute<ForeignKeyRow[]>(
    `SELECT k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.UPDATE_RULE,r.DELETE_RULE
     FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
     WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? ORDER BY k.CONSTRAINT_NAME,k.ORDINAL_POSITION`, [table]);
  return rows.map(row => ({
    name: row.CONSTRAINT_NAME, column: row.COLUMN_NAME, table: row.REFERENCED_TABLE_NAME,
    referenced: row.REFERENCED_COLUMN_NAME, updateRule: row.UPDATE_RULE, deleteRule: row.DELETE_RULE,
  }));
}

async function tableMeta(db: Connection, table: string) {
  const [rows] = await db.execute<TableRow[]>("SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table]);
  return rows[0];
}

async function rowCount(db: Connection, table: string) {
  const [rows] = await db.query<NameRow[]>(`SELECT COUNT(*) AS name FROM \`${table}\``);
  return Number(rows[0]?.name ?? 0);
}

async function snapshot(db: Connection) {
  const [arrivals] = await db.query<JsonRow[]>(`SELECT CAST(JSON_ARRAY(canonicalPersonId,channel,role,roleEvidence,DATE_FORMAT(arrivedAt,'%Y-%m-%d %H:%i:%s.%f')) AS CHAR) AS j FROM \`${TABLE}\` ORDER BY canonicalPersonId`);
  const [coverage] = await db.query<JsonRow[]>(`SELECT CAST(JSON_ARRAY(channel,DATE_FORMAT(coveredFrom,'%Y-%m-%d %H:%i:%s.%f')) AS CHAR) AS j FROM \`${COVERAGE}\` ORDER BY channel`);
  return { arrivals: arrivals.map(row => row.j), coverage: coverage.map(row => row.j), protectedRows: await rowCount(db, "protectedFixture") };
}

const allow = async (db: Connection, sql: string, params: unknown[] = []) => db.execute(sql, params);

test("the 0164 reach invite migration exists and has the exact guarded additive shape", async () => {
  const { filename, sql } = migrationPath();
  expect(filename).toMatch(/^\d{4}_reach_invite_arrivals\.sql$/);
  expect(sql.trim()).not.toBe("");
  await isolatedDatabase(async db => {
    expect(await tableNames(db)).toEqual(["canonicalPeople", "protectedFixture"]);
    await db.query(sql);
    expect(await tableNames(db)).toEqual(["canonicalPeople", "protectedFixture", TABLE, COVERAGE]);
    expect(await tableMeta(db, TABLE)).toEqual({ TABLE_NAME: TABLE, ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_bin" });
    expect(await tableMeta(db, COVERAGE)).toEqual({ TABLE_NAME: COVERAGE, ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_bin" });
    expect(await columnsOf(db, TABLE)).toEqual([
      ["canonicalPersonId", "int", "NO", null, "", null, null],
      ["channel", "varchar(32)", "NO", null, "", "ascii", "ascii_bin"],
      ["role", "varchar(16)", "NO", null, "", "ascii", "ascii_bin"],
      ["roleEvidence", "varchar(32)", "NO", null, "", "ascii", "ascii_bin"],
      ["arrivedAt", "datetime(3)", "NO", null, "", null, null],
    ]);
    expect(await columnsOf(db, COVERAGE)).toEqual([
      ["channel", "varchar(32)", "NO", null, "", "ascii", "ascii_bin"],
      ["coveredFrom", "datetime(3)", "YES", null, "", null, null],
    ]);
    expect(await indexesOf(db, TABLE)).toEqual([
      { name: "PRIMARY", unique: true, columns: ["canonicalPersonId"] },
      { name: "reach_invite_arrivals_arrived_person_idx", unique: false, columns: ["arrivedAt", "canonicalPersonId"] },
      { name: "reach_invite_arrivals_channel_arrived_idx", unique: false, columns: ["channel", "arrivedAt"] },
    ]);
    expect(await indexesOf(db, COVERAGE)).toEqual([{ name: "PRIMARY", unique: true, columns: ["channel"] }]);
    expect(await foreignKeysOf(db, TABLE)).toEqual([{
      name: "reach_invite_arrivals_person_fk", column: "canonicalPersonId", table: "canonicalPeople",
      referenced: "id", updateRule: "RESTRICT", deleteRule: "CASCADE",
    }]);
    expect(await foreignKeysOf(db, COVERAGE)).toEqual([]);
    expect(await constraintsOf(db, TABLE)).toEqual([
      { name: "PRIMARY", type: "PRIMARY KEY", enforced: "YES" },
      { name: "reach_invite_arrivals_channel_ck", type: "CHECK", enforced: "YES" },
      { name: "reach_invite_arrivals_identity_ck", type: "CHECK", enforced: "YES" },
      { name: "reach_invite_arrivals_person_ck", type: "CHECK", enforced: "YES" },
      { name: "reach_invite_arrivals_person_fk", type: "FOREIGN KEY", enforced: "YES" },
    ]);
    expect(await constraintsOf(db, COVERAGE)).toEqual([
      { name: "PRIMARY", type: "PRIMARY KEY", enforced: "YES" },
      { name: "reach_invite_channel_coverage_channel_ck", type: "CHECK", enforced: "YES" },
    ]);
    expect(await rowCount(db, TABLE)).toBe(0);
    expect(await rowCount(db, COVERAGE)).toBe(0);
    expect(await rowCount(db, "protectedFixture")).toBe(1);
  });
});

test("one canonical person has one arrival, channel/role/evidence are paired and ASCII-exact, and replay preserves data", async () => {
  const { sql } = migrationPath();
  await isolatedDatabase(async db => {
    await db.query(sql);
    const insert = (person: number, channel = COMPANY, role = "referrer", evidence = "verified_work_email", arrivedAt = "2026-12-07 10:00:00.000") =>
      allow(db, `INSERT INTO \`${TABLE}\` (canonicalPersonId,channel,role,roleEvidence,arrivedAt) VALUES (?,?,?,?,?)`, [person, channel, role, evidence, arrivedAt]);

    await insert(1);
    await insert(2, PERSONAL, "seeker", "verified_primary_email");
    // The unique canonical-person dedupe key refuses a second arrival, same or other channel.
    await expect(insert(1, PERSONAL, "seeker", "verified_primary_email")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(1)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    // Case variants never become a second key or a valid channel.
    await expect(insert(3, "Company_Coverage_Invite")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(3, "personal_referral_invite", "referrer", "verified_work_email")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(3, COMPANY, "seeker", "verified_primary_email")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(3, COMPANY, "referrer", "verified_primary_email")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(3, COMPANY, "referrer", "verified_work_email", "not-a-time")).rejects.toThrow();
    // Missing/non-positive or unknown people are refused by the check or FK.
    await db.query("INSERT INTO canonicalPeople VALUES (0)");
    await expect(insert(0)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insert(99)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insert(3, COMPANY, "referrer", "verified_work_email", "2026-12-07 10:00:00.000")).resolves.toBeDefined();
    expect(await rowCount(db, TABLE)).toBe(3);

    await allow(db, `INSERT INTO \`${COVERAGE}\` (channel,coveredFrom) VALUES (?,?)`, [COMPANY, "2026-12-01 00:00:00.000"]);
    await allow(db, `INSERT INTO \`${COVERAGE}\` (channel,coveredFrom) VALUES (?,NULL)`, [PERSONAL]);
    await expect(allow(db, `INSERT INTO \`${COVERAGE}\` (channel,coveredFrom) VALUES (?,NULL)`, [COMPANY])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(allow(db, `INSERT INTO \`${COVERAGE}\` (channel,coveredFrom) VALUES (?,NULL)`, ["Company_Coverage_Invite"])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    expect(await rowCount(db, COVERAGE)).toBe(2);

    const before = await snapshot(db);
    await db.query(sql);
    await db.query(sql);
    expect(await snapshot(db), "replay over populated arrivals and coverage changes nothing").toEqual(before);

    // Deleting the canonical person removes their private arrival; unrelated data stays.
    await db.query("DELETE FROM canonicalPeople WHERE id=2");
    expect(await rowCount(db, TABLE)).toBe(2);
    expect(await snapshot(db)).toMatchObject({ protectedRows: 1 });
    expect(before.protectedRows).toBe(1);
  });
});

test("a partial replay recreates only the missing table and keeps surviving rows", async () => {
  const { sql } = migrationPath();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await allow(db, `INSERT INTO \`${TABLE}\` (canonicalPersonId,channel,role,roleEvidence,arrivedAt) VALUES (?,?,?,?,?)`,
      [1, COMPANY, "referrer", "verified_work_email", "2026-12-07 10:00:00.000"]);
    await allow(db, `INSERT INTO \`${COVERAGE}\` (channel,coveredFrom) VALUES (?,?)`, [COMPANY, "2026-12-01 00:00:00.000"]);
    await db.query(`DROP TABLE \`${COVERAGE}\``);
    await db.query(sql);
    expect(await tableNames(db)).toEqual(["canonicalPeople", "protectedFixture", TABLE, COVERAGE]);
    expect(await rowCount(db, TABLE)).toBe(1);
    expect(await rowCount(db, COVERAGE)).toBe(0);
    const after = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(after);
  });
});
