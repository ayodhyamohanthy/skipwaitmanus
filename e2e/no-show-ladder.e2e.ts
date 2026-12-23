// NO-SHOW-ban (D-1141): the ladder end to end on a real isolated MySQL 8 database, with 0185 applied
// exactly as it ships.
//
// What is real here: the store's own SQL (calls, reports, the ban rows, the hold that lapses), the
// service rules that decide what happens, and the migration. What is stubbed, and why: the three
// levers the store borrows from the rest of the server - setUserSuspended, the moderation decision
// and its notification, and operational activity. Suspension itself is one existing lever used by
// every sign-in path and is covered by its own tests; the point of this file is the ladder, so the
// lever is recorded rather than re-implemented, and the assertion is that it was pulled for the right
// person at the right moment.
//
// The pepper is the code's own fallback, so the expected hashes are computed with the same function
// the sign-up gate uses: what a new sign-up is checked against is exactly what this test asserts.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { banIdentityKeys } from "../server/banIdentity";
import { getDb } from "../server/db";
import { decideNoShowReport, fileNoShow, proposeCall, recordAttendance, respondToCall } from "../server/noShowService";
import { createNoShowStore } from "../server/noShowStore";

const migration = readFileSync(new URL("../drizzle/deploy/0185_no_show_ban.sql", import.meta.url), "utf8");

const SEEKER = 1;
const REFERRER = 2;
const REVIEWER = 3;
const REQUEST = 1;
const SEEKER_EMAIL = "no-show-e2e-seeker@example.test";
const SEEKER_PHONE = "+917207234883";

// The parent tables the ladder touches. `callId` and `holdLapsesAt` are deliberately NOT here: the
// migration adds them, so this test also proves the guarded ALTERs work on a table that predates it.
const PARENT_DDL = [
  `CREATE TABLE users (id INT NOT NULL PRIMARY KEY, name VARCHAR(120) NULL, email VARCHAR(320) NULL,
     suspended BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, status VARCHAR(32) NOT NULL DEFAULT 'approved',
     jobSeekerId INT NOT NULL, referrerId INT NULL, contactPhone VARCHAR(32) NULL,
     createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT rr_seeker_fk FOREIGN KEY (jobSeekerId) REFERENCES users (id) ON DELETE CASCADE,
     CONSTRAINT rr_referrer_fk FOREIGN KEY (referrerId) REFERENCES users (id) ON DELETE SET NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE safetyReports (id INT AUTO_INCREMENT PRIMARY KEY, reporterUserId INT NOT NULL, reportedUserId INT NULL,
     referralRequestId INT NULL, reason VARCHAR(120) NOT NULL, details TEXT NULL, urgent BOOLEAN NOT NULL DEFAULT FALSE,
     severity VARCHAR(8) NOT NULL DEFAULT 'normal', dueAt TIMESTAMP NULL,
     status ENUM('open','under_review','resolved','dismissed') NOT NULL DEFAULT 'open',
     createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE moderationEvents (id INT AUTO_INCREMENT PRIMARY KEY, reportId INT NOT NULL, actorKind VARCHAR(24) NOT NULL,
     actorUserId INT NULL, kind VARCHAR(32) NOT NULL, note VARCHAR(255) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

type Harness = {
  pool: Pool;
  deps: { store: Awaited<ReturnType<typeof createNoShowStore>>; now: () => Date };
  /** The service's clock. Tests move it forward instead of waiting: a call must be proposed in the
   *  future and reported after it has passed, and no test should take an hour to say so. */
  clock: { at: Date };
  suspended: Array<{ userId: number; suspended: boolean }>;
  decisions: Array<{ userId: number; kind: string; reason: string }>;
  notices: Array<{ userId: number; title: string }>;
};

async function withDatabase(run: (harness: Harness) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("NO-SHOW QA requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: false,
    supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000,
  };
  const admin = await mysql.createConnection(options);
  const databaseName = `sw_noshow_qa_${randomUUID().replaceAll("-", "")}`;
  let pool: Pool | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    pool = mysql.createPool({ ...options, database: databaseName, connectionLimit: 4, timezone: "Z" });
    for (const statement of PARENT_DDL) await pool.query(statement);
    await pool.query(migration);
    await pool.query("SET time_zone='+00:00'");
    await pool.query(`INSERT INTO users (id, name, email) VALUES (?,?,?),(?,?,?),(?,?,?)`, [
      SEEKER, "E2E Seeker", SEEKER_EMAIL, REFERRER, "E2E Referrer", "no-show-e2e-referrer@example.test",
      REVIEWER, "E2E Reviewer", "no-show-e2e-reviewer@example.test",
    ]);
    await pool.query(`INSERT INTO referralRequests (id, status, jobSeekerId, referrerId, contactPhone) VALUES (?,?,?,?,?)`,
      [REQUEST, "approved", SEEKER, REFERRER, SEEKER_PHONE]);

    const suspended: Harness["suspended"] = [];
    const decisions: Harness["decisions"] = [];
    const notices: Harness["notices"] = [];
    const database = (async () => drizzle(pool) as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
    const store = await createNoShowStore({
      database,
      setUserSuspended: async (userId: number, value: boolean) => { suspended.push({ userId, suspended: value }); },
      issueDecision: async input => { decisions.push({ userId: input.userId, kind: input.kind, reason: input.reason }); return { decisionId: 900 + decisions.length }; },
      notify: async (userId: number, title: string) => { notices.push({ userId, title }); },
      record: async () => {},
    });
    const clock = { at: new Date() };
    await run({ pool, clock, deps: { store, now: () => clock.at }, suspended, decisions, notices });
  } finally {
    if (pool) await pool.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``).catch(() => {});
    await admin.end().catch(() => {});
  }
}

test("a confirmed call that was missed suspends, and an upheld report bans with the email and mobile blocked", async () => {
  await withDatabase(async ({ pool, deps, clock, suspended, decisions, notices }) => {
    // A call is proposed for an hour from now - the service refuses a time in the past - and the clock
    // then moves past it, so the report is inside its window without the test waiting.
    const proposed = await proposeCall(deps, SEEKER, { referralRequestId: REQUEST, startsAt: new Date(clock.at.getTime() + 60 * 60 * 1000), minutes: 15 });
    expect(proposed.ok, JSON.stringify(proposed)).toBe(true);
    const callId = proposed.ok ? proposed.value.callId : 0;

    // A call one side proposed is not a call both sides agreed: the report must be refused.
    const tooEarly = await fileNoShow(deps, REFERRER, { referralRequestId: REQUEST, callId, reporterWasThere: true });
    expect(tooEarly.ok).toBe(false);
    expect(tooEarly.ok ? "" : tooEarly.error).toMatch(/confirm/i);

    clock.at = new Date(clock.at.getTime() + 2 * 60 * 60 * 1000);
    const confirmed = await respondToCall(deps, REFERRER, { callId, accept: true });
    expect(confirmed.ok, JSON.stringify(confirmed)).toBe(true);
    expect((await pool.query(`SELECT status FROM referralCalls WHERE id = ?`, [callId]) as unknown as [Array<{ status: string }>])[0][0].status).toBe("confirmed");

    // Each side says what happened. The referrer turned up; the seeker did not.
    expect((await recordAttendance(deps, REFERRER, { callId, attended: true })).ok).toBe(true);
    expect((await recordAttendance(deps, SEEKER, { callId, attended: false })).ok).toBe(true);

    // The report: the account is suspended while it is checked.
    const filed = await fileNoShow(deps, REFERRER, { referralRequestId: REQUEST, callId, reporterWasThere: true, details: "did not join" });
    expect(filed.ok, JSON.stringify(filed)).toBe(true);
    const reportId = filed.ok ? filed.value.reportId : 0;
    expect(filed.ok && filed.value.suspended).toBe(true);
    expect(suspended).toEqual([{ userId: SEEKER, suspended: true }]);
    expect(decisions[decisions.length - 1]).toMatchObject({ userId: SEEKER, kind: "suspension" });
    expect(notices.length).toBeGreaterThan(0);

    // A second report on the same call by the same person is refused: one per reporter per call.
    const again = await fileNoShow(deps, REFERRER, { referralRequestId: REQUEST, callId, reporterWasThere: true });
    expect(again.ok).toBe(false);

    // The reviewer upholds it: the suspension becomes a permanent ban, and the ban keys are written.
    const decided = await decideNoShowReport(deps, REVIEWER, {
      reportId, reportedUserId: SEEKER, reporterUserId: REFERRER, outcome: "upheld", note: "Call confirmed by both sides; the seeker did not join.",
    });
    expect(decided.ok, JSON.stringify(decided)).toBe(true);
    expect(decided.ok && decided.value.account).toBe("permanent_ban");

    const expected = banIdentityKeys({ email: SEEKER_EMAIL, phone: SEEKER_PHONE, name: "E2E Seeker" }, process.env.NO_SHOW_BAN_PEPPER?.trim() || "skipwait-no-show-ban-v1");
    const bans = (await pool.query(`SELECT emailHash, phoneHash, nameKey, reason FROM bannedIdentities WHERE userId = ?`, [SEEKER]) as unknown as [Array<{ emailHash: string | null; phoneHash: string | null; nameKey: string | null }>])[0];
    expect(bans.length).toBe(2);
    // The exact values a new sign-up is checked against, so a fresh account with either identity is refused.
    expect(bans.map(row => row.emailHash)).toContain(expected.emailHash);
    expect(bans.map(row => row.phoneHash)).toContain(expected.phoneHash);

    // A different person's email does not match the ban, which is the whole point of hashing the pair.
    const stranger = banIdentityKeys({ email: "someone-else@example.test", phone: null, name: null }, process.env.NO_SHOW_BAN_PEPPER?.trim() || "skipwait-no-show-ban-v1");
    expect(stranger.emailHash).not.toBe(expected.emailHash);
  });
});

test("an overturned report restores the account and bans nobody", async () => {
  await withDatabase(async ({ pool, deps, clock, suspended }) => {
    const proposed = await proposeCall(deps, SEEKER, { referralRequestId: REQUEST, startsAt: new Date(clock.at.getTime() + 60 * 60 * 1000), minutes: 15 });
    const callId = proposed.ok ? proposed.value.callId : 0;
    clock.at = new Date(clock.at.getTime() + 2 * 60 * 60 * 1000);
    await respondToCall(deps, REFERRER, { callId, accept: true });
    await recordAttendance(deps, REFERRER, { callId, attended: true });
    await recordAttendance(deps, SEEKER, { callId, attended: false });
    const filed = await fileNoShow(deps, REFERRER, { referralRequestId: REQUEST, callId, reporterWasThere: true });
    const reportId = filed.ok ? filed.value.reportId : 0;

    const decided = await decideNoShowReport(deps, REVIEWER, {
      reportId, reportedUserId: SEEKER, reporterUserId: REFERRER, outcome: "overturned", note: "The call time was changed after the seeker agreed.",
    });
    expect(decided.ok, JSON.stringify(decided)).toBe(true);
    expect(decided.ok && decided.value.account).toBe("restore");
    // The report row itself is closed by the admin route (safetyRoutes), not by the ladder, so the
    // strike count here is zero and the filer is not suspended: this test proves the restore half.
    expect(decided.ok && decided.value.reporterConsequence).toBe("none");
    // Suspended on the report, then restored on the decision - in that order.
    expect(suspended).toEqual([{ userId: SEEKER, suspended: true }, { userId: SEEKER, suspended: false }]);
    const bans = (await pool.query(`SELECT id FROM bannedIdentities WHERE userId = ?`, [SEEKER]) as unknown as [Array<{ id: number }>])[0];
    expect(bans).toHaveLength(0);
  });
});
