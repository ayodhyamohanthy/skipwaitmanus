// OUTCOME-storage (D-426): real MySQL 8 proof of durable participant reports,
// request-locked authorization, replay, corrections and private company counts.
// Each test gets its own throwaway database with migration 0145 applied as shipped
// plus the minimal parent tables the store reads and locks.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { loadCompanyOutcomes } from "../server/companyOutcomeCounts";
import type { OutcomeDatabase } from "../server/referralOutcomeEligibility";
import { createReferralOutcomeStore } from "../server/referralOutcomeStore";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { referralOutcomeWriteSchema, type ReferralOutcomeWrite } from "../shared/referralOutcomes";

const migration = readFileSync(new URL("../drizzle/deploy/0145_referral_outcomes.sql", import.meta.url), "utf8");
const NOW = new Date("2026-12-10T12:00:00.000Z");
const op = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const writeInput = (patch: Partial<ReferralOutcomeWrite> = {}) => referralOutcomeWriteSchema.parse({
  operationId: op(1), expectedRevision: 0, value: "interview", shareWithPartner: false, includeInCompanyCounts: false, ...patch,
});

const PARENT_DDL = [
  `CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT FALSE,
    email VARCHAR(320) NULL, role ENUM('user','admin') NOT NULL DEFAULT 'user',
    CONSTRAINT users_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE jobs (id INT NOT NULL PRIMARY KEY, company VARCHAR(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, jobId INT NOT NULL, jobSeekerId INT NOT NULL, referrerId INT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending', revision INT NOT NULL DEFAULT 0) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE referralTransitionEvents (id INT NOT NULL PRIMARY KEY, referralRequestId INT NOT NULL, action VARCHAR(40) NOT NULL,
    resultingStatus VARCHAR(32) NOT NULL, actorUserId INT NOT NULL,
    CONSTRAINT rte_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, slug VARCHAR(48) NOT NULL UNIQUE, status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL UNIQUE, isPrimary BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE tokenTransactions (id INT NOT NULL PRIMARY KEY, amount INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE notifications (id INT NOT NULL PRIMARY KEY, body VARCHAR(120) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE planCreditGrants (id INT NOT NULL PRIMARY KEY, credits INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

async function withDatabase(run: (context: { pool: Pool; db: OutcomeDatabase; connect: () => Promise<PoolConnection> }) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Outcome store proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: false,
    supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000,
  };
  const admin = await mysql.createConnection(options);
  const databaseName = `sw_outcome_${randomUUID().replaceAll("-", "")}`;
  const pools: Pool[] = [];
  const connections: PoolConnection[] = [];
  try {
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    const pool = mysql.createPool({ ...options, database: databaseName, connectionLimit: 6, timezone: "Z" });
    pools.push(pool);
    for (const statement of PARENT_DDL) await pool.query(statement);
    await pool.query(migration);
    await pool.query("SET time_zone='+00:00'");
    await run({
      pool,
      db: drizzle(pool) as unknown as OutcomeDatabase,
      connect: async () => {
        const connection = await pool.getConnection();
        connections.push(connection);
        return connection;
      },
    });
  } finally {
    for (const connection of connections) connection.release();
    for (const created of pools) await created.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``);
    await admin.end();
  }
}

async function seedPrivate(pool: Pool) {
  await pool.query("INSERT INTO canonicalPeople (id, suspended) VALUES (7,0),(8,0),(9,0)");
  await pool.query("INSERT INTO users (id, canonicalPersonId, email, role) VALUES (11,7,'seeker@example.test','user'),(12,7,'alias@example.test','user'),(21,8,'referrer@acme.test','user'),(22,8,'referrer.alias@acme.test','user'),(31,9,'outsider@example.test','user')");
  await pool.query("INSERT INTO jobs (id, company) VALUES (5, 'acme.test')");
  await pool.query("INSERT INTO companies (id, slug, status) VALUES (1,'acme','listed')");
  await pool.query("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (1,'acme.test',1)");
  await pool.query("INSERT INTO referralRequests (id, jobId, jobSeekerId, referrerId, status, revision) VALUES (19,5,11,21,'approved',4)");
  await pool.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (29,19,'approve','approved',21),(35,19,'progress','intro_made',21)");
  await pool.query("INSERT INTO tokenTransactions (id, amount) VALUES (1, 500)");
  await pool.query("INSERT INTO notifications (id, body) VALUES (1, 'sentinel')");
  await pool.query("INSERT INTO planCreditGrants (id, credits) VALUES (1, 3)");
}

test("private reports authorize aliases, keep partner sharing explicit, replay immutable results and never touch lifecycle or money rows", async () => {
  await withDatabase(async ({ pool, db }) => {
    await seedPrivate(pool);
    const store = createReferralOutcomeStore({ database: async () => db });
    const rowCount = async () => Number(((await pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports"))[0] as Array<{ n: number }>)[0]?.n ?? 0);

    const first = await store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(1), shareWithPartner: true }) });
    expect(first).toEqual({
      ok: true,
      result: { report: { value: "interview", revision: 1, updatedAt: NOW.toISOString(), shareWithPartner: true, includeInCompanyCounts: false }, revision: 1, replayed: false },
    });
    expect(await rowCount()).toBe(1);
    const [stored] = await pool.query("SELECT reporterRole, operationId, bodyHash, shareWithPartner, includeInCompanyCounts FROM referralOutcomeReports") as unknown as [Array<{ reporterRole: string; operationId: string; bodyHash: string; shareWithPartner: number; includeInCompanyCounts: number }>];
    expect(stored[0]).toMatchObject({ reporterRole: "seeker", operationId: op(1), shareWithPartner: 1, includeInCompanyCounts: 0 });

    // Exact replay after the current authorization returns the immutable original result.
    await expect(store.write({ requestId: 19, actorUserId: 11, now: new Date("2026-12-11T00:00:00.000Z"), input: writeInput({ operationId: op(1), shareWithPartner: true }) }))
      .resolves.toEqual({ ok: true, result: { report: { value: "interview", revision: 1, updatedAt: NOW.toISOString(), shareWithPartner: true, includeInCompanyCounts: false }, revision: 1, replayed: true } });
    expect(await rowCount()).toBe(1);

    await expect(store.read({ requestId: 19, actorUserId: 21, referrerSessionFresh: true })).resolves.toEqual({
      ok: true,
      state: { own: null, partner: { value: "interview", updatedAt: NOW.toISOString() }, revision: 0, canReport: true },
    });
    await expect(store.read({ requestId: 19, actorUserId: 21 })).resolves.toEqual({ ok: false, error: "work_email_code_required" });
    await expect(store.write({ requestId: 19, actorUserId: 21, now: NOW, input: writeInput({ operationId: op(5) }) }))
      .resolves.toEqual({ ok: false, error: "work_email_code_required" });
    await expect(store.read({ requestId: 19, actorUserId: 12 })).resolves.toEqual({
      ok: true,
      state: { own: { value: "interview", revision: 1, updatedAt: NOW.toISOString(), shareWithPartner: true, includeInCompanyCounts: false }, partner: null, revision: 1, canReport: true },
    });
    await expect(store.read({ requestId: 19, actorUserId: 31 })).resolves.toEqual({ ok: false, error: "not_available" });

    // Changed body on the same operation conflicts; stale expected revision reports only the current revision.
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(1), value: "offer", shareWithPartner: true }) }))
      .resolves.toEqual({ ok: false, error: "operation_conflict" });
    await expect(store.write({ requestId: 19, actorUserId: 12, now: NOW, input: writeInput({ operationId: op(1), shareWithPartner: true }) }))
      .resolves.toEqual({ ok: false, error: "operation_conflict" });
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(2), expectedRevision: 0 }) }))
      .resolves.toEqual({ ok: false, error: "revision_conflict", revision: 1 });
    expect(await rowCount()).toBe(1);

    // Correction hides the partner value; removal appends a tombstone; replay never reactivates old sharing.
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(3), expectedRevision: 1, value: "offer" }) }))
      .resolves.toMatchObject({ ok: true, result: { revision: 2, replayed: false, report: { value: "offer", revision: 2, shareWithPartner: false } } });
    await expect(store.read({ requestId: 19, actorUserId: 21, referrerSessionFresh: true })).resolves.toEqual({
      ok: true, state: { own: null, partner: null, revision: 0, canReport: true },
    });
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(4), expectedRevision: 2, value: null, shareWithPartner: false }) }))
      .resolves.toEqual({ ok: true, result: { report: null, revision: 3, replayed: false } });
    await expect(store.read({ requestId: 19, actorUserId: 12 })).resolves.toEqual({
      ok: true, state: { own: null, partner: null, revision: 3, canReport: true },
    });
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(1), shareWithPartner: true }) }))
      .resolves.toMatchObject({ ok: true, result: { replayed: true, revision: 1, report: { value: "interview", revision: 1, shareWithPartner: true } } });
    await expect(store.read({ requestId: 19, actorUserId: 21, referrerSessionFresh: true })).resolves.toEqual({
      ok: true, state: { own: null, partner: null, revision: 0, canReport: true },
    });

    // Referrer has an independent revision and may share privately, never contribute the seeker's result.
    await expect(store.write({ requestId: 19, actorUserId: 21, referrerSessionFresh: true, now: NOW, input: writeInput({ operationId: op(5), value: "no_news", shareWithPartner: true }) }))
      .resolves.toMatchObject({ ok: true, result: { revision: 1, report: { value: "no_news", revision: 1 } } });
    await expect(store.write({ requestId: 19, actorUserId: 21, referrerSessionFresh: true, now: NOW, input: writeInput({ operationId: op(6), expectedRevision: 1, value: "referred", includeInCompanyCounts: true }) }))
      .resolves.toEqual({ ok: false, error: "invalid_input" });

    // A linked alias acts as the same canonical person and shares that person's revision stream.
    await expect(store.write({ requestId: 19, actorUserId: 12, now: NOW, input: writeInput({ operationId: op(7), expectedRevision: 3, value: "referred", includeInCompanyCounts: true }) }))
      .resolves.toMatchObject({ ok: true, result: { revision: 4, report: { value: "referred", revision: 4, includeInCompanyCounts: true } } });

    // Either-way blocks between any aliases deny reads and writes.
    await pool.query("INSERT INTO userBlocks (blockerUserId, blockedUserId) VALUES (22, 12)");
    await expect(store.read({ requestId: 19, actorUserId: 11 })).resolves.toEqual({ ok: false, error: "not_available" });
    await expect(store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(8), expectedRevision: 4 }) }))
      .resolves.toEqual({ ok: false, error: "not_available" });
    await pool.query("DELETE FROM userBlocks");

    // No mutation touched lifecycle, ledger or notification rows.
    const [requestRow] = await pool.query("SELECT status, revision FROM referralRequests WHERE id=19") as unknown as [Array<{ status: string; revision: number }>];
    expect(requestRow[0]).toEqual({ status: "approved", revision: 4 });
    const [ledger] = await pool.query("SELECT amount FROM tokenTransactions WHERE id=1") as unknown as [Array<{ amount: number }>];
    expect(ledger[0]?.amount).toBe(500);
    const [notice] = await pool.query("SELECT body FROM notifications WHERE id=1") as unknown as [Array<{ body: string }>];
    expect(notice[0]?.body).toBe("sentinel");
    const [grant] = await pool.query("SELECT credits FROM planCreditGrants WHERE id=1") as unknown as [Array<{ credits: number }>];
    expect(grant[0]?.credits).toBe(3);
    expect(await rowCount()).toBe(5);
  });
});

test("concurrent writes serialize, same-operation races replay, and a duplicate across requests conflicts", async () => {
  await withDatabase(async ({ pool, db }) => {
    await pool.query("INSERT INTO canonicalPeople (id, suspended) VALUES (7,0),(8,0)");
    await pool.query("INSERT INTO users (id, canonicalPersonId, email) VALUES (11,7,'seeker@example.test'),(21,8,'referrer@acme.test')");
    await pool.query("INSERT INTO jobs (id, company) VALUES (5,'acme.test')");
    for (const [requestId, acceptId, introId, referrerId] of [[19, 29, 35, 21], [20, 129, 135, 21], [21, 229, 235, 21], [22, 329, 335, 21], [23, 429, 435, 21]] as const) {
      await pool.query(`INSERT INTO referralRequests (id, jobId, jobSeekerId, referrerId, status) VALUES (${requestId},5,11,${referrerId},'approved')`);
      await pool.query(`INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (${acceptId},${requestId},'approve','approved',${referrerId}),(${introId},${requestId},'progress','intro_made',${referrerId})`);
    }
    const store = createReferralOutcomeStore({ database: async () => db });
    const [a, b] = await Promise.all([
      store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(11), value: "interview" }) }),
      store.write({ requestId: 19, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(12), value: "offer" }) }),
    ]);
    const outcomes = [a, b];
    expect(outcomes.filter(result => result.ok)).toHaveLength(1);
    expect(outcomes.filter(result => !result.ok && result.error === "revision_conflict")).toEqual([{ ok: false, error: "revision_conflict", revision: 1 }]);

    const sameInput = writeInput({ operationId: op(13), value: "hired" });
    const [first, second] = await Promise.all([
      store.write({ requestId: 20, actorUserId: 11, now: NOW, input: sameInput }),
      store.write({ requestId: 20, actorUserId: 11, now: NOW, input: sameInput }),
    ]);
    for (const result of [first, second]) expect(result).toMatchObject({ ok: true, result: { revision: 1 } });
    expect([first, second].filter(result => result.ok && result.result.replayed)).toHaveLength(1);

    const [seeker, referrer] = await Promise.all([
      store.write({ requestId: 21, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(14) }) }),
      store.write({ requestId: 21, actorUserId: 21, referrerSessionFresh: true, now: NOW, input: writeInput({ operationId: op(15), shareWithPartner: true }) }),
    ]);
    expect(seeker).toMatchObject({ ok: true, result: { revision: 1 } });
    expect(referrer).toMatchObject({ ok: true, result: { revision: 1 } });

    const crossA = store.write({ requestId: 21, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(16), expectedRevision: 1 }) });
    const crossB = store.write({ requestId: 22, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(16), expectedRevision: 0 }) });
    const [left, right] = await Promise.all([crossA, crossB]);
    expect([left, right].filter(result => result.ok)).toHaveLength(1);
    expect([left, right].filter(result => !result.ok && result.error === "operation_conflict")).toEqual([{ ok: false, error: "operation_conflict" }]);
    const [counts] = await pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports WHERE operationId = ?", [op(16)]) as unknown as [Array<{ n: number }>];
    expect(Number(counts[0]?.n)).toBe(1);

    // A database fault inside the transaction rolls the append back and reports unavailable.
    await pool.query("CREATE TRIGGER outcome_fail BEFORE INSERT ON referralOutcomeReports FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'");
    await expect(store.write({ requestId: 23, actorUserId: 11, now: NOW, input: writeInput({ operationId: op(17) }) }))
      .resolves.toEqual({ ok: false, error: "temporarily_unavailable" });
    await pool.query("DROP TRIGGER outcome_fail");
    await expect(store.read({ requestId: 23, actorUserId: 11 })).resolves.toEqual({
      ok: true, state: { own: null, partner: null, revision: 0, canReport: true },
    });
  });
});

test("public company counts require consent, both floors and current eligibility; lifecycle revocation removes the old epoch", async () => {
  await withDatabase(async ({ pool, db, connect }) => {
    await pool.query("INSERT INTO canonicalPeople (id, suspended) VALUES (7,0),(8,0),(9,0),(10,0),(11,0),(12,0),(13,0),(14,0)");
    await pool.query(`INSERT INTO users (id, canonicalPersonId, email) VALUES
      (101,7,'s1@example.test'),(201,8,'r1@acme.test'),(102,9,'s2@example.test'),(202,10,'r2@acme.test'),
      (103,11,'s3@example.test'),(203,12,'r3@acme.test'),(104,13,?), (204,14,?)`, [SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]);
    await pool.query("INSERT INTO jobs (id, company) VALUES (5,'acme.test'),(6,'other.test')");
    await pool.query("INSERT INTO companies (id, slug, status) VALUES (1,'acme','listed'),(2,'hidden-co','hidden')");
    await pool.query("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (1,'acme.test',1),(2,'hidden.test',1)");
    await pool.query("INSERT INTO tokenTransactions (id, amount) VALUES (1, 700)");
    await pool.query("INSERT INTO notifications (id, body) VALUES (1, 'sentinel')");
    const pairRows = [
      [100, 300, 400, 101, 201], [101, 301, 401, 102, 202], [102, 302, 402, 103, 203], [103, 303, 403, 104, 204],
    ] as const;
    for (const [requestId, acceptId, introId, seekerId, referrerId] of pairRows) {
      await pool.query(`INSERT INTO referralRequests (id, jobId, jobSeekerId, referrerId, status, revision) VALUES (${requestId},5,${seekerId},${referrerId},'approved',7)`);
      await pool.query(`INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (${acceptId},${requestId},'approve','approved',${referrerId}),(${introId},${requestId},'progress','intro_made',${referrerId})`);
    }
    const store = createReferralOutcomeStore({ database: async () => db });
    for (let index = 0; index < 4; index += 1) {
      const [, , , seekerId] = pairRows[index]!;
      await expect(store.write({
        requestId: 100 + index, actorUserId: seekerId, now: NOW,
        input: writeInput({ operationId: op(20 + index), includeInCompanyCounts: true, value: "interview" }),
      })).resolves.toMatchObject({ ok: true, result: { revision: 1 } });
    }
    // The sandbox pair wrote a private report but is excluded from public counts.
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({
      counts: [{ value: "interview", count: 3 }], asOf: "2026-12-10",
    });
    await expect(loadCompanyOutcomes({ slug: "hidden-co", nowMs: NOW.getTime(), db })).resolves.toBeNull();
    await expect(loadCompanyOutcomes({ slug: "missing", nowMs: NOW.getTime(), db })).resolves.toBeNull();

    // Revoking consent drops to two seekers and suppresses the whole bucket.
    await expect(store.write({ requestId: 101, actorUserId: 102, now: NOW, input: writeInput({ operationId: op(30), expectedRevision: 1, includeInCompanyCounts: false }) }))
      .resolves.toMatchObject({ ok: true, result: { revision: 2 } });
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({ counts: [], asOf: "2026-12-10" });
    await expect(store.write({ requestId: 101, actorUserId: 102, now: NOW, input: writeInput({ operationId: op(31), expectedRevision: 2, includeInCompanyCounts: true }) }))
      .resolves.toMatchObject({ ok: true, result: { revision: 3 } });
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({
      counts: [{ value: "interview", count: 3 }], asOf: "2026-12-10",
    });

    // A block between participants removes that contribution on the next read.
    await pool.query("INSERT INTO userBlocks (blockerUserId, blockedUserId) VALUES (202, 102)");
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({ counts: [], asOf: "2026-12-10" });
    await pool.query("DELETE FROM userBlocks");
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({
      counts: [{ value: "interview", count: 3 }], asOf: "2026-12-10",
    });

    // A concurrent lifecycle step-back locks the request row, revokes the old epoch and blocks the racing write.
    const blocker = await connect();
    await blocker.beginTransaction();
    await blocker.query("SELECT id FROM referralRequests WHERE id=100 FOR UPDATE");
    await blocker.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (450,100,'step_back','pending',201)");
    await blocker.query("UPDATE referralRequests SET status='pending' WHERE id=100");
    const pendingWrite = store.write({ requestId: 100, actorUserId: 101, now: NOW, input: writeInput({ operationId: op(40), expectedRevision: 1, value: "offer" }) });
    await new Promise(resolve => setTimeout(resolve, 100));
    await blocker.commit();
    blocker.release();
    await expect(pendingWrite).resolves.toEqual({ ok: false, error: "not_available" });
    await expect(store.read({ requestId: 100, actorUserId: 101 })).resolves.toEqual({ ok: false, error: "not_available" });
    await expect(store.write({ requestId: 100, actorUserId: 101, now: NOW, input: writeInput({ operationId: op(20), includeInCompanyCounts: true }) }))
      .resolves.toEqual({ ok: false, error: "not_available" });
    await expect(loadCompanyOutcomes({ slug: "acme", nowMs: NOW.getTime(), db })).resolves.toEqual({ counts: [], asOf: "2026-12-10" });

    const [requestRow] = await pool.query("SELECT status, revision FROM referralRequests WHERE id=101") as unknown as [Array<{ status: string; revision: number }>];
    expect(requestRow[0]).toEqual({ status: "approved", revision: 7 });
    const [ledger] = await pool.query("SELECT amount FROM tokenTransactions WHERE id=1") as unknown as [Array<{ amount: number }>];
    expect(ledger[0]?.amount).toBe(700);
    const [notice] = await pool.query("SELECT body FROM notifications WHERE id=1") as unknown as [Array<{ body: string }>];
    expect(notice[0]?.body).toBe("sentinel");
    await expect(loadCompanyOutcomes({ slug: "acme", db: null })).rejects.toThrow("unavailable");
  });
});
