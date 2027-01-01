// OPS-dead-source-status (owner, 25 Dec 2026): 0189 adds "dead" to companyJobSources.status and nothing else.
//
// This proves the migration the way 0136's proof does: it applies twice, replays on a populated table, and leaves
// every row, timestamp and index exactly as it found them. It also proves the two things the rule depends on - the
// enum now carries "dead" with the same NOT NULL and default, and a status column that is not the shape this file
// expects makes the migration refuse instead of quietly repairing it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const catalogMigration = readFileSync(new URL("../drizzle/deploy/0120_job_catalog.sql", import.meta.url), "utf8");
const validatorMigration = readFileSync(new URL("../drizzle/deploy/0136_company_job_source_validator.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/deploy/0189_job_source_dead_status.sql", import.meta.url), "utf8");

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Dead-status migration proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
    timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_dead_status_${randomUUID().replaceAll("-", "")}`;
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
    await db.query(validatorMigration);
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
}

async function snapshot(db: Connection) {
  const [sources] = await db.query<RowDataPacket[]>("SELECT * FROM companyJobSources ORDER BY id");
  const [indexes] = await db.query<RowDataPacket[]>(`SELECT INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companyJobSources'
    ORDER BY INDEX_NAME,SEQ_IN_INDEX`);
  return { sources, indexes };
}

async function statusColumn(db: Connection) {
  const [columns] = await db.query<RowDataPacket[]>(`SELECT COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companyJobSources' AND COLUMN_NAME='status'`);
  return columns[0];
}

test("applied twice on an empty table, the enum carries dead and nothing else moves", async () => {
  await isolatedDatabase(async db => {
    const before = await snapshot(db);
    await db.query(migration);
    await db.query(migration);
    expect(await snapshot(db)).toEqual(before);
    expect(await statusColumn(db)).toEqual({
      COLUMN_TYPE: "enum('verified','unverified','failing','dead')", IS_NULLABLE: "NO", COLUMN_DEFAULT: "unverified", EXTRA: "",
    });
  });
});

test("a populated table keeps every row, timestamp and index, and only the enum widens", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    const before = await snapshot(db);
    await db.query(migration);
    expect(await snapshot(db)).toEqual(before);
    // The replay must be a no-op: the same rows, the same definition.
    const migrated = await snapshot(db);
    await db.query(migration);
    expect(await snapshot(db)).toEqual(migrated);
  });
});

test("dead is writable and is not the default a new row gets", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration);
    await db.query("UPDATE companyJobSources SET status='dead' WHERE id=3");
    await db.query("INSERT INTO companyJobSources (companyId,provider,boardToken,evidenceUrl) VALUES (2,'lever','new-legacy-writer','https://careers.example.test/new')");
    const [rows] = await db.query<RowDataPacket[]>("SELECT id,status FROM companyJobSources ORDER BY id");
    expect(rows).toEqual([
      { id: 1, status: "verified" },
      { id: 2, status: "unverified" },
      { id: 3, status: "dead" },
      { id: 4, status: "unverified" },
    ]);
    // A value the enum does not carry is still refused: widening it did not make the column a free-text status.
    await expect(db.query("UPDATE companyJobSources SET status='archived' WHERE id=1")).rejects.toThrow();
  });
});

test("a status column of another shape makes the migration refuse instead of repairing it", async () => {
  await isolatedDatabase(async db => {
    // The shape a hand-edited or half-migrated database could carry: a varchar status.
    await db.query("ALTER TABLE companyJobSources MODIFY COLUMN `status` VARCHAR(32) NOT NULL DEFAULT 'unverified'");
    await expect(db.query(migration)).rejects.toThrow();
    expect((await statusColumn(db)).COLUMN_TYPE).toBe("varchar(32)");
  });
});
