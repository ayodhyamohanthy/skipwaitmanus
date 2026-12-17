import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// GROUP-email-day-claim (D-522): additive storage for the atomic per-recipient/day
// activation-email claim. Every expectation below is written out by hand from
// docs/plans/GROUP-plan-split.md §4.3/§6.7 and the row's D-522 note, never read
// from the SQL under test.
const TABLE = "groupPlanEmailDayClaims";
const GROUP_TABLES = ["groupPlanGroups", "groupPlanOrders", "groupPlanAllocations", "groupPlanPaymentComponents",
  "groupPlanProviderEvents", "groupPlanGrantReceipts", "groupPlanEmailOutbox", "groupPlanDelegations", "groupPlanSendApprovals"] as const;
const DAY = "2026-12-16";
const CLAIMED_AT = "2026-12-16 10:00:00.000";
const EMAIL_DIGEST = "a".repeat(64);

interface ColumnRow extends RowDataPacket {
  COLUMN_NAME: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  EXTRA: string;
  CHARACTER_SET_NAME: string | null;
  COLLATION_NAME: string | null;
}
interface IndexRow extends RowDataPacket { INDEX_NAME: string; NON_UNIQUE: number; COLUMN_NAME: string; SEQ_IN_INDEX: number }
interface ConstraintRow extends RowDataPacket { CONSTRAINT_NAME: string; CONSTRAINT_TYPE: string; ENFORCED: string }
interface TableRow extends RowDataPacket { TABLE_NAME: string; ENGINE: string; TABLE_COLLATION: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface NameRow extends RowDataPacket { name: string }

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_group_email_day_claim\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_group_email_day_claim.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing the group email day claim migration");
  const sql = readFileSync(new URL(filename, directory), "utf8");
  return { filename, filenameNumber: Number(filename.slice(0, 4)), sql, sha256: createHash("sha256").update(sql).digest("hex") };
}

function groupMigration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_group_plan\.sql$/.test(name));
  expect(files, "Expected exactly one 0128 group plan migration").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing the 0128 group plan migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

const optionsOf = (url: URL) => ({
  host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, timezone: "Z", connectTimeout: 5_000,
});

async function isolatedDatabase(run: (db: Connection, connect: () => Promise<Connection>) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Group email day claim migration proof requires local MySQL");
  const options = optionsOf(url);
  const database = `sw_groupmail_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query(`
      CREATE TABLE canonicalPeople (id int NOT NULL PRIMARY KEY);
      CREATE TABLE users (id int NOT NULL PRIMARY KEY, canonicalPersonId int NOT NULL);
      CREATE TABLE verifiedLoginAliases (id int NOT NULL PRIMARY KEY, userId int NOT NULL, email varchar(320) NOT NULL);
      CREATE TABLE tokenTransactions (id int NOT NULL PRIMARY KEY, userId int NOT NULL, amount int NOT NULL, referenceId varchar(128) NOT NULL);
      CREATE TABLE referralRequests (id int NOT NULL PRIMARY KEY, requesterId int NOT NULL, status varchar(32) NOT NULL);
      INSERT INTO canonicalPeople VALUES (1),(2);
      INSERT INTO users VALUES (1,1),(2,2);
      INSERT INTO verifiedLoginAliases VALUES (1,2,'candidate@example.test');
      INSERT INTO tokenTransactions VALUES (1,2,11,'existing-purchase');
      INSERT INTO referralRequests VALUES (1,2,'pending');`);
    await run(db, () => mysql.createConnection({ ...options, database }));
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function tableNames(db: Connection) {
  const [rows] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
  return rows.map(row => row.name);
}

async function columnsOf(db: Connection, table: string) {
  const [rows] = await db.execute<ColumnRow[]>(
    `SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION`, [table]);
  return rows;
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
  return rows;
}

async function tableMeta(db: Connection, table: string) {
  const [rows] = await db.execute<TableRow[]>(
    "SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table]);
  return rows[0];
}

async function rowCount(db: Connection, table: string) {
  const [rows] = await db.query<NameRow[]>(`SELECT COUNT(*) AS name FROM \`${table}\``);
  return Number(rows[0]?.name ?? 0);
}

async function snapshot(db: Connection) {
  await db.query("SET SESSION time_zone='+00:00'");
  const result: Record<string, { definition: string; rows: string }> = {};
  for (const table of await tableNames(db)) {
    const [defs] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${table}\``);
    const columns = (await columnsOf(db, table)).map(column => column.COLUMN_NAME);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT HEX(CAST(JSON_ARRAY(${columns.map(name => `\`${name}\``).join(",")}) AS BINARY)) AS bytes FROM \`${table}\` ORDER BY bytes`);
    result[table] = { definition: String(defs[0]?.["Create Table"] ?? ""), rows: rows.map(row => String(row.bytes)).join("|") };
  }
  return result;
}

const claim = (db: Connection, recipientKey: string, utcDay = DAY, claimedAt = CLAIMED_AT) =>
  db.execute(`INSERT INTO \`${TABLE}\` (recipientKey,utcDay,claimedAt) VALUES (?,?,?)`, [recipientKey, utcDay, claimedAt]);

test("discovery finds exactly one nonempty group email day claim migration numbered after the newest applied file", () => {
  const { filename, filenameNumber, sql, sha256 } = migration();
  expect(filename).toMatch(/^\d{4}_group_email_day_claim\.sql$/);
  expect(filenameNumber).toBeGreaterThanOrEqual(161);
  expect(sql.trim()).not.toBe("");
  expect(sql).not.toMatch(/\b(?:DROP|TRUNCATE|RENAME)\s+(?:TABLE|DATABASE|COLUMN|INDEX)\b|\bDELETE\s+FROM\b/i);
  // Published checksum in docs/plans/GROUP-plan-split.md §6.3 (D-522 row).
  expect(sha256).toBe("c2697504a5040445412aa767fcb73e9cb01a64698de27b670841ca121cbf7d3e");
});

test("creates only the empty claim table, preserves 0128 and its nine tables, and replays unchanged", async () => {
  const { sql } = migration();
  await isolatedDatabase(async db => {
    await db.query(groupMigration());
    const groupBefore = await snapshot(db);
    expect(await tableNames(db)).toEqual([...GROUP_TABLES, "canonicalPeople", "referralRequests", "tokenTransactions", "users", "verifiedLoginAliases"].sort());

    await db.query(sql);
    expect(await tableNames(db), "only the one additive claim table is created").toEqual(
      [...GROUP_TABLES, "canonicalPeople", "referralRequests", "tokenTransactions", "users", "verifiedLoginAliases", TABLE].sort());
    expect(await rowCount(db, TABLE), "starts empty, with no historical backfill").toBe(0);
    const afterFirst = await snapshot(db);
    // The nine 0128 tables keep every definition and every row byte for byte.
    for (const table of GROUP_TABLES) expect(afterFirst[table], table).toEqual(groupBefore[table]);

    // A replay after a claim row exists keeps the row and changes nothing else.
    await claim(db, "person:1");
    const populated = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db), "a replay over populated claims changes nothing").toEqual(populated);
  });
});

test("locks the exact claim columns, primary key, day index and enforced checks, with no address, token or body field", async () => {
  const { sql } = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    expect(await tableMeta(db, TABLE)).toEqual({ TABLE_NAME: TABLE, ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" });
    expect((await columnsOf(db, TABLE)).map(column => [
      column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT, column.EXTRA, column.CHARACTER_SET_NAME, column.COLLATION_NAME,
    ])).toEqual([
      ["recipientKey", "varchar(80)", "NO", null, "", "ascii", "ascii_bin"],
      ["utcDay", "char(10)", "NO", null, "", "ascii", "ascii_bin"],
      ["claimedAt", "timestamp(3)", "NO", null, "", null, null],
    ]);
    expect(await indexesOf(db, TABLE)).toEqual([
      { name: "group_plan_email_day_claim_day_idx", unique: false, columns: ["utcDay"] },
      { name: "PRIMARY", unique: true, columns: ["recipientKey", "utcDay"] },
    ]);
    expect(await constraintsOf(db, TABLE)).toEqual([
      { CONSTRAINT_NAME: "group_plan_email_day_claim_day_ck", CONSTRAINT_TYPE: "CHECK", ENFORCED: "YES" },
      { CONSTRAINT_NAME: "group_plan_email_day_claim_key_ck", CONSTRAINT_TYPE: "CHECK", ENFORCED: "YES" },
      { CONSTRAINT_NAME: "PRIMARY", CONSTRAINT_TYPE: "PRIMARY KEY", ENFORCED: "YES" },
    ]);
  });
});

test("two workers cannot both claim the same recipient and day; other recipients and days insert independently", async () => {
  const { sql } = migration();
  await isolatedDatabase(async (db, connect) => {
    await db.query(sql);
    const outcomes = await Promise.all([0, 1, 2].map(async () => {
      const connection = await connect();
      try { await claim(connection, "person:7"); return "inserted"; }
      catch (error) { expect(error).toMatchObject({ code: "ER_DUP_ENTRY" }); return "duplicate"; }
      finally { await connection.end(); }
    }));
    expect(outcomes.sort()).toEqual(["duplicate", "duplicate", "inserted"]);
    expect(await rowCount(db, TABLE)).toBe(1);
    // Same recipient on the next UTC day and another recipient on the same day are free.
    await claim(db, "person:7", "2026-12-17");
    await claim(db, `email:${EMAIL_DIGEST}`, DAY);
    await claim(db, "person:8", DAY);
    expect(await rowCount(db, TABLE)).toBe(4);
    // The same two claim keys on separate concurrent connections again: one winner each.
    const second = await Promise.all([0, 1].map(async () => {
      const connection = await connect();
      try { await claim(connection, "person:8", "2026-12-17"); return "inserted"; }
      catch (error) { expect(error).toMatchObject({ code: "ER_DUP_ENTRY" }); return "duplicate"; }
      finally { await connection.end(); }
    }));
    expect(second.sort()).toEqual(["duplicate", "inserted"]);
  });
});

test("recipient keys accept only person:<id> or email:<64 lowercase hex>, and utcDay only a YYYY-MM-DD shape", async () => {
  const { sql } = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    const validKeys = [`person:1`, `person:9999999999`, `email:${"0".repeat(64)}`, `email:${"f".repeat(64)}`];
    for (const [position, key] of validKeys.entries()) await claim(db, key, DAY, `2026-12-16 10:00:00.${String(position).padStart(3, "0")}`);
    expect(await rowCount(db, TABLE)).toBe(validKeys.length);
    const invalidKeys = [
      "person:0", "person:01", "person:", "person:12345678901", "person:-1", "person:1 ", " person:1",
      "email:" + "a".repeat(63), "email:" + "a".repeat(65), "email:" + "A".repeat(64), "email:" + "g".repeat(64),
      EMAIL_DIGEST, "mail:" + EMAIL_DIGEST, "person:1@example.test",
    ];
    for (const key of invalidKeys) await expect(claim(db, key, "2026-12-17"), key).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    const invalidDays = ["2026-13-01", "2026-00-10", "2026-12-32", "2026-12-0", "2026-1-01", "2026/12/16", "2026-12", "", "20261216"];
    for (const [position, day] of invalidDays.entries()) {
      await expect(claim(db, `person:${100 + position}`, day), day).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    expect(await rowCount(db, TABLE)).toBe(validKeys.length);
    // Shape check only: the application computes the day and its calendar validity; the column stores what it supplies.
    expect((await db.query(`SELECT recipientKey,utcDay,claimedAt FROM \`${TABLE}\` ORDER BY recipientKey`))[0]).toHaveLength(validKeys.length);
  });
});
