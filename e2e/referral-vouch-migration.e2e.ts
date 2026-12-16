import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// REFER-honest-vouch (D-511): real-MySQL proof for 0148, the migration-only checkpoint.
// One nullable column on the existing transition events; no backfill, no other table touched.
const migrationUrl = new URL("../drizzle/deploy/0148_referral_acceptance_vouch.sql", import.meta.url);
const tables = ["referralTransitionEvents", "referralRequests"] as const;
interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; EXTRA: string }
interface VouchRow extends RowDataPacket { id: number; vouchBasis: string | null }
interface TableRow extends RowDataPacket { TABLE_NAME: string }
interface Fixture { db: Connection; before: Map<string, RowDataPacket[]>; apply: () => Promise<void> }

async function rows(db: Connection, table: typeof tables[number]) {
  const [result] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY id`);
  return result;
}

async function columns(db: Connection) {
  const [result] = await db.query<ColumnRow[]>("SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralTransitionEvents' AND COLUMN_NAME='vouchBasis'");
  return result;
}

async function tableNames(db: Connection) {
  const [result] = await db.query<TableRow[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  return result;
}

async function unchanged(fixture: Fixture) {
  for (const table of tables) {
    const actual = (await rows(fixture.db, table)).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "vouchBasis")));
    expect(actual, `${table}: every original field and row is preserved`).toEqual(fixture.before.get(table));
  }
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const sql = readFileSync(migrationUrl, "utf8");
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Referral vouch migration proof refuses a non-local database");
  const source = url.pathname.slice(1);
  if (!/^[a-zA-Z0-9_]+$/.test(source)) throw new Error("A local E2E schema is required");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_vouch_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    // Copy the prepared CI schema (real columns and unique keys), then remove the column this migration adds.
    for (const table of tables) await db.query(`CREATE TABLE \`${table}\` LIKE \`${source}\`.\`${table}\``);
    for (const column of await columns(db)) await db.query(`ALTER TABLE referralTransitionEvents DROP COLUMN \`${column.COLUMN_NAME}\``);
    await db.query("INSERT INTO referralRequests (id,jobId,jobSeekerId,personalPitch,status,revision,requestFingerprint,createdAt,updatedAt) VALUES (1,1,1,'Unchanged accepted request','approved',3,REPEAT('a',64),'2020-02-01 00:00:00','2020-02-02 00:00:00'),(2,2,1,'Unchanged referred request','intro_made',4,REPEAT('b',64),'2020-03-01 00:00:00','2020-03-02 00:00:00')");
    // Legacy history: claim, a genuine acceptance, a deadline extension and a Mark as referred with its portal reference.
    await db.query(`INSERT INTO referralTransitionEvents (id,referralRequestId,operationKey,actorUserId,action,fromStatus,resultingStatus,resultingRevision,referenceId,createdAt) VALUES
      (1,1,'claim-1',7,'claim','pending','pending',1,NULL,'2020-02-03 00:00:00'),
      (2,1,'approve-1',7,'approve','pending','approved',2,NULL,'2020-02-04 00:00:00'),
      (3,1,'extend-1',7,'extend_referred_deadline','approved','approved',3,NULL,'2020-02-05 00:00:00'),
      (4,2,'review-2',8,'review','pending','approved',3,NULL,'2020-03-03 00:00:00'),
      (5,2,'referred-2',8,'mark_referred','approved','referred',4,'PORTAL-42','2020-03-04 00:00:00')`);
    const before = new Map<string, RowDataPacket[]>();
    for (const table of tables) before.set(table, await rows(db, table));
    const connection = db;
    const fixture = { db, before, apply: async () => { await connection.query(sql); } };
    await run(fixture);
    await unchanged(fixture);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function vouches(db: Connection) {
  const [result] = await db.query<VouchRow[]>("SELECT id,vouchBasis FROM referralTransitionEvents ORDER BY id");
  return result;
}

async function expectDefinition(db: Connection) {
  expect(await columns(db)).toEqual([
    { COLUMN_NAME: "vouchBasis", COLUMN_TYPE: "varchar(32)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "" },
  ]);
}

test("populated legacy history keeps every value, every old answer stays unanswered, and a replay changes nothing", async () => {
  await withDatabase(async fixture => {
    const originalTables = await tableNames(fixture.db);
    await fixture.apply();
    await expectDefinition(fixture.db);
    const legacy = [1, 2, 3, 4, 5].map(id => ({ id, vouchBasis: null }));
    expect(await vouches(fixture.db), "no backfill: a legacy acceptance is unanswered, never a guessed choice").toEqual(legacy);
    await unchanged(fixture);
    await fixture.apply();
    await expectDefinition(fixture.db);
    expect(await vouches(fixture.db)).toEqual(legacy);
    expect(await tableNames(fixture.db), "no table is created or dropped").toEqual(originalTables);
  });
});

test("both answers store on a new acceptance, an insert without one stays null, and a replay keeps them", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await fixture.db.query(`INSERT INTO referralTransitionEvents (id,referralRequestId,operationKey,actorUserId,action,fromStatus,resultingStatus,resultingRevision,vouchBasis) VALUES
      (6,3,'approve-3',9,'approve','pending','approved',2,'known_work'),
      (7,4,'review-4',9,'review','pending','approved',2,'profile_match'),
      (8,5,'pass-5',9,'pass','pending','pending',2,DEFAULT)`);
    const stored = [...[1, 2, 3, 4, 5].map(id => ({ id, vouchBasis: null })), { id: 6, vouchBasis: "known_work" }, { id: 7, vouchBasis: "profile_match" }, { id: 8, vouchBasis: null }];
    expect(await vouches(fixture.db)).toEqual(stored);
    await fixture.apply();
    expect(await vouches(fixture.db), "a compatible replay never rewrites a recorded answer").toEqual(stored);
    await fixture.db.query("DELETE FROM referralTransitionEvents WHERE id IN (6,7,8)");
  });
});

test("a compatible column already present (an earlier partial apply) keeps its recorded answers", async () => {
  await withDatabase(async fixture => {
    await fixture.db.query("ALTER TABLE referralTransitionEvents ADD COLUMN vouchBasis VARCHAR(32) NULL DEFAULT NULL");
    await fixture.db.query("UPDATE referralTransitionEvents SET vouchBasis='known_work' WHERE id=2");
    await fixture.apply();
    await expectDefinition(fixture.db);
    const once = await vouches(fixture.db);
    expect(once).toEqual([1, 2, 3, 4, 5].map(id => ({ id, vouchBasis: id === 2 ? "known_work" : null })));
    await fixture.apply();
    expect(await vouches(fixture.db)).toEqual(once);
    await fixture.db.query("UPDATE referralTransitionEvents SET vouchBasis=NULL WHERE id=2");
  });
});

for (const definition of [
  "vouchBasis VARCHAR(31) NULL",
  "vouchBasis VARCHAR(64) NULL",
  "vouchBasis TEXT NULL",
  "vouchBasis VARCHAR(32) NOT NULL DEFAULT ''",
  "vouchBasis VARCHAR(32) NULL DEFAULT 'known_work'",
  "vouchBasis ENUM('known_work','profile_match') NULL",
]) {
  test(`an incompatible column is refused, never rewritten: ${definition}`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(`ALTER TABLE referralTransitionEvents ADD COLUMN ${definition}`);
      const before = await columns(fixture.db);
      await expect(fixture.apply()).rejects.toMatchObject({ code: "ER_DUP_FIELDNAME" });
      expect(await columns(fixture.db)).toEqual(before);
      await fixture.db.query("ALTER TABLE referralTransitionEvents DROP COLUMN vouchBasis");
    });
  });
}
