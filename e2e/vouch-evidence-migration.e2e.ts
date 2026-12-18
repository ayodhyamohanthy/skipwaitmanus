import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// VOUCH-storage (D-572): 0173_vouch_evidence.sql on real MySQL 8.
// Additive four-table evidence storage only; no backfill or runtime write. Applies twice,
// preserves populated parents and rows with millisecond UTC timestamps, refuses drifted
// installs before any DDL, and enforces lifecycle, uniqueness, attempt, FK and cascade rules.
const migration = () => readFileSync(new URL("../drizzle/deploy/0173_vouch_evidence.sql", import.meta.url), "utf8");
const createdAt = "2026-12-18 10:00:00.000";
const expiresAt = "2026-12-18 10:10:00.000";
const verifiedAt = "2026-12-17 09:00:00.000";
const updatedAt = "2026-12-18 10:05:00.000";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = (letter: string) => letter.repeat(64);
const tables = ["seekerVerifiedEmployers", "seekerEmployerVerificationCodes", "askPastEmployers", "askEvidenceBriefs"] as const;

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("VOUCH evidence migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_vouch_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE legacyData (id INT NOT NULL PRIMARY KEY, value VARCHAR(40) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO users VALUES (1,11),(2,22),(3,33)");
    await db.query("INSERT INTO referralRequests VALUES (41,4141),(42,4242),(43,4343)");
    await db.query("INSERT INTO legacyData VALUES (1,'keep me')");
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
  for (const table of ["users", "referralRequests", "legacyData", ...tables]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

async function tableNames(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('seekerVerifiedEmployers','seekerEmployerVerificationCodes','askPastEmployers','askEvidenceBriefs') ORDER BY TABLE_NAME");
  return rows.map(row => String(row.TABLE_NAME));
}

type EmployerOverrides = Partial<{ id: number; userId: number; companyName: string; emailDomain: string; verifiedAt: string; createdAt: string }>;
function insertEmployer(db: Connection, overrides: EmployerOverrides = {}) {
  const values = { id: 1, userId: 1, companyName: "Acme", emailDomain: "acme.example", verifiedAt: createdAt, createdAt, ...overrides };
  return db.execute("INSERT INTO seekerVerifiedEmployers (id,userId,companyName,emailDomain,verifiedAt,createdAt) VALUES (?,?,?,?,?,?)",
    [values.id, values.userId, values.companyName, values.emailDomain, values.verifiedAt, values.createdAt]);
}

type CodeOverrides = Partial<{
  id: number; userId: number; verificationId: string; email: string; emailDomain: string; companyName: string;
  codeHash: string; attempts: number; expiresAt: string; consumedAt: string | null; createdAt: string;
}>;
function insertCode(db: Connection, overrides: CodeOverrides = {}) {
  const values = {
    id: 1, userId: 1, verificationId: uuid(1), email: "jordan@acme.example", emailDomain: "acme.example", companyName: "Acme",
    codeHash: hash("a"), attempts: 0, expiresAt, consumedAt: null, createdAt, ...overrides,
  };
  return db.execute("INSERT INTO seekerEmployerVerificationCodes (id,userId,verificationId,email,emailDomain,companyName,codeHash,attempts,expiresAt,consumedAt,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [values.id, values.userId, values.verificationId, values.email, values.emailDomain, values.companyName, values.codeHash,
      values.attempts, values.expiresAt, values.consumedAt, values.createdAt]);
}

type PastOverrides = Partial<{ id: number; referralRequestId: number; companyName: string; emailDomain: string; verifiedAt: string; position: number; createdAt: string }>;
function insertPast(db: Connection, overrides: PastOverrides = {}) {
  const values = { id: 1, referralRequestId: 41, companyName: "Acme", emailDomain: "acme.example", verifiedAt, position: 0, createdAt, ...overrides };
  return db.execute("INSERT INTO askPastEmployers (id,referralRequestId,companyName,emailDomain,verifiedAt,position,createdAt) VALUES (?,?,?,?,?,?,?)",
    [values.id, values.referralRequestId, values.companyName, values.emailDomain, values.verifiedAt, values.position, values.createdAt]);
}

type BriefOverrides = Partial<{ id: number; referralRequestId: number; state: string; briefJson: string | null; attempts: number; createdAt: string; updatedAt: string }>;
function insertBrief(db: Connection, overrides: BriefOverrides = {}) {
  const values = { id: 1, referralRequestId: 41, state: "pending", briefJson: null, attempts: 0, createdAt, updatedAt, ...overrides };
  return db.execute("INSERT INTO askEvidenceBriefs (id,referralRequestId,state,briefJson,attempts,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
    [values.id, values.referralRequestId, values.state, values.briefJson, values.attempts, values.createdAt, values.updatedAt]);
}

test("VOUCH evidence migration applies twice, starts empty and preserves populated rows and millisecond UTC dates", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    expect(await tableNames(db)).toEqual([...tables].sort());
    const initial = await snapshot(db);
    for (const table of tables) expect(initial[table], table).toEqual([]);
    expect(initial.users).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }, { id: 3, preserved: 33 }]);
    expect(initial.referralRequests).toEqual([{ id: 41, preserved: 4141 }, { id: 42, preserved: 4242 }, { id: 43, preserved: 4343 }]);
    expect(initial.legacyData).toEqual([{ id: 1, value: "keep me" }]);

    await insertEmployer(db, { companyName: "Acme 東京" });
    await insertCode(db);
    await insertPast(db);
    await insertBrief(db);
    const before = await snapshot(db);
    expect(before.seekerVerifiedEmployers[0]).toMatchObject({ id: 1, userId: 1, companyName: "Acme 東京", emailDomain: "acme.example", verifiedAt: createdAt, createdAt });
    expect(before.seekerEmployerVerificationCodes[0]).toMatchObject({ id: 1, verificationId: uuid(1), email: "jordan@acme.example", attempts: 0, expiresAt, consumedAt: null, createdAt });
    expect(before.askPastEmployers[0]).toMatchObject({ id: 1, referralRequestId: 41, verifiedAt, position: 0, createdAt });
    expect(before.askEvidenceBriefs[0]).toMatchObject({ id: 1, referralRequestId: 41, state: "pending", briefJson: null, attempts: 0, createdAt, updatedAt });

    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("VOUCH evidence migration defines exact columns, unique keys, cascading FKs and checks", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const [columns] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('seekerVerifiedEmployers','seekerEmployerVerificationCodes','askPastEmployers','askEvidenceBriefs') ORDER BY TABLE_NAME, ORDINAL_POSITION",
    );
    const names = (table: string) => columns.filter(row => row.TABLE_NAME === table).map(row => row.COLUMN_NAME);
    expect(names("seekerVerifiedEmployers")).toEqual(["id", "userId", "companyName", "emailDomain", "verifiedAt", "createdAt"]);
    expect(names("seekerEmployerVerificationCodes")).toEqual(["id", "userId", "verificationId", "email", "emailDomain", "companyName", "codeHash", "attempts", "expiresAt", "consumedAt", "createdAt"]);
    expect(names("askPastEmployers")).toEqual(["id", "referralRequestId", "companyName", "emailDomain", "verifiedAt", "position", "createdAt"]);
    expect(names("askEvidenceBriefs")).toEqual(["id", "referralRequestId", "state", "briefJson", "attempts", "createdAt", "updatedAt"]);
    const column = (table: string, name: string) => columns.find(row => row.TABLE_NAME === table && row.COLUMN_NAME === name);
    expect(column("seekerVerifiedEmployers", "companyName")).toMatchObject({ COLUMN_TYPE: "varchar(160)", IS_NULLABLE: "NO", COLLATION_NAME: "utf8mb4_bin" });
    expect(column("seekerVerifiedEmployers", "emailDomain")).toMatchObject({ COLUMN_TYPE: "varchar(255)", IS_NULLABLE: "NO" });
    expect(column("seekerEmployerVerificationCodes", "verificationId")).toMatchObject({ COLUMN_TYPE: "char(36)", COLLATION_NAME: "ascii_bin" });
    expect(column("seekerEmployerVerificationCodes", "codeHash")).toMatchObject({ COLUMN_TYPE: "char(64)", COLLATION_NAME: "ascii_bin" });
    expect(column("seekerEmployerVerificationCodes", "attempts")).toMatchObject({ COLUMN_TYPE: "int", COLUMN_DEFAULT: "0", IS_NULLABLE: "NO" });
    expect(column("askEvidenceBriefs", "state")).toMatchObject({ COLUMN_TYPE: "enum('pending','ready','unavailable')", COLLATION_NAME: "ascii_bin" });
    expect(column("askEvidenceBriefs", "briefJson")).toMatchObject({ COLUMN_TYPE: "text", IS_NULLABLE: "YES" });

    const [indexes] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('seekerVerifiedEmployers','seekerEmployerVerificationCodes','askPastEmployers','askEvidenceBriefs') GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY TABLE_NAME, INDEX_NAME",
    );
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ TABLE_NAME: "seekerVerifiedEmployers", INDEX_NAME: "seekerVerifiedEmployers_user_domain_uq", NON_UNIQUE: 0, cols: "userId,emailDomain" }),
      expect.objectContaining({ TABLE_NAME: "seekerEmployerVerificationCodes", INDEX_NAME: "seekerEmployerVerificationCodes_verificationId_uq", NON_UNIQUE: 0, cols: "verificationId" }),
      expect.objectContaining({ TABLE_NAME: "askPastEmployers", INDEX_NAME: "askPastEmployers_request_domain_uq", NON_UNIQUE: 0, cols: "referralRequestId,emailDomain" }),
      expect.objectContaining({ TABLE_NAME: "askEvidenceBriefs", INDEX_NAME: "askEvidenceBriefs_request_uq", NON_UNIQUE: 0, cols: "referralRequestId" }),
    ]));
    const [fks] = await db.query<RowDataPacket[]>(
      "SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r USING (CONSTRAINT_SCHEMA, CONSTRAINT_NAME) WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME IN ('seekerVerifiedEmployers','seekerEmployerVerificationCodes','askPastEmployers','askEvidenceBriefs') ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME",
    );
    expect(fks).toEqual(expect.arrayContaining([
      expect.objectContaining({ TABLE_NAME: "seekerVerifiedEmployers", CONSTRAINT_NAME: "seekerVerifiedEmployers_user_fk", COLUMN_NAME: "userId", REFERENCED_TABLE_NAME: "users", DELETE_RULE: "CASCADE" }),
      expect.objectContaining({ TABLE_NAME: "seekerEmployerVerificationCodes", CONSTRAINT_NAME: "seekerEmployerVerificationCodes_user_fk", COLUMN_NAME: "userId", REFERENCED_TABLE_NAME: "users", DELETE_RULE: "CASCADE" }),
      expect.objectContaining({ TABLE_NAME: "askPastEmployers", CONSTRAINT_NAME: "askPastEmployers_request_fk", COLUMN_NAME: "referralRequestId", REFERENCED_TABLE_NAME: "referralRequests", DELETE_RULE: "CASCADE" }),
      expect.objectContaining({ TABLE_NAME: "askEvidenceBriefs", CONSTRAINT_NAME: "askEvidenceBriefs_request_fk", COLUMN_NAME: "referralRequestId", REFERENCED_TABLE_NAME: "referralRequests", DELETE_RULE: "CASCADE" }),
    ]));
  });
});

test("VOUCH evidence migration refuses duplicate, out-of-range and incoherent rows and cascades parent deletes", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertEmployer(db, { id: 1 });
    await expect(insertEmployer(db, { id: 2, emailDomain: "acme.example" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertEmployer(db, { id: 2, userId: 0, emailDomain: "zero.example" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertEmployer(db, { id: 2, companyName: "", emailDomain: "empty.example" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertEmployer(db, { id: 2, emailDomain: "time.example", createdAt, verifiedAt: "2026-12-18 09:59:59.999" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertEmployer(db, { id: 2, userId: 999, emailDomain: "orphan.example" })).rejects.toBeTruthy();
    await insertEmployer(db, { id: 3, userId: 2, emailDomain: "second.example" });

    await insertCode(db, { id: 1 });
    await expect(insertCode(db, { id: 2, verificationId: uuid(1), codeHash: hash("b") })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertCode(db, { id: 2, verificationId: uuid(2), attempts: 6 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCode(db, { id: 2, verificationId: uuid(2), expiresAt: "2026-12-18 10:09:59.999" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCode(db, { id: 2, verificationId: uuid(2), codeHash: "short" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCode(db, { id: 2, verificationId: uuid(2), userId: 999, emailDomain: "orphan.example" })).rejects.toBeTruthy();
    await insertCode(db, { id: 3, verificationId: uuid(3), userId: 2, email: "two@second.example", emailDomain: "second.example" });

    await insertPast(db, { id: 1 });
    await insertPast(db, { id: 2, position: 1, emailDomain: "two.example" });
    await insertPast(db, { id: 3, position: 2, emailDomain: "three.example" });
    await expect(insertPast(db, { id: 4, emailDomain: "acme.example" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertPast(db, { id: 4, position: 3, emailDomain: "four.example" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertPast(db, { id: 4, emailDomain: "future.example", verifiedAt: "2026-12-18 10:00:00.001" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertPast(db, { id: 4, referralRequestId: 999, emailDomain: "orphan.example" })).rejects.toBeTruthy();

    await insertBrief(db, { id: 1 });
    await expect(insertBrief(db, { id: 2 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertBrief(db, { id: 2, referralRequestId: 42, state: "ready", briefJson: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertBrief(db, { id: 2, referralRequestId: 42, state: "pending", briefJson: "{}" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertBrief(db, { id: 2, referralRequestId: 42, attempts: 4 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertBrief(db, { id: 2, referralRequestId: 42, updatedAt: "2026-12-18 09:59:59.999" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertBrief(db, { id: 2, referralRequestId: 999 })).rejects.toBeTruthy();
    await insertBrief(db, { id: 3, referralRequestId: 42, state: "ready", briefJson: JSON.stringify({ matched: [{ requirement: "R", evidence: "E" }], gaps: [] }), attempts: 1 });

    await db.query("DELETE FROM referralRequests WHERE id=41");
    expect((await snapshot(db)).askPastEmployers.map(row => row.id)).toEqual([]);
    expect((await snapshot(db)).askEvidenceBriefs.map(row => row.id)).toEqual([3]);
    await db.query("DELETE FROM users WHERE id=1");
    const afterUser = await snapshot(db);
    expect(afterUser.seekerVerifiedEmployers.map(row => row.id)).toEqual([3]);
    expect(afterUser.seekerEmployerVerificationCodes.map(row => row.id)).toEqual([3]);
    expect(afterUser.users).toEqual([{ id: 2, preserved: 22 }, { id: 3, preserved: 33 }]);
  });
});

test("VOUCH evidence migration refuses a drifted partial install before creating any missing table", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE seekerVerifiedEmployers (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, companyName VARCHAR(159) NOT NULL, emailDomain VARCHAR(255) NOT NULL, verifiedAt DATETIME(3) NOT NULL, createdAt DATETIME(3) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO seekerVerifiedEmployers VALUES (1,1,'Acme','acme.example','2026-12-18 10:00:00.000','2026-12-18 10:00:00.000')");
    const before = await snapshot(db).catch(async () => null);
    expect(before).toBeNull();
    await expect(db.query(migration())).rejects.toBeTruthy();
    expect(await tableNames(db)).toEqual(["seekerVerifiedEmployers"]);
    const [driftedColumns] = await db.query<RowDataPacket[]>("SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='seekerVerifiedEmployers' ORDER BY ORDINAL_POSITION");
    expect(driftedColumns.find(row => row.COLUMN_NAME === "companyName")).toMatchObject({ COLUMN_TYPE: "varchar(159)" });
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM seekerVerifiedEmployers");
    expect(rows).toHaveLength(1);
  });
});

test("VOUCH evidence migration refuses a drifted existing table on replay without repairing or rewriting data", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertEmployer(db);
    await insertBrief(db);
    await db.query("ALTER TABLE askEvidenceBriefs DROP CHECK askEvidenceBriefs_brief_ck");
    const before = await snapshot(db);
    await expect(db.query(migration())).rejects.toBeTruthy();
    expect(await snapshot(db)).toEqual(before);
    const [checks] = await db.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='askEvidenceBriefs' AND CONSTRAINT_TYPE='CHECK'");
    expect(checks.map(row => row.CONSTRAINT_NAME)).not.toContain("askEvidenceBriefs_brief_ck");
  });
});
