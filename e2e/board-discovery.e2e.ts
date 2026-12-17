// SEARCH-board-discovery-integration (D-465, D-504): composed board-discovery queue -> claim -> proof
// -> existing jobs-index admission on real MySQL 8, in a random throwaway database copied from the
// prepared e2e schema. Every board, company and domain here is fictional; nothing reads a provider.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/mysql2";
import * as mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import type { BoardDiscoveryDatabase } from "../server/boardDiscoveryStore";
import { createBoardDiscoveryStore } from "../server/boardDiscoveryStore";
import { createDiscoveryIndexSource, createBoardDiscoverySweepJob } from "../server/boardDiscoveryIntegration";
import type { BoardProbe } from "../server/discoveredJobBoards";
import { createBoardProof, createDrizzleJobsIndexStore, createJobsIndex } from "../server/jobsIndex";
import { JOBS_INDEX_SOURCE_ADDED_ACTION } from "../shared/jobsIndex";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";

// FK order: every referenced table is created before the table that references it.
const TABLES = [
  "boardDiscoveryCandidates", "boardDiscoveryMonths", "boardDiscoveryCursors", "boardDiscoverySources",
  "canonicalPeople", "users", "companies", "companyDomains", "companyJobSources", "operationalActivityLogs",
] as const;
const NOON = new Date("2031-03-01T12:00:00.000Z");
const OWNER = "0123456789abcdef0123456789abcdef";

interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface CountRow extends RowDataPacket { total: number }

async function withDiscoverySchema(run: (fixture: { pool: Pool; db: BoardDiscoveryDatabase }) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Board discovery proof refuses a non-local MySQL database");
  const prepared = decodeURIComponent(url.pathname.slice(1));
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
  const database = `sw_board_discovery_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined, created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 6 });
    for (const table of TABLES) {
      const [rows] = await admin.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${prepared}\`.\`${table}\``);
      const definition = rows[0]?.["Create Table"];
      if (!definition) throw new Error(`The prepared e2e schema has no ${table}; run scripts/e2e-server.mjs prepare first`);
      await pool.query(definition);
    }
    await run({ pool, db: drizzle(pool) as unknown as BoardDiscoveryDatabase });
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); } finally { await admin.end(); } }
  }
}

async function count(pool: Pool, query: string, params: unknown[] = []): Promise<number> {
  const [rows] = await pool.query<CountRow[]>(query, params);
  return Number(rows[0]?.total ?? 0);
}

const board = (token: string, boardUrl: string) => ({
  source: "common_crawl" as const, provider: "personio" as const, token, boardUrl,
});

function foundProbe(boardUrl: string, website: string, jobs: number): BoardProbe {
  return {
    status: "found", provider: "personio", boardUrl,
    jobs: Array.from({ length: jobs }, (_, index) => ({
      externalId: String(index + 1), title: "Software Engineer", applyUrl: `${website}/jobs/${index + 1}`,
      locations: ["Remote"], workMode: "remote" as const,
    })),
    evidence: { name: "Acorn Labs", website, jobHosts: [new URL(website).hostname] },
  };
}

test("queue -> claim -> proof -> existing admission writes one company, source and audit row; replay adds nothing", async () => {
  await withDiscoverySchema(async ({ pool, db }) => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(false);
    const database = async () => db;
    const store = createBoardDiscoveryStore({ database, clock: () => NOON, enabled: () => true });
    const enqueued = await store.enqueueBatch({ source: "common_crawl", now: NOON.toISOString(), candidates: [board("acorn", "https://acorn.jobs.personio.de")] });
    expect(enqueued).toEqual({ status: "enqueued", counts: { inserted: 1, refreshed: 0, conflicted: 0 } });

    const source = createDiscoveryIndexSource({
      enabled: () => true, database, clock: () => NOON, store, owner: () => OWNER,
      readBoard: async () => foundProbe("https://acorn.jobs.personio.de", "https://acorn-labs-fixture.dev", 3),
    });
    const due = await source.list(NOON.getTime(), 10);
    const first = due[0];
    if (!first) throw new Error("expected one due discovery candidate");
    expect(due).toHaveLength(1);
    expect(await source.index(first, NOON, { dailyLimit: 200 })).toEqual({ status: "added" });

    expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(1);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companyDomains WHERE domain='acorn-labs-fixture.dev'")).toBe(1);
    const [sources] = await pool.query<RowDataPacket[]>("SELECT provider, boardToken, evidenceUrl, status FROM companyJobSources");
    expect(sources).toEqual([{
      provider: "personio", boardToken: "acorn", status: "verified",
      evidenceUrl: "https://acorn.jobs.personio.de#skipwait-jobs-index-proof-v1",
    }]);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM operationalActivityLogs WHERE action=? AND companyDomain='acorn-labs-fixture.dev'", [JOBS_INDEX_SOURCE_ADDED_ACTION])).toBe(1);
    const [candidate] = await pool.query<RowDataPacket[]>("SELECT outcome, resolvedDomain, resolvedName, liveJobCount, leaseOwner, lastTriedMonth FROM boardDiscoveryCandidates");
    expect(candidate).toEqual([{ outcome: "proven", resolvedDomain: "acorn-labs-fixture.dev", resolvedName: "Acorn Labs", liveJobCount: 3, leaseOwner: null, lastTriedMonth: "2031-03" }]);

    // The proven candidate is not due again this month; a forced replay admits nothing twice.
    expect(await source.list(NOON.getTime(), 10)).toEqual([]);
    expect(await source.index({ ...first, liveJobCount: 3 }, NOON, { dailyLimit: 200 })).toEqual({ status: "not_proven" });
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companyJobSources")).toBe(1);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(1);
  });
});

test("the shared daily cap holds across ordinary and discovery admissions", async () => {
  await withDiscoverySchema(async ({ pool, db }) => {
    const database = async () => db;
    const store = createBoardDiscoveryStore({ database, clock: () => NOON, enabled: () => true });
    await store.enqueueBatch({ source: "common_crawl", now: NOON.toISOString(), candidates: [board("spruce", "https://spruce.jobs.personio.de")] });
    const source = createDiscoveryIndexSource({
      enabled: () => true, database, clock: () => NOON, store, owner: () => OWNER,
      readBoard: async () => foundProbe("https://spruce.jobs.personio.de", "https://spruce-fixture.dev", 2),
    });
    const due = await source.list(NOON.getTime(), 10);
    const first = due[0];
    if (!first) throw new Error("expected one due discovery candidate");
    // An ordinary jobs-index admission already spent today's single slot: the same durable audit count holds the cap.
    await pool.query(
      "INSERT INTO operationalActivityLogs (actorUserId, action, outcome, resourceType, resourceId, companyDomain, metadata, createdAt) VALUES (NULL, ?, 'success', 'company_job_source', '1', 'birch-fixture.dev', '{}', ?)",
      [JOBS_INDEX_SOURCE_ADDED_ACTION, new Date(NOON.getTime() - 60_000)],
    );
    expect(await source.index(first, NOON, { dailyLimit: 1 })).toEqual({ status: "daily_cap" });
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companyJobSources")).toBe(0);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(0);
    // The proof intent is preserved with its lease; no second source or company row was written.
    const [candidate] = await pool.query<RowDataPacket[]>("SELECT outcome, resolvedDomain FROM boardDiscoveryCandidates WHERE token='spruce'");
    expect(candidate).toEqual([{ outcome: "proving", resolvedDomain: "spruce-fixture.dev" }]);
    // A second ordinary admission on the same day is also refused by the same shared counter.
    const jobsIndex = createJobsIndex({
      store: createDrizzleJobsIndexStore({ db: database }),
      lookup: async () => ({ state: "listed", source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/birch" }, name: "Birch", proof: "domain" }),
    });
    expect(await jobsIndex.indexCandidate({ name: "Birch", domain: "birch-fixture.dev" }, NOON, { dailyLimit: 1 })).toEqual({ status: "daily_cap" });
  });
});

test("switch-off sweep does zero operational reads and leaves the queue untouched", async () => {
  await withDiscoverySchema(async ({ pool, db }) => {
    const database = async () => db;
    const store = createBoardDiscoveryStore({ database, clock: () => NOON, enabled: () => true });
    await store.enqueueBatch({ source: "common_crawl", now: NOON.toISOString(), candidates: [board("switchoff", "https://switchoff.jobs.personio.de")] });
    let transportCalls = 0, reads = 0;
    const job = createBoardDiscoverySweepJob({
      enabled: () => false,
      store: { readProgress: async () => { reads += 1; return { status: "progress", cursor: null }; } } as never,
      transport: async () => { transportCalls += 1; return { ok: true, status: 200, text: "[]" }; },
      clock: () => NOON, sleep: async () => undefined, owner: OWNER, maxSteps: 2, scopes: [{ host: "jobs.personio.de", matchType: "domain" }],
    });
    expect(await job({ nowMs: NOON.getTime(), windowKey: "2031-03-01T12:00Z" })).toEqual({ processed: 0, failed: 0, skipped: "flag_off" });
    expect(reads).toBe(0);
    expect(transportCalls).toBe(0);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM boardDiscoveryCandidates WHERE outcome='pending'")).toBe(1);
    expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(0);
  });
});
