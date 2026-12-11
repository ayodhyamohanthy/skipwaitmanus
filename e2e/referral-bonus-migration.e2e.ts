import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migrationSql = () => readFileSync(new URL("../drizzle/deploy/0127_company_referral_bonuses.sql", import.meta.url), "utf8");
const tables = ["companyReferralBonuses", "companyBonusReports"] as const;
const timestamp = "2026-11-30 00:00:00";
interface CountRow extends RowDataPacket { n: number }
interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_DEFAULT: string | null; IS_NULLABLE: string; COLUMN_TYPE: string }
interface IndexRow extends RowDataPacket { INDEX_NAME: string; COLUMN_NAME: string; NON_UNIQUE: number; SEQ_IN_INDEX: number }
interface Fixture { db: Connection; original: RowDataPacket[] }

async function companySnapshot(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
  return rows;
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  // Read the shipped file before opening a connection: an absent migration must fail, not skip.
  const sql = migrationSql();
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Bonus migration proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const suffix = randomUUID().replaceAll("-", "");
  const database = `sw_bonus_${suffix}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE companies (id int NOT NULL PRIMARY KEY, slug varchar(48) NOT NULL UNIQUE, name varchar(120) NOT NULL, status enum('listed','hidden') NOT NULL, preserved int NOT NULL) ENGINE=InnoDB");
    await db.execute("INSERT INTO companies VALUES (1,?, 'Example Migration Company','listed',73),(2,?,'Example Control Company','hidden',91)", [`bonus-${suffix}`, `ctrl-${suffix}`]);
    const original = await companySnapshot(db);
    await db.query(sql);
    await run({ db, original });
    expect(await companySnapshot(db)).toEqual(original);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function count(db: Connection, table: typeof tables[number]) {
  const [rows] = await db.query<CountRow[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return rows[0]?.n;
}

async function insertBonus(db: Connection, companyId = 1) {
  await db.execute("INSERT INTO companyReferralBonuses (companyId,amountMinor,currency,sourceUrl,checkedAt,updatedByUserId) VALUES (?,5000000,'INR','https://example.test/referrals',?,1)", [companyId, timestamp]);
}

async function insertReport(db: Connection, companyId = 1, reason = "figure_changed") {
  await db.execute("INSERT INTO companyBonusReports (companyId,reporterUserId,reason) VALUES (?,2,?)", [companyId, reason]);
}

async function bonusSnapshot(db: Connection) {
  const [bonuses] = await db.query<RowDataPacket[]>("SELECT * FROM companyReferralBonuses ORDER BY id");
  const [reports] = await db.query<RowDataPacket[]>("SELECT * FROM companyBonusReports ORDER BY id");
  return { bonuses, reports };
}

test("the bonus migration retains the preserved parent SQL checksum", () => {
  expect(createHash("sha256").update(migrationSql()).digest("hex")).toBe("7e808db44e4e1254d1b2040458539024eca692ea7fe95fed85726ce5284d4251");
});

test("the actual migration starts empty and supplies defaults and report lookup indexes", async () => {
  await withDatabase(async ({ db }) => {
    for (const table of tables) expect(await count(db, table)).toBe(0);
    const [columns] = await db.query<ColumnRow[]>("SELECT COLUMN_NAME,COLUMN_DEFAULT,IS_NULLABLE,COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companyBonusReports' AND COLUMN_NAME IN ('reason','status') ORDER BY COLUMN_NAME");
    expect(columns.map(row => [row.COLUMN_NAME, row.COLUMN_DEFAULT, row.IS_NULLABLE, row.COLUMN_TYPE])).toEqual([
      ["reason", null, "NO", "enum('figure_changed','source_gone','not_this_company','new_source','other')"],
      ["status", "open", "NO", "enum('open','fixed','dismissed')"],
    ]);
    const [indexes] = await db.query<IndexRow[]>("SELECT INDEX_NAME,COLUMN_NAME,NON_UNIQUE,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companyBonusReports' AND INDEX_NAME IN ('company_bonus_reports_status_idx','company_bonus_reports_reporter_idx') ORDER BY INDEX_NAME,SEQ_IN_INDEX");
    expect(indexes.map(row => [row.INDEX_NAME, row.COLUMN_NAME, row.NON_UNIQUE, row.SEQ_IN_INDEX])).toEqual([
      ["company_bonus_reports_reporter_idx", "reporterUserId", 1, 1],
      ["company_bonus_reports_reporter_idx", "createdAt", 1, 2],
      ["company_bonus_reports_status_idx", "status", 1, 1],
      ["company_bonus_reports_status_idx", "createdAt", 1, 2],
    ]);
    await insertBonus(db);
    await insertReport(db);
    const { bonuses, reports } = await bonusSnapshot(db);
    expect(bonuses[0]).toMatchObject({ companyId: 1, amountMinor: 5000000, currency: "INR", upTo: 0, scopeNote: null, status: "published" });
    expect(reports[0]).toMatchObject({ companyId: 1, reporterUserId: 2, reason: "figure_changed", note: null, suggestedSourceUrl: null, status: "open", reviewedAt: null, reviewedByUserId: null });
    expect(bonuses[0]?.createdAt).toBeInstanceOf(Date);
    expect(bonuses[0]?.updatedAt).toBeInstanceOf(Date);
    expect(reports[0]?.createdAt).toBeInstanceOf(Date);
  });
});

test("an omitted report reason uses MySQL's first enum value without changing the declared default", async () => {
  await withDatabase(async ({ db }) => {
    await db.query("INSERT INTO companyBonusReports (companyId,reporterUserId) VALUES (1,2)");
    const { reports } = await bonusSnapshot(db);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ companyId: 1, reporterUserId: 2, reason: "figure_changed", status: "open" });
  });
});

test("company uniqueness, company foreign keys and closed reason/status sets reject invalid writes", async () => {
  await withDatabase(async ({ db }) => {
    await insertBonus(db);
    await expect(insertBonus(db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertBonus(db, 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insertReport(db, 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insertReport(db, 1, "invented")).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    await expect(db.execute("INSERT INTO companyBonusReports (companyId,reporterUserId,reason) VALUES (1,2,NULL)")).rejects.toMatchObject({ code: "ER_BAD_NULL_ERROR" });
    for (const reason of ["figure_changed", "source_gone", "not_this_company", "new_source", "other"]) await insertReport(db, 1, reason);
    await expect(db.query("UPDATE companyBonusReports SET status='invented' WHERE companyId=1")).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    await expect(db.query("UPDATE companyReferralBonuses SET status='invented' WHERE companyId=1")).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    expect(await count(db, "companyReferralBonuses")).toBe(1);
    expect(await count(db, "companyBonusReports")).toBe(5);
    await db.query("INSERT INTO companies VALUES (3,'example-cascade','Example Cascade Company','listed',17)");
    await insertBonus(db, 3);
    await insertReport(db, 3);
    await db.query("DELETE FROM companies WHERE id=3");
    expect(await count(db, "companyReferralBonuses")).toBe(1);
    expect(await count(db, "companyBonusReports")).toBe(5);
  });
});

test("replaying the exact SQL preserves every stored value and existing company fields", async () => {
  await withDatabase(async ({ db, original }) => {
    await insertBonus(db);
    await db.execute("UPDATE companyReferralBonuses SET amountMinor=987654321012,currency='KWD',upTo=1,scopeNote='Fictional engineering programme',status='withdrawn',createdAt=?,updatedAt=? WHERE companyId=1", [timestamp, timestamp]);
    for (const [index, status] of ["open", "fixed", "dismissed"].entries()) {
      await db.execute("INSERT INTO companyBonusReports (companyId,reporterUserId,reason,note,suggestedSourceUrl,status,createdAt,reviewedAt,reviewedByUserId) VALUES (1,?,'source_gone','Fictional report','https://example.test/updated',?,?,?,?)", [index + 1, status, timestamp, status === "open" ? null : timestamp, status === "open" ? null : 7]);
    }
    const before = await bonusSnapshot(db);
    await db.query(migrationSql());
    expect(await bonusSnapshot(db)).toEqual(before);
    expect(await companySnapshot(db)).toEqual(original);
    await expect(insertBonus(db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertReport(db, 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});
