// AGENT-ACT-ask-draft (D-443 (2), D-1223): real-server + real MySQL 8 proof that an agent acting under
// the person's own grant reads, saves and discards the same single askDrafts row the person's /ask
// composer reads and writes, that a lookup-only grant reads but cannot write, that another account's
// draft is never reached, and that the audit rows never carry the company slug, job link, note or time.
// Disposable fictional rows only; the built server runs on a private port with the agent switch open.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const E2E_JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
const HOUR = 60 * 60 * 1000;
const PATH = "/api/agent/v1/ask-draft";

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
    throw new Error("The ask-draft journey writes only to a local skipwait e2e database");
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

async function startServer(): Promise<{ origin: string; child: ChildProcess }> {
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
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`${origin}/api/plans/catalog`)).ok) return { origin, child };
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  child.kill("SIGTERM");
  throw new Error(`The ask-draft server did not start on ${origin}: ${log.slice(-1200)}`);
}

async function insert(pool: Pool, sql: string, values: readonly unknown[]): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(sql, values as unknown[]);
  return result.insertId;
}

type Seed = { ownerId: number; otherId: number; draftGrantId: number; draftKey: string; lookupGrantId: number; lookupKey: string };

async function seedFixtures(pool: Pool, suffix: string): Promise<Seed> {
  const now = new Date();
  const user = (label: string) => insert(pool,
    "INSERT INTO users (openId, name, email, loginMethod, role, lastSignedIn) VALUES (?, ?, ?, 'test_seed', 'user', ?)",
    [`e2e-aad-${suffix}-${label}`, `Fictional ${label} ${suffix}`, `aad-${label}-${suffix}@example.test`, now]);
  const ownerId = await user("owner");
  const otherId = await user("other");
  const grant = async (label: string, canDraft: boolean) => {
    const key = `swa_${createHash("sha256").update(`aad-grant-${label}-${suffix}`).digest("hex")}`;
    const id = await insert(pool,
      "INSERT INTO seekerAgentGrants (userId, name, keyPrefix, keyHash, canLookup, canDraft, canSend, maxCreditsPerAsk, maxCreditsPerDay, maxCreditsPerWeek, maxAsksPerDay, expiresAt) VALUES (?, ?, ?, ?, 1, ?, 0, 10, 20, 50, 3, ?)",
      [ownerId, `ask-draft-e2e-${label}`, key.slice(0, 12), createHash("sha256").update(key).digest("hex"), canDraft ? 1 : 0, new Date(now.getTime() + 24 * HOUR)]);
    return { id, key };
  };
  const draftGrant = await grant("draft", true);
  const lookupGrant = await grant("lookup", false);
  return { ownerId, otherId, draftGrantId: draftGrant.id, draftKey: draftGrant.key, lookupGrantId: lookupGrant.id, lookupKey: lookupGrant.key };
}

async function cleanup(pool: Pool, seed: Seed): Promise<void> {
  const users = [seed.ownerId, seed.otherId];
  await pool.execute("DELETE FROM askDrafts WHERE userId IN (?, ?)", users);
  await pool.execute("DELETE FROM seekerAgentEvents WHERE userId IN (?, ?)", users);
  await pool.execute("DELETE FROM seekerAgentGrants WHERE id IN (?, ?)", [seed.draftGrantId, seed.lookupGrantId]);
  await pool.execute("DELETE FROM users WHERE id IN (?, ?)", users);
}

async function storedDraft(pool: Pool, userId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>("SELECT companySlug, targetRoleUrl, note FROM askDrafts WHERE userId = ?", [userId]);
  return rows.map(row => ({ companySlug: String(row.companySlug), targetRoleUrl: String(row.targetRoleUrl), note: String(row.note) }));
}

test("AGENT-ACT-ask-draft: an agent reads, saves and discards the person's one saved ask draft on real MySQL", async () => {
  const pool = localPool();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const seed = await seedFixtures(pool, suffix);
  const server = await startServer();
  try {
    const call = (key: string, method: "GET" | "PUT" | "DELETE", body?: unknown) => fetch(`${server.origin}${PATH}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const slug = `aad-${suffix}`;
    const link = `https://aad-${suffix}.example/jobs/platform-engineer`;
    const otherSlug = `aad-other-${suffix}`;

    // Another account's draft exists and must never be reached.
    await pool.execute("INSERT INTO askDrafts (userId, companySlug, targetRoleUrl, note) VALUES (?, ?, ?, ?)",
      [seed.otherId, otherSlug, `https://${otherSlug}.example/jobs/1`, "The other person's private note."]);

    // Nothing saved yet: any live grant reads { draft: null }.
    const empty = await call(seed.lookupKey, "GET");
    expect(empty.status).toBe(200);
    expect(empty.headers.get("cache-control")).toBe("private, no-store");
    expect(await empty.json()).toEqual({ draft: null });

    // The person's own composer saved a draft (the same row the /ask Save draft writes); the agent reads it.
    await pool.execute("INSERT INTO askDrafts (userId, companySlug, targetRoleUrl, note) VALUES (?, ?, ?, ?)",
      [seed.ownerId, slug, link, "Saved from the composer."]);
    const read = await call(seed.lookupKey, "GET");
    expect(read.status).toBe(200);
    const readBody = await read.json() as { draft: { companySlug: string; targetRoleUrl: string; note: string; updatedAt: string } };
    expect(readBody.draft).toMatchObject({ companySlug: slug, targetRoleUrl: link, note: "Saved from the composer." });
    expect(Number.isNaN(Date.parse(readBody.draft.updatedAt))).toBe(false);

    // A lookup-only grant cannot write, and the row is unchanged.
    const denied = await call(seed.lookupKey, "PUT", { companySlug: slug, targetRoleUrl: link, note: "Overwrite attempt." });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ code: "ask_draft_scope", error: "This agent cannot change your saved draft" });
    expect((await call(seed.lookupKey, "DELETE")).status).toBe(403);
    expect(await storedDraft(pool, seed.ownerId)).toEqual([{ companySlug: slug, targetRoleUrl: link, note: "Saved from the composer." }]);

    // An invalid body is refused with the person's own sentence and writes nothing.
    const invalid = await call(seed.draftKey, "PUT", { companySlug: slug, targetRoleUrl: link, note: "x".repeat(601) });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ code: "invalid_job_link_or_note", error: "Check the job link and note, then try again" });

    // The draft grant saves: one row per account, the save replaces the composer's draft.
    const saved = await call(seed.draftKey, "PUT", { companySlug: slug, targetRoleUrl: link, note: "  Saved by my assistant.  " });
    expect(saved.status).toBe(200);
    expect((await saved.json() as { draft: { note: string } }).draft.note).toBe("Saved by my assistant.");
    const again = await call(seed.draftKey, "PUT", { companySlug: slug, targetRoleUrl: link, note: "Saved by my assistant." });
    expect(again.status).toBe(200);
    expect(await storedDraft(pool, seed.ownerId)).toEqual([{ companySlug: slug, targetRoleUrl: link, note: "Saved by my assistant." }]);

    // Discard is idempotent and leaves the other account's draft alone.
    for (let i = 0; i < 2; i += 1) {
      const discarded = await call(seed.draftKey, "DELETE");
      expect(discarded.status).toBe(200);
      expect(await discarded.json()).toEqual({ draft: null });
    }
    expect(await storedDraft(pool, seed.ownerId)).toEqual([]);
    expect(await storedDraft(pool, seed.otherId)).toHaveLength(1);
    expect(await (await call(seed.lookupKey, "GET")).json()).toEqual({ draft: null });

    // Audit rows exist for every call and never carry the slug, link, note or a timestamp.
    // askDraftRoutes.ts:25 records each call with `void deps.recordActivity(...)`, so the row lands after the response
    // has been sent. The list is still exact and still ordered - only the moment it is read waits, because reading it
    // straight after the closing GET found the table one row short (CI run 52531863282, shard 2/4: the last read's row
    // was missing and nothing else was). This is a wait for a write the product makes asynchronously, not a looser
    // assertion: a dropped row still fails, ten seconds later instead of immediately.
    const expectedAudit = [
      "agent.ask_draft_read:success", "agent.ask_draft_read:success",
      "agent.ask_draft_save:denied", "agent.ask_draft_discard:denied", "agent.ask_draft_save:denied",
      "agent.ask_draft_save:success", "agent.ask_draft_save:success",
      "agent.ask_draft_discard:success", "agent.ask_draft_discard:success",
      "agent.ask_draft_read:success",
    ];
    let events: RowDataPacket[] = [];
    await expect.poll(async () => {
      const [rows] = await pool.execute<RowDataPacket[]>("SELECT action, outcome, detail FROM seekerAgentEvents WHERE userId = ? AND action LIKE 'agent.ask_draft_%' ORDER BY id", [seed.ownerId]);
      events = rows as RowDataPacket[];
      return events.map(row => `${row.action}:${row.outcome}`);
    }, { timeout: 10_000, message: "one audit row for every ask-draft call" }).toEqual(expectedAudit);
    const audit = JSON.stringify(events);
    for (const secret of [slug, link, "composer", "assistant", "Overwrite", suffix]) expect(audit).not.toContain(secret);
    expect(audit).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  } finally {
    try { await cleanup(pool, seed); } finally {
      server.child.kill("SIGTERM");
      await pool.end();
    }
  }
});
