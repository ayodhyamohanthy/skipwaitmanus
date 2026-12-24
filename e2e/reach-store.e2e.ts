// REACH-backend (D-429): the reach store against real MySQL 8 with the real 0132 migration, in an isolated
// database. Proves replay-safe admission (sequential and concurrent), distinct searchers, rollback at every
// write, action-ID collisions, the consistent report read, key-rotation detection and bounded retention.
// Row counts and table contents are the proof; affected-row counts alone are not.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createReachRetention, createDrizzleReachRetentionStore } from "../server/reachRetention";
import { createReachStore, ReachStoreError, type ReachAdmission, type ReachStore } from "../server/reachStore";
import type { ReachEvidence } from "../shared/reach";

const migration = readFileSync(new URL("../drizzle/deploy/0132_reach_telemetry.sql", import.meta.url), "utf8");
const DAY = "2026-12-01";
const EPOCH_A = "a".repeat(64);
const EPOCH_B = "b".repeat(64);
const hash = (seed: string) => createHash("sha256").update(seed).digest("hex");

type Fixture = { pool: Pool; store: ReachStore };

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Reach store proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_reach_store_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await pool.query(migration);
    await pool.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, slug VARCHAR(48) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await pool.query("INSERT INTO companies VALUES (1, 'unrelated', 73)");
    await run({ pool, store: createReachStore(drizzle(pool)) });
    const [companies] = await pool.query<RowDataPacket[]>("SELECT id, slug, preserved FROM companies");
    expect(companies.map(row => ({ ...row })), "unrelated rows are never touched").toEqual([{ id: 1, slug: "unrelated", preserved: 73 }]);
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

let sequence = 0;
function admission(over: { actionId?: string; companyKey?: string; evidence?: ReachEvidence; day?: string; time?: string; searcher?: string; epoch?: string } = {}): ReachAdmission {
  const day = over.day ?? DAY;
  const time = over.time ?? `${day}T12:00:${String(sequence++ % 60).padStart(2, "0")}.000Z`;
  const expiresAt = new Date(Date.parse(time) + 10 * 60_000).toISOString();
  return {
    receipt: { actionId: over.actionId ?? randomUUID(), dayUtc: day, companyKey: over.companyKey ?? "directory:acme", evidence: over.evidence ?? "none", expiresAt },
    startedAt: time,
    // As in production, a person's daily hash differs under a different signing key.
    ...(over.searcher ? { searcher: { searcherHash: hash(`${over.epoch ?? EPOCH_A}/${day}/${over.searcher}`), hashKeyEpoch: over.epoch ?? EPOCH_A } } : {}),
  };
}

async function counts(pool: Pool, companyKey = "directory:acme", day = DAY) {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT CAST(resolvedSearches AS CHAR) AS r, CAST(reachableSearches AS CHAR) AS a, CAST(presentUnavailableSearches AS CHAR) AS p, CAST(noReferrerSearches AS CHAR) AS n, CAST(unknownSearches AS CHAR) AS u FROM reachCompanyDays WHERE dayUtc = ? AND companyKey = ?",
    [day, companyKey]);
  const row = rows[0];
  return row ? { resolved: Number(row.r), reachable: Number(row.a), present: Number(row.p), none: Number(row.n), unknown: Number(row.u) } : null;
}
async function rowCount(pool: Pool, table: string) {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return Number(rows[0]?.n);
}
async function snapshot(pool: Pool) {
  const read = async (query: string) => (await pool.query<RowDataPacket[]>(query))[0].map(row => ({ ...row }));
  return {
    receipts: await read("SELECT actionId, CAST(dayUtc AS CHAR) AS dayUtc, companyKey, evidence, CAST(expiresAt AS CHAR) AS expiresAt FROM reachResolutionReceipts ORDER BY actionId"),
    days: await read("SELECT CAST(dayUtc AS CHAR) AS dayUtc, companyKey, CAST(resolvedSearches AS CHAR) AS r, CAST(noReferrerSearches AS CHAR) AS n FROM reachCompanyDays ORDER BY dayUtc, companyKey"),
    searchers: await read("SELECT CAST(dayUtc AS CHAR) AS dayUtc, companyKey, searcherHash, hashKeyEpoch FROM reachDailySearchers ORDER BY dayUtc, companyKey, searcherHash"),
    collection: await read("SELECT CAST(dayUtc AS CHAR) AS dayUtc, hashKeyEpoch, distinctState, CAST(startedAt AS CHAR) AS startedAt FROM reachCollectionDays ORDER BY dayUtc"),
  };
}

test.describe("reach store on MySQL 8 with 0132", () => {
  test("a replayed action counts once and never moves to another company", async () => {
    await withDatabase(async ({ pool, store }) => {
      const first = admission({ evidence: "reachable", searcher: "person-1" });
      expect(await store.admit(first)).toBe("recorded");
      expect(await store.admit(first)).toBe("replayed");
      expect(await store.hasReceipt(first.receipt.actionId)).toBe(true);
      // Same action ID, a changed valid payload: a neutral replay, never a second company's count.
      const collision = admission({ actionId: first.receipt.actionId, companyKey: "discovered:globex.com", evidence: "unknown", searcher: "person-2" });
      expect(await store.admit(collision)).toBe("replayed");
      expect(await counts(pool)).toEqual({ resolved: 1, reachable: 1, present: 0, none: 0, unknown: 0 });
      expect(await counts(pool, "discovered:globex.com")).toBeNull();
      expect(await rowCount(pool, "reachResolutionReceipts")).toBe(1);
      expect(await rowCount(pool, "reachDailySearchers")).toBe(1);
    });
  });

  test("concurrent deliveries of one action count exactly once", async () => {
    await withDatabase(async ({ pool, store }) => {
      const action = admission({ evidence: "present_unavailable", searcher: "person-1" });
      const results = await Promise.all(Array.from({ length: 10 }, () => store.admit(action)));
      expect(results.filter(result => result === "recorded")).toHaveLength(1);
      expect(results.filter(result => result === "replayed")).toHaveLength(9);
      expect(await counts(pool)).toEqual({ resolved: 1, reachable: 0, present: 1, none: 0, unknown: 0 });
    });
  });

  test("different actions by one person all count, but the person is one daily searcher", async () => {
    await withDatabase(async ({ pool, store }) => {
      const evidence: ReachEvidence[] = ["reachable", "none", "none", "unknown", "present_unavailable", "none"];
      const results = await Promise.all(evidence.map(value => store.admit(admission({ evidence: value, searcher: "person-1" }))));
      expect(results.every(result => result === "recorded")).toBe(true);
      expect(await counts(pool)).toEqual({ resolved: 6, reachable: 1, present: 1, none: 3, unknown: 1 });
      expect(await rowCount(pool, "reachDailySearchers")).toBe(1);
      await store.admit(admission({ companyKey: "discovered:globex.com", searcher: "person-1" }));
      await store.admit(admission({ companyKey: "discovered:globex.com", searcher: "person-2" }));
      await store.admit(admission({ day: "2026-12-02", searcher: "person-1" }));
      await store.admit(admission({ companyKey: "discovered:globex.com" }));
      expect(await counts(pool, "discovered:globex.com")).toEqual({ resolved: 3, reachable: 0, present: 0, none: 3, unknown: 0 });
      expect(await counts(pool, "directory:acme", "2026-12-02")).toEqual({ resolved: 1, reachable: 0, present: 0, none: 1, unknown: 0 });
      const week = await store.readWeek({ firstDay: "2026-11-30", lastDay: "2026-12-06" });
      expect(week.searchers).toEqual([
        { dayUtc: DAY, hashKeyEpoch: EPOCH_A, count: 2 },
        { dayUtc: "2026-12-02", hashKeyEpoch: EPOCH_A, count: 1 },
      ]);
      expect(week.companies).toEqual([
        { companyKey: "directory:acme", resolvedSearches: 7, reachableSearches: 1, presentUnavailableSearches: 1, noReferrerSearches: 4, unknownSearches: 1 },
        { companyKey: "discovered:globex.com", resolvedSearches: 3, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 3, unknownSearches: 0 },
      ]);
      expect(week.collectionDays.map(day => [day.dayUtc, day.distinctState, day.hashKeyEpoch])).toEqual([[DAY, "ok", EPOCH_A], ["2026-12-02", "ok", EPOCH_A]]);
    });
  });

  test("the collection day keeps its earliest start and marks a key rotation unavailable", async () => {
    await withDatabase(async ({ pool, store }) => {
      await store.admit(admission({ time: `${DAY}T09:00:00.500Z` }));
      await store.admit(admission({ time: `${DAY}T08:15:00.250Z`, searcher: "person-1" }));
      await store.admit(admission({ time: `${DAY}T10:00:00.000Z`, searcher: "person-1" }));
      expect((await snapshot(pool)).collection).toEqual([{ dayUtc: DAY, hashKeyEpoch: EPOCH_A, distinctState: "ok", startedAt: `${DAY} 08:15:00.250` }]);
      await store.admit(admission({ time: `${DAY}T11:00:00.000Z`, searcher: "person-1", epoch: EPOCH_B }));
      expect((await snapshot(pool)).collection).toEqual([{ dayUtc: DAY, hashKeyEpoch: EPOCH_A, distinctState: "unavailable", startedAt: `${DAY} 08:15:00.250` }]);
      const week = await store.readWeek({ firstDay: "2026-11-30", lastDay: "2026-12-06" });
      expect(week.earliestStartedAt).toBe(`${DAY}T08:15:00.250Z`);
      expect(week.searchers).toEqual([{ dayUtc: DAY, hashKeyEpoch: EPOCH_A, count: 1 }, { dayUtc: DAY, hashKeyEpoch: EPOCH_B, count: 1 }]);
    });
  });

  for (const target of ["reachResolutionReceipts", "reachCollectionDays", "reachCompanyDays", "reachDailySearchers"] as const) {
    test(`a failure writing ${target} rolls back the receipt, counters and witness together`, async () => {
      await withDatabase(async ({ pool, store }) => {
        await store.admit(admission({ searcher: "person-0" }));
        const before = await snapshot(pool);
        await pool.query(`CREATE TRIGGER reach_fail_insert BEFORE INSERT ON \`${target}\` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'`);
        await pool.query(`CREATE TRIGGER reach_fail_update BEFORE UPDATE ON \`${target}\` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'`);
        const action = admission({ evidence: "reachable", searcher: "person-1" });
        const error = await store.admit(action).catch((caught: Error) => caught);
        expect(error).toBeInstanceOf(ReachStoreError);
        expect(String(error)).not.toMatch(/injected|INSERT|person|directory:/);
        expect(await snapshot(pool)).toEqual(before);
        await pool.query("DROP TRIGGER reach_fail_insert");
        await pool.query("DROP TRIGGER reach_fail_update");
        // The same action, retried while admissible, now counts exactly once.
        expect(await store.admit(action)).toBe("recorded");
        expect(await store.admit(action)).toBe("replayed");
        expect(await counts(pool)).toEqual({ resolved: 2, reachable: 1, present: 0, none: 1, unknown: 0 });
        expect(await rowCount(pool, "reachDailySearchers")).toBe(2);
      });
    });
  }

  test("a deadlock rolls the whole transaction back and retries the same action, at most three attempts", async () => {
    await withDatabase(async ({ pool, store }) => {
      // MyISAM is not transactional, so the attempt counter survives each rolled-back attempt.
      await pool.query("CREATE TABLE reach_attempts (n INT NOT NULL) ENGINE=MyISAM; INSERT INTO reach_attempts VALUES (0)");
      const failFirst = async (failures: number) => {
        await pool.query("UPDATE reach_attempts SET n = 0");
        await pool.query("DROP TRIGGER IF EXISTS reach_deadlock");
        await pool.query(`CREATE TRIGGER reach_deadlock BEFORE INSERT ON reachDailySearchers FOR EACH ROW BEGIN
          UPDATE reach_attempts SET n = n + 1;
          IF (SELECT n FROM reach_attempts) <= ${failures} THEN SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO = 1213, MESSAGE_TEXT = 'injected deadlock'; END IF;
        END`);
      };
      await failFirst(2);
      expect(await store.admit(admission({ searcher: "person-1" }))).toBe("recorded");
      expect(await counts(pool)).toEqual({ resolved: 1, reachable: 0, present: 0, none: 1, unknown: 0 });
      expect(await rowCount(pool, "reachResolutionReceipts")).toBe(1);
      await failFirst(3);
      const before = await snapshot(pool);
      await expect(store.admit(admission({ searcher: "person-2" }))).rejects.toMatchObject({ code: "reach_store_write_failed" });
      expect(await snapshot(pool)).toEqual(before);
      const [attempts] = await pool.query<RowDataPacket[]>("SELECT n FROM reach_attempts");
      expect(Number(attempts[0]?.n)).toBe(3);
    });
  });

  test("an unsafe counter is refused, never wrapped or clamped", async () => {
    await withDatabase(async ({ pool, store }) => {
      await pool.query("INSERT INTO reachCompanyDays (dayUtc, companyKey, resolvedSearches, noReferrerSearches) VALUES (?, 'directory:acme', 9007199254740991, 9007199254740991)", [DAY]);
      const before = await snapshot(pool);
      await expect(store.admit(admission())).rejects.toBeInstanceOf(ReachStoreError);
      expect(await snapshot(pool)).toEqual(before);
    });
  });

  test("the week read refuses a corrupt row instead of reporting it", async () => {
    await withDatabase(async ({ pool, store }) => {
      await store.admit(admission());
      await pool.query("INSERT INTO reachCollectionDays (dayUtc, hashKeyEpoch, distinctState, startedAt) VALUES ('2026-12-02', NULL, 'ok', '2026-12-03 00:00:00.000')");
      await expect(store.readWeek({ firstDay: "2026-11-30", lastDay: "2026-12-06" })).rejects.toMatchObject({ code: "reach_store_corrupt" });
    });
  });

  test("an empty week reads as truly empty", async () => {
    await withDatabase(async ({ store }) => {
      expect(await store.readWeek({ firstDay: "2026-11-30", lastDay: "2026-12-06" })).toEqual({ companies: [], collectionDays: [], earliestStartedAt: null, searchers: [] });
    });
  });

  test("retention deletes exactly the rows past each cutoff, in bounded batches, and keeps the rest", async () => {
    await withDatabase(async ({ pool, store }) => {
      const now = Date.parse("2026-12-03T10:15:30.250Z");
      // Receipts expire ten minutes after their action; the cutoff is an hour before now (09:15:30.250).
      // One expires a millisecond before it (deleted), one exactly at it (kept, strict older-than), one is live.
      await store.admit(admission({ actionId: "00000000-0000-4000-8000-000000000001", time: "2026-12-03T09:05:30.249Z", day: "2026-12-03" }));
      await store.admit(admission({ actionId: "00000000-0000-4000-8000-000000000002", time: "2026-12-03T09:05:30.250Z", day: "2026-12-03" }));
      await store.admit(admission({ actionId: "00000000-0000-4000-8000-000000000003", time: "2026-12-03T10:15:00.000Z", day: "2026-12-03" }));
      // Searchers: 2026-11-24 is more than eight UTC days old, 2026-11-25 is not.
      await store.admit(admission({ day: "2026-11-24", searcher: "old" }));
      await store.admit(admission({ day: "2026-11-25", searcher: "kept" }));
      // Counts: 2026-09-03 is past 90 days, 2026-09-04 is kept.
      await store.admit(admission({ day: "2026-09-03", companyKey: "discovered:old.com" }));
      await store.admit(admission({ day: "2026-09-04", companyKey: "discovered:kept.com" }));
      const run = createReachRetention(async () => createDrizzleReachRetentionStore(drizzle(pool)));
      await run({ nowMs: now, windowKey: "2026-12-03T10:00Z" });
      const after = await snapshot(pool);
      expect(after.receipts.map(row => row.actionId).filter(id => String(id).startsWith("00000000"))).toEqual(["00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"]);
      expect(after.searchers.map(row => row.dayUtc)).toEqual(["2026-11-25"]);
      expect(after.days.map(row => row.dayUtc)).toEqual(["2026-09-04", "2026-11-24", "2026-11-25", "2026-12-03"]);
      expect(after.collection.map(row => row.dayUtc)).toEqual(["2026-09-04", "2026-11-24", "2026-11-25", "2026-12-03"]);
      // A bounded backlog: 20 batches of 500 per run shared by the four tables (three come back empty first).
      for (let start = 0; start < 10_500; start += 1_000) {
        const values = Array.from({ length: 1_000 }, (_, index) => [`10000000-0000-4000-8000-${String(start + index).padStart(12, "0")}`, "2026-11-01", "directory:acme", "none", "2026-11-01 00:10:00.000"]);
        await pool.query("INSERT INTO reachResolutionReceipts (actionId, dayUtc, companyKey, evidence, expiresAt) VALUES ?", [values.slice(0, Math.min(1_000, 10_500 - start))]);
      }
      const backlog = await rowCount(pool, "reachResolutionReceipts");
      expect(backlog).toBe(10_502);
      expect((await run({ nowMs: now, windowKey: "2026-12-03T11:00Z" })).processed).toBe(17 * 500);
      expect(await rowCount(pool, "reachResolutionReceipts")).toBe(backlog - 17 * 500);
      expect((await run({ nowMs: now, windowKey: "2026-12-03T12:00Z" })).processed).toBe(2_000);
      expect(await rowCount(pool, "reachResolutionReceipts")).toBe(2);
    });
  });
});
