import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migrationUrl = new URL("../drizzle/deploy/0130_referral_role_title.sql", import.meta.url);
const tables = ["jobs", "referralRequests", "tokenTransactions", "notifications", "referralReviewDeliveries"] as const;
const newColumns = ["referralRoleTitle", "isPrivateReferral"] as const;
interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; EXTRA: string }
interface JobRow extends RowDataPacket { id: number; referralRoleTitle: string | null; isPrivateReferral: number }
interface TableRow extends RowDataPacket { TABLE_NAME: string }
interface Fixture { db: Connection; before: Map<string, RowDataPacket[]>; apply: () => Promise<void> }

async function rows(db: Connection, table: typeof tables[number]) {
  const [result] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY id`);
  return result;
}

async function columns(db: Connection) {
  const [result] = await db.query<ColumnRow[]>("SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='jobs' AND COLUMN_NAME IN ('referralRoleTitle','isPrivateReferral') ORDER BY COLUMN_NAME");
  return result;
}

async function unchanged(fixture: Fixture) {
  for (const table of tables) {
    const actual = (await rows(fixture.db, table)).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => table !== "jobs" || !newColumns.some(column => column === key))));
    expect(actual, `${table}: every original field and row is preserved`).toEqual(fixture.before.get(table));
  }
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const sql = readFileSync(migrationUrl, "utf8");
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Referral title migration proof refuses a non-local database");
  const source = url.pathname.slice(1);
  if (!/^[a-zA-Z0-9_]+$/.test(source)) throw new Error("A local E2E schema is required");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_title_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    // Copy the prepared CI schema, not a reduced substitute for the real job/request columns.
    for (const table of tables) await db.query(`CREATE TABLE \`${table}\` LIKE \`${source}\`.\`${table}\``);
    for (const column of await columns(db)) await db.query(`ALTER TABLE jobs DROP COLUMN \`${column.COLUMN_NAME}\``);
    const targets = [
      ["Role from shared job link", "Unchanged URL metadata"],
      ["Platform Engineer", "Private referral request routed from a Target Role URL."],
      ["Open referral request", "Private referral request to this company, with no specific job selected."],
      ["Catalog Engineer", "An ordinary public careers snippet"],
      ["Public Engineer", "An ordinary public careers snippet"],
      ["Public role without a request", "No synthetic target"],
      ["role from shared job link", "Case alone is not the exact private sentinel"],
      ["Public role with similar description", "Private referral request routed from a Target Role URL. "],
    ];
    for (const [index, target] of targets.entries()) {
      await db.execute("INSERT INTO jobs (id,title,company,location,compensation,seniority,employmentType,workMode,description,targetRoleUrl,compatibilityHint,jobFunction,jobFunctionSource,publishedAt,createdAt,updatedAt) VALUES (?,?,'Fictional Title Company','Remote','Unchanged pay','Senior','Full-time','Remote',?,'https://example.test/jobs/title','Unchanged hint','engineering','inferred','2020-01-01 00:00:00','2020-01-02 00:00:00','2020-01-03 00:00:00')", [index + 1, ...target]);
    }
    await db.query("INSERT INTO referralRequests (id,jobId,jobSeekerId,personalPitch,status,revision,idempotencyKey,requestFingerprint,createdAt,updatedAt) VALUES (1,4,1,'Unchanged catalog request','pending',3,'company-request-title-proof',REPEAT('a',64),'2020-02-01 00:00:00','2020-02-02 00:00:00'),(2,5,1,'Unchanged legacy public-job referral','approved',7,NULL,REPEAT('b',64),'2020-03-01 00:00:00','2020-03-02 00:00:00')");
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

async function privateRows(db: Connection) {
  const [result] = await db.query<JobRow[]>("SELECT id,referralRoleTitle,isPrivateReferral FROM jobs ORDER BY id");
  return result;
}

async function expectDefinitions(db: Connection) {
  expect(await columns(db)).toEqual([
    { COLUMN_NAME: "isPrivateReferral", COLUMN_TYPE: "tinyint(1)", IS_NULLABLE: "NO", COLUMN_DEFAULT: "0", EXTRA: "" },
    { COLUMN_NAME: "referralRoleTitle", COLUMN_TYPE: "varchar(180)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "" },
  ]);
}

test("old schema marks only exact private witnesses and preserves every old value on replay", async () => {
  await withDatabase(async fixture => {
    const [originalTables] = await fixture.db.query<TableRow[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
    await fixture.apply();
    await expectDefinitions(fixture.db);
    const expected = Array.from({ length: 8 }, (_, index) => ({ id: index + 1, referralRoleTitle: null, isPrivateReferral: index < 4 ? 1 : 0 }));
    expect(await privateRows(fixture.db)).toEqual(expected);
    await unchanged(fixture);
    await fixture.apply();
    expect(await privateRows(fixture.db)).toEqual(expected);
    const [afterTables] = await fixture.db.query<TableRow[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
    expect(afterTables).toEqual(originalTables);
    await fixture.db.query("INSERT INTO jobs (id,title,company,location,seniority,employmentType,workMode,description) VALUES (9,'New public role','Fictional Title Company','Remote','Senior','Full-time','Remote','Public')");
    expect((await privateRows(fixture.db)).at(-1)).toEqual({ id: 9, referralRoleTitle: null, isPrivateReferral: 0 });
    await fixture.db.query("DELETE FROM jobs WHERE id=9");
  });
});

for (const existing of ["title", "privacy", "both"] as const) {
  test(`partial/applied schema (${existing}) retains existing snapshots and monotonic privacy`, async () => {
    await withDatabase(async fixture => {
      if (existing !== "privacy") {
        await fixture.db.query("ALTER TABLE jobs ADD COLUMN referralRoleTitle VARCHAR(180) NULL");
        await fixture.db.execute("UPDATE jobs SET referralRoleTitle=?,updatedAt=updatedAt WHERE id=4", ["A previously stored role — kept"]);
      }
      if (existing !== "title") {
        await fixture.db.query("ALTER TABLE jobs ADD COLUMN isPrivateReferral BOOLEAN NOT NULL DEFAULT FALSE");
        await fixture.db.query("UPDATE jobs SET isPrivateReferral=TRUE,updatedAt=updatedAt WHERE id=6");
      }
      await fixture.apply();
      await expectDefinitions(fixture.db);
      const once = await privateRows(fixture.db);
      expect(once.map(row => row.isPrivateReferral)).toEqual([1, 1, 1, 1, 0, existing === "title" ? 0 : 1, 0, 0]);
      expect(once.map(row => row.referralRoleTitle)).toEqual([null, null, null, existing === "privacy" ? null : "A previously stored role — kept", null, null, null, null]);
      await fixture.apply();
      expect(await privateRows(fixture.db)).toEqual(once);
    });
  });
}

for (const definition of [
  "referralRoleTitle VARCHAR(179) NULL",
  "referralRoleTitle TEXT NULL",
  "referralRoleTitle VARCHAR(180) NOT NULL DEFAULT ''",
  "referralRoleTitle VARCHAR(180) NULL DEFAULT 'invented'",
  "isPrivateReferral INT NOT NULL DEFAULT 0",
  "isPrivateReferral BOOLEAN NULL DEFAULT FALSE",
  "isPrivateReferral BOOLEAN NOT NULL DEFAULT TRUE",
]) {
  test(`incompatible column is refused, never rewritten: ${definition}`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(`ALTER TABLE jobs ADD COLUMN ${definition}`);
      const before = await columns(fixture.db);
      await expect(fixture.apply()).rejects.toMatchObject({ code: "ER_DUP_FIELDNAME" });
      expect(await columns(fixture.db)).toEqual(before);
    });
  });
}
