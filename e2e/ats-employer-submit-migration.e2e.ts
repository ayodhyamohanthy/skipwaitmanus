import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// ATS-EMPLOYER-store (D-179, D-553): 0174_ats_employer_submit.sql on real MySQL 8.
// Additive two-table storage only; no backfill or runtime write. Applies twice, preserves parents
// and rows with millisecond UTC timestamps, refuses drifted installs before any DDL, and enforces
// org-scoped ownership, consent, receipt state, lease and cascade rules.
const migration = () => readFileSync(new URL("../drizzle/deploy/0174_ats_employer_submit.sql", import.meta.url), "utf8");
const createdAt = "2026-12-18 10:00:00.000";
const updatedAt = "2026-12-18 10:05:00.000";
const expiredLease = "2026-12-18 10:01:00.000";
const tables = ["atsEmployerConnections", "atsEmployerSubmissions"] as const;
const scopes = JSON.stringify([
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
]);

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("ATS employer migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_ats_emp_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE companies (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE legacyData (id INT NOT NULL PRIMARY KEY, value VARCHAR(40) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO companies VALUES (1,101),(2,202)");
    await db.query("INSERT INTO users VALUES (10,110),(11,111)");
    await db.query("INSERT INTO referralRequests VALUES (41,410),(42,420),(43,430)");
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
  for (const table of ["companies", "users", "referralRequests", "legacyData", ...tables]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

async function tableNames(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('atsEmployerConnections','atsEmployerSubmissions') ORDER BY TABLE_NAME");
  return rows.map(row => String(row.TABLE_NAME));
}

type ConnectionOverrides = Partial<{
  id: number; companyId: number; provider: string; workspaceId: string; companyDomain: string; scopesJson: string;
  connectedByUserId: number; connectedByEmail: string; consentAgreedAt: string; agreementVersion: string;
  status: string; lastVerifiedAt: string; credentialRef: string | null; credentialCiphertext: string | null;
  createdAt: string; updatedAt: string;
}>;
function insertConnection(db: Connection, overrides: ConnectionOverrides = {}) {
  const values = {
    id: 1, companyId: 1, provider: "greenhouse", workspaceId: "ws-acme-1", companyDomain: "acme.com", scopesJson: scopes,
    connectedByUserId: 10, connectedByEmail: "rep@acme.com", consentAgreedAt: createdAt, agreementVersion: "employer-ats-v1",
    status: "active", lastVerifiedAt: createdAt, credentialRef: "cred-ref-1", credentialCiphertext: "v1:iv:data",
    createdAt, updatedAt, ...overrides,
  };
  return db.execute("INSERT INTO atsEmployerConnections (id,companyId,provider,workspaceId,companyDomain,scopesJson,connectedByUserId,connectedByEmail,consentAgreedAt,agreementVersion,status,lastVerifiedAt,credentialRef,credentialCiphertext,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [values.id, values.companyId, values.provider, values.workspaceId, values.companyDomain, values.scopesJson, values.connectedByUserId,
      values.connectedByEmail, values.consentAgreedAt, values.agreementVersion, values.status, values.lastVerifiedAt, values.credentialRef,
      values.credentialCiphertext, values.createdAt, values.updatedAt]);
}

type SubmissionOverrides = Partial<{
  id: number; companyId: number; connectionId: number; referralRequestId: number; provider: string; atsJobId: string;
  atsCandidateId: string | null; atsApplicationId: string | null; atsReferralId: string | null;
  idempotencyKeyHash: string; fieldsDigest: string; state: string; errorCode: string | null; attemptCount: number;
  referrerActionAt: string; seekerApprovedAt: string; approvedFieldsJson: string; seekerWithdrawnAt: string | null;
  leaseOwner: string | null; leaseExpiresAt: string | null; nextAttemptAt: string | null; sentAt: string | null;
  createdAt: string; updatedAt: string;
}>;
function insertSubmission(db: Connection, overrides: SubmissionOverrides = {}) {
  const values = {
    id: 1, companyId: 1, connectionId: 1, referralRequestId: 41, provider: "greenhouse", atsJobId: "gh-job-1",
    atsCandidateId: null, atsApplicationId: null, atsReferralId: null, idempotencyKeyHash: "a".repeat(64), fieldsDigest: "b".repeat(64),
    state: "queued", errorCode: null, attemptCount: 0, referrerActionAt: createdAt, seekerApprovedAt: createdAt,
    approvedFieldsJson: JSON.stringify(["full_name", "email"]), seekerWithdrawnAt: null, leaseOwner: null, leaseExpiresAt: null,
    nextAttemptAt: null, sentAt: null, createdAt, updatedAt, ...overrides,
  };
  return db.execute("INSERT INTO atsEmployerSubmissions (id,companyId,connectionId,referralRequestId,provider,atsJobId,atsCandidateId,atsApplicationId,atsReferralId,idempotencyKeyHash,fieldsDigest,state,errorCode,attemptCount,referrerActionAt,seekerApprovedAt,approvedFieldsJson,seekerWithdrawnAt,leaseOwner,leaseExpiresAt,nextAttemptAt,sentAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [values.id, values.companyId, values.connectionId, values.referralRequestId, values.provider, values.atsJobId, values.atsCandidateId,
      values.atsApplicationId, values.atsReferralId, values.idempotencyKeyHash, values.fieldsDigest, values.state, values.errorCode,
      values.attemptCount, values.referrerActionAt, values.seekerApprovedAt, values.approvedFieldsJson, values.seekerWithdrawnAt,
      values.leaseOwner, values.leaseExpiresAt, values.nextAttemptAt, values.sentAt, values.createdAt, values.updatedAt]);
}

test("ATS employer migration applies twice, starts empty and preserves populated parents and timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    expect(await tableNames(db)).toEqual([...tables].sort());
    const initial = await snapshot(db);
    for (const table of tables) expect(initial[table], table).toEqual([]);
    expect(initial.companies).toEqual([{ id: 1, preserved: 101 }, { id: 2, preserved: 202 }]);
    expect(initial.users).toEqual([{ id: 10, preserved: 110 }, { id: 11, preserved: 111 }]);
    expect(initial.referralRequests).toEqual([{ id: 41, preserved: 410 }, { id: 42, preserved: 420 }, { id: 43, preserved: 430 }]);
    expect(initial.legacyData).toEqual([{ id: 1, value: "keep me" }]);

    await insertConnection(db, { workspaceId: "ws-acme-東京" });
    await insertSubmission(db, { state: "sent", atsApplicationId: "app-1", sentAt: updatedAt, attemptCount: 1 });
    const before = await snapshot(db);
    expect(before.atsEmployerConnections[0]).toMatchObject({ id: 1, companyId: 1, provider: "greenhouse", workspaceId: "ws-acme-東京", credentialRef: "cred-ref-1", createdAt, updatedAt });
    expect(before.atsEmployerSubmissions[0]).toMatchObject({ id: 1, referralRequestId: 41, state: "sent", sentAt: updatedAt, createdAt, updatedAt });

    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("ATS employer migration defines exact columns, unique keys, cascading FKs and checks", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const [columns] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('atsEmployerConnections','atsEmployerSubmissions') ORDER BY TABLE_NAME, ORDINAL_POSITION",
    );
    const names = (table: string) => columns.filter(row => row.TABLE_NAME === table).map(row => row.COLUMN_NAME);
    expect(names("atsEmployerConnections")).toEqual([
      "id", "companyId", "provider", "workspaceId", "companyDomain", "scopesJson", "connectedByUserId", "connectedByEmail",
      "consentAgreedAt", "agreementVersion", "status", "lastVerifiedAt", "credentialRef", "credentialCiphertext", "createdAt", "updatedAt",
    ]);
    expect(names("atsEmployerSubmissions")).toEqual([
      "id", "companyId", "connectionId", "referralRequestId", "provider", "atsJobId", "atsCandidateId", "atsApplicationId",
      "atsReferralId", "idempotencyKeyHash", "fieldsDigest", "state", "errorCode", "attemptCount", "referrerActionAt",
      "seekerApprovedAt", "approvedFieldsJson", "seekerWithdrawnAt", "leaseOwner", "leaseExpiresAt", "nextAttemptAt", "sentAt", "createdAt", "updatedAt",
    ]);
    const column = (table: string, name: string) => columns.find(row => row.TABLE_NAME === table && row.COLUMN_NAME === name);
    expect(column("atsEmployerConnections", "provider")).toMatchObject({ COLUMN_TYPE: "enum('greenhouse','ashby','lever','workable')", COLLATION_NAME: "ascii_bin" });
    expect(column("atsEmployerConnections", "status")).toMatchObject({ COLUMN_TYPE: "enum('active','needs_reauth','scope_missing','revoked')", COLLATION_NAME: "ascii_bin" });
    expect(column("atsEmployerConnections", "companyDomain")).toMatchObject({ COLUMN_TYPE: "varchar(253)", COLLATION_NAME: "ascii_bin" });
    expect(column("atsEmployerSubmissions", "state")).toMatchObject({ COLUMN_TYPE: "enum('queued','sending','sent','failed','needs_reauth','reconcile_pending')", COLLATION_NAME: "ascii_bin" });
    expect(column("atsEmployerSubmissions", "errorCode")).toMatchObject({
      COLUMN_TYPE: "enum('auth_expired','connection_not_active','duplicate_application','form_field_missing','job_closed','job_company_mismatch','job_not_found','permission_denied','provider_unavailable','provider_unsupported','rate_limited','referrer_not_matched','request_not_accepted','scope_missing','seeker_consent_missing','validation_failed')",
      IS_NULLABLE: "YES",
    });
    expect(column("atsEmployerSubmissions", "attemptCount")).toMatchObject({ COLUMN_TYPE: "int", COLUMN_DEFAULT: "0", IS_NULLABLE: "NO" });
    expect(column("atsEmployerSubmissions", "idempotencyKeyHash")).toMatchObject({ COLUMN_TYPE: "char(64)", COLLATION_NAME: "ascii_bin" });

    const [indexes] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('atsEmployerConnections','atsEmployerSubmissions') GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY TABLE_NAME, INDEX_NAME",
    );
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ TABLE_NAME: "atsEmployerConnections", INDEX_NAME: "atsEmployerConnections_scope_uq", NON_UNIQUE: 0, cols: "companyId,provider,workspaceId" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerConnections", INDEX_NAME: "atsEmployerConnections_credentialRef_uq", NON_UNIQUE: 0, cols: "credentialRef" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerConnections", INDEX_NAME: "atsEmployerConnections_identity_uq", NON_UNIQUE: 0, cols: "id,companyId,provider" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerSubmissions", INDEX_NAME: "atsEmployerSubmissions_request_uq", NON_UNIQUE: 0, cols: "referralRequestId" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerSubmissions", INDEX_NAME: "atsEmployerSubmissions_idempotency_uq", NON_UNIQUE: 0, cols: "idempotencyKeyHash" }),
    ]));
    const [fks] = await db.query<RowDataPacket[]>(
      "SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION) AS cols, k.REFERENCED_TABLE_NAME, r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r USING (CONSTRAINT_SCHEMA, CONSTRAINT_NAME) WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME IN ('atsEmployerConnections','atsEmployerSubmissions') GROUP BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.REFERENCED_TABLE_NAME, r.DELETE_RULE ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME",
    );
    expect(fks).toEqual(expect.arrayContaining([
      expect.objectContaining({ TABLE_NAME: "atsEmployerConnections", CONSTRAINT_NAME: "atsEmployerConnections_company_fk", cols: "companyId", REFERENCED_TABLE_NAME: "companies", DELETE_RULE: "RESTRICT" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerConnections", CONSTRAINT_NAME: "atsEmployerConnections_connected_by_fk", cols: "connectedByUserId", REFERENCED_TABLE_NAME: "users", DELETE_RULE: "RESTRICT" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerSubmissions", CONSTRAINT_NAME: "atsEmployerSubmissions_request_fk", cols: "referralRequestId", REFERENCED_TABLE_NAME: "referralRequests", DELETE_RULE: "CASCADE" }),
      expect.objectContaining({ TABLE_NAME: "atsEmployerSubmissions", CONSTRAINT_NAME: "atsEmployerSubmissions_connection_fk", cols: "connectionId,companyId,provider", REFERENCED_TABLE_NAME: "atsEmployerConnections", DELETE_RULE: "CASCADE" }),
    ]));
  });
});

test("ATS employer migration enforces consent, receipt lifecycle, lease, uniqueness and cascades", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertConnection(db, { id: 1, credentialRef: "cred-1" });
    await insertConnection(db, { id: 2, companyId: 2, workspaceId: "ws-beta", companyDomain: "beta.com", connectedByUserId: 11, connectedByEmail: "rep@beta.com", credentialRef: "cred-2" });
    await expect(insertConnection(db, { id: 3, workspaceId: "ws-acme-1", credentialRef: "cred-3" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertConnection(db, { id: 3, workspaceId: "ws-new", credentialRef: "cred-1" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertConnection(db, { id: 3, workspaceId: "ws-new", status: "active", credentialRef: null, credentialCiphertext: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertConnection(db, { id: 3, workspaceId: "ws-new", status: "revoked", credentialRef: "cred-3", credentialCiphertext: "v1:iv:data" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await insertConnection(db, { id: 3, workspaceId: "ws-revoked", status: "revoked", credentialRef: null, credentialCiphertext: null });
    await insertConnection(db, { id: 4, workspaceId: "ws-revoked-2", status: "revoked", credentialRef: null, credentialCiphertext: null });
    await insertConnection(db, { id: 5, provider: "lever", workspaceId: "ws-lever", companyDomain: "acme.com", scopesJson: "[]", credentialRef: "cred-5" });
    await expect(insertConnection(db, { id: 6, workspaceId: "ws-orphan", companyId: 999, credentialRef: "cred-6" })).rejects.toBeTruthy();
    await expect(insertConnection(db, { id: 6, workspaceId: "ws-orphan-user", connectedByUserId: 999, credentialRef: "cred-6" })).rejects.toBeTruthy();

    await insertSubmission(db, { id: 1, connectionId: 1, referralRequestId: 41 });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 41, idempotencyKeyHash: "c".repeat(64) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "a".repeat(64) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, companyId: 2, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64) })).rejects.toBeTruthy();
    await expect(insertSubmission(db, { id: 2, connectionId: 5, referralRequestId: 42, provider: "lever", idempotencyKeyHash: "c".repeat(64) })).rejects.toBeTruthy();
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 999, idempotencyKeyHash: "c".repeat(64) })).rejects.toBeTruthy();
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), state: "sent", atsApplicationId: null, atsReferralId: null, sentAt: updatedAt })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), state: "sent", atsApplicationId: "app-1", errorCode: "job_closed", sentAt: updatedAt })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), state: "failed", errorCode: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), state: "queued", errorCode: "job_closed" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), seekerWithdrawnAt: "2026-12-18 09:59:59.999" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSubmission(db, { id: 2, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), leaseOwner: "owner" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await insertSubmission(db, { id: 3, connectionId: 1, referralRequestId: 42, idempotencyKeyHash: "c".repeat(64), state: "sending", leaseOwner: "owner", leaseExpiresAt: expiredLease, attemptCount: 1 });
    await expect(insertSubmission(db, { id: 4, connectionId: 2, referralRequestId: 43, provider: "ashby", idempotencyKeyHash: "d".repeat(64), state: "sent", atsReferralId: "ref-1", sentAt: updatedAt, updatedAt })).rejects.toBeTruthy();
    await expect(db.query("DELETE FROM companies WHERE id=1")).rejects.toBeTruthy();
    await expect(db.query("DELETE FROM users WHERE id=10")).rejects.toBeTruthy();
    await db.query("DELETE FROM referralRequests WHERE id=42");
    expect((await snapshot(db)).atsEmployerSubmissions.map(row => row.id)).toEqual([1]);
    await db.query("DELETE FROM atsEmployerConnections WHERE id=1");
    expect((await snapshot(db)).atsEmployerSubmissions).toEqual([]);
  });
});

test("ATS employer migration refuses a drifted partial install before creating any missing table", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE atsEmployerConnections (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, provider ENUM('greenhouse','ashby','lever','workable') NOT NULL, workspaceId VARCHAR(199) NOT NULL, companyDomain VARCHAR(253) NOT NULL, scopesJson TEXT NOT NULL, connectedByUserId INT NOT NULL, connectedByEmail VARCHAR(254) NOT NULL, consentAgreedAt DATETIME(3) NOT NULL, agreementVersion VARCHAR(80) NOT NULL, status ENUM('active','needs_reauth','scope_missing','revoked') NOT NULL, lastVerifiedAt DATETIME(3) NOT NULL, credentialRef VARCHAR(200) NULL, credentialCiphertext TEXT NULL, createdAt DATETIME(3) NOT NULL, updatedAt DATETIME(3) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO atsEmployerConnections VALUES (1,1,'greenhouse','ws','acme.com','[]',10,'rep@acme.com','2026-12-18 10:00:00.000','v1','active','2026-12-18 10:00:00.000',NULL,NULL,'2026-12-18 10:00:00.000','2026-12-18 10:00:00.000')");
    await expect(db.query(migration())).rejects.toBeTruthy();
    expect(await tableNames(db)).toEqual(["atsEmployerConnections"]);
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM atsEmployerConnections");
    expect(rows).toHaveLength(1);
    const [columns] = await db.query<RowDataPacket[]>("SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='atsEmployerConnections' AND COLUMN_NAME='workspaceId'");
    expect(columns[0]?.COLUMN_TYPE).toBe("varchar(199)");
  });
});

test("ATS employer migration refuses drifted existing tables on replay without repairing or rewriting data", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertConnection(db);
    await insertSubmission(db);
    await db.query("ALTER TABLE atsEmployerSubmissions DROP CHECK atsEmployerSubmissions_provider_ck");
    const before = await snapshot(db);
    await expect(db.query(migration())).rejects.toBeTruthy();
    expect(await snapshot(db)).toEqual(before);
    const [checks] = await db.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='atsEmployerSubmissions' AND CONSTRAINT_TYPE='CHECK'");
    expect(checks.map(row => row.CONSTRAINT_NAME)).not.toContain("atsEmployerSubmissions_provider_ck");
  });
});
