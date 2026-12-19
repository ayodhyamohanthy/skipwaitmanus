import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8");
const createdAt = "2026-12-01 00:00:00.123";
const expiresAt = "2026-12-08 00:00:00.123";

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Sharing migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_share_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,11),(2,22)");
    await db.query("INSERT INTO referralRequests VALUES (1,101),(2,202)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function insertLink(db: Connection, values: { id: number; requestId?: number; personId?: number; operation?: string; hash?: string; key?: string | null; state?: string; created?: string; expires?: string; revoked?: string | null }) {
  const requestId = values.requestId ?? values.id;
  await db.execute(
    "INSERT INTO requestShareLinks (id,requestId,canonicalPersonId,operationId,tokenHash,activeRequestKey,state,createdAt,expiresAt,revokedAt) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [values.id, requestId, values.personId ?? 1, values.operation ?? `00000000-0000-4000-8000-${String(values.id).padStart(12, "0")}`, values.hash ?? values.id.toString(16).padStart(64, "0"), values.key === undefined ? `share:${requestId}` : values.key, values.state ?? "active", values.created ?? createdAt, values.expires ?? expiresAt, values.revoked ?? null],
  );
}

async function snapshot(db: Connection) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", "referralRequests", "requestShareQuotas", "requestShareLinks"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

test("sharing migration applies twice, preserves populated receipts and millisecond UTC values", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const empty = await snapshot(db);
    expect(empty.requestShareQuotas).toEqual([]);
    expect(empty.requestShareLinks).toEqual([]);
    expect(empty.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }]);
    expect(empty.referralRequests).toEqual([{ id: 1, preserved: 101 }, { id: 2, preserved: 202 }]);
    await db.execute("INSERT INTO requestShareQuotas VALUES (1,?)", [createdAt]);
    await insertLink(db, { id: 1 });
    await db.execute("UPDATE requestShareLinks SET state='revoked',activeRequestKey=NULL,revokedAt=? WHERE id=1", [expiresAt]);
    await insertLink(db, { id: 2, requestId: 1 });
    const before = await snapshot(db);
    expect(before.requestShareLinks[0]).toMatchObject({ createdAt, expiresAt, revokedAt: expiresAt });
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("sharing keys independently enforce active request, token hash and owner-operation uniqueness", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertLink(db, { id: 1 });
    await expect(insertLink(db, { id: 2, requestId: 1 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertLink(db, { id: 2, hash: "1".padStart(64, "0") })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertLink(db, { id: 2, operation: "00000000-0000-4000-8000-000000000001" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertLink(db, { id: 2, personId: 2, operation: "00000000-0000-4000-8000-000000000001" });
    const [keys] = await db.query<RowDataPacket[]>("SELECT COLUMN_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='requestShareLinks' AND COLUMN_NAME IN ('operationId','tokenHash','activeRequestKey') ORDER BY COLUMN_NAME");
    expect(keys).toEqual([
      { COLUMN_NAME: "activeRequestKey", COLLATION_NAME: "ascii_bin" },
      { COLUMN_NAME: "operationId", COLLATION_NAME: "ascii_bin" },
      { COLUMN_NAME: "tokenHash", COLLATION_NAME: "ascii_bin" },
    ]);
    await db.execute("UPDATE requestShareLinks SET state='expired',activeRequestKey=NULL WHERE id IN (1,2)");
    await insertLink(db, { id: 3, requestId: 1, operation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", hash: "a".repeat(64) });
    await db.execute("UPDATE requestShareLinks SET state='expired',activeRequestKey=NULL WHERE id=3");
    await insertLink(db, { id: 4, requestId: 1, operation: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", hash: "A".repeat(64) });
  });
});

test("sharing foreign keys restrict deletion and reject missing people and requests", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await expect(db.execute("INSERT INTO requestShareQuotas VALUES (999,?)", [createdAt])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insertLink(db, { id: 1, personId: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insertLink(db, { id: 1, requestId: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await db.execute("INSERT INTO requestShareQuotas VALUES (2,?)", [createdAt]);
    await insertLink(db, { id: 1 });
    for (const sql of ["DELETE FROM canonicalPeople WHERE id=1", "DELETE FROM canonicalPeople WHERE id=2", "DELETE FROM referralRequests WHERE id=1", "UPDATE canonicalPeople SET id=3 WHERE id=1", "UPDATE referralRequests SET id=3 WHERE id=1"]) {
      await expect(db.query(sql)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
  });
});

test("sharing rejects invalid seven-day expiry, active keys and revoked timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    for (const invalid of [
      { expires: "2026-12-08 00:00:00.124" },
      { expires: createdAt },
      { key: null },
      { key: "share:2" },
      { revoked: createdAt },
      { state: "revoked", key: null },
      { state: "revoked", key: null, revoked: "2026-11-30 23:59:59.999" },
      { state: "expired" },
      { state: "expired", key: null, revoked: createdAt },
    ]) {
      await expect(insertLink(db, { id: 1, ...invalid })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    await insertLink(db, { id: 1, state: "revoked", key: null, revoked: createdAt });
    await insertLink(db, { id: 2, state: "expired", key: null });
  });
});

const driftCases = [
  ["quota column", "ALTER TABLE requestShareQuotas MODIFY createdAt DATETIME NOT NULL"],
  ["hash collation", "ALTER TABLE requestShareLinks MODIFY tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL"],
  ["index columns", "ALTER TABLE requestShareLinks DROP INDEX requestShareLinks_person_created_idx, ADD KEY requestShareLinks_person_created_idx (canonicalPersonId,id,createdAt)"],
  ["unique operation", "ALTER TABLE requestShareLinks DROP INDEX requestShareLinks_operation_uq, ADD KEY requestShareLinks_operation_uq (canonicalPersonId,operationId)"],
  ["foreign key target", "ALTER TABLE requestShareLinks DROP FOREIGN KEY requestShareLinks_request_fk; ALTER TABLE requestShareLinks ADD CONSTRAINT requestShareLinks_request_fk FOREIGN KEY (requestId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT ON UPDATE RESTRICT"],
  ["foreign key action", "ALTER TABLE requestShareLinks DROP FOREIGN KEY requestShareLinks_request_fk; ALTER TABLE requestShareLinks ADD CONSTRAINT requestShareLinks_request_fk FOREIGN KEY (requestId) REFERENCES referralRequests(id) ON DELETE CASCADE ON UPDATE RESTRICT"],
  ["check expression", "ALTER TABLE requestShareLinks DROP CHECK requestShareLinks_expiry_ck, ADD CONSTRAINT requestShareLinks_expiry_ck CHECK(expiresAt > createdAt)"],
  ["disabled check", "ALTER TABLE requestShareLinks ALTER CHECK requestShareLinks_lifecycle_ck NOT ENFORCED"],
] as const;

for (const [label, drift] of driftCases) {
  test(`sharing migration refuses ${label} drift without rewriting rows`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await insertLink(db, { id: 1 });
      await db.query(drift);
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("sharing preflights both targets before creating an absent quota table", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE requestShareLinks (preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO requestShareLinks VALUES (77)");
    await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    const [quotas] = await db.query<RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='requestShareQuotas'");
    expect(quotas).toEqual([]);
    const [links] = await db.query<RowDataPacket[]>("SELECT * FROM requestShareLinks");
    expect(links).toEqual([{ preserved: 77 }]);
  });
});
