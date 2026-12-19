// OUTCOME-qa (D-426, packet §7): composed HTTP proof of private participant
// reports, replay/corrections, consent and company count floors on a real
// isolated MySQL 8 database with migration 0145 applied as shipped. Identity
// headers are fixtures; Express, auth/session gate, routes, store, projection
// and schema are real. No production account, switch or activation is used.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import express, { type Request } from "express";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import request from "supertest";
import { expect, test } from "playwright/test";
import { loadCompanyOutcomes } from "../server/companyOutcomeCounts";
import { createReferralOutcomeStore, type ReferralOutcomeStore } from "../server/referralOutcomeStore";
import {
  createReferralOutcomeFeatureGate, registerReferralOutcomeRoutes, type ReferralOutcomeRouteDeps,
} from "../server/referralOutcomeRoutes";
import type { OutcomeDatabase } from "../server/referralOutcomeEligibility";
import { createMemoryStepUpStore } from "../server/referrerStepUp";
import type { GateIdentity, ReferrerSessionGateDeps } from "../server/referrerSessionGate";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";

const migration = readFileSync(new URL("../drizzle/deploy/0145_referral_outcomes.sql", import.meta.url), "utf8");
const op = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const LONG_COMPANY = "Acme Outcomes International Long Synthetic Company Label Zq9Canary0123456789 Holdco";
const CANARY_EMAIL = "outcome-canary-zq9@example.test";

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
  `CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, slug VARCHAR(48) NOT NULL UNIQUE, name VARCHAR(255) NOT NULL,
    status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL UNIQUE, isPrimary BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE tokenTransactions (id INT NOT NULL PRIMARY KEY, amount INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE notifications (id INT NOT NULL PRIMARY KEY, body VARCHAR(120) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE planCreditGrants (id INT NOT NULL PRIMARY KEY, credits INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

type Fixture = {
  pool: Pool; db: OutcomeDatabase; app: express.Express;
  state: { enabled: boolean; now: number; failCounts: boolean; identityReads: number; companyReads: number; failRead: boolean };
};

function makeFixture(pool: Pool): Fixture {
  const db = drizzle(pool) as unknown as OutcomeDatabase;
  const state = { enabled: true, now: Date.now(), failCounts: false, identityReads: 0, companyReads: 0, failRead: false };
  const gateDeps: ReferrerSessionGateDeps = {
    store: createMemoryStepUpStore(), verifySessionCookie: async () => null,
    getAccountByOpenId: async () => undefined, getProfile: async () => undefined,
  };
  const store: ReferralOutcomeStore = createReferralOutcomeStore({ database: async () => (state.failRead ? null : db) });
  const deps: ReferralOutcomeRouteDeps = {
    enabled: () => state.enabled,
    resolveIdentity: async (req: Request): Promise<GateIdentity | undefined> => {
      state.identityReads += 1;
      const raw = req.header("x-outcome-actor");
      if (!raw) return undefined;
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) return undefined;
      return req.header("x-outcome-fresh") === "1"
        ? { account: { id, openId: `fixture_${id}` }, sessionAmr: "work_email_otp" }
        : { account: { id, openId: `fixture_${id}` } };
    },
    store,
    readCompanyOutcomes: async slug => {
      state.companyReads += 1;
      if (state.failCounts) throw new Error("outcome store canary Zq9CanaryStoreDown");
      return loadCompanyOutcomes({ slug, db, nowMs: state.now });
    },
    gate: async () => gateDeps,
    rateLimitMax: 1000,
  };
  const app = express();
  app.use(createReferralOutcomeFeatureGate(() => state.enabled));
  app.use(express.json());
  registerReferralOutcomeRoutes(app, deps);
  return { pool, db, app, state };
}

async function withDatabase(run: (f: Fixture) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("OUTCOME QA requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: false,
    supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000,
  };
  const admin = await mysql.createConnection(options);
  const databaseName = `sw_outcome_qa_${randomUUID().replaceAll("-", "")}`;
  let pool: Pool | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    pool = mysql.createPool({ ...options, database: databaseName, connectionLimit: 8, timezone: "Z" });
    for (const statement of PARENT_DDL) await pool.query(statement);
    await pool.query(migration);
    await pool.query("SET time_zone='+00:00'");
    await pool.query(
      `INSERT INTO companies (id, slug, name, status) VALUES
       (1,'acme-outcomes',?,'listed'),(2,'floor-outcomes','Floor Outcomes Synthetic','listed'),
       (3,'hidden-outcomes','Hidden Outcomes Synthetic','hidden'),(4,'threshold-outcomes','Threshold Outcomes Synthetic','listed')`,
      [LONG_COMPANY],
    );
    await pool.query(`INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES
      (1,'acme-outcomes.test',1),(2,'floor-outcomes.test',1),(3,'hidden.test',1),(4,'threshold-outcomes.test',1)`);
    await pool.query(`INSERT INTO jobs (id, company) VALUES
      (1,'acme-outcomes.test'),(2,'floor-outcomes.test'),(3,'hidden.test'),(4,'threshold-outcomes.test')`);
    await pool.query("INSERT INTO tokenTransactions (id, amount) VALUES (1, 900)");
    await pool.query("INSERT INTO planCreditGrants (id, credits) VALUES (1, 5)");
    await pool.query("INSERT INTO notifications (id, body) VALUES (1, 'sentinel')");
    await run(makeFixture(pool));
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``);
      await admin.end();
    }
  }
}

async function nextId(pool: Pool, table: "canonicalPeople" | "users" | "referralRequests" | "referralTransitionEvents"): Promise<number> {
  const [rows] = await pool.query(`SELECT COALESCE(MAX(id), 0) AS n FROM \`${table}\``) as unknown as [Array<{ n: number }>];
  const current = Number(rows[0]?.n ?? 0);
  return table === "referralRequests" ? current + 1 : current + 10;
}
async function insertPerson(pool: Pool, suspended = false): Promise<number> {
  const id = await nextId(pool, "canonicalPeople");
  await pool.query("INSERT INTO canonicalPeople (id, suspended) VALUES (?,?)", [id, suspended ? 1 : 0]);
  return id;
}
async function insertUser(pool: Pool, personId: number | null, email: string, options: { suspended?: boolean; role?: string } = {}): Promise<number> {
  const id = await nextId(pool, "users");
  await pool.query("INSERT INTO users (id, canonicalPersonId, suspended, email, role) VALUES (?,?,?,?,?)", [
    id, personId, options.suspended ? 1 : 0, email, options.role ?? "user",
  ]);
  return id;
}
type Account = { user: number; person: number };
async function insertAccount(pool: Pool, email: string, options: { suspended?: boolean; personSuspended?: boolean; noIdentity?: boolean } = {}): Promise<Account> {
  const person = await insertPerson(pool, options.personSuspended);
  const user = await insertUser(pool, options.noIdentity ? null : person, email, { suspended: options.suspended });
  return { user, person };
}
type Pair = { requestId: number; acceptEventId: number; seeker: Account; seekerUser: number; referrer: Account; referrerUser: number };
async function insertRequest(pool: Pool, input: { jobId: number; seekerUser: number; referrerUser: number; referred?: boolean }): Promise<{ requestId: number; acceptEventId: number }> {
  const requestId = await nextId(pool, "referralRequests");
  const acceptEventId = await nextId(pool, "referralTransitionEvents");
  await pool.query("INSERT INTO referralRequests (id, jobId, jobSeekerId, referrerId, status, revision) VALUES (?,?,?,?,'approved',7)", [
    requestId, input.jobId, input.seekerUser, input.referrerUser,
  ]);
  await pool.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (?,?,'approve','approved',?)", [
    acceptEventId, requestId, input.referrerUser,
  ]);
  if (input.referred !== false) {
    await pool.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (?,?,'progress','intro_made',?)", [
      acceptEventId + 1, requestId, input.referrerUser,
    ]);
  }
  return { requestId, acceptEventId };
}
async function insertPair(pool: Pool, input: {
  jobId: number; prefix: string; seekerEmail?: string; referrerEmail?: string;
  seeker?: Account; referrer?: Account; noIdentity?: boolean; referred?: boolean;
  seekerSuspended?: boolean; referrerSuspended?: boolean; seekerPersonSuspended?: boolean;
}): Promise<Pair> {
  const seekerAccount = input.seeker ?? await insertAccount(pool, input.seekerEmail ?? `${input.prefix}.seeker@example.test`, {
    noIdentity: input.noIdentity, suspended: input.seekerSuspended, personSuspended: input.seekerPersonSuspended,
  });
  const referrerAccount = input.referrer ?? await insertAccount(pool, input.referrerEmail ?? `${input.prefix}.referrer@acme-outcomes.test`, {
    suspended: input.referrerSuspended,
  });
  const { requestId, acceptEventId } = await insertRequest(pool, {
    jobId: input.jobId, seekerUser: seekerAccount.user, referrerUser: referrerAccount.user, referred: input.referred,
  });
  return { requestId, acceptEventId, seeker: seekerAccount, seekerUser: seekerAccount.user, referrer: referrerAccount, referrerUser: referrerAccount.user };
}

const writeBody = (patch: Partial<{ operationId: string; expectedRevision: number; value: string | null; shareWithPartner: boolean; includeInCompanyCounts: boolean }> = {}) => ({
  operationId: op(1), expectedRevision: 0, value: "interview", shareWithPartner: false, includeInCompanyCounts: false, ...patch,
});
const actor = (req: request.Test, userId: number, fresh = true) => req
  .set("sec-fetch-site", "same-origin").set("x-outcome-actor", String(userId)).set("x-outcome-fresh", fresh ? "1" : "0");
const getOutcome = (f: Fixture, requestId: number, userId: number, fresh = true) => actor(request(f.app).get(`/api/company-referrals/${requestId}/outcomes`), userId, fresh);
const putOutcome = (f: Fixture, requestId: number, userId: number, body: unknown, fresh = true) => actor(request(f.app).put(`/api/company-referrals/${requestId}/outcomes`), userId, fresh).send(body as object);
const getCounts = (f: Fixture, slug: string, query = "") => request(f.app).get(`/api/companies/${slug}/outcomes${query}`);
const asOfOf = (f: Fixture) => new Date(f.state.now).toISOString().slice(0, 10);

test.describe("referral outcomes composed HTTP and MySQL", () => {
  test("private actors stay independent, aliases share one person, replay is immutable, and money/lifecycle rows never change", async () => {
    await withDatabase(async f => {
      const pair = await insertPair(f.pool, { jobId: 1, prefix: "private", seekerEmail: CANARY_EMAIL });
      const outsider = await insertPair(f.pool, { jobId: 1, prefix: "outsider" });
      const aliasId = await insertUser(f.pool, pair.seeker.person, "private.alias@example.test");
      const snapshot = async () => ({
        request: (await f.pool.query("SELECT status, revision FROM referralRequests WHERE id=?", [pair.requestId]))[0],
        ledger: (await f.pool.query("SELECT amount FROM tokenTransactions WHERE id=1"))[0],
        grants: (await f.pool.query("SELECT credits FROM planCreditGrants WHERE id=1"))[0],
        notices: (await f.pool.query("SELECT body FROM notifications WHERE id=1"))[0],
        events: (await f.pool.query("SELECT COUNT(*) AS n FROM referralTransitionEvents WHERE referralRequestId=?", [pair.requestId]))[0],
      });
      const before = await snapshot();

      // Signed out, visitor and outsider are neutral; the participant sees the empty state without caching.
      expect((await request(f.app).get(`/api/company-referrals/${pair.requestId}/outcomes`)).status).toBe(401);
      expect((await getOutcome(f, pair.requestId, outsider.seekerUser)).status).toBe(404);
      const initial = await getOutcome(f, pair.requestId, pair.seekerUser);
      expect(initial.status).toBe(200);
      expect(initial.headers["cache-control"]).toBe("private, no-store");
      expect(initial.body).toEqual({ own: null, partner: null, revision: 0, canReport: true });

      // A linked alias is the same canonical person: one revision stream, one stored reporter person.
      const first = await putOutcome(f, pair.requestId, aliasId, writeBody({ operationId: op(1), value: "interview", shareWithPartner: false }));
      expect(first.status).toBe(200);
      expect(first.headers["cache-control"]).toBe("private, no-store");
      expect(first.body).toMatchObject({ revision: 1, replayed: false, report: { value: "interview", revision: 1, shareWithPartner: false, includeInCompanyCounts: false } });
      expect((await getOutcome(f, pair.requestId, pair.seekerUser)).body).toMatchObject({ own: { value: "interview", revision: 1 }, partner: null, revision: 1 });
      expect((await f.pool.query("SELECT reporterPersonId, actorUserId, revision FROM referralOutcomeReports WHERE requestId=?", [pair.requestId]))[0]).toEqual([
        { reporterPersonId: pair.seeker.person, actorUserId: aliasId, revision: 1 },
      ]);

      // Sharing is opt-in; the partner response has only value and updatedAt.
      expect((await getOutcome(f, pair.requestId, pair.referrerUser)).body).toEqual({ own: null, partner: null, revision: 0, canReport: true });
      const second = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(2), expectedRevision: 1, value: "interview", shareWithPartner: true }));
      expect(second.body).toMatchObject({ revision: 2, report: { shareWithPartner: true } });
      const shared = await getOutcome(f, pair.requestId, pair.referrerUser);
      expect(shared.status).toBe(200);
      expect(shared.headers["cache-control"]).toBe("private, no-store");
      expect(Object.keys(shared.body).sort()).toEqual(["canReport", "own", "partner", "revision"]);
      expect(Object.keys(shared.body.partner).sort()).toEqual(["updatedAt", "value"]);
      expect(shared.body.partner.value).toBe("interview");

      // Exact replay returns the immutable original receipt; changed body conflicts; stale revision exposes only the caller's revision.
      const replay = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(2), expectedRevision: 1, value: "interview", shareWithPartner: true }));
      expect(replay.status).toBe(200);
      expect(replay.body).toMatchObject({ revision: 2, replayed: true, report: { shareWithPartner: true } });
      expect((await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(2), expectedRevision: 1, value: "offer", shareWithPartner: true }))).body).toEqual({ error: "operation_conflict" });
      const stale = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(3), expectedRevision: 0, value: "offer" }));
      expect(stale.status).toBe(409);
      expect(stale.body).toEqual({ error: "revision_conflict", revision: 2 });
      expect(stale.text).not.toMatch(/seeker@|canary|personId|actorUserId/i);

      // The referrer needs the actor-specific work-email proof, then has an independent revision and never controls public company consent.
      const staleReferrer = await getOutcome(f, pair.requestId, pair.referrerUser, false);
      expect(staleReferrer.status).toBe(403);
      expect(staleReferrer.body).toEqual({ error: "work_email_code_required" });
      expect((await putOutcome(f, pair.requestId, pair.referrerUser, writeBody({ operationId: op(10), value: "no_news" }), false)).status).toBe(403);
      const referrerWrite = await putOutcome(f, pair.requestId, pair.referrerUser, writeBody({ operationId: op(10), value: "no_news", shareWithPartner: true }));
      expect(referrerWrite.status).toBe(200);
      expect(referrerWrite.body).toMatchObject({ revision: 1, report: { value: "no_news", revision: 1, shareWithPartner: true, includeInCompanyCounts: false } });
      const referrerPublish = await putOutcome(f, pair.requestId, pair.referrerUser, writeBody({ operationId: op(11), expectedRevision: 1, value: "interview", includeInCompanyCounts: true }));
      expect(referrerPublish.status).toBe(400);
      expect(referrerPublish.body).toEqual({ error: "invalid_input" });
      expect((await getOutcome(f, pair.requestId, pair.seekerUser)).body).toMatchObject({ own: { value: "interview", revision: 2 }, partner: { value: "no_news" }, revision: 2 });
      expect((await getOutcome(f, pair.requestId, pair.referrerUser)).body.revision).toBe(1);

      // Correction can move backwards; removal appends a tombstone; replaying an old operation cannot restore sharing.
      expect((await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(4), expectedRevision: 2, value: "referred", shareWithPartner: false }))).body).toMatchObject({ revision: 3, report: { value: "referred", shareWithPartner: false } });
      expect((await getOutcome(f, pair.requestId, pair.referrerUser)).body.partner).toBeNull();
      expect((await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(5), expectedRevision: 3, value: null, shareWithPartner: false }))).body).toEqual({ report: null, revision: 4, replayed: false });
      expect((await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(2), expectedRevision: 1, value: "interview", shareWithPartner: true }))).body).toMatchObject({ revision: 2, replayed: true });
      expect((await getOutcome(f, pair.requestId, pair.seekerUser)).body).toMatchObject({ own: null, partner: { value: "no_news" }, revision: 4, canReport: true });
      expect((await getOutcome(f, pair.requestId, pair.referrerUser)).body.partner).toBeNull();

      // Either-way blocks deny reads, writes and replays with a neutral 404.
      await f.pool.query("INSERT INTO userBlocks (blockerUserId, blockedUserId) VALUES (?,?)", [pair.referrerUser, aliasId]);
      expect((await getOutcome(f, pair.requestId, pair.seekerUser)).status).toBe(404);
      expect((await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(2), expectedRevision: 1, value: "interview", shareWithPartner: true }))).status).toBe(404);
      expect((await getOutcome(f, pair.requestId, pair.referrerUser)).status).toBe(404);
      await f.pool.query("DELETE FROM userBlocks");

      expect(await snapshot()).toEqual(before);
    });
  });

  test("company counts require consent, both 3-person floors, current eligibility and sandbox exclusion across 25+ deterministic records", async () => {
    await withDatabase(async f => {
      const acme: Pair[] = [];
      for (let index = 0; index < 4; index += 1) acme.push(await insertPair(f.pool, { jobId: 1, prefix: `acme${index}` }));
      const offerPair = await insertPair(f.pool, { jobId: 1, prefix: "offer" });
      const noNewsPair = await insertPair(f.pool, { jobId: 1, prefix: "nonews" });
      const privatePair = await insertPair(f.pool, { jobId: 1, prefix: "private" });
      const suspendedPair = await insertPair(f.pool, { jobId: 1, prefix: "suspended" });
      const blockedPair = await insertPair(f.pool, { jobId: 1, prefix: "blocked" });
      const sandboxPair = await insertPair(f.pool, {
        jobId: 1, prefix: "sandbox", seekerEmail: SANDBOX_SEEKER_EMAIL, referrerEmail: SANDBOX_REFERRER_EMAIL,
      });
      const oldPair = await insertPair(f.pool, { jobId: 1, prefix: "epoch" });
      // Referrer floor: 3 distinct seekers, only 2 distinct accepted referrer people.
      const floorRefA = await insertAccount(f.pool, "floor.ref.a@acme-outcomes.test");
      const floorRefB = await insertAccount(f.pool, "floor.ref.b@acme-outcomes.test");
      const floorPairs = [
        await insertPair(f.pool, { jobId: 2, prefix: "floor1", referrer: floorRefA }),
        await insertPair(f.pool, { jobId: 2, prefix: "floor2", referrer: floorRefB }),
        await insertPair(f.pool, { jobId: 2, prefix: "floor3", referrer: floorRefA }),
      ];
      // Seeker floor: 2 distinct seekers across 3 distinct accepted referrers.
      const thresholdSeekerA = await insertAccount(f.pool, "threshold.s1@example.test");
      const thresholdSeekerB = await insertAccount(f.pool, "threshold.s2@example.test");
      const thresholdPairs = [
        await insertPair(f.pool, { jobId: 4, prefix: "threshold1", seeker: thresholdSeekerA }),
        await insertPair(f.pool, { jobId: 4, prefix: "threshold2", seeker: thresholdSeekerA }),
        await insertPair(f.pool, { jobId: 4, prefix: "threshold3", seeker: thresholdSeekerB }),
      ];
      // 12 private filler pairs bring the deterministic record set past 25 without affecting public buckets.
      const fillers: Pair[] = [];
      for (let index = 0; index < 12; index += 1) fillers.push(await insertPair(f.pool, { jobId: 1, prefix: `filler${index}` }));

      let nextOperation = 1;
      const write = async (pair: Pair, patch: Partial<{ value: string | null; shareWithPartner: boolean; includeInCompanyCounts: boolean; expectedRevision: number }> = {}) => {
        const response = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({
          operationId: op(100 + nextOperation), value: "interview", includeInCompanyCounts: true, ...patch,
        }));
        nextOperation += 1;
        expect(response.status, `write ${response.text}`).toBe(200);
        return response.body;
      };
      for (const [index, pair] of acme.entries()) await write(pair, { value: "interview", includeInCompanyCounts: true, shareWithPartner: index === 0 });
      await write(offerPair, { value: "offer", includeInCompanyCounts: true });
      await write(noNewsPair, { value: "no_news", includeInCompanyCounts: false });
      await write(privatePair, { value: "interview", includeInCompanyCounts: false });
      await write(suspendedPair, { value: "interview", includeInCompanyCounts: true });
      await write(blockedPair, { value: "interview", includeInCompanyCounts: true });
      await write(sandboxPair, { value: "interview", includeInCompanyCounts: true });
      await write(oldPair, { value: "interview", includeInCompanyCounts: true });
      for (const pair of floorPairs) await write(pair, { value: "interview", includeInCompanyCounts: true });
      for (const pair of thresholdPairs) await write(pair, { value: "interview", includeInCompanyCounts: true });
      for (const [index, pair] of fillers.entries()) {
        await write(pair, {
          value: index % 5 === 0 ? "no_news" : (["referred", "interview", "offer", "hired"][index % 4] ?? "referred"),
          includeInCompanyCounts: false,
        });
      }
      expect((await f.pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports"))[0]).toEqual([{ n: 29 }]);

      // Initial: 7 eligible consenting interviews (4 + suspended + blocked + old); sandbox, nonconsent, no_news and below-floor offer stay out.
      const initial = await getCounts(f, "acme-outcomes");
      expect(initial.status).toBe(200);
      expect(initial.headers["cache-control"]).toBe("no-store");
      expect(initial.body).toEqual({ counts: [{ value: "interview", count: 7 }], asOf: asOfOf(f) });
      expect(initial.text).not.toContain(LONG_COMPANY);
      expect(initial.text).not.toMatch(/Zq9|@example|personId|requestId|actorUserId|no_news|"count":0|total|denominator/i);

      // Both floors suppress; hidden/missing companies 404; filters rejected.
      expect((await getCounts(f, "floor-outcomes")).body).toEqual({ counts: [], asOf: asOfOf(f) });
      expect((await getCounts(f, "threshold-outcomes")).body).toEqual({ counts: [], asOf: asOfOf(f) });
      expect((await getCounts(f, "hidden-outcomes")).status).toBe(404);
      expect((await getCounts(f, "missing-outcomes")).status).toBe(404);
      expect((await getCounts(f, "acme-outcomes", "?value=interview")).status).toBe(400);
      expect((await getCounts(f, "acme-outcomes", "?from=2026-01-01")).status).toBe(400);

      const currentCount = async () => (await getCounts(f, "acme-outcomes")).body.counts;

      // Consent revocation removes one contribution.
      await putOutcome(f, acme[0]!.requestId, acme[0]!.seekerUser, writeBody({ operationId: op(300), expectedRevision: 1, value: "interview", includeInCompanyCounts: false }));
      expect(await currentCount()).toEqual([{ value: "interview", count: 6 }]);

      // Suspension removes and restoring returns; blocks remove both ways and restoring returns.
      await f.pool.query("UPDATE users SET suspended=1 WHERE id=?", [suspendedPair.seekerUser]);
      expect(await currentCount()).toEqual([{ value: "interview", count: 5 }]);
      await f.pool.query("UPDATE users SET suspended=0 WHERE id=?", [suspendedPair.seekerUser]);
      expect(await currentCount()).toEqual([{ value: "interview", count: 6 }]);
      await f.pool.query("INSERT INTO userBlocks (blockerUserId, blockedUserId) VALUES (?,?)", [blockedPair.referrerUser, blockedPair.seekerUser]);
      expect(await currentCount()).toEqual([{ value: "interview", count: 5 }]);
      expect((await getOutcome(f, blockedPair.requestId, blockedPair.seekerUser)).status).toBe(404);
      await f.pool.query("DELETE FROM userBlocks");
      expect(await currentCount()).toEqual([{ value: "interview", count: 6 }]);

      // Old epoch: a step-back and re-approval without a new referred proof excludes the old report and closes reporting.
      const stepId = await nextId(f.pool, "referralTransitionEvents");
      await f.pool.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (?,?,'step_back','pending',?)", [stepId, oldPair.requestId, oldPair.referrerUser]);
      await f.pool.query("UPDATE referralRequests SET status='pending' WHERE id=?", [oldPair.requestId]);
      await f.pool.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, resultingStatus, actorUserId) VALUES (?,?,'approve','approved',?)", [stepId + 1, oldPair.requestId, oldPair.referrerUser]);
      await f.pool.query("UPDATE referralRequests SET status='approved' WHERE id=?", [oldPair.requestId]);
      expect(await currentCount()).toEqual([{ value: "interview", count: 5 }]);
      expect((await getOutcome(f, oldPair.requestId, oldPair.seekerUser)).body).toMatchObject({ own: null, partner: null, canReport: false });
      const oldWrite = await putOutcome(f, oldPair.requestId, oldPair.seekerUser, writeBody({ operationId: op(301), expectedRevision: 0, value: "offer" }));
      expect(oldWrite.status).toBe(409);
      expect(oldWrite.body).toEqual({ error: "not_referred" });

      // Removal drops to 4, revocation drops to 3 (still visible), suspension drops to 2 (suppressed), restore returns 3.
      await putOutcome(f, acme[1]!.requestId, acme[1]!.seekerUser, writeBody({ operationId: op(302), expectedRevision: 1, value: null }));
      expect(await currentCount()).toEqual([{ value: "interview", count: 4 }]);
      await putOutcome(f, acme[2]!.requestId, acme[2]!.seekerUser, writeBody({ operationId: op(303), expectedRevision: 1, value: "interview", includeInCompanyCounts: false }));
      expect(await currentCount()).toEqual([{ value: "interview", count: 3 }]);
      await f.pool.query("UPDATE users SET suspended=1 WHERE id=?", [suspendedPair.seekerUser]);
      expect(await currentCount()).toEqual([]);
      await f.pool.query("UPDATE users SET suspended=0 WHERE id=?", [suspendedPair.seekerUser]);
      expect(await currentCount()).toEqual([{ value: "interview", count: 3 }]);

      // A linked alias updating the same canonical person cannot inflate the bucket.
      const aliasId = await insertUser(f.pool, acme[3]!.seeker.person, "alias.count@example.test");
      const aliasWrite = await putOutcome(f, acme[3]!.requestId, aliasId, writeBody({ operationId: op(304), expectedRevision: 1, value: "interview", includeInCompanyCounts: true }));
      expect(aliasWrite.status).toBe(200);
      expect(await currentCount()).toEqual([{ value: "interview", count: 3 }]);

      // Store outage is a sanitized 503, never a fabricated zero; recovery returns the same counts.
      f.state.failCounts = true;
      const failed = await getCounts(f, "acme-outcomes");
      expect(failed.status).toBe(503);
      expect(failed.body).toEqual({ error: "temporarily_unavailable" });
      expect(failed.text).not.toContain("Zq9CanaryStoreDown");
      f.state.failCounts = false;
      expect(await currentCount()).toEqual([{ value: "interview", count: 3 }]);

      // No outcome write changed lifecycle, money, grant or notification rows.
      expect((await f.pool.query("SELECT amount FROM tokenTransactions WHERE id=1"))[0]).toEqual([{ amount: 900 }]);
      expect((await f.pool.query("SELECT credits FROM planCreditGrants WHERE id=1"))[0]).toEqual([{ credits: 5 }]);
      expect((await f.pool.query("SELECT body FROM notifications WHERE id=1"))[0]).toEqual([{ body: "sentinel" }]);
      expect((await f.pool.query("SELECT status, revision FROM referralRequests WHERE id=?", [acme[0]!.requestId]))[0]).toEqual([{ status: "approved", revision: 7 }]);
    });
  });

  test("the switch-off gate, trusted POSTs, rate limits and store outages fail closed without partial writes", async () => {
    await withDatabase(async f => {
      const pair = await insertPair(f.pool, { jobId: 1, prefix: "gate" });

      // Off: every outcome path answers 404 before identity or store work, with its cache directive.
      f.state.enabled = false;
      const beforeIdentity = f.state.identityReads;
      const beforeCompany = f.state.companyReads;
      const offRead = await getOutcome(f, pair.requestId, pair.seekerUser);
      expect(offRead.status).toBe(404);
      expect(offRead.body).toEqual({ error: "not_available" });
      expect(offRead.headers["cache-control"]).toBe("private, no-store");
      const offWrite = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody());
      expect(offWrite.status).toBe(404);
      expect(offWrite.headers["cache-control"]).toBe("private, no-store");
      const offCompany = await getCounts(f, "acme-outcomes");
      expect(offCompany.status).toBe(404);
      expect(offCompany.body).toEqual({ error: "not_available" });
      expect(offCompany.headers["cache-control"]).toBe("no-store");
      expect(f.state.identityReads).toBe(beforeIdentity);
      expect(f.state.companyReads).toBe(beforeCompany);
      expect((await f.pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports"))[0]).toEqual([{ n: 0 }]);
      f.state.enabled = true;

      // Writes require a trusted same-origin JSON post and the strict body contract.
      const noOrigin = await request(f.app).put(`/api/company-referrals/${pair.requestId}/outcomes`)
        .set("x-outcome-actor", String(pair.seekerUser)).set("Content-Type", "application/json").send(JSON.stringify(writeBody()));
      expect(noOrigin.status).toBe(403);
      expect(noOrigin.body).toEqual({ error: "invalid_input" });
      const wrongOrigin = await request(f.app).put(`/api/company-referrals/${pair.requestId}/outcomes`)
        .set("Origin", "https://evil.example").set("sec-fetch-site", "cross-site")
        .set("x-outcome-actor", String(pair.seekerUser)).set("Content-Type", "application/json").send(JSON.stringify(writeBody()));
      expect(wrongOrigin.status).toBe(403);
      const extraField = await putOutcome(f, pair.requestId, pair.seekerUser, { ...writeBody(), email: CANARY_EMAIL });
      expect(extraField.status).toBe(400);
      expect(extraField.body).toEqual({ error: "invalid_input" });
      const badRemoval = await putOutcome(f, pair.requestId, pair.seekerUser, { ...writeBody(), value: null, shareWithPartner: true });
      expect(badRemoval.status).toBe(400);
      expect((await f.pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports"))[0]).toEqual([{ n: 0 }]);

      // A missing canonical identity is a neutral 404, never an alias guess.
      const noIdentity = await insertPair(f.pool, { jobId: 1, prefix: "noid", noIdentity: true });
      expect((await getOutcome(f, noIdentity.requestId, noIdentity.seekerUser)).status).toBe(404);
      expect((await putOutcome(f, noIdentity.requestId, noIdentity.seekerUser, writeBody({ operationId: op(400) }))).status).toBe(404);

      // A missing store read is a sanitized 503; the request canary never reaches the response.
      f.state.failRead = true;
      const down = await putOutcome(f, pair.requestId, pair.seekerUser, writeBody({ operationId: op(401) }));
      expect(down.status).toBe(503);
      expect(down.body).toEqual({ error: "temporarily_unavailable" });
      expect(down.text).not.toContain(CANARY_EMAIL);
      f.state.failRead = false;

      // Bounded 429 with Retry-After; the first write stands and the third request adds no row.
      const limited = express();
      limited.use(createReferralOutcomeFeatureGate(() => true));
      limited.use(express.json());
      registerReferralOutcomeRoutes(limited, {
        enabled: () => true,
        resolveIdentity: async req => {
          const raw = req.header("x-outcome-actor");
          if (!raw) return undefined;
          return { account: { id: Number(raw), openId: `fixture_${raw}` }, sessionAmr: "work_email_otp" };
        },
        store: createReferralOutcomeStore({ database: async () => f.db }),
        gate: async () => ({
          store: createMemoryStepUpStore(), verifySessionCookie: async () => null,
          getAccountByOpenId: async () => undefined, getProfile: async () => undefined,
        }),
        rateLimitMax: 2, rateWindowMs: 60_000,
      });
      const limitedPut = () => actor(request(limited).put(`/api/company-referrals/${pair.requestId}/outcomes`), pair.seekerUser)
        .send(writeBody({ operationId: op(500), value: "interview" }));
      expect((await limitedPut()).status).toBe(200);
      expect((await limitedPut()).status).toBe(200);
      const rateLimited = await limitedPut();
      expect(rateLimited.status).toBe(429);
      expect(rateLimited.body).toEqual({ error: "rate_limited" });
      expect(Number(rateLimited.headers["retry-after"])).toBeGreaterThan(0);
      expect((await f.pool.query("SELECT COUNT(*) AS n FROM referralOutcomeReports"))[0]).toEqual([{ n: 1 }]);
    });
  });
});
