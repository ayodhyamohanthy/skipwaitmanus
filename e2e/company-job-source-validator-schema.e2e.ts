import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = readFileSync(new URL("../drizzle/deploy/0136_company_job_source_validator.sql", import.meta.url), "utf8");
const catalogMigration = readFileSync(new URL("../drizzle/deploy/0120_job_catalog.sql", import.meta.url), "utf8");

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Validator migration proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
    timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_validator_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, preserved VARCHAR(40) NOT NULL) ENGINE=InnoDB");
    await db.query(catalogMigration);
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function seed(db: Connection) {
  await db.query("INSERT INTO companies VALUES (1,'fictional company one'),(2,'fictional company two')");
  await db.query(`INSERT INTO companyJobSources
    (id,companyId,provider,boardToken,evidenceUrl,verifiedAt,lastFetchedAt,lastCount,status,createdAt,updatedAt) VALUES
    (1,1,'greenhouse','fictional-one','https://careers.example.test/one','2026-11-01 01:02:03','2026-11-02 02:03:04',2,'verified','2026-10-01 03:04:05','2026-11-02 02:03:04'),
    (2,1,'lever','fictional-two','https://careers.example.test/two',NULL,NULL,NULL,'unverified','2026-10-02 03:04:05','2026-10-02 03:04:05'),
    (3,2,'ashby','fictional-three','https://careers.example.test/three','2026-10-01 01:02:03','2026-11-03 02:03:04',0,'failing','2026-10-03 03:04:05','2026-11-03 02:03:04')`);
  await db.query(`INSERT INTO catalogJobs
    (id,companyId,sourceId,externalId,title,rawLocation,locations,level,applyUrl,snippet,publishedAt,createdAt,updatedAt,firstSeenAt,lastSeenAt,closedAt) VALUES
    (1,1,1,'one','Engineer','Bengaluru','["Bengaluru"]',3,'https://careers.example.test/one/1','Open job','2026-10-01 01:02:03','2026-10-01 01:02:03','2026-11-02 02:03:04','2026-10-01 01:02:03','2026-11-02 02:03:04',NULL),
    (2,1,1,'two','Designer',NULL,'[]',4,'https://careers.example.test/one/2','Closed job',NULL,'2026-10-02 01:02:03','2026-11-02 02:03:04','2026-10-02 01:02:03','2026-11-02 02:03:04','2026-11-02 02:03:04')`);
}

async function legacySnapshot(db: Connection) {
  const [companies] = await db.query<RowDataPacket[]>("SELECT * FROM companies ORDER BY id");
  const [sources] = await db.query<RowDataPacket[]>("SELECT id,companyId,provider,boardToken,evidenceUrl,verifiedAt,lastFetchedAt,lastCount,status,createdAt,updatedAt FROM companyJobSources ORDER BY id");
  const [jobs] = await db.query<RowDataPacket[]>("SELECT * FROM catalogJobs ORDER BY id");
  const [columns] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME IN ('companyJobSources','catalogJobs') AND COLUMN_NAME <> 'etag' ORDER BY TABLE_NAME,ORDINAL_POSITION`);
  const [indexes] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME IN ('companyJobSources','catalogJobs') ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`);
  return { companies, sources, jobs, columns, indexes };
}

async function fullSnapshot(db: Connection) {
  const [sources] = await db.query<RowDataPacket[]>("SELECT * FROM companyJobSources ORDER BY id");
  const [definition] = await db.query<RowDataPacket[]>("SHOW CREATE TABLE companyJobSources");
  return { ...await legacySnapshot(db), sources, definition };
}

test("empty catalog applies twice with exactly one nullable validator column", async () => {
  await isolatedDatabase(async db => {
    const before = await legacySnapshot(db);
    await db.query(migration);
    await db.query(migration);
    expect(await legacySnapshot(db)).toEqual(before);
    const [columns] = await db.query<RowDataPacket[]>(`SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,GENERATION_EXPRESSION
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companyJobSources' AND COLUMN_NAME='etag'`);
    expect(columns).toEqual([{ COLUMN_NAME: "etag", COLUMN_TYPE: "varchar(255)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", GENERATION_EXPRESSION: "" }]);
  });
});

test("populated apply and replay preserve every source, job and timestamp without backfill", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    const before = await legacySnapshot(db);
    await db.query(migration);
    expect(await legacySnapshot(db)).toEqual(before);
    const [tags] = await db.query<RowDataPacket[]>("SELECT id,etag FROM companyJobSources ORDER BY id");
    expect(tags).toEqual([{ id: 1, etag: null }, { id: 2, etag: null }, { id: 3, etag: null }]);
    const migrated = await fullSnapshot(db);
    await db.query(migration);
    expect(await fullSnapshot(db)).toEqual(migrated);
    await db.query("INSERT INTO companyJobSources (companyId,provider,boardToken,evidenceUrl) VALUES (2,'lever','new-legacy-writer','https://careers.example.test/new')");
    const [added] = await db.query<RowDataPacket[]>("SELECT etag,status FROM companyJobSources WHERE boardToken='new-legacy-writer'");
    expect(added).toEqual([{ etag: null, status: "unverified" }]);
  });
});

test("a compatible existing column and opaque strong, weak and maximum-length tags survive replay", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query("ALTER TABLE companyJobSources ADD COLUMN etag VARCHAR(255) NULL");
    const tags = ['"AbC:xyz/019"', 'W/"aBc:XYZ-002"', `"${"x".repeat(253)}"`];
    for (const [index, tag] of tags.entries()) await db.execute("UPDATE companyJobSources SET etag=? WHERE id=?", [tag, index + 1]);
    const before = await fullSnapshot(db);
    await db.query(migration);
    await db.query(migration);
    expect(await fullSnapshot(db)).toEqual(before);
    const [stored] = await db.query<RowDataPacket[]>("SELECT HEX(etag) AS bytes FROM companyJobSources ORDER BY id");
    expect(stored).toEqual(tags.map(tag => ({ bytes: Buffer.from(tag).toString("hex").toUpperCase() })));
    await expect(db.execute("UPDATE companyJobSources SET etag=? WHERE id=1", ["x".repeat(256)])).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    expect(await fullSnapshot(db)).toEqual(before);
  });
});

for (const [label, definition] of [
  ["wrong type", "TEXT NULL"],
  ["shorter capacity", "VARCHAR(120) NULL"],
  ["nonnullable column", "VARCHAR(255) NOT NULL DEFAULT ''"],
  ["invented default", "VARCHAR(255) NULL DEFAULT 'invented-validator'"],
  ["generated validator", "VARCHAR(255) GENERATED ALWAYS AS (boardToken) VIRTUAL"],
] as const) {
  test(`refuses ${label} without changing rows or repairing schema`, async () => {
    await isolatedDatabase(async db => {
      await seed(db);
      await db.query(`ALTER TABLE companyJobSources ADD COLUMN etag ${definition}`);
      const before = await fullSnapshot(db);
      await expect(db.query(migration)).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await fullSnapshot(db)).toEqual(before);
    });
  });
}
