// JOBS-catalog-sync-scale (D-503 (5)): the production store and run on real MySQL. A publication writes only
// the jobs that changed, many rows a statement, and a run keeps hundreds of boards fresh inside its budget.
// No application server and no live provider; the worker owns a random database, never the URL's schema.
//
// This fixture builds its schema by hand, from the deploy migrations listed below, and nothing here knows when the
// app's schema moves past it. So: when a deploy migration adds or changes a column the sync selects, add that file to
// the list in the fixture. Missing one does not fail a schema check - it fails later, at runtime, as
// "Unknown column 'x' in 'field list'" with every board in the run counted as failed, which is what 0185 cost the
// whole e2e lane on 23 Dec 2026 before it was listed here.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { getTableColumns, sql } from "drizzle-orm";
import mysql, { type ConnectionOptions, type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test as base } from "playwright/test";
import { companyJobSources } from "../drizzle/schema";
import { getDb } from "../server/db";
import {
  JOB_CATALOG_SYNC_BUDGET_MS, createDrizzleCatalogSyncStore, createJobCatalogSync,
  type CatalogBoardRead, type CatalogJobUpsert, type CatalogSourceRow, type CatalogSyncStore,
} from "../server/jobSources/sync";

const catalogMigration = readFileSync(new URL("../drizzle/deploy/0120_job_catalog.sql", import.meta.url), "utf8");
const validatorMigration = readFileSync(new URL("../drizzle/deploy/0136_company_job_source_validator.sql", import.meta.url), "utf8");
const searchMigration = readFileSync(new URL("../drizzle/deploy/0155_catalog_jobs_search.sql", import.meta.url), "utf8");
// OPS-source-failure-record (25 Dec 2026): the isolated database replays the deploy migrations this suite needs,
// so a column added to companyJobSources has to be added to that replay or drizzle selects a column that is not there.
const lastFailureMigration = readFileSync(new URL("../drizzle/deploy/0188_job_source_last_failure.sql", import.meta.url), "utf8");
const deadStatusMigration = readFileSync(new URL("../drizzle/deploy/0189_job_source_dead_status.sql", import.meta.url), "utf8");
// JOBS-full-read (25 Dec 2026): the sync reads and writes catalogJobs.lastFullReadAt; replay its migration here too.
const lastFullReadMigration = readFileSync(new URL("../drizzle/deploy/0191_catalog_job_last_full_read.sql", import.meta.url), "utf8");
// JOBS-not-found-streak (29 Dec 2026): the sync selects and writes companyJobSources.consecutiveNotFound, so this
// isolated database replays its migration too. This file has no column guard, so a migration it misses surfaces as
// "Unknown column" on every test here - which is what 0195 did on the pull request before this line existed.
const notFoundStreakMigration = readFileSync(new URL("../drizzle/deploy/0195_job_source_not_found_streak.sql", import.meta.url), "utf8");
// JOBS-refusal-record (31 Dec 2026): the sync selects and writes companyJobSources.lastAttemptAt and
// consecutiveRefusals, and BUG-7566 (31 Dec 2026) adds lastFailureText and lastFailureAt, so this isolated
// database replays 0196 and 0197 too. The guard below fails loudly when the list falls behind the schema.
const attemptRecordMigration = [
  readFileSync(new URL("../drizzle/deploy/0196_job_source_attempt_record.sql", import.meta.url), "utf8"),
  readFileSync(new URL("../drizzle/deploy/0197_job_source_failure_history.sql", import.meta.url), "utf8"),
].join("");
const BEFORE = new Date("2026-12-10T10:00:00.000Z");
const NOW = new Date("2026-12-10T12:00:00.000Z");
type Fixture = { pool: Pool; store: CatalogSyncStore };
interface WrittenRow extends RowDataPacket { inserted: number; updated: number }
interface StatementRow extends RowDataPacket { kind: string; total: number }
interface JobRow extends RowDataPacket { id: number; externalId: string; title: string; closedAt: Date | null; updatedAt: Date; lastSeenAt: Date; firstSeenAt: Date }

function localTarget(): URL {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Set E2E_DATABASE_URL explicitly for the isolated catalog proof");
  const url = new URL(raw);
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname) || !url.port || !url.username) {
    throw new Error("Catalog proof requires an explicit loopback MySQL host, port and user");
  }
  return url;
}

const test = base.extend<Record<never, never>, { catalog: Fixture }>({
  catalog: [async ({}, use) => {
    const target = localTarget();
    const options: ConnectionOptions = {
      host: target.hostname, port: Number(target.port), user: decodeURIComponent(target.username),
      password: decodeURIComponent(target.password), multipleStatements: true, timezone: "Z", connectTimeout: 5_000,
    };
    const database = `sw_catalog_scale_${randomUUID().replaceAll("-", "")}`;
    const admin = await mysql.createConnection(options);
    const previous = process.env.DATABASE_URL;
    let created = false;
    let pool: Pool | undefined;
    let ownedRuntime: Awaited<ReturnType<typeof getDb>> = null;
    try {
      await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      created = true;
      pool = mysql.createPool({ ...options, database, connectionLimit: 4 });
      await pool.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB; INSERT INTO companies VALUES (3)");
      await pool.query("CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL, domain VARCHAR(255) NOT NULL, isPrimary TINYINT(1) NOT NULL DEFAULT 0) ENGINE=InnoDB");
      await pool.query(catalogMigration);
      await pool.query(validatorMigration);
      await pool.query(searchMigration);
      await pool.query(lastFailureMigration);
      await pool.query(deadStatusMigration);
      await pool.query(lastFullReadMigration);
      await pool.query(notFoundStreakMigration);
      await pool.query(attemptRecordMigration);
      // The replay list above is hand-kept, so check it against the schema drizzle actually selects. Without this a
      // column the sync reads but this fixture never creates surfaces as "Unknown column" on every test in the file
      // rather than as a named failure - which is what 0195 did on 29 Dec 2026. Same guard as job-catalog-sync.e2e.ts.
      const [fixtureColumns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM companyJobSources");
      const fixtureColumnsCreated = new Set(fixtureColumns.map(row => String(row.Field)));
      const selectedColumns = Object.values(getTableColumns(companyJobSources)).map(column => column.name);
      expect(selectedColumns.filter(name => !fixtureColumnsCreated.has(name)),
        "this fixture must replay the deploy migration for every column the sync selects").toEqual([]);
      // Row-level write counters: what a publication actually inserted and updated.
      await pool.query(`CREATE TABLE writeCounts (inserted INT NOT NULL, updated INT NOT NULL) ENGINE=InnoDB; INSERT INTO writeCounts VALUES (0, 0);
        CREATE TRIGGER count_job_inserts AFTER INSERT ON catalogJobs FOR EACH ROW UPDATE writeCounts SET inserted = inserted + 1;
        CREATE TRIGGER count_job_updates AFTER UPDATE ON catalogJobs FOR EACH ROW UPDATE writeCounts SET updated = updated + 1`);
      target.pathname = `/${database}`;
      process.env.DATABASE_URL = target.href;
      const runtime = await getDb();
      if (!runtime) throw new Error("Isolated catalog database is unavailable");
      const [identity] = await runtime.execute(sql`SELECT DATABASE() AS databaseName`);
      expect(identity, "verify the cached production client before any store writes").toEqual([{ databaseName: database }]);
      ownedRuntime = runtime;
      await use({ pool, store: await createDrizzleCatalogSyncStore() });
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
      try {
        try { if (ownedRuntime) await ownedRuntime.$client.end(); }
        finally { if (pool) await pool.end(); }
      } finally {
        try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
        finally { await admin.end(); }
      }
    }
  }, { scope: "worker" }],
});

const job = (sourceId: number, id: number, title = `Role ${id}`): CatalogJobUpsert => ({
  companyId: 3, sourceId, externalId: String(id), title, rawLocation: "Pune", locations: ["Pune"], workMode: "onsite",
  department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: `https://careers.example.test/jobs/${sourceId}/${id}`,
  snippet: "Build reliable services for people who are looking for work.", publishedAt: "2026-12-01T09:30:00.000Z",
});
const sourceRow = (id: number, provider = "greenhouse"): CatalogSourceRow => ({
  id, companyId: 3, provider, boardToken: `fictional-${id}`, status: "verified", evidenceUrl: "https://careers.example.test",
  etag: null, lastCount: null, lastFetchedAt: null,
});

interface StatusRow extends RowDataPacket { Value: string }
/** Digests MySQL has dropped because its fixed-size digest table is full; a dropped statement counts as none. */
async function digestsLost(pool: Pool): Promise<number> {
  const [rows] = await pool.query<StatusRow[]>("SHOW GLOBAL STATUS LIKE 'Performance_schema_digest_lost'");
  return Number(rows[0]?.Value ?? Number.NaN);
}
let lostAtReset = Number.NaN;

async function reset(pool: Pool, sources: CatalogSourceRow[]) {
  // The digest table holds a fixed number of (schema, statement) rows (performance_schema_digests_size, 10,000 by
  // default). Late in a full e2e run every earlier worker database has filled it, so this file's statements would
  // land in the overflow row and count as zero. Each test starts from an empty table instead (CI runs one worker).
  await pool.query("TRUNCATE TABLE performance_schema.events_statements_summary_by_digest");
  lostAtReset = await digestsLost(pool);
  await pool.query("DELETE FROM catalogJobs; DELETE FROM companyJobSources; UPDATE writeCounts SET inserted = 0, updated = 0");
  if (sources.length === 0) return;
  await pool.query("INSERT INTO companyJobSources (id,companyId,provider,boardToken,evidenceUrl,status) VALUES ?",
    [sources.map(source => [source.id, source.companyId, source.provider, source.boardToken, source.evidenceUrl, source.status])]);
}
async function written(pool: Pool): Promise<{ inserted: number; updated: number }> {
  const [rows] = await pool.query<WrittenRow[]>("SELECT inserted, updated FROM writeCounts");
  await pool.query("UPDATE writeCounts SET inserted = 0, updated = 0");
  return { inserted: Number(rows[0]?.inserted ?? 0), updated: Number(rows[0]?.updated ?? 0) };
}
/** Statements this database has run against catalogJobs, by kind, from the server's own digest table. */
async function jobStatements(pool: Pool): Promise<Record<string, number>> {
  // A dropped digest would read as a statement that never ran: fail on it rather than count it as zero.
  expect(await digestsLost(pool), "MySQL dropped statement digests during this test; the counts would be wrong").toBe(lostAtReset);
  const [rows] = await pool.query<StatementRow[]>(`SELECT LOWER(SUBSTRING_INDEX(DIGEST_TEXT, ' ', 1)) AS kind, SUM(COUNT_STAR) AS total
    FROM performance_schema.events_statements_summary_by_digest
    WHERE SCHEMA_NAME = DATABASE() AND DIGEST_TEXT LIKE '%\`catalogJobs\`%' AND DIGEST_TEXT NOT LIKE '%performance_schema%'
      AND DIGEST_TEXT NOT LIKE 'DELETE%' AND DIGEST_TEXT NOT LIKE 'CREATE%'
    GROUP BY kind`);
  return Object.fromEntries(rows.map(row => [row.kind, Number(row.total)]));
}
const delta = (after: Record<string, number>, before: Record<string, number>, kind: string) => (after[kind] ?? 0) - (before[kind] ?? 0);

test("a 1,000-job board: the first read inserts it in bounded statements, a replay rewrites nothing and only marks it seen, and an edit writes only what changed", async ({ catalog: { pool, store } }) => {
  const source = sourceRow(7);
  await reset(pool, [source]);
  const board = Array.from({ length: 1000 }, (_, index) => job(7, index + 1));

  let before = await jobStatements(pool);
  expect(await store.applyFetch(source, { notModified: false, jobs: board, etag: '"v1"' }, BEFORE)).toEqual({ applied: true, closed: 0, count: 1000 });
  let after = await jobStatements(pool);
  expect(await written(pool)).toEqual({ inserted: 1000, updated: 0 });
  // 1,000 jobs in five statements, not 1,000.
  expect(delta(after, before, "insert")).toBe(5);
  expect(delta(after, before, "update")).toBe(0);

  // The same board again: nothing changed, so no row is rewritten. Each posting was seen, so its lastSeenAt moves
  // (JOBS-last-seen) in five bounded statements, not 1,000, and its updatedAt stays where the first read put it.
  // JOBS-full-read: this read returned the board, so the same 1,000 postings get their lastFullReadAt stamped in five
  // more bounded statements; a 304 would write neither.
  const second = { ...source, etag: '"v1"', lastCount: 1000, lastFetchedAt: BEFORE };
  before = after;
  expect(await store.applyFetch(second, { notModified: false, jobs: board, etag: '"v2"' }, NOW)).toEqual({ applied: true, closed: 0, count: 1000 });
  after = await jobStatements(pool);
  expect(await written(pool)).toEqual({ inserted: 0, updated: 1000 + 1000 });
  expect(delta(after, before, "insert")).toBe(0);
  expect(delta(after, before, "update")).toBe(5 + 5);
  const [seenAgain] = await pool.query<JobRow[]>("SELECT id, externalId, title, closedAt, updatedAt, lastSeenAt, firstSeenAt FROM catalogJobs WHERE externalId = '500'");
  expect(seenAgain, "a sighting is not a change").toEqual([expect.objectContaining({ title: "Role 500", updatedAt: BEFORE, lastSeenAt: NOW })]);

  // 10 edits, 5 new, 5 gone: 15 rows written by one statement, 5 closed by one, and the 985 unchanged postings
  // marked seen and full-read in five statements each.
  const third = { ...second, etag: '"v2"', lastFetchedAt: NOW };
  const later = new Date(NOW.getTime() + 3_600_000);
  const edited = [
    ...board.slice(0, 995).map((row, index) => (index < 10 ? { ...row, title: `${row.title}, edited` } : row)),
    ...Array.from({ length: 5 }, (_, index) => job(7, 2000 + index)),
  ];
  before = after;
  expect(await store.applyFetch(third, { notModified: false, jobs: edited, etag: '"v3"' }, later)).toEqual({ applied: true, closed: 5, count: 1000 });
  after = await jobStatements(pool);
  expect(await written(pool)).toEqual({ inserted: 5, updated: 15 + 985 + 985 });
  expect(delta(after, before, "insert")).toBe(1);
  expect(delta(after, before, "update")).toBe(1 + 5 + 5);

  const [rows] = await pool.query<JobRow[]>("SELECT id, externalId, title, closedAt, updatedAt, lastSeenAt, firstSeenAt FROM catalogJobs ORDER BY id");
  expect(rows.filter(row => row.closedAt === null)).toHaveLength(1000);
  expect(rows.filter(row => row.closedAt !== null).map(row => row.externalId)).toEqual(["996", "997", "998", "999", "1000"]);
  const byId = new Map(rows.map(row => [row.externalId, row]));
  expect(byId.get("1")).toMatchObject({ title: "Role 1, edited", updatedAt: later, lastSeenAt: later, firstSeenAt: BEFORE });
  expect(byId.get("500"), "an unchanged job keeps the row its first read wrote; only its sighting moves").toMatchObject({ title: "Role 500", updatedAt: BEFORE, lastSeenAt: later });
  expect(byId.get("2000")).toMatchObject({ firstSeenAt: later, closedAt: null });

  // A job that comes back is reopened on its own row.
  const fourth = { ...third, etag: '"v3"', lastFetchedAt: later };
  const reopenedAt = new Date(later.getTime() + 3_600_000);
  const closedId = byId.get("996")?.id;
  expect(await store.applyFetch(fourth, { notModified: false, jobs: [...edited, job(7, 996)], etag: '"v4"' }, reopenedAt)).toEqual({ applied: true, closed: 0, count: 1001 });
  // The reopened row, and the 1,000 open postings this read returned again, marked seen and full-read.
  expect(await written(pool)).toEqual({ inserted: 0, updated: 1 + 1000 + 1000 });
  const [reopened] = await pool.query<JobRow[]>("SELECT id, externalId, closedAt, lastSeenAt FROM catalogJobs WHERE externalId = '996'");
  expect(reopened).toEqual([expect.objectContaining({ id: closedId, closedAt: null, lastSeenAt: reopenedAt })]);
  const [sources] = await pool.query<RowDataPacket[]>("SELECT etag, lastCount, lastFetchedAt, status FROM companyJobSources WHERE id = 7");
  expect(sources).toEqual([expect.objectContaining({ etag: '"v4"', lastCount: 1001, lastFetchedAt: reopenedAt, status: "verified" })]);
});

test("a board that keeps every job id but edits every job is rewritten in bounded statements", async ({ catalog: { pool, store } }) => {
  const source = sourceRow(8);
  await reset(pool, [source]);
  const board = Array.from({ length: 450 }, (_, index) => job(8, index + 1));
  await store.applyFetch(source, { notModified: false, jobs: board, etag: '"v1"' }, BEFORE);
  await written(pool);
  const before = await jobStatements(pool);
  const moved = board.map(row => ({ ...row, publishedAt: "2026-11-01T00:00:00.000Z" }));
  expect(await store.applyFetch({ ...source, etag: '"v1"', lastCount: 450, lastFetchedAt: BEFORE }, { notModified: false, jobs: moved, etag: '"v2"' }, NOW))
    .toEqual({ applied: true, closed: 0, count: 450 });
  expect(await written(pool)).toEqual({ inserted: 0, updated: 450 });
  expect(delta(await jobStatements(pool), before, "insert")).toBe(3);
  const [dates] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM catalogJobs WHERE sourceId = 8 AND publishedAt = '2026-11-01 00:00:00' AND closedAt IS NULL");
  expect(Number(dates[0]?.total)).toBe(450);
});

test("one run keeps 300 boards fresh inside its budget: three providers side by side, a 304 for most, a changed list for some", async ({ catalog: { pool, store } }) => {
  const providers = ["greenhouse", "ashby", "lever"];
  const sources = Array.from({ length: 300 }, (_, index) => sourceRow(100 + index, providers[index % 3]));
  await reset(pool, sources);
  // First run: every board is new, 20 jobs each.
  const firstRead = async (source: CatalogSourceRow): Promise<CatalogBoardRead> => ({
    expected: { ...source },
    result: { ok: true, notModified: false, bytes: 1, etag: `"v1-${source.id}"`, jobs: Array.from({ length: 20 }, (_, index) => {
      const { companyId: _companyId, sourceId: _sourceId, jobFunction: _jobFunction, level: _level, ...normalized } = job(source.id, index + 1);
      return normalized;
    }) },
  });
  let started = Date.now();
  // JOBS-crawl-delay: this test measures database scale, not network pacing, so it states "no crawl delay" rather than
  // reading a live robots.txt for three providers on every run - the seam exists for exactly that.
  const noStatedDelay = async () => null;
  const first = await createJobCatalogSync(store, () => true, { read: firstRead, gapMs: 0, crawlDelayMs: noStatedDelay })({ nowMs: BEFORE.getTime(), windowKey: "2026-12-10T10:00Z" });
  const firstMs = Date.now() - started;
  expect(first).toEqual({ processed: 300, failed: 0, notes: ["publish: 300 read, 300 published, 0 unchanged (304), 0 superseded, 0 failed, 0 closed"] });
  expect(await written(pool)).toEqual({ inserted: 6000, updated: 0 });

  // An hour later: every tenth board changed one job and dropped one; the rest answer 304.
  const due = await store.loadSources(NOW);
  expect(due).toHaveLength(300);
  const secondRead = async (source: CatalogSourceRow): Promise<CatalogBoardRead> => {
    if (source.id % 10 !== 0) return { expected: { ...source }, result: { ok: true, notModified: true, bytes: 0, etag: source.etag ?? '"v1"' } };
    const jobs = Array.from({ length: 19 }, (_, index) => {
      const { companyId: _companyId, sourceId: _sourceId, jobFunction: _jobFunction, level: _level, ...normalized } = job(source.id, index + 1, index === 0 ? "Role 1, edited" : undefined);
      return normalized;
    });
    return { expected: { ...source }, result: { ok: true, notModified: false, bytes: 1, etag: `"v2-${source.id}"`, jobs } };
  };
  started = Date.now();
  const second = await createJobCatalogSync(store, () => true, { read: secondRead, gapMs: 0, crawlDelayMs: noStatedDelay })({ nowMs: NOW.getTime(), windowKey: "2026-12-10T12:00Z" });
  const secondMs = Date.now() - started;
  expect(second).toEqual({ processed: 300, failed: 0, notes: ["publish: 300 read, 30 published, 270 unchanged (304), 0 superseded, 0 failed, 30 closed"] });
  // 30 boards changed: one edit and one close each, and their 18 unchanged postings marked seen and full-read. The 270
  // boards that answered 304 write no job content, but they do sight their 20 postings each: a 304 is the board's list
  // unchanged, and without that sighting those postings keep a lastSeenAt from before the retire window and are
  // hidden while still live; a 304 writes no lastFullReadAt (JOBS-full-read).
  expect(await written(pool)).toEqual({ inserted: 0, updated: 30 * (1 + 1 + 18 + 18) + 270 * 20 });
  const [fresh] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM companyJobSources WHERE lastFetchedAt = ? AND status = 'verified'", [NOW]);
  expect(Number(fresh[0]?.total)).toBe(300);
  const [open] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM catalogJobs WHERE closedAt IS NULL");
  expect(Number(open[0]?.total)).toBe(6000 - 30);
  // Each source's stored count is exactly its open rows (D-503 (5): drift is visible).
  const [drift] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM companyJobSources s
    WHERE s.lastCount <> (SELECT COUNT(*) FROM catalogJobs j WHERE j.sourceId = s.id AND j.closedAt IS NULL)`);
  expect(Number(drift[0]?.total)).toBe(0);
  console.log(`[catalog-sync-scale] 300 boards: first run ${firstMs} ms (6,000 inserts), hourly run ${secondMs} ms (270 unchanged, 30 changed)`);
  expect(Math.max(firstMs, secondMs)).toBeLessThan(JOB_CATALOG_SYNC_BUDGET_MS / 4);
});
