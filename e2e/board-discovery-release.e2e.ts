// SEARCH-board-discovery-release (D-465, D-497): the composed board-discovery flow on real MySQL 8
// with the released switch (BOARD_DISCOVERY_ENABLED = true), using a throwaway copy of every
// prepared table. The Common Crawl index answers and the Workable feeds are deterministic fixtures;
// no provider is called. It proves: the hourly harvester queues candidates, the hourly jobs-index
// sweep claims and proves them through the permitted reader, the existing admission writes one
// company/source/audit set, catalog sync publishes the jobs, and /jobs search finds them. A
// no-proof board and an unavailable one are recorded honestly and admit nothing.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import * as mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { Response } from "undici";
import { getDb } from "../server/db";
import { createBoardDiscoveryStore } from "../server/boardDiscoveryStore";
import { createBoardDiscoverySweepJob, createDiscoveryIndexSource } from "../server/boardDiscoveryIntegration";
import type { BoardProbe } from "../server/discoveredJobBoards";
import { createJobExplorerStore } from "../server/jobExplorerStore";
import { createDrizzleCatalogSyncStore, syncOneSource } from "../server/jobSources/sync";
import { createJobsIndexSweep } from "../server/jobsIndexSweep";
import { jobsResultsQuerySchema } from "../shared/jobsResults";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import { JOBS_INDEX_SOURCE_ADDED_ACTION } from "../shared/jobsIndex";

const NOON = new Date("2031-03-01T12:00:00.000Z");
const OWNER = "0123456789abcdef0123456789abcdef";

interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface CountRow extends RowDataPacket { total: number }

const BOARDS = {
  acorn: { name: "Acorn Labs", domain: "acorn-fixture.dev", titles: ["Senior Software Engineer", "Product Designer"] },
  birch: { name: "Birch Labs", domain: "birch-fixture.dev", titles: ["Software Engineer, Payments"] },
  cedar: { name: "Cedar Labs", domain: "cedar-fixture.dev", titles: ["Staff Software Engineer", "Software Engineer II"] },
} as const;
type BoardToken = keyof typeof BOARDS;

const board = (token: BoardToken) => ({
  source: "common_crawl", provider: "workable", token, boardUrl: `https://apply.workable.com/${token}/`,
});

function jobsFor(token: BoardToken) {
  const entry = BOARDS[token];
  return entry.titles.map((title, index) => ({
    externalId: String(index + 1), title, applyUrl: `https://${entry.domain}/careers/${index + 1}`,
    rawLocation: "Remote", locations: ["Remote"], workMode: "remote" as const, department: null,
    snippet: "", publishedAt: null,
  }));
}

/** Fictional board answers; acorn/birch/cedar prove their domain, delta has no official domain, echo is unreachable. */
function probeFor(token: string): BoardProbe {
  if (token === "echo") return { status: "failed", reason: "network_error" };
  const boardUrl = `https://apply.workable.com/${token}/`;
  if (token === "delta") {
    return { status: "found", provider: "workable", boardUrl, jobs: [], evidence: { name: "Delta", jobHosts: ["apply.workable.com"] } };
  }
  const entry = BOARDS[token as BoardToken];
  if (!entry) return { status: "absent" };
  return {
    status: "found", provider: "workable", boardUrl, jobs: jobsFor(token as BoardToken),
    evidence: { name: entry.name, website: `https://${entry.domain}`, jobHosts: [entry.domain] },
  };
}

/** The Common Crawl index fixture: one collection, one page, a meta index, five candidate rows. */
function crawlFixture(url: string) {
  if (url === "https://index.commoncrawl.org/collinfo.json") {
    return { ok: true as const, status: 200, text: JSON.stringify([{
      id: "CC-MAIN-2031-09", name: "Fixture index", timegate: "https://index.commoncrawl.org/CC-MAIN-2031-09/",
      "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2031-09-index", from: "2031-01-01T00:00:00", to: "2031-01-31T23:59:59",
    }]) };
  }
  if (url.includes("showNumPages=true")) return { ok: true as const, status: 200, text: JSON.stringify({ pages: 1, blocks: 1, pageSize: 1 }) };
  const lines = ["acorn", "birch", "cedar", "delta", "echo"].map(token => JSON.stringify({ url: `https://apply.workable.com/${token}/j/ABC` }));
  lines.push(JSON.stringify({ url: "https://example.test/not-a-board" }));
  return { ok: true as const, status: 200, text: `${lines.join("\n")}\n` };
}

async function count(pool: Pool, query: string, params: unknown[] = []): Promise<number> {
  const [rows] = await pool.query<CountRow[]>(query, params);
  return Number(rows[0]?.total ?? 0);
}

/**
 * A worker of its own, so server/db.ts's process-cached client points at this throwaway database
 * for this file and no other. Every table's definition is copied from the prepared e2e schema.
 */
const flowTest = test.extend<Record<never, never>, { flow: { pool: Pool; database: string } }>({
  flow: [async ({}, use) => {
    const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
    if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("Board discovery proof refuses a non-local MySQL database");
    }
    const prepared = decodeURIComponent(url.pathname.slice(1));
    const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
    const database = `sw_board_discovery_flow_${randomUUID().replaceAll("-", "")}`;
    const admin = await mysql.createConnection(options);
    const previous = process.env.DATABASE_URL;
    let pool: Pool | undefined, created = false;
    let runtime: Awaited<ReturnType<typeof getDb>> = null;
    try {
      await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      created = true;
      const [tables] = await admin.query<(RowDataPacket & { name: string })[]>(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME", [prepared]);
      if (!tables.some(row => row.name === "boardDiscoveryCandidates")) {
        throw new Error("The prepared e2e schema lacks board discovery tables; run scripts/e2e-server.mjs prepare first");
      }
      const definitions: string[] = [];
      for (const { name } of tables) {
        const [rows] = await admin.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${prepared}\`.\`${name}\``);
        const definition = rows[0]?.["Create Table"];
        if (!definition) throw new Error(`No definition for ${name}`);
        definitions.push(definition);
      }
      const copier = await mysql.createConnection({ ...options, database });
      try {
        await copier.query("SET FOREIGN_KEY_CHECKS=0");
        for (const definition of definitions) await copier.query(definition);
      } finally { await copier.end(); }
      pool = mysql.createPool({ ...options, database, connectionLimit: 4 });
      url.pathname = `/${database}`;
      process.env.DATABASE_URL = url.href;
      runtime = await getDb();
      if (!runtime) throw new Error("The isolated board discovery database is unavailable");
      const [identity] = await runtime.execute(sql`SELECT DATABASE() AS databaseName`);
      expect(identity, "the cached production client points at the throwaway database").toEqual([{ databaseName: database }]);
      await use({ pool, database });
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
      try {
        try { if (runtime) await runtime.$client.end(); }
        finally { if (pool) await pool.end(); }
      } finally {
        try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); }
      }
    }
  }, { scope: "worker" }],
});

flowTest("released: harvest -> proof -> admission -> catalog -> title search on real MySQL, nothing invented", async ({ flow }) => {
  const { pool } = flow;
  const context = { nowMs: NOON.getTime(), windowKey: "2031-03-01T12:00Z" };
  expect(BOARD_DISCOVERY_ENABLED, "the release switch is on; false is the rollback").toBe(true);
  let at = NOON.getTime();
  const clock = () => new Date(at);
  const sleep = async (ms: number) => { at += Math.max(0, ms); };

  // 1. The hourly harvester runs with its production defaults: released switch, getDb-backed store,
  //    and the published workable scope. Only the Common Crawl transport is a fixture.
  const harvestRequests: string[] = [];
  const harvest = createBoardDiscoverySweepJob({
    store: createBoardDiscoveryStore({ clock }),
    transport: async url => { harvestRequests.push(url); return crawlFixture(url); },
    clock, sleep, owner: OWNER, maxSteps: 4, scopes: [{ host: "apply.workable.com", matchType: "host" }],
  });
  expect(await harvest(context)).toEqual({ processed: 3, failed: 0 });
  expect(harvestRequests).toEqual([
    "https://index.commoncrawl.org/collinfo.json",
    expect.stringContaining("showNumPages=true"),
    expect.stringContaining("page=0"),
  ]);
  expect(await count(pool, "SELECT COUNT(*) AS total FROM boardDiscoveryCandidates WHERE outcome='pending'")).toBe(5);
  // The cursor is complete: a second hourly run resumes and dispatches nothing again.
  expect(await harvest({ nowMs: at, windowKey: "2031-03-01T13:00Z" })).toEqual({ processed: 0, failed: 0 });
  expect(harvestRequests).toHaveLength(3);

  // 2. The hourly jobs-index sweep runs with its production defaults; only the discovery source
  //    supplies fixture board answers, and any non-discovery candidate would fail loudly.
  const sweep = createJobsIndexSweep({
    seed: [], resolveName: async () => null, concurrency: 1,
    indexCandidate: async candidate => { throw new Error(`unexpected non-discovery candidate ${candidate.domain}`); },
    discoverySource: createDiscoveryIndexSource({ clock, owner: () => OWNER, readBoard: async target => probeFor(target.token) }),
  });
  expect(await sweep({ nowMs: at, windowKey: "2031-03-01T13:00Z" })).toEqual({ processed: 5, added: 3, failed: 0 });

  expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(3);
  expect(await count(pool, "SELECT COUNT(*) AS total FROM companyDomains")).toBe(3);
  expect(await count(pool, "SELECT COUNT(*) AS total FROM companyJobSources WHERE status='verified' AND provider='workable'")).toBe(3);
  const [sources] = await pool.query<RowDataPacket[]>(
    "SELECT boardToken, evidenceUrl FROM companyJobSources ORDER BY boardToken",
  );
  expect(sources).toEqual([
    { boardToken: "acorn", evidenceUrl: "https://apply.workable.com/acorn/#skipwait-jobs-index-proof-v1" },
    { boardToken: "birch", evidenceUrl: "https://apply.workable.com/birch/#skipwait-jobs-index-proof-v1" },
    { boardToken: "cedar", evidenceUrl: "https://apply.workable.com/cedar/#skipwait-jobs-index-proof-v1" },
  ]);
  expect(await count(pool, "SELECT COUNT(*) AS total FROM operationalActivityLogs WHERE action=? AND outcome='success'", [JOBS_INDEX_SOURCE_ADDED_ACTION])).toBe(3);
  const [outcomes] = await pool.query<RowDataPacket[]>(
    "SELECT token, outcome, lastError, resolvedDomain FROM boardDiscoveryCandidates ORDER BY token",
  );
  expect(outcomes).toEqual([
    { token: "acorn", outcome: "proven", lastError: null, resolvedDomain: "acorn-fixture.dev" },
    { token: "birch", outcome: "proven", lastError: null, resolvedDomain: "birch-fixture.dev" },
    { token: "cedar", outcome: "proven", lastError: null, resolvedDomain: "cedar-fixture.dev" },
    // No official-domain evidence: never an invented employer or a fake vacancy list.
    { token: "delta", outcome: "no_proof", lastError: "no_proof", resolvedDomain: null },
    // An unreachable board is recorded unavailable, not empty.
    { token: "echo", outcome: "source_unavailable", lastError: "network", resolvedDomain: null },
  ]);
  // Nothing is due again this UTC month, and a second sweep adds nothing.
  expect(await sweep({ nowMs: at, windowKey: "2031-03-01T14:00Z" })).toEqual({ processed: 0, added: 0, failed: 0 });
  expect(await count(pool, "SELECT COUNT(*) AS total FROM companies")).toBe(3);

  // 3. The existing catalog sync loads exactly the three admitted boards and publishes their jobs.
  const catalog = await createDrizzleCatalogSyncStore();
  const due = await catalog.loadSources(clock());
  expect(due.map(source => source.boardToken).sort()).toEqual(["acorn", "birch", "cedar"]);
  const fetched: string[] = [];
  const feedFetch = async (url: string | URL | Request) => {
    const target = String(url);
    fetched.push(target);
    if (target.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    const match = /^https:\/\/apply\.workable\.com\/api\/v1\/widget\/accounts\/([a-z-]+)$/.exec(target);
    const entry = match?.[1] ? BOARDS[match[1] as BoardToken] : undefined;
    if (!entry || !match?.[1]) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify({
      name: entry.name,
      jobs: entry.titles.map((title, index) => ({
        shortcode: `job-${index + 1}`, title, url: `https://${entry.domain}/careers/${index + 1}`,
        city: "Remote", country: null, telecommuting: true, published_on: "2031-01-15T00:00:00.000Z",
        description: "<p>Build the product.</p>",
      })),
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  for (const source of due) {
    const outcome = await syncOneSource(source, catalog, clock(), feedFetch as never);
    expect(outcome).toEqual({ ok: true, closed: 0, count: BOARDS[source.boardToken as BoardToken].titles.length });
  }
  expect(fetched.filter(url => url.includes("/api/v1/widget/accounts/")).sort()).toEqual(
    ["acorn", "birch", "cedar"].map(token => `https://apply.workable.com/api/v1/widget/accounts/${token}`),
  );
  expect(await count(pool, "SELECT COUNT(*) AS total FROM catalogJobs WHERE closedAt IS NULL")).toBe(5);

  // 4. The /jobs title search, through its production snapshot reader, finds roles at all three companies.
  const results = await createJobExplorerStore({ now: clock }).results(jobsResultsQuerySchema.parse({ q: "software engineer" }));
  expect(results.jobs.map(job => job.title).sort()).toEqual([
    "Senior Software Engineer", "Software Engineer II", "Software Engineer, Payments", "Staff Software Engineer",
  ]);
  const companiesFound = new Set(results.jobs.map(job => job.companyName));
  expect(Array.from(companiesFound).sort()).toEqual(["Acorn Labs", "Birch Labs", "Cedar Labs"]);
  expect(results.jobs.every(job => job.referrerPresence === "none"), "no verified employee is invented").toBe(true);

  // 5. Rollback: with the switch off the jobs-index sweep does zero discovery work, and the store answers off.
  const offSweep = createJobsIndexSweep({
    enabled: () => true, discoveryEnabled: () => false, seed: [], resolveName: async () => null,
    discoverySource: { list: async () => { throw new Error("discovery was read while rolled back"); }, index: async () => { throw new Error("no"); } },
    indexCandidate: async () => ({ status: "added" }),
  });
  expect(await offSweep({ nowMs: at, windowKey: "2031-03-01T15:00Z" })).toEqual({ processed: 0, added: 0, failed: 0 });
  const offStore = createBoardDiscoveryStore({ enabled: () => false, database: async () => null });
  expect(await offStore.readProgress({ source: "common_crawl", month: "2031-03", scope: { host: "apply.workable.com", matchType: "host" }, now: clock().toISOString() }))
    .toEqual({ status: "off" });
});
