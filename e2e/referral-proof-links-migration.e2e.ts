import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// REFERRAL-proof-link (D-556, D-558, D-569): 0170_referral_proof_links.sql on real MySQL 8.
// Additive hash-only proof-link storage only; no backfill or runtime write. Applies twice, starts
// empty, preserves rows and millisecond UTC timestamps across replay, enforces the lifecycle,
// consent, expiry and hash checks, unique live/operation keys and RESTRICT parent links.
const migration = () => readFileSync(new URL("../drizzle/deploy/0170_referral_proof_links.sql", import.meta.url), "utf8");
const createdAt = "2026-12-18 10:00:00.000";
const expiresAt = "2027-03-18 10:00:00.000";
const referralAt = "2026-12-17 12:00:00.000";
const secondConsentAt = "2026-12-18 11:00:00.000";
const revokedAt = "2026-12-18 12:00:00.000";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = (n: number) => createHash("sha256").update(`proof-row-${n}`).digest("hex");

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Proof-link migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_proof_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE companies (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,11),(2,22),(3,33)");
    await db.query("INSERT INTO companies VALUES (71,7171)");
    await db.query("INSERT INTO referralRequests VALUES (41,4141),(42,4242),(43,4343)");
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
  for (const table of ["canonicalPeople", "companies", "referralRequests", "referralProofLinks"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

type LinkOverrides = Partial<{
  id: number; requestId: number; companyId: number; companyName: string; roleTitle: string; referralStage: string;
  referralAt: string; seekerCanonicalPersonId: number; referrerCanonicalPersonId: number; createdByCanonicalPersonId: number;
  operationId: string; tokenHash: string; liveRequestKey: string | null; state: string;
  seekerConsentAt: string | null; referrerConsentAt: string | null; createdAt: string; expiresAt: string; revokedAt: string | null;
}>;

function insertLink(db: Connection, overrides: LinkOverrides = {}) {
  const values = {
    id: 1, requestId: 41, companyId: 71, companyName: "Acme", roleTitle: "Platform Engineer", referralStage: "referred",
    referralAt, seekerCanonicalPersonId: 1, referrerCanonicalPersonId: 2, createdByCanonicalPersonId: 1,
    operationId: uuid(1), tokenHash: hash(1), liveRequestKey: "proof:41", state: "awaiting_consent",
    seekerConsentAt: createdAt, referrerConsentAt: null, createdAt, expiresAt, revokedAt: null, ...overrides,
  };
  return db.execute(
    `INSERT INTO referralProofLinks (id,requestId,companyId,companyName,roleTitle,referralStage,referralAt,seekerCanonicalPersonId,referrerCanonicalPersonId,createdByCanonicalPersonId,operationId,tokenHash,liveRequestKey,state,seekerConsentAt,referrerConsentAt,createdAt,expiresAt,revokedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [values.id, values.requestId, values.companyId, values.companyName, values.roleTitle, values.referralStage, values.referralAt,
      values.seekerCanonicalPersonId, values.referrerCanonicalPersonId, values.createdByCanonicalPersonId, values.operationId,
      values.tokenHash, values.liveRequestKey, values.state, values.seekerConsentAt, values.referrerConsentAt,
      values.createdAt, values.expiresAt, values.revokedAt],
  );
}

test("proof-link migration applies twice, starts empty, preserves rows and millisecond UTC timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const initial = await snapshot(db);
    expect(initial.referralProofLinks).toEqual([]);
    expect(initial.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }, { id: 3, preserved: 33 }]);
    expect(initial.companies).toEqual([{ id: 71, preserved: 7171 }]);
    expect(initial.referralRequests).toEqual([{ id: 41, preserved: 4141 }, { id: 42, preserved: 4242 }, { id: 43, preserved: 4343 }]);

    await insertLink(db, { id: 1, state: "awaiting_consent", referralStage: "referred", companyName: "Acme 東京", roleTitle: "Platform Engineer" });
    await insertLink(db, { id: 2, requestId: 42, operationId: uuid(2), tokenHash: hash(2), liveRequestKey: "proof:42", state: "active", referrerConsentAt: secondConsentAt });
    const now = "2026-12-18 13:00:00.000";
    await insertLink(db, {
      id: 3, requestId: 42, operationId: uuid(3), tokenHash: hash(3), liveRequestKey: null, state: "revoked",
      referralStage: "accepted", referralAt: "2026-12-17 08:30:00.000", createdAt: now, expiresAt: "2027-03-18 13:00:00.000",
      seekerConsentAt: now, revokedAt: "2026-12-18 14:00:00.000",
    });
    await insertLink(db, {
      id: 4, requestId: 43, operationId: uuid(4), tokenHash: hash(4), liveRequestKey: null, state: "expired",
      referralStage: "accepted", referralAt: "2026-12-17 08:30:00.000", createdAt: now, expiresAt: "2027-03-18 13:00:00.000",
      seekerConsentAt: now, referrerConsentAt: null,
    });
    const before = await snapshot(db);
    expect(before.referralProofLinks[0]).toMatchObject({
      id: 1, state: "awaiting_consent", companyName: "Acme 東京", liveRequestKey: "proof:41",
      createdAt, expiresAt, referralAt, seekerConsentAt: createdAt, referrerConsentAt: null,
    });
    expect(before.referralProofLinks[1]).toMatchObject({ id: 2, state: "active", referrerConsentAt: secondConsentAt });
    expect(before.referralProofLinks[2]).toMatchObject({ id: 3, state: "revoked", liveRequestKey: null, revokedAt: "2026-12-18 14:00:00.000" });
    expect(before.referralProofLinks[3]).toMatchObject({ id: 4, state: "expired", liveRequestKey: null });

    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("proof-link migration refuses incoherent lifecycle, consent, expiry, uniqueness and parent rows", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const invalid: Array<[string, LinkOverrides]> = [
      ["awaiting with both consents", { state: "awaiting_consent", referrerConsentAt: secondConsentAt }],
      ["awaiting with no consent", { state: "awaiting_consent", seekerConsentAt: null }],
      ["active with one consent", { state: "active" }],
      ["awaiting with wrong live key", { liveRequestKey: "proof:99" }],
      ["active with null live key", { state: "active", referrerConsentAt: secondConsentAt, liveRequestKey: null }],
      ["expiry not 90 days", { expiresAt: "2027-03-17 10:00:00.000" }],
      ["creator not participant", { createdByCanonicalPersonId: 3 }],
      ["same person both sides", { referrerCanonicalPersonId: 1 }],
      ["revoked without timestamp", { state: "revoked", liveRequestKey: null, revokedAt: null }],
      ["revoked before creation", { state: "revoked", liveRequestKey: null, revokedAt: "2026-12-18 09:59:59.999" }],
      ["revoked with live key", { state: "revoked", liveRequestKey: "proof:41", revokedAt }],
      ["referral after creation", { referralAt: "2026-12-18 10:00:00.001" }],
      ["consent before creation", { seekerConsentAt: null, referrerConsentAt: "2026-12-18 09:00:00.000" }],
      ["duplicate token hash", { id: 2, operationId: uuid(2), liveRequestKey: "proof:41", tokenHash: hash(1) }],
      ["duplicate live key", { id: 2, operationId: uuid(2), tokenHash: hash(2), liveRequestKey: "proof:41" }],
      ["duplicate creator operation", { id: 2, tokenHash: hash(2), liveRequestKey: null, state: "expired", operationId: uuid(1) }],
      ["missing request parent", { requestId: 999 }],
      ["missing company parent", { companyId: 999 }],
      ["missing person parent", { referrerCanonicalPersonId: 999 }],
    ];
    await insertLink(db, { id: 1 });
    for (const [label, overrides] of invalid) {
      const rowId = overrides.id ?? 9;
      await expect(insertLink(db, { id: rowId, ...overrides }), label).rejects.toBeTruthy();
    }
    expect((await snapshot(db)).referralProofLinks).toHaveLength(1);
  });
});
