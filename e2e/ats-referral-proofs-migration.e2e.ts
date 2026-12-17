import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// ATS-CONFIRM-backend-ui (D-179, D-475 feature 5): 0163_ats_referral_proofs.sql on real MySQL 8.
// Applies twice, starts empty, stores only the four-field verdict + request key, enforces one proof
// per request and a globally unique SHA-256 digest, cascades with the request and refuses drift.
const migration = () => readFileSync(new URL("../drizzle/deploy/0163_ats_referral_proofs.sql", import.meta.url), "utf8");
const instant = "2026-12-06 10:30:00.123";
const digest = "a".repeat(64);
const otherDigest = "b".repeat(64);

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("ATS proof migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_ats_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await db.query("INSERT INTO referralRequests VALUES (1),(2),(3)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

const insertProof = (db: Connection, id: number, requestId: number, messageIdDigest = digest, provider = "greenhouse") =>
  db.execute("INSERT INTO atsReferralProofs (id,referralRequestId,verified,provider,headerTimestamp,messageIdDigest,createdAt) VALUES (?,?,?,?,?,?,?)", [
    id, requestId, 1, provider, instant, messageIdDigest, instant,
  ]);

test("ATS proof storage applies twice, starts empty, preserves rows on replay and millisecond dates", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const [empty] = await db.query<RowDataPacket[]>("SELECT * FROM atsReferralProofs");
    expect(empty).toEqual([]);
    await db.query(migration());
    await insertProof(db, 1, 1);
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM atsReferralProofs ORDER BY id");
    expect(rows).toEqual([expect.objectContaining({
      id: 1, referralRequestId: 1, verified: 1, provider: "greenhouse", headerTimestamp: instant, messageIdDigest: digest, createdAt: instant,
    })]);
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    const [after] = await db.query<RowDataPacket[]>("SELECT * FROM atsReferralProofs ORDER BY id");
    expect(after).toEqual(rows);
  });
});

test("ATS proof storage enforces request and digest uniqueness, provider enum, check and cascade", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertProof(db, 1, 1);
    await expect(insertProof(db, 2, 1, otherDigest)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertProof(db, 3, 2, digest)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertProof(db, 4, 2, otherDigest, "lever");
    await expect(insertProof(db, 5, 3, "c".repeat(64), "invented")).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    await expect(db.execute("UPDATE atsReferralProofs SET messageIdDigest='short' WHERE id=1")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await db.query("DELETE FROM referralRequests WHERE id=2");
    const [remaining] = await db.query<RowDataPacket[]>("SELECT id FROM atsReferralProofs ORDER BY id");
    expect(remaining.map(row => row.id)).toEqual([1]);
  });
});

test("ATS proof storage has the exact approved columns, keys, foreign key and check", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const [columns] = await db.query<RowDataPacket[]>(
      "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, CHARACTER_SET_NAME, COLLATION_NAME, DATETIME_PRECISION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='atsReferralProofs' ORDER BY ORDINAL_POSITION",
    );
    expect(columns.map(row => row.COLUMN_NAME)).toEqual(["id", "referralRequestId", "verified", "provider", "headerTimestamp", "messageIdDigest", "createdAt"]);
    expect(columns.find(row => row.COLUMN_NAME === "messageIdDigest")).toMatchObject({ COLUMN_TYPE: "char(64)", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin", IS_NULLABLE: "NO" });
    expect(columns.find(row => row.COLUMN_NAME === "headerTimestamp")).toMatchObject({ COLUMN_TYPE: "datetime(3)", DATETIME_PRECISION: 3 });
    expect(columns.find(row => row.COLUMN_NAME === "provider")).toMatchObject({ COLUMN_TYPE: "enum('greenhouse','lever','ashby','workday','smartrecruiters')" });
    const [indexes] = await db.query<RowDataPacket[]>(
      "SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='atsReferralProofs' GROUP BY INDEX_NAME ORDER BY INDEX_NAME",
    );
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ INDEX_NAME: "PRIMARY", cols: "id" }),
      expect.objectContaining({ INDEX_NAME: "ats_referral_proofs_request_unique", cols: "referralRequestId" }),
      expect.objectContaining({ INDEX_NAME: "ats_referral_proofs_digest_unique", cols: "messageIdDigest" }),
    ]));
    const [fks] = await db.query<RowDataPacket[]>(
      "SELECT CONSTRAINT_NAME, REFERENCED_TABLE_NAME, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='atsReferralProofs'",
    );
    expect(fks).toEqual([expect.objectContaining({ CONSTRAINT_NAME: "ats_referral_proofs_request_fk", REFERENCED_TABLE_NAME: "referralRequests", DELETE_RULE: "CASCADE" })]);
    const [checks] = await db.query<RowDataPacket[]>(
      "SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='atsReferralProofs' AND CONSTRAINT_TYPE='CHECK'",
    );
    expect(checks.map(row => row.CONSTRAINT_NAME)).toContain("ats_referral_proofs_digest_ck");
  });
});
