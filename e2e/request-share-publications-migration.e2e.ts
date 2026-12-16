import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0160_request_share_publications.sql", import.meta.url), "utf8");
const sharingMigration = () => readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8");
const createdAt = "2026-12-01 00:00:00.123";
const expiresAt = "2026-12-08 00:00:00.123";
const digest = "a".repeat(64);

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Sharing publication migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_share_pub_${randomUUID().replaceAll("-", "")}`;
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
    await db.query(sharingMigration());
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

async function insertPublication(db: Connection, values: { linkId: number; companyId?: number; digest?: string; created?: string }) {
  await db.execute(
    "INSERT INTO requestSharePublications (linkId,companyId,publicationDigest,createdAt) VALUES (?,?,?,?)",
    [values.linkId, values.companyId ?? 7, values.digest ?? digest, values.created ?? createdAt],
  );
}

async function snapshot(db: Connection) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", "referralRequests", "requestShareQuotas", "requestShareLinks", "requestSharePublications"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

test("publication migration applies twice, preserves populated receipts and millisecond UTC values", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const empty = await snapshot(db);
    expect(empty.requestSharePublications).toEqual([]);
    expect(empty.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }]);
    await insertLink(db, { id: 1 });
    await insertLink(db, { id: 2, requestId: 1, state: "revoked", key: null, revoked: expiresAt });
    await insertPublication(db, { linkId: 1, companyId: 42 });
    await insertPublication(db, { linkId: 2, companyId: 43, digest: "b".repeat(64), created: expiresAt });
    const before = await snapshot(db);
    expect(before.requestSharePublications[0]).toMatchObject({ linkId: 1, companyId: 42, publicationDigest: digest, createdAt });
    expect(before.requestSharePublications[1]).toMatchObject({ linkId: 2, companyId: 43, publicationDigest: "b".repeat(64), createdAt: expiresAt });
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("publication is keyed one per link, restricted by the link foreign key and has no company foreign key", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await expect(insertPublication(db, { linkId: 1 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await insertLink(db, { id: 1 });
    await insertPublication(db, { linkId: 1 });
    await expect(insertPublication(db, { linkId: 1, digest: "b".repeat(64) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    for (const sql of ["DELETE FROM requestShareLinks WHERE id=1", "UPDATE requestShareLinks SET id=9 WHERE id=1"]) {
      await expect(db.query(sql)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
    const [keys] = await db.query<RowDataPacket[]>("SELECT COLUMN_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='requestSharePublications' AND COLUMN_NAME='publicationDigest'");
    expect(keys).toEqual([{ COLUMN_NAME: "publicationDigest", COLLATION_NAME: "ascii_bin" }]);
    const [fks] = await db.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME,TABLE_NAME,REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='requestSharePublications' AND REFERENCED_TABLE_NAME IS NOT NULL");
    expect(fks).toEqual([{ CONSTRAINT_NAME: "requestSharePublications_link_fk", TABLE_NAME: "requestSharePublications", REFERENCED_TABLE_NAME: "requestShareLinks" }]);
    const [companies] = await db.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='companies'");
    expect(companies).toEqual([{ count: 0 }]);
  });
});

test("publication rejects nonpositive company ids and digests whose length is not 64", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertLink(db, { id: 1 });
    await insertLink(db, { id: 2, requestId: 1, operation: "00000000-0000-4000-8000-000000000002", hash: "2".repeat(64), state: "expired", key: null });
    await insertLink(db, { id: 3, requestId: 2, hash: "3".repeat(64), state: "expired", key: null });
    for (const invalid of [
      { companyId: 0 },
      { companyId: -1 },
      { digest: "a".repeat(63) },
      { digest: "" },
    ]) {
      await expect(insertPublication(db, { linkId: 1, ...invalid })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    // The column width refuses an oversized digest before the length check runs; both refuse.
    await expect(insertPublication(db, { linkId: 1, digest: "a".repeat(65) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await insertPublication(db, { linkId: 1, companyId: 1 });
    await insertPublication(db, { linkId: 2, digest: "A".repeat(64) });
    await insertPublication(db, { linkId: 3, digest: "0".repeat(64) });
    const [rows] = await db.query<RowDataPacket[]>("SELECT linkId,companyId,publicationDigest FROM requestSharePublications ORDER BY linkId");
    expect(rows).toEqual([
      { linkId: 1, companyId: 1, publicationDigest: digest },
      { linkId: 2, companyId: 7, publicationDigest: "A".repeat(64) },
      { linkId: 3, companyId: 7, publicationDigest: "0".repeat(64) },
    ]);
  });
});

const driftCases = [
  ["datetime precision", "ALTER TABLE requestSharePublications MODIFY createdAt DATETIME NOT NULL"],
  ["digest collation", "ALTER TABLE requestSharePublications MODIFY publicationDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL"],
  ["nullable company id", "ALTER TABLE requestSharePublications MODIFY companyId INT NULL"],
  ["dropped digest check", "ALTER TABLE requestSharePublications DROP CHECK requestSharePublications_digest_ck"],
  ["disabled ids check", "ALTER TABLE requestSharePublications ALTER CHECK requestSharePublications_ids_ck NOT ENFORCED"],
  ["foreign key action", "ALTER TABLE requestSharePublications DROP FOREIGN KEY requestSharePublications_link_fk; ALTER TABLE requestSharePublications ADD CONSTRAINT requestSharePublications_link_fk FOREIGN KEY (linkId) REFERENCES requestShareLinks(id) ON DELETE CASCADE ON UPDATE RESTRICT"],
  ["foreign key update action", "ALTER TABLE requestSharePublications DROP FOREIGN KEY requestSharePublications_link_fk; ALTER TABLE requestSharePublications ADD CONSTRAINT requestSharePublications_link_fk FOREIGN KEY (linkId) REFERENCES requestShareLinks(id) ON DELETE RESTRICT ON UPDATE CASCADE"],
] as const;

for (const [label, drift] of driftCases) {
  test(`publication migration refuses ${label} drift without rewriting rows`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await insertLink(db, { id: 1 });
      await insertPublication(db, { linkId: 1 });
      await db.query(drift);
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("publication migration preflights an incompatible existing table before any write", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE requestSharePublications (preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO requestSharePublications VALUES (77)");
    await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM requestSharePublications");
    expect(rows).toEqual([{ preserved: 77 }]);
    const [columns] = await db.query<RowDataPacket[]>("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='requestSharePublications'");
    expect(columns).toEqual([{ COLUMN_NAME: "preserved" }]);
  });
});
