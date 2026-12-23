// FIRSTVISIT-packet-contact (§2.8): 0167_referral_request_contacts.sql on real MySQL 8.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0167_referral_request_contacts.sql", import.meta.url), "utf8");

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Packet contact migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_packet_contact_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, personalPitch TEXT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO referralRequests VALUES (1,'existing note')");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function columns(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralRequests' AND COLUMN_NAME IN ('contactEmail','contactPhone','contactLinkedIn') ORDER BY COLUMN_NAME",
  );
  return rows.map(row => ({ ...row }));
}

test("0167 applies twice, preserves existing requests and stores nullable contact fields", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    expect(await columns(db)).toEqual([
      { COLUMN_NAME: "contactEmail", COLUMN_TYPE: "varchar(320)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null },
      { COLUMN_NAME: "contactLinkedIn", COLUMN_TYPE: "varchar(500)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null },
      { COLUMN_NAME: "contactPhone", COLUMN_TYPE: "varchar(40)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null },
    ]);
    const [before] = await db.query<RowDataPacket[]>("SELECT * FROM referralRequests WHERE id=1");
    expect(before[0]).toEqual({ id: 1, personalPitch: "existing note", contactEmail: null, contactPhone: null, contactLinkedIn: null });
    await db.execute("UPDATE referralRequests SET contactEmail=?,contactPhone=?,contactLinkedIn=? WHERE id=1", ["avery@example.com", "+1 415 555 0134", "https://www.linkedin.com/in/avery"]);
    const [after] = await db.query<RowDataPacket[]>("SELECT * FROM referralRequests WHERE id=1");
    await db.query(migration());
    const [again] = await db.query<RowDataPacket[]>("SELECT * FROM referralRequests WHERE id=1");
    expect(again[0]).toEqual(after[0]);
  });
});

test("0167 refuses an incompatible existing contact column without altering the table", async () => {
  await isolatedDatabase(async db => {
    await db.query("ALTER TABLE referralRequests ADD COLUMN contactEmail VARCHAR(320) NOT NULL DEFAULT ''");
    await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
    const [rows] = await db.query<RowDataPacket[]>(
      "SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralRequests' AND COLUMN_NAME LIKE 'contact%' ORDER BY COLUMN_NAME",
    );
    expect(rows).toEqual([{ COLUMN_NAME: "contactEmail", IS_NULLABLE: "NO", COLUMN_DEFAULT: "" }]);
  });
});
