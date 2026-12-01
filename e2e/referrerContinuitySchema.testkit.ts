import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";
import { continuityIntentSchema, type ContinuityIntent } from "../shared/referrerContinuity";

export const migrationSql = () => readFileSync(new URL("../drizzle/deploy/0129_referrer_continuity.sql", import.meta.url), "utf8");
export const tables = ["identityEmailOwners", "referrerContinuityIntents", "referrerEmploymentEvents"] as const;
export type Values = Readonly<Record<string, string | number | null>>;
export const createdAt = "2026-12-01 00:00:00.123";
export const expiresAt = "2026-12-01 00:10:00.123";
export const digest = () => randomUUID().replaceAll("-", "").repeat(2);
export interface Fixture { db: Connection; original: RowDataPacket[][]; connect: () => Promise<Connection> }

export async function insert(db: Connection, table: typeof tables[number], values: Values) {
  const columns = Object.keys(values);
  await db.execute(`INSERT INTO \`${table}\` (${columns.map(column => `\`${column}\``).join(",")}) VALUES (${columns.map(() => "?").join(",")})`, Object.values(values));
}

export async function snapshot(db: Connection, names: readonly string[] = tables) {
  return Promise.all(names.map(async table => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    return rows;
  }));
}

export async function legacySnapshot(db: Connection) {
  const rows = await snapshot(db, ["canonicalPeople", "users", "tokenBalances", "tokenTransactions", "referralRequests"]);
  const [aliases] = await db.query<RowDataPacket[]>(`SELECT id,provider,subject,openId,canonicalPersonId,canonicalUserId,
    normalizedVerifiedEmail,verifiedAt,createdAt FROM verifiedLoginAliases ORDER BY id`);
  return [...rows, aliases];
}

export async function withDatabase(run: (fixture: Fixture) => Promise<void>, install = true) {
  const sql = migrationSql(); // Missing shipped SQL fails before any connection, never skips.
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Continuity schema proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, timezone: "Z" };
  const database = `sw_continuity_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    const connect = async () => {
      const connection = await mysql.createConnection({ ...options, database });
      await connection.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'");
      return connection;
    };
    db = await connect();
    await db.query(`CREATE TABLE canonicalPeople (
      id int NOT NULL PRIMARY KEY, normalizedVerifiedEmail varchar(320) NULL,
      suspended boolean NOT NULL, sessionsValidAfter timestamp NOT NULL, reviewReason varchar(255) NULL,
      createdAt timestamp NOT NULL, updatedAt timestamp NOT NULL,
      UNIQUE KEY canonical_people_verified_email_unique(normalizedVerifiedEmail)) ENGINE=InnoDB;
    CREATE TABLE users (
      id int NOT NULL PRIMARY KEY, openId varchar(64) NOT NULL UNIQUE, canonicalPersonId int NULL,
      email varchar(320) NULL, loginMethod varchar(64) NULL, role enum('user','admin') NOT NULL,
      suspended boolean NOT NULL, sessionsValidAfter timestamp NOT NULL, createdAt timestamp NOT NULL,
      updatedAt timestamp NOT NULL, lastSignedIn timestamp NOT NULL,
      KEY users_canonical_person_idx(canonicalPersonId),
      FOREIGN KEY(canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT) ENGINE=InnoDB;
    CREATE TABLE verifiedLoginAliases (
      id int NOT NULL PRIMARY KEY, provider varchar(32) NOT NULL, subject varchar(255) NOT NULL,
      openId varchar(64) NOT NULL, canonicalPersonId int NOT NULL, canonicalUserId int NOT NULL,
      normalizedVerifiedEmail varchar(320) NULL, verifiedAt timestamp NOT NULL, createdAt timestamp NOT NULL,
      UNIQUE KEY verified_login_alias_provider_subject_unique(provider,subject),
      UNIQUE KEY verified_login_alias_open_id_unique(openId), KEY verified_login_alias_person_idx(canonicalPersonId),
      FOREIGN KEY(canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE CASCADE,
      FOREIGN KEY(canonicalUserId) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB;
    CREATE TABLE tokenBalances(id int PRIMARY KEY,userId int,balance int,monthlyCreditsRemaining int);
    CREATE TABLE tokenTransactions(id int PRIMARY KEY,userId int,amount int,referenceId varchar(128));
    CREATE TABLE referralRequests(id int PRIMARY KEY,requesterId int,status varchar(32));
    INSERT INTO canonicalPeople VALUES
      (1,'founder-fixture@example.test',0,'2026-11-30',NULL,'2026-11-30','2026-11-30'),
      (2,'employee@example.test',0,'2026-11-30',NULL,'2026-11-30','2026-11-30'),
      (3,NULL,0,'2026-11-30',NULL,'2026-11-30','2026-11-30');
    INSERT INTO users VALUES
      (1,'fixture-founder',1,'founder-fixture@example.test','workos','admin',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'),
      (2,'fixture-employee',2,'unverified-contact@example.test','work_email','user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'),
      (3,'fixture-third',3,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30'),
      (4,'fixture-same-person',2,NULL,NULL,'user',0,'2026-11-30','2026-11-30','2026-11-30','2026-11-30');
    INSERT INTO verifiedLoginAliases VALUES
      (1,'workos','fixture-founder','alias-founder',1,1,'founder-fixture@example.test','2026-11-30','2026-11-30'),
      (2,'work_email','employee@example.test','alias-work',2,2,'employee@example.test','2026-11-30','2026-11-30'),
      (3,'workos','fixture-personal','alias-personal',2,2,'employee@example.test','2026-11-30','2026-11-30');
    INSERT INTO tokenBalances VALUES(1,1,7,3),(2,2,11,2);
    INSERT INTO tokenTransactions VALUES(1,2,11,'fixture-purchase');
    INSERT INTO referralRequests VALUES(1,2,'accepted');`);
    const original = await legacySnapshot(db);
    if (install) await db.query(sql);
    await run({ db, original, connect });
    expect(await legacySnapshot(db)).toEqual(original);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

export function gapIntent(): ContinuityIntent {
  return continuityIntentSchema.parse({
    version: 1, intentId: randomUUID(), operationId: randomUUID(),
    source: { sourcePersonId: 2, sourceUserId: 2, sessionKeyDigest: digest(), sourceRevocationEpoch: Date.parse("2026-11-30T00:00:00.000Z"), expectedEmploymentVersion: 0 },
    target: { kind: "gap" }, stateDigest: digest(), attempts: 0, state: "pending", proof: null, result: null,
    createdAt: "2026-12-01T00:00:00.123Z", expiresAt: "2026-12-01T00:10:00.123Z", consumedAt: null, cancelledAt: null, expiredAt: null,
  });
}

export function provenIntent(): ContinuityIntent {
  const intent = gapIntent();
  return continuityIntentSchema.parse({ ...intent, state: "proven", proof: {
    version: 1, intentId: intent.intentId, operationId: intent.operationId, source: intent.source,
    stateDigest: intent.stateDigest, provedAt: intent.createdAt, kind: "gap", personalLoginUsable: true,
  } });
}

export function committedIntent(): ContinuityIntent {
  const intent = provenIntent();
  return continuityIntentSchema.parse({ ...intent, state: "committed", consumedAt: intent.createdAt, result: {
    version: 1, kind: "employment_gap", state: { version: 1, personalLogin: "linked", employment: "gap", companyDomain: null,
      companyName: null, companyInitials: null, employmentVersion: 1, canChangeEmployment: true, history: { acceptedCount: 1, referredCount: 0 } },
  } });
}

export function intentRow(intent = gapIntent()): Values {
  const target = intent.target;
  const time = (value: string | null) => value?.replace("T", " ").replace("Z", "") ?? null;
  return { intentId: intent.intentId, operationId: intent.operationId, version: intent.version, ...intent.source,
    purpose: target.kind === "gap" ? "employment_gap" : target.kind === "work_email_otp" ? "employment_change" : "personal_login",
    targetKind: target.kind, targetEmail: "email" in target ? target.email : null,
    expectedWorkosUserId: "expectedWorkosUserId" in target ? target.expectedWorkosUserId : null,
    resetTokenDigest: target.kind === "password" ? target.resetTokenDigest : null,
    workEmailDomain: target.kind === "work_email_otp" ? target.workEmailDomain : null,
    workEmailFingerprint: target.kind === "work_email_otp" ? target.workEmailFingerprint : null,
    receiptDigest: target.kind === "work_email_otp" ? target.receiptDigest : null,
    stateDigest: intent.stateDigest, state: intent.state, attempts: intent.attempts,
    proof: intent.proof === null ? null : JSON.stringify(intent.proof), result: intent.result === null ? null : JSON.stringify(intent.result),
    createdAt: time(intent.createdAt), expiresAt: time(intent.expiresAt), consumedAt: time(intent.consumedAt),
    cancelledAt: time(intent.cancelledAt), expiredAt: time(intent.expiredAt) };
}

export function eventRow(intent: ContinuityIntent): Values {
  return { canonicalPersonId: 2, canonicalUserId: 2, employmentVersion: 1, operationId: intent.operationId,
    intentId: intent.intentId, version: 1, kind: "gap", previousCompanyDomain: "employer.example.test",
    previousWorkEmailFingerprint: `h:${digest()}`, previousVerifiedAt: "2026-11-30 00:00:00.000",
    nextCompanyDomain: null, nextWorkEmailFingerprint: null, verifiedAt: null, endedAt: createdAt, createdAt };
}
