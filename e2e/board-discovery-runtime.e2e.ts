// SEARCH-board-discovery-runtime (D-465, D-504): the durable board-discovery store on real MySQL 8,
// in a random throwaway database built from the shipped 0137 migration. It proves fenced request
// reservation under parallel workers (exactly one wins), durable replay and cooldown, candidate
// claiming once per UTC month, proof-intent persistence without admission, and rollback on expiry.
// Every board and company here is fictional; nothing reads a provider.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import * as mysql from "mysql2/promise";
import type { Pool } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createBoardDiscoveryStore, type BoardDiscoveryDatabase } from "../server/boardDiscoveryStore";

const migration = () => readFileSync(new URL("../drizzle/deploy/0137_board_discovery.sql", import.meta.url), "utf8");
const OWNER_A = "0123456789abcdef0123456789abcdef";
const OWNER_B = "fedcba9876543210fedcba9876543210";
const scope = { host: "jobs.personio.de", matchType: "domain" } as const;
const NOW = new Date("2026-12-12T12:00:00.000Z");
const board = { source: "common_crawl", provider: "personio", token: "acme", boardUrl: "https://acme.jobs.personio.de" } as const;

type HarnessStore = ReturnType<typeof createBoardDiscoveryStore> & { setNow: (value: Date) => void };

async function isolatedDatabase(run: (connect: (now: Date) => HarnessStore) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Board discovery runtime proof requires a local MySQL database");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_bd_runtime_${randomUUID().replace(/-/g, "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 6 });
    await pool.query(migration());
    const db = drizzle(pool);
    const databaseHandle = async () => db as unknown as BoardDiscoveryDatabase;
    // One clock per store: tests pass a mutable `now` closure to model lease expiry between steps.
    const connect = (now: Date): HarnessStore => {
      const state = { at: now };
      const store = createBoardDiscoveryStore({ database: databaseHandle, clock: () => state.at, enabled: () => true });
      return Object.assign(store, { setNow: (value: Date) => { state.at = value; } });
    };
    await run(connect);
  } finally {
    try { if (pool) await pool.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); } finally { await admin.end(); } }
  }
}

test("two workers reserving the same step at once: exactly one wins and the other is refused stale", async () => {
  await isolatedDatabase(async connect => {
    const store = connect(NOW);
    const reserve = (owner: string) => store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner, now: NOW.toISOString(), cursorVersion: 0,
      kind: "metadata", page: null, collection: null, totalPages: null,
    });
    const outcomes = await Promise.all([reserve(OWNER_A), reserve(OWNER_B)]);
    expect(outcomes.filter(outcome => outcome.status === "reserved")).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.status === "stale")).toHaveLength(1);
    const winner = outcomes.find(outcome => outcome.status === "reserved");
    if (!winner || winner.status !== "reserved") throw new Error("expected one reservation");
    expect(winner.request.requestsUsed).toBe(1);
    // A retry of the same winner is refused busy (lease held), and the budget was spent exactly once.
    expect(await reserve(OWNER_A)).toMatchObject({ status: "stale" });
  });
});

test("parallel reservations of the same step spend the budget once and a new month starts fresh", async () => {
  await isolatedDatabase(async connect => {
    const store = connect(NOW);
    const outcomes = await Promise.all(Array.from({ length: 4 }, (_, i) => store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner: `${String(i).padStart(32, "0")}`,
      now: NOW.toISOString(), cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    })));
    expect(outcomes.filter(outcome => outcome.status === "reserved")).toHaveLength(1);
    // A different month starts with its own fresh budget, independent of December's spent one.
    const january = connect(new Date("2027-01-01T00:00:00.000Z"));
    expect(await january.reserveRequest({
      source: "common_crawl", month: "2027-01", scope, owner: OWNER_A, now: "2027-01-01T00:00:00.000Z",
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    })).toMatchObject({ status: "reserved", request: { requestsUsed: 1 } });
  });
});

test("a claimed candidate is never claimed twice in the same UTC month and proof intent keeps its lease", async () => {
  await isolatedDatabase(async connect => {
    const store = connect(NOW);
    expect(await store.enqueueBatch({ source: "common_crawl", now: NOW.toISOString(), candidates: [board] })).toEqual({
      status: "enqueued", counts: { inserted: 1, refreshed: 0, conflicted: 0 },
    });
    const first = await store.claimDueCandidates({ source: "common_crawl", now: NOW.toISOString(), month: "2026-12", owner: OWNER_A, limit: 10 });
    expect(first.status).toBe("claimed");
    if (first.status !== "claimed") throw new Error("claimed");
    expect(first.claims).toHaveLength(1);
    // A second worker sees no due candidate while the lease is live or the month is spent.
    expect(await store.claimDueCandidates({ source: "common_crawl", now: NOW.toISOString(), month: "2026-12", owner: OWNER_B, limit: 10 }))
      .toEqual({ status: "claimed", claims: [] });
    const claim = first.claims[0];
    if (!claim) throw new Error("claim");
    const proof = { domain: "acme.com", name: "Acme", provider: "personio" as const, token: "acme", boardUrl: board.boardUrl };
    const prepared = await store.completeCandidate({ claim, now: NOW.toISOString(), result: { kind: "proof_intent", proof, liveJobs: null } });
    expect(prepared.status).toBe("proof_intent_recorded");
    if (prepared.status !== "proof_intent_recorded") throw new Error("intent");
    // Persisted intent keeps outcome `proving` and its active lease; admission belongs to the existing transaction.
    expect(prepared.candidate).toMatchObject({ outcome: "proving", resolvedDomain: "acme.com", leaseOwner: OWNER_A });
    // A persisted proof intent cannot be overwritten by a failed completion or prepared twice.
    const done = await store.completeCandidate({
      claim, now: NOW.toISOString(), result: { kind: "no_proof", code: "no_proof" },
    });
    expect(done).toEqual({ status: "stale" });
    const replay = await store.completeCandidate({ claim, now: NOW.toISOString(), result: { kind: "proof_intent", proof, liveJobs: null } });
    expect(replay).toMatchObject({ status: "replay" });
  });
});

test("an expired lease rolls back the commit and a late worker cannot mutate after expiry", async () => {
  await isolatedDatabase(async connect => {
    const store = connect(NOW);
    const reserved = await store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner: OWNER_A, now: NOW.toISOString(),
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    });
    if (reserved.status !== "reserved") throw new Error("reserve");
    // Move the injected clock past the 60s lease before committing.
    store.setNow(new Date(NOW.getTime() + 61_000));
    const late = await store.commitPage({
      request: reserved.request, now: new Date(NOW.getTime() + 61_000).toISOString(),
      result: { kind: "metadata", collection: { id: "CC-MAIN-2026-47", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" } },
    });
    expect(late).toEqual({ status: "stale" });
    // The budget stays consumed (the request was reserved before network) and no cursor pin was written.
    const progress = await store.readProgress({ source: "common_crawl", month: "2026-12", scope, now: new Date(NOW.getTime() + 61_000).toISOString() });
    expect(progress).toMatchObject({ status: "progress", cursor: { collectionId: null, collectionEndpoint: null } });
  });
});

test("a source 429 blocks the source across month rollover until its durable cooldown passes", async () => {
  await isolatedDatabase(async connect => {
    const start = new Date("2026-12-31T23:59:50.000Z");
    const store = connect(start);
    const reserved = await store.reserveRequest({
      source: "common_crawl", month: "2026-12", scope, owner: OWNER_A, now: start.toISOString(),
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    });
    if (reserved.status !== "reserved") throw new Error("reserve");
    const failed = await store.recordSourceFailure({ request: reserved.request, now: start.toISOString(), code: "http_429", retryAfter: null });
    expect(failed.status).toBe("recorded");
    // Early next month the budget is fresh, but the source-wide backoff still refuses a dispatch.
    const nextMonth = new Date("2027-01-01T00:00:05.000Z");
    store.setNow(nextMonth);
    expect(await store.reserveRequest({
      source: "common_crawl", month: "2027-01", scope, owner: OWNER_B, now: nextMonth.toISOString(),
      cursorVersion: 0, kind: "metadata", page: null, collection: null, totalPages: null,
    })).toMatchObject({ status: "backoff" });
  });
});
