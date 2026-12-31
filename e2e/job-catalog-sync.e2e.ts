// Actual production factory and MySQL transactions; no application server or live
// provider. The worker owns a random database, never the URL's existing schema.
//
// This fixture builds that schema by hand, from the deploy migrations listed below, and nothing here knows when the
// app's schema moves past it. So: when a deploy migration adds or changes a column the sync selects, add that file to
// the list in the fixture. Missing one does not fail a schema check - it fails later, at runtime, as
// "Unknown column 'x' in 'field list'", which is how 0185 broke this file and catalog-sync-scale.e2e.ts on 23 Dec 2026.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, getTableColumns, sql } from "drizzle-orm";
import mysql, { type ConnectionOptions, type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test as base } from "playwright/test";
import { Headers, Response } from "undici";
import { companyJobSources } from "../drizzle/schema";
import { getDb } from "../server/db";
import { createDrizzleCatalogSyncStore, syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "../server/jobSources/sync";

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
// isolated database replays its migration too. The guard below fails loudly when the list falls behind the schema.
const notFoundStreakMigration = readFileSync(new URL("../drizzle/deploy/0195_job_source_not_found_streak.sql", import.meta.url), "utf8");
// JOBS-refusal-record (31 Dec 2026): the sync selects and writes companyJobSources.lastAttemptAt and
// consecutiveRefusals, so this isolated database replays 0196 too. The guard below fails loudly when the list
// falls behind the schema, which is how the pull request before this line found the missing replay.
const attemptRecordMigration = readFileSync(new URL("../drizzle/deploy/0196_job_source_attempt_record.sql", import.meta.url), "utf8");
// JOBS-source-failure-state (31 Dec 2026): the sync selects and writes companyJobSources.lastFailureText and
// lastFailureAt, so this isolated database replays 0197 too. The guard below fails loudly when the list falls behind
// the schema.
const failureStateMigration = readFileSync(new URL("../drizzle/deploy/0197_job_source_failure_state.sql", import.meta.url), "utf8");
const NOW = new Date("2026-12-06T12:00:00.000Z");
type Fixture = { pool: Pool; cron: CatalogSyncStore; page: CatalogSyncStore; source: () => Promise<CatalogSourceRow> };
interface CountRow extends RowDataPacket { total: number }
interface JobRow extends RowDataPacket { externalId: string; title: string; closedAt: Date | null; lastSeenAt: Date; updatedAt: Date }
interface SourceRow extends RowDataPacket { etag: string | null; lastCount: number | null; lastFetchedAt: Date | null }

function localTarget(): URL {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Set E2E_DATABASE_URL explicitly for the isolated catalog proof");
  const url = new URL(raw);
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname) || !url.port || !url.username) {
    throw new Error("Catalog proof requires an explicit loopback MySQL host, port and user");
  }
  return url;
}

// A file-specific worker fixture isolates server/db.ts's process-cached client
// from all other e2e files. Both store objects use independent pool connections.
const test = base.extend<Record<never, never>, { catalog: Fixture }>({
  catalog: [async ({}, use) => {
    const target = localTarget();
    const options: ConnectionOptions = {
      host: target.hostname, port: Number(target.port), user: decodeURIComponent(target.username),
      password: decodeURIComponent(target.password), multipleStatements: true, timezone: "Z", connectTimeout: 5_000,
    };
    const database = `sw_catalog_sync_${randomUUID().replaceAll("-", "")}`;
    const admin = await mysql.createConnection(options);
    const previous = process.env.DATABASE_URL;
    let created = false;
    let pool: Pool | undefined;
    let ownedRuntime: Awaited<ReturnType<typeof getDb>> = null;
    try {
      await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      created = true;
      pool = mysql.createPool({ ...options, database, connectionLimit: 6 });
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
      await pool.query(failureStateMigration);
      // The list above is hand-kept, so check it against the schema drizzle actually selects: a column the sync
      // reads but this fixture never creates used to surface as "Failed query" on every test in the file, three
      // CI rounds after the migration landed (0185 on 23 Dec 2026, 0188 on 25 Dec 2026).
      const [fixtureColumns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM companyJobSources");
      const fixtureColumnsCreated = new Set(fixtureColumns.map(row => String(row.Field)));
      const selected = Object.values(getTableColumns(companyJobSources)).map(column => column.name);
      expect(selected.filter(name => !fixtureColumnsCreated.has(name)), "this fixture must replay the deploy migration for every column the sync selects").toEqual([]);
      target.pathname = `/${database}`;
      process.env.DATABASE_URL = target.href;
      const runtime = await getDb();
      if (!runtime) throw new Error("Isolated catalog database is unavailable");
      const [identity] = await runtime.execute(sql`SELECT DATABASE() AS databaseName`);
      expect(identity, "verify the cached production client before any store writes").toEqual([{ databaseName: database }]);
      ownedRuntime = runtime;
      await use({
        pool, cron: await createDrizzleCatalogSyncStore(), page: await createDrizzleCatalogSyncStore(),
        source: async () => {
          const [source] = await runtime.select().from(companyJobSources).where(eq(companyJobSources.id, 7));
          if (!source) throw new Error("Missing isolated catalog source");
          return source;
        },
      });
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

test.beforeEach(async ({ catalog: { pool } }) => {
  await pool.query("DELETE FROM catalogJobs; DELETE FROM companyJobSources");
  await pool.query(`INSERT INTO companyJobSources
    (id,companyId,provider,boardToken,evidenceUrl,status,lastFetchedAt,lastCount,etag) VALUES
    (7,3,'greenhouse','fictional-atomic','https://careers.example.test','verified','2026-12-06 10:00:00',2,'"previous"')`);
  // JOBS-full-read: these postings carry a full-read stamp inside the window, so a read of this board is conditional.
  // A board whose postings have none is read unconditionally by design, and the 304 races below are about the
  // conditional read.
  await pool.query(`INSERT INTO catalogJobs
    (id,companyId,sourceId,externalId,title,locations,level,applyUrl,lastSeenAt,lastFullReadAt) VALUES
    (1,3,7,'1','Original engineer','[]',3,'https://careers.example.test/jobs/1','2026-12-06 10:00:00','2026-12-06 10:00:00'),
    (3,3,7,'removed','Previously open','[]',3,'https://careers.example.test/jobs/3','2026-12-06 10:00:00','2026-12-06 10:00:00')`);
});

async function snapshot(pool: Pool) {
  const [jobs] = await pool.query<JobRow[]>("SELECT * FROM catalogJobs ORDER BY id");
  const [sources] = await pool.query<SourceRow[]>("SELECT * FROM companyJobSources ORDER BY id");
  return { jobs, sources };
}

function fullResponse(ids = [1, 2], etag = '"replacement"') {
  return new Response(JSON.stringify({ jobs: ids.map(id => ({
    id, title: `Replacement role ${id}`, absolute_url: `https://careers.example.test/jobs/${id}`,
  })) }), { headers: { etag } });
}

for (const failure of ["second upsert", "closure", "metadata"] as const) {
  test(`${failure} failure rolls back every job, closure and source field`, async ({ catalog }) => {
    const { pool, cron } = catalog;
    const source = await catalog.source();
    const before = await snapshot(pool);
    const trigger = failure === "second upsert"
      ? "BEFORE INSERT ON catalogJobs FOR EACH ROW BEGIN IF NEW.externalId='2' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected catalog write'; END IF; END"
      : failure === "closure"
        ? "BEFORE UPDATE ON catalogJobs FOR EACH ROW BEGIN IF NEW.closedAt IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected catalog write'; END IF; END"
        : "BEFORE UPDATE ON companyJobSources FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected catalog write'";
    await pool.query(`CREATE TRIGGER catalog_write_failure ${trigger}`);
    try {
      await expect(syncOneSource(source, cron, NOW, async () => fullResponse())).rejects.toThrow();
      expect(await snapshot(pool), "failed publication preserves the entire previous representation").toEqual(before);
    } finally {
      await pool.query("DROP TRIGGER catalog_write_failure");
    }
  });
}

for (const staleCaller of ["cron", "page-open"] as const) {
  test(`a delayed ${staleCaller} 304 cannot replace a competing full response's validator/count`, async ({ catalog }) => {
    const source = await catalog.source();
    const staleStore = staleCaller === "cron" ? catalog.cron : catalog.page;
    const writerStore = staleCaller === "cron" ? catalog.page : catalog.cron;
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    let sentValidator: string | null = null;
    const pending = syncOneSource(source, staleStore, NOW, async (_url, options) => {
      sentValidator = new Headers(options?.headers).get("if-none-match");
      started.resolve();
      return response.promise;
    });
    void pending.catch(() => undefined);
    try {
      await started.promise;
      expect(sentValidator).toBe('"previous"');
      const newer = new Date(NOW.getTime() + 1_000);
      await syncOneSource(await catalog.source(), writerStore, newer, async () => fullResponse([2]));
      const published = await snapshot(catalog.pool);
      expect(published.sources[0]).toMatchObject({ etag: '"replacement"', lastCount: 1 });
      response.resolve(new Response(null, { status: 304 }));
      await pending;
      const after = await snapshot(catalog.pool);
      expect(after.jobs, "304 never changes published jobs or lastSeenAt").toEqual(published.jobs);
      expect(after.sources, "a stale 304 cannot roll back validator, count or successful freshness").toEqual(published.sources);
    } finally {
      response.resolve(new Response(null, { status: 304 }));
      await pending.catch(() => undefined);
    }
  });
}

test("same-second full responses wait before writing jobs and publish exactly one complete representation", async ({ catalog }) => {
  // Keep time AND count unchanged: only the exact, case-sensitive ETag bytes can
  // distinguish these generations under the schema's case-insensitive collation.
  await catalog.pool.query("UPDATE companyJobSources SET lastFetchedAt=?, updatedAt=? WHERE id=7", [NOW, NOW]);
  const source = await catalog.source();
  expect(source.lastFetchedAt).toEqual(NOW);
  const before = await snapshot(catalog.pool);
  const blocker = await catalog.pool.getConnection();
  const variants = [{ ids: [11, 12], etag: '"Previous"' }, { ids: [21, 22], etag: '"PREVIOUS"' }];
  const pending: Promise<Awaited<ReturnType<typeof syncOneSource>>>[] = [];
  try {
    await blocker.beginTransaction();
    await blocker.query("SELECT id FROM companyJobSources WHERE id=7 FOR UPDATE");
    for (const [index, store] of Array.from([catalog.cron, catalog.page].entries())) {
      const variant = variants[index];
      if (!variant) throw new Error("Missing full-response variant");
      const request = syncOneSource({ ...source }, store, NOW, async () => fullResponse(variant.ids, variant.etag));
      void request.catch(() => undefined);
      pending.push(request);
    }
    await expect.poll(async () => {
      const [rows] = await catalog.pool.query<CountRow[]>(`SELECT COUNT(DISTINCT w.REQUESTING_THREAD_ID) AS total
        FROM performance_schema.data_lock_waits w
        JOIN performance_schema.data_locks requested
          ON requested.ENGINE=w.ENGINE AND requested.ENGINE_LOCK_ID=w.REQUESTING_ENGINE_LOCK_ID
        JOIN performance_schema.threads blocking ON blocking.THREAD_ID=w.BLOCKING_THREAD_ID
        WHERE requested.OBJECT_SCHEMA=DATABASE() AND requested.OBJECT_NAME='companyJobSources'
          AND requested.INDEX_NAME='PRIMARY' AND requested.LOCK_TYPE='RECORD' AND requested.LOCK_DATA='7'
          AND blocking.PROCESSLIST_ID=?`, [blocker.threadId]);
      return Number(rows[0]?.total ?? 0);
    }, { timeout: 8_000, intervals: [20, 50, 100], message: "both publications must actually wait on the owned source-row lock" }).toBe(2);
    const [jobLocks] = await catalog.pool.query<CountRow[]>(`SELECT COUNT(*) AS total
      FROM performance_schema.data_locks WHERE OBJECT_SCHEMA=DATABASE()
        AND OBJECT_NAME='catalogJobs' AND LOCK_TYPE='RECORD'`);
    expect(Number(jobLocks[0]?.total ?? 0), "neither blocked publication has touched any job row").toBe(0);
    expect(await snapshot(catalog.pool), "readers retain the whole previous representation behind the barrier").toEqual(before);
    await blocker.commit();
    const outcomes = await Promise.all(pending);
    expect(outcomes.filter(outcome => outcome.ok), "exactly one competing full response commits").toHaveLength(1);
    expect(outcomes.filter(outcome => !outcome.ok)).toEqual([{ ok: false, closed: 0, count: 0 }]);
    const winner = variants[outcomes.findIndex(outcome => outcome.ok)];
    if (!winner) throw new Error("No winning catalog publication");
    const after = await snapshot(catalog.pool);
    expect(after.sources).toEqual([expect.objectContaining({ etag: winner.etag, lastCount: 2, lastFetchedAt: NOW, status: "verified" })]);
    expect(after.jobs.filter(job => job.closedAt === null).map(job => ({ externalId: job.externalId, title: job.title, lastSeenAt: job.lastSeenAt })))
      .toEqual(winner.ids.map(id => ({ externalId: String(id), title: `Replacement role ${id}`, lastSeenAt: NOW })));
    expect(after.jobs.map(job => job.externalId).sort(), "the superseded response inserts no rows, even closed ones")
      .toEqual(["1", "removed", ...winner.ids.map(String)].sort());
    expect(after.jobs.filter(job => ["1", "removed"].includes(job.externalId)).map(job => job.closedAt)).toEqual([NOW, NOW]);
  } finally {
    try { await blocker.rollback(); }
    finally {
      try { await Promise.allSettled(pending); }
      finally { blocker.release(); }
    }
  }
});

function delayedRead(source: CatalogSourceRow, store: CatalogSyncStore, now = NOW) {
  const response = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const pending = syncOneSource(source, store, now, async () => { started.resolve(); return response.promise; });
  void pending.catch(() => undefined);
  return { response, started: started.promise, pending };
}

test("a late failed read cannot degrade a freshly committed representation", async ({ catalog }) => {
  const late = delayedRead(await catalog.source(), catalog.cron, new Date(NOW.getTime() + 2_000));
  try {
    await late.started;
    await syncOneSource(await catalog.source(), catalog.page, new Date(NOW.getTime() + 1_000), async () => fullResponse([2]));
    const published = await snapshot(catalog.pool);
    expect(published.sources).toEqual([expect.objectContaining({ status: "verified", etag: '"replacement"', lastCount: 1 })]);
    late.response.resolve(new Response(null, { status: 503 }));
    expect(await late.pending).toEqual({ ok: false, closed: 0, count: 0 });
    expect(await snapshot(catalog.pool), "failure changes neither fresh source metadata nor jobs").toEqual(published);
  } finally {
    late.response.resolve(new Response(null, { status: 503 }));
    await late.pending.catch(() => undefined);
  }
});

const sourceChanges = [
  ["demotion", "UPDATE companyJobSources SET status='unverified' WHERE id=7"],
  ["board identity", "UPDATE companyJobSources SET boardToken='fictional-rebound' WHERE id=7"],
  ["provider", "UPDATE companyJobSources SET provider='lever' WHERE id=7"],
  ["company binding", "INSERT INTO companies VALUES (4); UPDATE companyJobSources SET companyId=4 WHERE id=7"],
  ["ownership evidence", "UPDATE companyJobSources SET evidenceUrl='https://other.example.test' WHERE id=7"],
] as const;
for (const [label, change] of sourceChanges) {
  test(`a delayed full response after source ${label} changes no job or source field`, async ({ catalog }) => {
    const late = delayedRead(await catalog.source(), catalog.page);
    try {
      await late.started;
      await catalog.pool.query(change);
      const changed = await snapshot(catalog.pool);
      late.response.resolve(fullResponse([2]));
      expect(await late.pending).toEqual({ ok: false, closed: 0, count: 0 });
      expect(await snapshot(catalog.pool), "obsolete ownership must not publish into the rebound source").toEqual(changed);
    } finally {
      late.response.resolve(fullResponse([2]));
      await late.pending.catch(() => undefined);
    }
  });
}

// P0-catalog-field-clamp (JOBS-engine §3.5): MySQL refuses a value longer than its column (ER_DATA_TOO_LONG), which
// failed the whole board every hour and hid it from search (Databricks: locations of 349, 415 and 381 characters
// against VARCHAR(300)). A title, location and department longer than their columns must publish, fitted to the
// column, while `locations` keeps every place read from the provider's full text.
interface FittedRow extends RowDataPacket {
  externalId: string; title: string; rawLocation: string | null; department: string | null; locations: string;
  titleLength: number; locationLength: number | null; departmentLength: number | null;
}
/** Whole words, exactly `length` characters. */
function wordsOf(length: number, word: string): string {
  let text = word;
  while (text.length + 1 + word.length <= length) text += ` ${word}`;
  return text.padEnd(length, "s");
}
/** Distinct fictional places, joined the way a multi-office posting lists them, exactly `length` characters. */
function placesOf(length: number): { text: string; places: string[] } {
  const places: string[] = [];
  let text = "";
  for (let i = 1; ; i += 1) {
    const next = `Fictional Harbor ${i}`;
    const joined = text ? `${text}; ${next}` : next;
    if (joined.length > length) break;
    places.push(next);
    text = joined;
  }
  const pad = "a".repeat(length - text.length);
  places[places.length - 1] += pad;
  return { text: text + pad, places };
}
const LONG = { title: wordsOf(350, "Engineer"), department: wordsOf(250, "Platform"), location: placesOf(400) };
const longBoards = [
  { provider: "greenhouse", boardToken: "fictional-atomic", ids: ["31", "32"], payload: () => ({ jobs: [
    { id: 31, title: LONG.title, absolute_url: "https://careers.example.test/jobs/31", location: { name: LONG.location.text }, departments: [{ name: LONG.department }] },
    { id: 32, title: "Short role", absolute_url: "https://careers.example.test/jobs/32" },
  ] }) },
  { provider: "ashby", boardToken: "fictional-ashby", ids: ["a-31", "a-32"], payload: () => ({ jobs: [
    { id: "a-31", title: LONG.title, jobUrl: "https://careers.example.test/jobs/a-31", location: LONG.location.text, department: LONG.department },
    { id: "a-32", title: "Short role", jobUrl: "https://careers.example.test/jobs/a-32" },
  ] }) },
  { provider: "lever", boardToken: "fictional-lever", ids: ["l-31", "l-32"], payload: () => [
    { id: "l-31", text: LONG.title, hostedUrl: "https://careers.example.test/jobs/l-31", categories: { location: LONG.location.text, department: LONG.department } },
    { id: "l-32", text: "Short role", hostedUrl: "https://careers.example.test/jobs/l-32" },
  ] },
] as const;
for (const board of longBoards) {
  test(`a ${board.provider} posting whose title, location and department are longer than their columns publishes, fitted`, async ({ catalog }) => {
    expect([LONG.title.length, LONG.location.text.length, LONG.department.length], "the fixture is over every column").toEqual([350, 400, 250]);
    await catalog.pool.query("UPDATE companyJobSources SET provider=?, boardToken=? WHERE id=7", [board.provider, board.boardToken]);
    const source = await catalog.source();
    const outcome = await syncOneSource(source, catalog.cron, NOW, async () => new Response(JSON.stringify(board.payload()), { headers: { etag: '"long-fields"' } }));
    expect(outcome, "the board publishes instead of failing on ER_DATA_TOO_LONG").toEqual({ ok: true, closed: 2, count: 2 });
    const [rows] = await catalog.pool.query<FittedRow[]>(`SELECT externalId, title, rawLocation, department, locations,
        CHAR_LENGTH(title) AS titleLength, CHAR_LENGTH(rawLocation) AS locationLength, CHAR_LENGTH(department) AS departmentLength
      FROM catalogJobs WHERE sourceId=7 AND closedAt IS NULL ORDER BY externalId`);
    expect(rows.map(row => row.externalId)).toEqual([...board.ids]);
    const [long, short] = rows;
    if (!long || !short) throw new Error("Missing published catalog rows");
    for (const [stored, storedLength, original, limit] of [
      [long.title, long.titleLength, LONG.title, 300],
      [long.rawLocation, long.locationLength, LONG.location.text, 300],
      [long.department, long.departmentLength, LONG.department, 200],
    ] as const) {
      expect(storedLength, "the stored text fits its column").toBeLessThanOrEqual(limit);
      expect(storedLength, "and uses the room it has").toBeGreaterThan(limit - 30);
      expect(stored?.endsWith("…"), "it says it was cut").toBe(true);
      expect(original.startsWith(stored?.slice(0, -1) ?? "\u0000"), "what is kept is the provider's own text").toBe(true);
    }
    expect(JSON.parse(long.locations), "filters keep every place: the list is read before the cut").toEqual(LONG.location.places);
    expect(short).toMatchObject({ title: "Short role", rawLocation: null, department: null });
    const after = await snapshot(catalog.pool);
    expect(after.sources).toEqual([expect.objectContaining({ status: "verified", etag: '"long-fields"', lastCount: 2, lastFetchedAt: NOW })]);
    // The next hourly read returns the same long posting. Its fitted text is what is stored, so nothing is rewritten:
    // its updatedAt stays at the first read. It was seen again, so its lastSeenAt moves (JOBS-last-seen).
    const nextHour = new Date(NOW.getTime() + 3_600_000);
    const replay = await syncOneSource(await catalog.source(), catalog.cron, nextHour, async () => new Response(JSON.stringify(board.payload()), { headers: { etag: '"long-fields-again"' } }));
    expect(replay).toEqual({ ok: true, closed: 0, count: 2 });
    const [again] = await catalog.pool.query<JobRow[]>("SELECT externalId, title, closedAt, lastSeenAt, updatedAt FROM catalogJobs WHERE sourceId=7 AND closedAt IS NULL ORDER BY externalId");
    expect(again.map(row => [row.title, row.updatedAt]), "an unchanged long posting is not rewritten on the next read").toEqual(rows.map(row => [row.title, NOW]));
    expect(again.map(row => row.lastSeenAt), "but it was seen again").toEqual([nextHour, nextHour]);
  });
}
