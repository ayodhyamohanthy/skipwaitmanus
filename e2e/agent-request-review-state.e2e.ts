// AGENT-ACT-request-review-state (D-1157): composed real-server + real MySQL 8 proof
// that both grant transports answer the same reviewState through hold, pickup, release
// and reclaim, omit foreign and blocked rows, never leak referrer identity, and leave
// the request lifecycle and credit ledger unchanged. Disposable fictional rows only;
// the built server runs on a private port with the agent switch open to all accounts.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
const HOUR = 60 * 60 * 1000;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function databaseUrl(): string {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/^skipwait[a-z0-9_]*$/i.test(url.pathname.replace(/^\//, ""))) {
    throw new Error("The review-state journey writes only to a local skipwait e2e database");
  }
  return url.toString();
}

function localPool(): Pool {
  const url = new URL(databaseUrl());
  return mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: url.pathname.replace(/^\//, ""), connectionLimit: 4, timezone: "Z",
  });
}

async function startServer(): Promise<{ origin: string; child: ChildProcess; output: () => string }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("WORKOS_")) delete env[key];
  Object.assign(env, {
    NODE_ENV: "test", PORT: String(port), DATABASE_URL: databaseUrl(),
    JWT_SECRET: E2E_JWT_SECRET, VITE_APP_ID: "skipwait", BILLING_ENV: "test", TZ: "UTC",
    SKIPPIE_AGENT_ENABLED: "true", SKIPPIE_AGENT_USER_IDS: "all",
    CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder", CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
  });
  const child = spawn(process.execPath, ["dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", chunk => { log += String(chunk); });
  child.stderr?.on("data", chunk => { log += String(chunk); });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${origin}/api/plans/catalog`);
      if (response.ok) { ready = true; break; }
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) {
    child.kill("SIGTERM");
    throw new Error(`The review-state server did not start on ${origin}: ${log.slice(-1200)}`);
  }
  return { origin, child, output: () => log };
}

async function insert(pool: Pool, sql: string, values: readonly unknown[]): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(sql, values as unknown[]);
  return result.insertId;
}

type Seed = {
  suffix: string;
  ownerId: number; referrerAId: number; referrerBId: number; referrerCId: number; referrerDId: number; otherSeekerId: number;
  jobId: number; grantId: number; key: string;
  requests: { hold: number; pickup: number; released: number; reclaim: number; foreign: number; blockedOut: number; blockedIn: number; approved: number; stale: number };
};

async function seedFixtures(pool: Pool, nowMs: number): Promise<Seed> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const user = (label: string) => insert(pool,
    "INSERT INTO users (openId, name, email, loginMethod, role, lastSignedIn) VALUES (?, ?, ?, 'test_seed', 'user', ?)",
    [`e2e-rrs-${suffix}-${label}`, `Fictional ${label} ${suffix}`, `rrs-${label}-${suffix}@example.test`, new Date(nowMs)]);
  const ownerId = await user("owner");
  const referrerAId = await user("referrer-a");
  const referrerBId = await user("referrer-b");
  const referrerCId = await user("referrer-c");
  const referrerDId = await user("referrer-d");
  const otherSeekerId = await user("other-seeker");
  const jobId = await insert(pool,
    "INSERT INTO jobs (title, company, location, seniority, employmentType, workMode, description, targetRoleUrl, publishedAt) VALUES (?, ?, 'Bengaluru', 'Senior', 'full_time', 'hybrid', 'Fictional role for the review-state journey.', ?, ?)",
    [`Fictional Designer ${suffix}`, `rrs-${suffix}.example`, `https://rrs-${suffix}.example/jobs/designer`, new Date(nowMs)]);
  const key = `swa_${createHash("sha256").update(`rrs-grant-${suffix}`).digest("hex")}`;
  const grantId = await insert(pool,
    "INSERT INTO seekerAgentGrants (userId, name, keyPrefix, keyHash, canLookup, canDraft, canSend, maxCreditsPerAsk, maxCreditsPerDay, maxCreditsPerWeek, maxAsksPerDay, expiresAt) VALUES (?, 'review-state-e2e', ?, ?, 1, 1, 1, 10, 20, 50, 3, ?)",
    [ownerId, key.slice(0, 12), createHash("sha256").update(key).digest("hex"), new Date(nowMs + 24 * HOUR)]);
  const request = (label: string, over: { seekerId?: number; referrerId?: number | null; status?: string; createdAt?: Date } = {}) => insert(pool,
    "INSERT INTO referralRequests (jobId, jobSeekerId, referrerId, personalPitch, status, revision, waitingForCoverage, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)",
    [jobId, over.seekerId ?? ownerId, over.referrerId ?? null, `Fictional pitch ${label} ${suffix}`, over.status ?? "pending", over.createdAt ?? new Date(nowMs), new Date(nowMs)]);
  const event = (requestId: number, operationKey: string, actorUserId: number, action: string, createdAt: Date, resultingRevision: number) => insert(pool,
    "INSERT INTO referralTransitionEvents (referralRequestId, operationKey, actorUserId, action, fromStatus, resultingStatus, resultingRevision, createdAt) VALUES (?, ?, ?, ?, 'pending', 'pending', ?, ?)",
    [requestId, `${operationKey}-${suffix}`, actorUserId, action, resultingRevision, createdAt]);
  const hold = await request("hold", { referrerId: referrerAId });
  const pickup = await request("pickup", { referrerId: referrerAId });
  await event(pickup, "claim", referrerAId, "claim", new Date(nowMs - HOUR), 1);
  const released = await request("released", { referrerId: null });
  await event(released, "claim", referrerAId, "claim", new Date(nowMs - 3 * HOUR), 1);
  await event(released, "claim-lapse", referrerAId, "claim_lapse", new Date(nowMs - 2 * HOUR), 2);
  const reclaim = await request("reclaim", { referrerId: referrerBId });
  await event(reclaim, "claim-a", referrerAId, "claim", new Date(nowMs - 5 * HOUR), 1);
  await event(reclaim, "claim-lapse-a", referrerAId, "claim_lapse", new Date(nowMs - 4 * HOUR), 2);
  await event(reclaim, "claim-b", referrerBId, "claim", new Date(nowMs - HOUR), 3);
  const foreign = await request("foreign", { seekerId: otherSeekerId, referrerId: referrerAId });
  const blockedOut = await request("blocked-out", { referrerId: referrerCId });
  const blockedIn = await request("blocked-in", { referrerId: referrerDId });
  const approved = await request("approved", { referrerId: referrerAId, status: "approved" });
  await event(approved, "claim", referrerAId, "claim", new Date(nowMs - HOUR), 1);
  const stale = await request("stale", { referrerId: referrerAId });
  await event(stale, "claim", referrerAId, "claim", new Date(nowMs - 48 * HOUR - 1000), 1);
  await pool.execute("INSERT INTO userBlocks (blockerUserId, blockedUserId, reason) VALUES (?, ?, 'fictional block')", [ownerId, referrerCId]);
  await pool.execute("INSERT INTO userBlocks (blockerUserId, blockedUserId, reason) VALUES (?, ?, 'fictional block')", [referrerDId, ownerId]);
  return {
    suffix, ownerId, referrerAId, referrerBId, referrerCId, referrerDId, otherSeekerId, jobId, grantId, key,
    requests: { hold, pickup, released, reclaim, foreign, blockedOut, blockedIn, approved, stale },
  };
}

async function cleanup(pool: Pool, seed: Seed | null): Promise<void> {
  if (!seed) return;
  const userIds = [seed.ownerId, seed.referrerAId, seed.referrerBId, seed.referrerCId, seed.referrerDId, seed.otherSeekerId];
  const requestIds = Object.values(seed.requests);
  const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");
  await pool.execute(`DELETE FROM referralTransitionEvents WHERE referralRequestId IN (${placeholders(requestIds.length)})`, requestIds);
  await pool.execute(`DELETE FROM referralRequests WHERE id IN (${placeholders(requestIds.length)})`, requestIds);
  await pool.execute(`DELETE FROM userBlocks WHERE blockerUserId IN (${placeholders(userIds.length)}) OR blockedUserId IN (${placeholders(userIds.length)})`, [...userIds, ...userIds]);
  await pool.execute("DELETE FROM seekerAgentEvents WHERE userId = ?", [seed.ownerId]);
  await pool.execute("DELETE FROM operationalActivityLogs WHERE actorUserId = ?", [seed.ownerId]);
  await pool.execute("DELETE FROM seekerAgentGrants WHERE id = ?", [seed.grantId]);
  await pool.execute("DELETE FROM jobs WHERE id = ?", [seed.jobId]);
  await pool.execute(`DELETE FROM users WHERE id IN (${placeholders(userIds.length)})`, userIds);
}

type RestRequest = { id: number; status: string; reviewState?: string | null; [key: string]: unknown };
type McpRequest = { id: number; status: string | null; reviewState?: string | null; [key: string]: unknown };

async function readRest(origin: string, key: string): Promise<{ status: number; body: { requests: RestRequest[] }; text: string }> {
  const response = await fetch(`${origin}/api/agent/v1/requests`, { headers: { Authorization: `Bearer ${key}` } });
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as { requests: RestRequest[] }, text };
}

async function readMcp(origin: string, key: string): Promise<{ status: number; body: { requests: McpRequest[]; truncated: boolean }; text: string }> {
  const response = await fetch(`${origin}/api/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_my_requests", arguments: {} } }),
  });
  const text = await response.text();
  const rpc = JSON.parse(text) as { result?: { content?: Array<{ text?: string }> } };
  const body = JSON.parse(rpc.result?.content?.[0]?.text ?? "{}") as { requests: McpRequest[]; truncated: boolean };
  return { status: response.status, body, text };
}

function reviewMap(requests: Array<{ id: number; reviewState?: string | null }>): Record<number, string | null> {
  return Object.fromEntries(requests.map(row => [row.id, row.reviewState ?? null]));
}

function expectNoIdentity(text: string, seed: Seed): void {
  expect(text).not.toMatch(/referrerId|referrerName|referrerTitle|actorUserId|jobSeekerId|claimedAt|evidenceSource/);
  for (const label of ["referrer-a", "referrer-b", "referrer-c", "referrer-d", "other-seeker"]) {
    expect(text).not.toContain(`rrs-${label}-${seed.suffix}@example.test`);
    expect(text).not.toContain(`Fictional ${label} ${seed.suffix}`);
  }
}

test("AGENT-ACT-request-review-state: both grant transports agree through hold, pickup, release and reclaim on real MySQL", async () => {
  test.setTimeout(180_000);
  const server = await startServer();
  const pool = localPool();
  const nowMs = Date.now();
  let seed: Seed | null = null;
  try {
    seed = await seedFixtures(pool, nowMs);
    const assertBoth = async (over: Partial<Record<keyof Seed["requests"], string | null>> = {}) => {
      const rest = await readRest(server.origin, seed!.key);
      const mcp = await readMcp(server.origin, seed!.key);
      expect(rest.status, rest.text.slice(0, 300)).toBe(200);
      expect(mcp.status, mcp.text.slice(0, 300)).toBe(200);
      const wanted: Record<number, string | null> = {
        [seed!.requests.hold]: "waiting",
        [seed!.requests.pickup]: "under_review",
        [seed!.requests.released]: "waiting",
        [seed!.requests.reclaim]: "under_review",
        [seed!.requests.approved]: null,
        [seed!.requests.stale]: null,
      };
      for (const [name, state] of Object.entries(over)) wanted[seed!.requests[name as keyof Seed["requests"]]] = state as string | null;
      const restMap = reviewMap(rest.body.requests);
      const mcpMap = reviewMap(mcp.body.requests);
      for (const [id, state] of Object.entries(wanted)) {
        expect(restMap[Number(id)], `REST request ${id}`).toBe(state);
        expect(mcpMap[Number(id)], `MCP request ${id}`).toBe(state);
      }
      for (const hidden of [seed!.requests.foreign, seed!.requests.blockedOut, seed!.requests.blockedIn]) {
        expect(restMap[hidden], `REST hides ${hidden}`).toBeUndefined();
        expect(mcpMap[hidden], `MCP hides ${hidden}`).toBeUndefined();
      }
      expect(mcp.body.truncated).toBe(false);
      expectNoIdentity(rest.text, seed!);
      expectNoIdentity(mcp.text, seed!);
    };

    // Hold, pickup, release and reclaim are all present at once, with foreign, blocked, non-pending and stale rows.
    await assertBoth();

    // The hold request is picked up: a current claim by its assignee turns waiting into under_review.
    const claimHold = await insert(pool,
      "INSERT INTO referralTransitionEvents (referralRequestId, operationKey, actorUserId, action, fromStatus, resultingStatus, resultingRevision, createdAt) VALUES (?, ?, ?, 'claim', 'pending', 'pending', 1, ?)",
      [seed.requests.hold, `e2e-claim-${seed.suffix}`, seed.referrerAId, new Date(Date.now() - 1000)]);
    expect(claimHold).toBeGreaterThan(0);
    await pool.execute("UPDATE referralRequests SET revision = 1, updatedAt = ? WHERE id = ?", [new Date(), seed.requests.hold]);
    await assertBoth({ hold: "under_review" });

    // Release: the claim lapses and the assignment clears, so the request is waiting again.
    await insert(pool,
      "INSERT INTO referralTransitionEvents (referralRequestId, operationKey, actorUserId, action, fromStatus, resultingStatus, resultingRevision, createdAt) VALUES (?, ?, ?, 'claim_lapse', 'pending', 'pending', 2, ?)",
      [seed.requests.hold, `e2e-lapse-${seed.suffix}`, seed.referrerAId, new Date(Date.now() - 1000)]);
    await pool.execute("UPDATE referralRequests SET referrerId = NULL, revision = 2, updatedAt = ? WHERE id = ?", [new Date(), seed.requests.hold]);
    await assertBoth({ hold: "waiting" });

    // Reclaim by another assignee starts a new review.
    await pool.execute("UPDATE referralRequests SET referrerId = ?, revision = 3, updatedAt = ? WHERE id = ?", [seed.referrerBId, new Date(), seed.requests.hold]);
    await insert(pool,
      "INSERT INTO referralTransitionEvents (referralRequestId, operationKey, actorUserId, action, fromStatus, resultingStatus, resultingRevision, createdAt) VALUES (?, ?, ?, 'claim', 'pending', 'pending', 3, ?)",
      [seed.requests.hold, `e2e-reclaim-${seed.suffix}`, seed.referrerBId, new Date(Date.now() - 1000)]);
    await assertBoth({ hold: "under_review" });

    // The reads changed no lifecycle row, transition event or ledger row.
    const [requestRows] = await pool.query<RowDataPacket[]>("SELECT id, status, referrerId, revision FROM referralRequests WHERE id IN (?) ORDER BY id", [Object.values(seed.requests)]);
    expect(requestRows).toHaveLength(Object.values(seed.requests).length);
    expect(requestRows.find(row => row.id === seed!.requests.hold)).toMatchObject({ status: "pending", referrerId: seed.referrerBId, revision: 3 });
    expect(requestRows.find(row => row.id === seed!.requests.pickup)).toMatchObject({ status: "pending", referrerId: seed.referrerAId, revision: 0 });
    const [[eventsBefore]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM referralTransitionEvents WHERE referralRequestId IN (?)", [Object.values(seed.requests)]);
    const [[ledgerBefore]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM tokenTransactions WHERE userId IN (?)", [[seed.ownerId, seed.referrerAId, seed.referrerBId]]);
    const [[balancesBefore]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM tokenBalances WHERE userId IN (?)", [[seed.ownerId, seed.referrerAId, seed.referrerBId]]);
    await assertBoth({ hold: "under_review" });
    const [[eventsAfter]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM referralTransitionEvents WHERE referralRequestId IN (?)", [Object.values(seed.requests)]);
    const [[ledgerAfter]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM tokenTransactions WHERE userId IN (?)", [[seed.ownerId, seed.referrerAId, seed.referrerBId]]);
    const [[balancesAfter]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM tokenBalances WHERE userId IN (?)", [[seed.ownerId, seed.referrerAId, seed.referrerBId]]);
    expect(Number(eventsAfter.count)).toBe(Number(eventsBefore.count));
    expect(Number(ledgerAfter.count)).toBe(Number(ledgerBefore.count));
    expect(Number(balancesAfter.count)).toBe(Number(balancesBefore.count));
  } finally {
    try { await cleanup(pool, seed); } finally {
      await pool.end().catch(() => undefined);
      server.child.kill("SIGTERM");
    }
  }
});
