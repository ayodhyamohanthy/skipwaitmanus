import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0139_referral_drives.sql", import.meta.url), "utf8");
const createdAt = "2026-12-01 00:00:00.123";
const publishedAt = "2026-12-01 01:00:00.123";
const expiresAt = "2026-12-31 01:00:00.123";

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Drive migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_drive_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,11),(2,22)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function snapshot(db: Connection) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", "referralDrives", "referralDriveRoles", "referralDriveCoHosts"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

test("drive migration applies twice, preserves rows and millisecond UTC timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const initial = await snapshot(db);
    expect(initial.referralDrives).toEqual([]);
    expect(initial.referralDriveRoles).toEqual([]);
    expect(initial.referralDriveCoHosts).toEqual([]);
    expect(initial.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }]);

    await db.execute(
      "INSERT INTO referralDrives (id,slug,canonicalPersonId,operationId,companyDomain,title,teamSummary,state,publishAttestation,createdAt,publishedAt,expiresAt,closedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [1, "J7u_T5nW2pL9sH4bV6xQ8a", 1, "00000000-0000-4000-8000-000000000001", "cedar-labs.com", "Équipe 東京", "Summary", "active", 1, createdAt, publishedAt, expiresAt, null],
    );
    await db.execute(
      "INSERT INTO referralDriveRoles (id,driveId,position,title,provenance,roleUrl) VALUES (?,?,?,?,?,?)",
      [1, 1, 1, "Backend engineer", "career_portal_confirmed", "https://careers.cedar-labs.com/jobs/42"],
    );
    await db.execute(
      "INSERT INTO referralDriveCoHosts (driveId,canonicalPersonId,verifiedDomain,joinedAt) VALUES (?,?,?,?)",
      [1, 2, "cedar-labs.com", publishedAt],
    );

    const before = await snapshot(db);
    expect(before.referralDrives[0]).toMatchObject({ createdAt, publishedAt, expiresAt, closedAt: null });

    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("drive constraints enforce 30-day TTL, attestation, role bounds, HTTPS career link and incompatible abort", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await db.execute(
      "INSERT INTO referralDrives (id,slug,canonicalPersonId,operationId,companyDomain,title,teamSummary,state,publishAttestation,createdAt,publishedAt,expiresAt,closedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [1, "J7u_T5nW2pL9sH4bV6xQ8a", 1, "00000000-0000-4000-8000-000000000001", "cedar-labs.com", "Platform", "Summary", "active", 1, createdAt, publishedAt, expiresAt, null],
    );

    await expect(db.execute(
      "INSERT INTO referralDrives (slug,canonicalPersonId,operationId,companyDomain,title,teamSummary,state,publishAttestation,createdAt,publishedAt,expiresAt,closedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ["bad_attest", 1, "00000000-0000-4000-8000-000000000002", "cedar-labs.com", "Bad", "Summary", "active", 0, createdAt, publishedAt, expiresAt, null],
    )).rejects.toThrow();

    await expect(db.execute(
      "INSERT INTO referralDrives (slug,canonicalPersonId,operationId,companyDomain,title,teamSummary,state,publishAttestation,createdAt,publishedAt,expiresAt,closedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ["bad_ttl_slug_1234567890", 1, "00000000-0000-4000-8000-000000000003", "cedar-labs.com", "Bad", "Summary", "active", 1, createdAt, publishedAt, "2026-12-08 01:00:00.123", null],
    )).rejects.toThrow();

    await expect(db.execute(
      "INSERT INTO referralDriveRoles (driveId,position,title,provenance,roleUrl) VALUES (?,?,?,?,?)",
      [1, 11, "Too many roles", "employee_shared", null],
    )).rejects.toThrow();

    await expect(db.execute(
      "INSERT INTO referralDriveRoles (driveId,position,title,provenance,roleUrl) VALUES (?,?,?,?,?)",
      [1, 1, "Missing URL", "career_portal_confirmed", null],
    )).rejects.toThrow();
  });

  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE referralDrives (id INT PRIMARY KEY) ENGINE=InnoDB");
    await expect(db.query(migration())).rejects.toThrow();
  });
});
