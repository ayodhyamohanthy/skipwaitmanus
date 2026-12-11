import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const filename = "0133_company_seo_snapshots.sql";
const migration = new URL(`../drizzle/deploy/${filename}`, import.meta.url);
const table = "companySeoSnapshots";
const stamp = "2026-12-01 00:00:00.123";
interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; COLLATION_NAME: string | null; EXTRA: string }
interface Fixture { db: Connection; sql: string; database: string; url: URL; apply: () => Promise<void> }

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  // Read first: missing source fails before a connection, never skips the proof.
  const sql = await readFile(migration, "utf8");
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("SEO migration proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_seo_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, name VARCHAR(160) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO companies VALUES (1,'Fictional SEO company',73),(2,'Unchanged control company',91)");
    const [before] = await db.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
    const connection = db;
    await run({ db, sql, database, url, apply: async () => { await connection.query(sql); } });
    const [after] = await db.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
    expect(after).toEqual(before);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function columns(db: Connection) {
  const [rows] = await db.query<ColumnRow[]>("SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,COLLATION_NAME,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companySeoSnapshots' ORDER BY ORDINAL_POSITION");
  return rows;
}

async function snapshot(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM ${table} ORDER BY domain`);
  return rows;
}

async function insertSnapshot(db: Connection, domain = "company.example", companyId: number | null = 1) {
  const payload = JSON.stringify({ version: 1, state: "empty", identity: { kind: "worldwide", domain }, canonicalPath: `/companies/${domain}`, name: "Fictional company", officialWebsite: `https://${domain}`, jobs: [], sources: [], checkedAt: "2026-12-01T00:00:00.123Z", total: 0, truncated: false, generatedAt: "2026-12-01T00:00:00.123Z", validUntil: "2026-12-01T06:00:00.123Z", digest: "a".repeat(64) });
  await db.execute(`INSERT INTO ${table} (domain,companyId,refreshGeneration,generation,payload,digest,checkedAt,expiresAt,generatedAt,contentLastmod,updatedAt) VALUES (?,?,7,6,?,?,?,'2026-12-01 06:00:00.123',?,?,?)`, [domain, companyId, payload, "a".repeat(64), stamp, stamp, stamp, stamp]);
}

async function definition(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>(`SHOW CREATE TABLE ${table}`);
  return rows;
}

test("empty install has the exact cache columns, app-clock times and bounded inventory indexes", async () => {
  await withDatabase(async ({ db, apply }) => {
    await apply();
    expect(await snapshot(db)).toEqual([]);
    expect((await columns(db)).map(c => [c.COLUMN_NAME, c.COLUMN_TYPE, c.IS_NULLABLE, c.COLUMN_DEFAULT, c.COLLATION_NAME, c.EXTRA])).toEqual([
      ["domain", "varchar(255)", "NO", null, "ascii_bin", ""],
      ["companyId", "int", "YES", null, null, ""],
      ["schemaVersion", "tinyint unsigned", "NO", "1", null, ""],
      ["refreshGeneration", "bigint unsigned", "NO", "0", null, ""],
      ["generation", "bigint unsigned", "YES", null, null, ""],
      ["payload", "json", "YES", null, null, ""],
      ["digest", "char(64)", "YES", null, "ascii_bin", ""],
      ...["checkedAt", "expiresAt", "generatedAt", "contentLastmod"].map(name => [name, "datetime(3)", "YES", null, null, ""]),
      ["updatedAt", "datetime(3)", "NO", null, null, ""],
    ]);
    const [indexes] = await db.query<RowDataPacket[]>("SELECT INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companySeoSnapshots' GROUP BY INDEX_NAME,NON_UNIQUE ORDER BY INDEX_NAME");
    expect(indexes.map(i => [i.INDEX_NAME, i.NON_UNIQUE, i.cols])).toEqual([
      ["company_seo_snapshots_company_idx", 1, "companyId"],
      ["company_seo_snapshots_expiry_idx", 1, "expiresAt,domain"],
      ["PRIMARY", 0, "domain"],
    ]);
    await db.execute(`INSERT INTO ${table} (domain,updatedAt) VALUES ('reserved.example',?)`, [stamp]);
    expect((await snapshot(db))[0]).toMatchObject({ schemaVersion: 1, refreshGeneration: 0, generation: null, payload: null, digest: null, checkedAt: null, expiresAt: null });
  });
});

test("compatible populated storage replays without changing content, generations or lastmod", async () => {
  await withDatabase(async ({ db, apply }) => {
    await apply();
    await insertSnapshot(db);
    const before = await snapshot(db);
    await apply();
    await apply();
    expect(await snapshot(db)).toEqual(before);
    await expect(insertSnapshot(db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertSnapshot(db, "missing.example", 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await db.query("INSERT INTO companies VALUES (3,'Removable fixture',17)");
    await insertSnapshot(db, "removed.example", 3);
    await db.query("DELETE FROM companies WHERE id=3");
    expect((await snapshot(db)).find(row => row.domain === "removed.example")).toMatchObject({ companyId: null, generation: 6, refreshGeneration: 7 });
  });
});

test("a completed table creation with missing later indexes and FK resumes without losing rows", async () => {
  await withDatabase(async ({ db, apply }) => {
    await apply();
    await insertSnapshot(db);
    const before = await snapshot(db);
    await db.query(`ALTER TABLE ${table} DROP FOREIGN KEY company_seo_snapshots_company_fk, DROP INDEX company_seo_snapshots_company_idx, DROP INDEX company_seo_snapshots_expiry_idx`);
    await apply();
    expect(await snapshot(db)).toEqual(before);
    await expect(insertSnapshot(db, "missing.example", 999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

for (const change of [
  "MODIFY domain VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
  "MODIFY payload LONGTEXT NULL",
  "MODIFY schemaVersion TINYINT UNSIGNED NOT NULL DEFAULT 2",
  "MODIFY refreshGeneration INT UNSIGNED NOT NULL DEFAULT 0",
  "MODIFY updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)",
  "ADD COLUMN userId INT NULL",
  "DROP PRIMARY KEY, ADD PRIMARY KEY (domain,schemaVersion)",
  "DROP INDEX company_seo_snapshots_expiry_idx, ADD INDEX company_seo_snapshots_expiry_idx (generatedAt,domain)",
  ["DROP FOREIGN KEY company_seo_snapshots_company_fk", "ADD CONSTRAINT company_seo_snapshots_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE CASCADE ON UPDATE RESTRICT"],
  "ADD UNIQUE KEY unexpected_company_unique (companyId)",
  "ADD CONSTRAINT unexpected_generation_ck CHECK (generation < 2)",
  ["DROP FOREIGN KEY company_seo_snapshots_company_fk", "ENGINE=MyISAM"],
]) {
  test(`incompatible storage refuses without rewriting it: ${change}`, async () => {
    await withDatabase(async ({ db, apply }) => {
      await apply();
      for (const statement of typeof change === "string" ? [change] : change) {
        await db.query(`ALTER TABLE ${table} ${statement}`);
      }
      const before = await definition(db);
      await expect(apply()).rejects.toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(await definition(db)).toEqual(before);
    });
  });
}

test("the guarded runner receipts only successful exact SQL, replays once and refuses a changed checksum", async () => {
  await withDatabase(async ({ db, database, url }) => {
    const folder = await mkdtemp(join(tmpdir(), "company-seo-runner-"));
    try {
      await copyFile(migration, join(folder, filename));
      const env = { ...process.env, DEPLOY_MIGRATIONS_DIR: folder, DB_HOST: url.hostname, DB_PORT: url.port || "3306", DB_USER: decodeURIComponent(url.username), MYSQL_PWD: decodeURIComponent(url.password), DB_NAME: database, GITHUB_SHA: "fixture-company-seo", GITHUB_STEP_SUMMARY: "" };
      const run = () => promisify(execFile)("bash", ["scripts/apply-deploy-migrations.sh"], { env, cwd: new URL("..", import.meta.url), timeout: 30000 });
      await writeFile(join(folder, filename), "SELECT definitely_missing_seo_column FROM information_schema.TABLES;\n");
      await expect(run()).rejects.toMatchObject({ code: 3 });
      const [pending] = await db.query<RowDataPacket[]>("SELECT * FROM schemaDeployMigrations");
      expect(pending).toEqual([]);
      await copyFile(migration, join(folder, filename));
      expect((await run()).stdout).toContain("migration gate passed: 1 applied");
      await insertSnapshot(db);
      const before = await snapshot(db);
      const [receipts] = await db.query<RowDataPacket[]>("SELECT filename,sha256,commitSha FROM schemaDeployMigrations");
      expect(receipts).toEqual([{ filename, sha256: createHash("sha256").update(await readFile(migration)).digest("hex"), commitSha: "fixture-company-seo" }]);
      expect((await run()).stdout).toContain("migration gate passed: 0 applied");
      expect(await snapshot(db)).toEqual(before);
      await writeFile(join(folder, filename), `${await readFile(migration, "utf8")}\n-- changed after apply\n`);
      await expect(run()).rejects.toMatchObject({ code: 4 });
      expect(await snapshot(db)).toEqual(before);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
});
