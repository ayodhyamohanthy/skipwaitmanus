import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";
import { dataSnapshot, parents, referenceMetadata } from "./open-referrals-migration.metadata";

export const createdAt = "2026-12-01 12:00:00.123";
export const expiresAt = "2026-12-15 12:00:00.123";
export const weekStart = "2026-11-30"; // UTC ISO Monday, supplied by the caller, not DB NOW().
export const cardHash = (seeker: number) => createHash("sha256").update(`fictional-card-${seeker}`).digest("hex");
export interface Fixture {
  db: Connection;
  expected: Awaited<ReturnType<typeof referenceMetadata>>;
  apply: () => Promise<void>;
  connect: () => Promise<Connection>;
}
interface ActorRow extends RowDataPacket { canonicalPersonId: number }
interface UsageRow extends RowDataPacket { used: number }
interface ReplayRow extends RowDataPacket { id: number; cardTokenHash: string; catalogJobId: number }

export async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  // Intentionally FIRST: absent 0131 is an honest file-not-found red, before ANY connection.
  const sql = readFileSync(new URL("../drizzle/deploy/0131_open_to_referrals.sql", import.meta.url), "utf8");
  if (!sql.trim()) throw new Error("0131 must contain the real migration SQL");
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("OPEN migration proof refuses a non-local database; only localhost/127.0.0.1 are permitted");
  }
  // Resolve localhost to loopback explicitly; never connect to the URL's source schema.
  const options = { host: "127.0.0.1", port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, timezone: "Z" };
  const database = `sw_open_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  const connections: Connection[] = [];
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    const connect = async () => {
      const db = await mysql.createConnection({ ...options, database });
      connections.push(db);
      await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
      await db.query("SET SESSION innodb_lock_wait_timeout=5");
      return db;
    };
    const db = await connect();
    // Minimal signed-INT parents, not production identities/business state. Aliases -10/-11
    // belong to ONE person (-1); negative IDs prove compatibility with existing signed keys.
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY,preserved VARBINARY(16) NOT NULL) ENGINE=InnoDB; CREATE TABLE users (id INT NOT NULL PRIMARY KEY,canonicalPersonId INT NOT NULL,preserved VARBINARY(16) NOT NULL,FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT) ENGINE=InnoDB; CREATE TABLE companies (id INT NOT NULL PRIMARY KEY,preserved VARBINARY(16) NOT NULL) ENGINE=InnoDB; CREATE TABLE catalogJobs (id INT NOT NULL PRIMARY KEY,companyId INT NOT NULL,preserved VARBINARY(16) NOT NULL) ENGINE=InnoDB; CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY,preserved VARBINARY(16) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (-1,0x00FF01),(1,0x01),(2,0x02),(3,0x03),(4,0x04),(5,0x05),(6,0x06),(7,0x07); INSERT INTO users VALUES (-10,-1,0x00FF10),(-11,-1,0x00FF11),(101,1,0x01),(102,2,0x02),(103,3,0x03),(104,4,0x04),(105,5,0x05),(106,6,0x06),(107,7,0x07); INSERT INTO companies VALUES (-20,0x00FF20); INSERT INTO catalogJobs VALUES (-30,-20,0x00FF30); INSERT INTO referralRequests VALUES (-40,0x00FF40),(-41,0x00FF41)");
    const originalParents = await dataSnapshot(db, parents);
    const expected = await referenceMetadata(db);
    await run({ db, expected, apply: async () => { await db.query(sql); }, connect });
    expect(await dataSnapshot(db, parents), "migration must not mutate parent bytes or values").toEqual(originalParents);
  } finally {
    try { await Promise.all(connections.map(connection => connection.end())); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

export async function insertConsent(db: Connection, seeker = 1) {
  await db.execute("INSERT INTO openReferralConsents (id,canonicalPersonId,actorUserId,idempotencyKey,bodyHash,policyVersion,consent,source,jobFunction,levelBand,preferenceKind,countryCode,createdAt) VALUES (?,?,?,?,?,'v1',1,'settings','engineering','senior','region','IN',?)", [seeker, seeker, 100 + seeker, randomUUID(), "a".repeat(64), createdAt]);
}

export async function seed(db: Connection) {
  for (let seeker = 1; seeker <= 7; seeker++) {
    await insertConsent(db, seeker);
    await db.execute("INSERT INTO openReferralTargets (consentId,companyId,catalogJobId) VALUES (?,-20,-30)", [seeker]);
    await db.execute("INSERT INTO openReferralCardGrants (tokenHash,referrerPersonId,seekerPersonId,consentId,companyId,expiresAt,createdAt) VALUES (?,-1,?,?,-20,?,?)", [cardHash(seeker), seeker, seeker, "2026-12-01 12:15:00.123", createdAt]);
  }
}

export async function insertInterest(db: Connection, seeker = 1, key = randomUUID(), referrer = -1) {
  const [result] = await db.execute<ResultSetHeader>("INSERT INTO openReferralInterests (publicRef,referrerPersonId,seekerPersonId,consentId,companyId,catalogJobId,cardTokenHash,idempotencyKey,createdAt,expiresAt) VALUES (?,?,?,?,-20,-30,?,?,?,?)", [randomUUID(), referrer, seeker, seeker, cardHash(seeker), key, createdAt, expiresAt]);
  return result.insertId;
}

export async function usage(db: Connection) {
  const [rows] = await db.execute<UsageRow[]>("SELECT used FROM openReferralWeekCounters WHERE referrerPersonId=-1 AND weekStart=?", [weekStart]);
  return rows[0]?.used ?? 0;
}

// STORAGE-SEAM PROOF ONLY. This deliberately small SQL fixture demonstrates atomic
// counter/interest/outbox and replay mechanics, NOT auth, eligibility, consent freshness,
// canonical-person locking order, a runtime creator, notifications, billing or privacy.
export async function storageInterest(db: Connection, actorUserId: number, seeker: number, key = randomUUID(), afterCounterLock?: () => Promise<void>) {
  await db.beginTransaction();
  try {
    const [actors] = await db.execute<ActorRow[]>("SELECT canonicalPersonId FROM users WHERE id=?", [actorUserId]);
    const actor = actors[0];
    if (!actor) throw new Error("Missing fictional actor");
    const findReplay = async () => {
      const [rows] = await db.execute<ReplayRow[]>("SELECT id,cardTokenHash,catalogJobId FROM openReferralInterests WHERE referrerPersonId=? AND idempotencyKey=? FOR UPDATE", [actor.canonicalPersonId, key]);
      return rows[0];
    };
    const finishReplay = async (row: ReplayRow) => {
      if (row.cardTokenHash !== cardHash(seeker) || row.catalogJobId !== -30) throw new Error("storage replay binding mismatch");
      await db.commit();
      return { id: row.id, replayed: true };
    };
    // A nonlocking replay read avoids gap-locking a missing unique key before the counter.
    const [prior] = await db.execute<ReplayRow[]>("SELECT id,cardTokenHash,catalogJobId FROM openReferralInterests WHERE referrerPersonId=? AND idempotencyKey=?", [actor.canonicalPersonId, key]);
    if (prior[0]) return await finishReplay(prior[0]);
    await db.execute("INSERT INTO openReferralWeekCounters (referrerPersonId,weekStart,used) VALUES (?,?,0) ON DUPLICATE KEY UPDATE used=used", [actor.canonicalPersonId, weekStart]);
    const [counters] = await db.execute<UsageRow[]>("SELECT used FROM openReferralWeekCounters WHERE referrerPersonId=? AND weekStart=? FOR UPDATE", [actor.canonicalPersonId, weekStart]);
    if (afterCounterLock) await afterCounterLock();
    const replay = await findReplay(); // Current locking read after a concurrent winner committed.
    if (replay) return await finishReplay(replay);
    const counter = counters[0];
    if (!counter) throw new Error("Missing storage counter");
    if (counter.used >= 5) throw new Error("storage weekly cap");
    await db.execute("UPDATE openReferralWeekCounters SET used=used+1 WHERE referrerPersonId=? AND weekStart=?", [actor.canonicalPersonId, weekStart]);
    const id = await insertInterest(db, seeker, key, actor.canonicalPersonId);
    await db.execute("INSERT INTO openReferralOutbox (eventKey,eventName,consentId,interestId,createdAt) VALUES (?,'interest_created',?,?,?)", [`interest-created:${id}`, seeker, id, createdAt]);
    await db.commit();
    return { id, replayed: false };
  } catch (error) {
    await db.rollback();
    throw error;
  }
}
