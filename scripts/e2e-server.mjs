#!/usr/bin/env node
// GATE-e2e-journeys (D-212): the real database and the real server the e2e
// journeys run against (docs/plans/GATE-delivery.md, steps 1 and 2).
//
//   node scripts/e2e-server.mjs prepare   base schema + deploy migrations twice + drift
//   node scripts/e2e-server.mjs start     seed the test accounts, then run dist/index.js
//
// `prepare` builds the schema the way production will get it (GATE-migration-apply,
// D-212): `drizzle-kit push` of the PR's BASE revision `schema.ts`, then
// scripts/apply-deploy-migrations.sh run twice. The second run must apply nothing
// (runner and ledger idempotence). Because the base is what `main` already has, a
// deploy file's `CREATE TABLE` executes for real instead of no-oping against a
// schema the PR itself just pushed. A second database, `skipwait_head`, is built
// from the PR's own `schema.ts` and compared with the migrated one: a table or
// column the PR declares that no deploy migration creates fails the job.
// The journal (`drizzle/*.sql`) is not applied: it cannot rebuild production
// (D-239, packet §3) and production never runs it.
//
// `start` never writes rows by hand: scripts/seed-test-accounts.ts creates the
// seeker, the verified referrer and the admin, and their session cookies are
// written to e2e/.auth/seed.json for the journeys. The server runs with
// NODE_ENV=test and no WorkOS keys, so the dev sign-in plane is on. Nothing here
// may point at a real database: it refuses any host other than localhost.
import { randomBytes, scryptSync } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { baseRevisionOf, compareSchemas, gateVerdict, normalizeSnapshot, pushOutcome } from "./migrationGateCore.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * NO-SHOW-ban (D-1141): the suspended demo identity's password for the local run. The scrypt hash is derived here rather
 * than committed, and the account it opens is suspended, so the only thing it can reach is the refusal notice - it can
 * never hold a session. The device run against production keeps its own repository secret.
 */
export const SUSPENDED_REVIEWER_PASSWORD = "e2e-suspended-notice-demo";
function reviewerPasswordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
}
export const E2E_PORT = Number(process.env.E2E_PORT || 3100);
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait";
export const SEED_FILE = join(root, "e2e", ".auth", "seed.json");
/** The throwaway database the drift reference is built in (packet ruling 3). */
export const REFERENCE_DATABASE = "skipwait_head";
const BASE_SCHEMA_DIR = join(root, "e2e", ".results", "migration-base", "drizzle");

function log(message) { console.log(`[e2e-server] ${message}`); }
function summary(line) { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`); }

function database() {
  const url = new URL(E2E_DATABASE_URL);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error(`e2e refuses a non-local database host: ${url.hostname}`);
  return { url, name: url.pathname.replace(/^\//, ""), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), host: url.hostname, port: Number(url.port || 3306) };
}

async function resetDatabase(db, { drop }) {
  if (!/^[A-Za-z0-9_]+$/.test(db.name)) throw new Error(`unexpected e2e database name: ${db.name}`);
  const connection = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password });
  try {
    if (drop) await connection.query(`DROP DATABASE IF EXISTS \`${db.name}\``);
    // Keep ordinary table defaults; BUG-2366 leaves exact deploy-owned DDL to its migrations below.
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${db.name}\``);
  } finally { await connection.end(); }
}

/** Ruling 3: the reference database is scratch; it is dropped once compared. */
async function dropDatabase(db) {
  if (!/^[A-Za-z0-9_]+$/.test(db.name)) throw new Error(`unexpected e2e database name: ${db.name}`);
  const connection = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password });
  try { await connection.query(`DROP DATABASE IF EXISTS \`${db.name}\``); } finally { await connection.end(); }
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { cwd: root, env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, ...env }, encoding: "utf8" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return { ok: result.status === 0, output };
}

/** A sha straight from the event is an argument, never a shell word or an option. */
function isSha(value) {
  return /^[0-9a-f]{40}$/.test(value) || /^[0-9a-f]{64}$/.test(value);
}

function urlFor(db, name) {
  const url = new URL(db.url);
  url.pathname = `/${name}`;
  return url.toString();
}

function connect(db, name) {
  return mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, database: name });
}

function referenceDatabase(db) {
  if (!/^[A-Za-z0-9_]+$/.test(REFERENCE_DATABASE)) throw new Error(`unexpected reference database name: ${REFERENCE_DATABASE}`);
  return { ...db, name: REFERENCE_DATABASE, url: urlFor(db, REFERENCE_DATABASE) };
}

/**
 * BUG-2366: tables a deploy migration must create itself. drizzle-kit push cannot give them the
 * migration's exact shape: it has no table options (so the table collation is the database default,
 * not utf8mb4_bin) and it sends CREATE TABLE as a prepared statement (so MySQL stores ascii-column
 * CHECK literals as `_ascii'…'`, not `_utf8mb4'…'`). The immutable migration's strict compatibility
 * guard then rightly refuses the pushed copy. Production never pushes; it runs the migration, so the
 * base drops exactly these tables and the migration's own CREATE TABLE runs for real. Every guard,
 * the apply-twice check and the drift comparison stay in force. Children before parents (FKs).
 */
export const DEPLOY_OWNED_TABLES = Object.freeze([
  "boardDiscoveryCursors", "boardDiscoveryCandidates", "boardDiscoverySources", "boardDiscoveryMonths", // 0137_board_discovery.sql
  "reasonsCoachReceipts", "reasonsCoachUserDays", "reasonsCoachControl", "reasonsCoachGlobalDays", "reasonsCoachFundingPools", // 0138_reasons_coach_budget.sql
  "privacyErasureRecovery", // 0142_privacy_erasure_recovery.sql
  "webPushDeliveries", "webPushEvents", "webPushSubscriptions", "webPushRecipients", // 0143_browser_push.sql
  "referralOutcomeReports", // 0145_referral_outcomes.sql
  "trustScoreSnapshots", // 0146_two_sided_scoring.sql
  "seekerAlertDigestReceipts", "seekerJobAlerts", // 0147_seeker_job_alerts.sql
  "referrerSearchInterests", "referrerSearchDailyCounts", "referrerSearchCardGrants", "referrerSearchExclusions", "referrerSearchConsents", // 0153_referrer_candidate_search.sql
  "referralDriveCoHosts", "referralDriveRoles", "referralDrives", // 0139_referral_drives.sql
  // 0141: its model joined drizzle/schema.ts in d9f75a1d7, so the schema push creates the table with foreign keys
  // 0141 did not write and 0141's deliberate JSON_EXTRACT abort fires before any later migration runs. Dropping it
  // here is what this list is for: 0141 creates it for real and every guard stays in force.
  "supplyRewardGrants", // 0141_supply_reward_grants.sql
  "referralCircleMembers", "referralCircles", // 0165_referral_circles.sql
  "preAcceptQuestionOutbox", "preAcceptQuestions", // 0162_pre_accept_questions.sql
  "seekerVerifiedEmployers", "seekerEmployerVerificationCodes", "askPastEmployers", "askEvidenceBriefs", // 0173_vouch_evidence.sql
  "alertChannelDeliveries", "alertChannelDestinations", // 0172_alert_channels.sql
  "atsEmployerSubmissions", "atsEmployerConnections", // 0174_ats_employer_submit.sql
  "askReconfirmEmailOutbox", // 0175_ask_reconfirm_email_outbox.sql
  "referrerRequestEmailOutbox", // 0183_referrer_request_email_outbox.sql
  "coverageHeldEmailOutbox", // 0199_coverage_held_email_outbox.sql
  "referralProofLinks", // 0170_referral_proof_links.sql
]);

async function dropDeployOwnedTables(db) {
  const connection = await connect(db, db.name);
  try {
    for (const table of DEPLOY_OWNED_TABLES) {
      if (!/^[A-Za-z0-9_]+$/.test(table)) throw new Error(`unexpected deploy-owned table name: ${table}`);
      await connection.query(`DROP TABLE IF EXISTS \`${table}\``);
    }
  } finally { await connection.end(); }
  log(`base: dropped ${DEPLOY_OWNED_TABLES.length} deploy-owned tables for their migration to create (BUG-2366)`);
}

/**
 * Top-level directories a base `schema.ts` imports values from (`import { X } from "../shared/…"`).
 * Type-only imports are erased before drizzle-kit runs, so they need nothing.
 */
export function baseSchemaValueImportDirs(source) {
  const dirs = new Set();
  for (const match of source.matchAll(/^import\s+(?!type\b)[^;]*?\bfrom\s+["']\.\.\/([A-Za-z0-9_-]+)\//gm)) {
    if (match[1] !== "drizzle" && match[1] !== "node_modules") dirs.add(match[1]);
  }
  return [...dirs].sort();
}

/**
 * Ruling 5: the base `schema.ts` is read with `git show`, never written by hand. Since #2371 it value-imports
 * `../shared/reasonsCoachBudget`; written alone under e2e/.results that import did not resolve, so every base
 * push failed and the run fell back to the head schema. Each directory it value-imports is therefore read
 * from the same base revision with `git archive` and placed beside it, never copied from the head checkout.
 */
function baseSchemaFile(sha) {
  const shown = spawnSync("git", ["show", `${sha}:drizzle/schema.ts`], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (shown.status !== 0) return { ok: false, reason: `git show ${sha}:drizzle/schema.ts: ${(shown.stderr || "").trim().slice(0, 200)}` };
  const baseRoot = dirname(BASE_SCHEMA_DIR);
  for (const dir of baseSchemaValueImportDirs(shown.stdout)) {
    const archived = spawnSync("git", ["archive", "--format=tar", sha, "--", dir], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
    if (archived.status !== 0) return { ok: false, reason: `git archive ${sha} ${dir}: ${String(archived.stderr || "").trim().slice(0, 200)}` };
    rmSync(join(baseRoot, dir), { recursive: true, force: true });
    mkdirSync(baseRoot, { recursive: true });
    const extracted = spawnSync("tar", ["-x", "-C", baseRoot], { input: archived.stdout, maxBuffer: 32 * 1024 * 1024 });
    if (extracted.status !== 0) return { ok: false, reason: `extract ${dir} at ${sha}: ${String(extracted.stderr || "").trim().slice(0, 200)}` };
  }
  mkdirSync(BASE_SCHEMA_DIR, { recursive: true });
  const file = join(BASE_SCHEMA_DIR, "schema.ts");
  writeFileSync(file, shown.stdout);
  return { ok: true, file };
}

/** Ruling 6: judged by output, because drizzle-kit can print an Error and exit 0. */
function pushSchema(db, schemaPath) {
  const args = ["exec", "drizzle-kit", "push", "--dialect", "mysql", "--schema", schemaPath, "--url", db.url, "--force"];
  const result = run("pnpm", args, { DATABASE_URL: db.url });
  return pushOutcome(result.output, result.ok);
}

async function snapshot(db, name) {
  const connection = await connect(db, name);
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [name]);
    const [columns] = await connection.query("SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, COLUMN_TYPE AS columnType, IS_NULLABLE AS isNullable, COLUMN_DEFAULT AS columnDefault FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION", [name]);
    const [indexRows] = await connection.query("SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, COLUMN_NAME AS columnName, SEQ_IN_INDEX AS seqInIndex FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX", [name]);
    const [foreignKeyRows] = await connection.query("SELECT CONSTRAINT_NAME AS constraintName, TABLE_NAME AS tableName, COLUMN_NAME AS columnName, ORDINAL_POSITION AS ordinalPosition, REFERENCED_TABLE_NAME AS referencedTable, REFERENCED_COLUMN_NAME AS referencedColumn FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL", [name]);
    const indexes = new Map();
    for (const row of indexRows) {
      const id = `${row.tableName}|${row.indexName}`;
      const entry = indexes.get(id) ?? { tableName: row.tableName, indexName: row.indexName, nonUnique: row.nonUnique, columns: [] };
      entry.columns.push({ columnName: row.columnName, seqInIndex: row.seqInIndex });
      indexes.set(id, entry);
    }
    const foreignKeys = new Map();
    for (const row of foreignKeyRows) {
      const entry = foreignKeys.get(row.constraintName) ?? { constraintName: row.constraintName, tableName: row.tableName, columns: [], referencedTable: row.referencedTable, referencedColumns: [] };
      entry.columns.push({ columnName: row.columnName, ordinalPosition: row.ordinalPosition });
      entry.referencedColumns.push({ columnName: row.referencedColumn, ordinalPosition: row.ordinalPosition });
      foreignKeys.set(row.constraintName, entry);
    }
    return normalizeSnapshot({ tables, columns, indexes: [...indexes.values()], foreignKeys: [...foreignKeys.values()] });
  } finally {
    await connection.end();
  }
}

async function prepare() {
  const db = database();
  const baseSha = baseRevisionOf({ prBaseSha: process.env.MIGRATION_BASE_SHA, before: process.env.MIGRATION_BASE_SHA });
  await resetDatabase(db, { drop: true });

  let basePush = null;
  if (baseSha && isSha(baseSha)) {
    const written = baseSchemaFile(baseSha);
    basePush = written.ok ? pushSchema(db, written.file) : { ok: false, reason: written.reason };
    if (!basePush.ok) console.log(`::warning title=Base schema push failed::${basePush.reason}. Falling back to push of the head schema (GATE-migration-apply §4 ruling 5).`);
  } else if (baseSha) {
    basePush = { ok: false, reason: `refusing a revision that is not a sha: ${String(baseSha).slice(0, 40)}` };
  }
  if (!basePush?.ok) {
    // Ruling 5: a broken tool warns and keeps the run green, and the journeys still get a schema.
    await resetDatabase(db, { drop: true });
    const headPush = pushSchema(db, join(root, "drizzle", "schema.ts"));
    if (!headPush.ok) {
      console.error(headPush.reason);
      throw new Error("drizzle-kit push of the head schema failed");
    }
  }

  await dropDeployOwnedTables(db);

  const deployEnv = { DB_HOST: db.host, DB_PORT: String(db.port), DB_USER: db.user, DB_NAME: db.name, MYSQL_PWD: db.password, GITHUB_STEP_SUMMARY: "" };
  const deployRuns = [];
  for (const pass of [1, 2]) {
    log(`deploy migrations, run ${pass}`);
    const apply = run("bash", ["scripts/apply-deploy-migrations.sh"], deployEnv);
    console.log(apply.output.split("\n").filter(line => line && !line.startsWith("WARNING")).join("\n"));
    const applied = Number(apply.output.match(/migration gate passed: (\d+) applied/)?.[1] ?? NaN);
    deployRuns.push({ pass, ok: apply.ok, applied });
    if (!apply.ok) break;
  }

  let referencePush = null;
  let comparison = null;
  const reference = referenceDatabase(db);
  await resetDatabase(reference, { drop: true });

  // The reference database exists from here on: always attempt its cleanup, never touch the primary,
  // and never let a failed cleanup replace the gate's own failure (GATE-migration-cleanup, D-283).
  // Whether something was thrown is tracked apart from what was thrown: a thrown `false`, `0`,
  // `""`, `null` or `undefined` must still fail the run (FT-*). No current callee throws one.
  let verdict = null;
  let gateCaught = false;
  let gateError;
  try {
    referencePush = pushSchema(reference, join(root, "drizzle", "schema.ts"));
    if (referencePush.ok) comparison = compareSchemas(await snapshot(db, db.name), await snapshot(reference, reference.name));
    else console.log(`::warning title=Reference schema push failed::${referencePush.reason}. Drift check skipped (GATE-migration-apply §4 ruling 5).`);

    verdict = gateVerdict({ baseSha, basePush, deployRuns, referencePush, comparison });
    for (const line of verdict.summaryLines) {
      log(line.replace(/^- /, ""));
      summary(line);
    }
  } catch (error) {
    gateCaught = true;
    gateError = error;
  }

  let cleanupCaught = false;
  let cleanupError;
  try {
    await dropDatabase(reference);
  } catch (error) {
    cleanupCaught = true;
    cleanupError = error;
  }

  const gateFailed = gateCaught || verdict?.status === "fail";
  if (gateFailed) {
    if (cleanupCaught) console.error(`[e2e-server] cleanup of ${reference.name} also failed: ${describeThrown(cleanupError)}`);
    if (gateCaught) throw gateError;
    throw new Error(verdict.summaryLines.find(line => line.includes("FAILED")) ?? "the migration gate failed");
  }
  if (cleanupCaught) throw cleanupError;
}

/** A thrown value's message, or the value itself when it is not an Error (including falsy values). */
function describeThrown(value) {
  return value instanceof Error ? value.message : String(value?.message ?? value);
}

function serverEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("WORKOS_")) delete env[key];
  return {
    ...env,
    NODE_ENV: "test",
    PORT: String(E2E_PORT),
    DATABASE_URL: E2E_DATABASE_URL,
    JWT_SECRET: process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else",
    VITE_APP_ID: "skipwait",
    // The reviewer form is where the suspended notice lives, so the local run turns it on and gives the suspended demo
    // identity a password it can only use to be refused.
    REVIEWER_LOGIN_ENABLED: "true",
    REVIEWER_SUSPENDED_PASSWORD_HASH: reviewerPasswordHash(SUSPENDED_REVIEWER_PASSWORD),
    BILLING_ENV: "test",
    // Placeholders only: the journeys never reach checkout, and startup refuses
    // an incomplete test billing config.
    CHARGEBEE_SITE: "e2e-placeholder",
    CHARGEBEE_API_KEY: "e2e-placeholder",
    CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
    // GATE-one-tap-nonce (owner, 1 Jan 2027): deleting WORKOS_* above is right for sessions - this server runs on a
    // local JWT - but it also switches One Tap off, because the ceremony nonce is signed with WORKOS_COOKIE_PASSWORD
    // and the availability endpoint reports oneTap:false without it. Three journeys then spent fifteen seconds waiting
    // for a prompt this environment had decided not to produce, and reported the absence as a failure: a gate that
    // fakes a feature away and then counts its absence against the product teaches nobody anything.
    //
    // These two are the e2e-only stand-ins. The workflow generates the secret from a random value on every run, so a
    // nonce minted in CI can never be replayed against anything, and the client id is a fake one built from the run id.
    // Neither is checked in and neither is a real WorkOS value. Unset means the old behaviour, which is what a
    // developer running this on their own machine still gets.
    ...(process.env.E2E_ONE_TAP_COOKIE_SECRET ? { WORKOS_COOKIE_PASSWORD: process.env.E2E_ONE_TAP_COOKIE_SECRET } : {}),
    ...(process.env.E2E_ONE_TAP_CLIENT_ID ? { VITE_GOOGLE_ONE_TAP_CLIENT_ID: process.env.E2E_ONE_TAP_CLIENT_ID } : {}),
  };
}

// The seeder prints every session and then keeps its database pool open, so it
// never exits on its own: read its output until the last line it prints, then
// stop it.
function seed(env) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "tsx", "scripts/seed-test-accounts.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
      if (error) { reject(error); return; }
      try { resolve(writeSeed(stdout)); } catch (problem) { reject(problem); }
    };
    const timer = setTimeout(() => finish(new Error(`the seeder did not finish in 120s: ${stderr.slice(0, 300)}`)), 120_000);
    child.stdout.on("data", chunk => { stdout += chunk; if (/Cookies expire/.test(stdout)) finish(); });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("exit", code => finish(code === 0 || /Cookies expire/.test(stdout) ? undefined : new Error(`the seeder failed: ${(stderr || stdout).slice(0, 500)}`)));
  });
}

function writeSeed(stdout) {
  const accounts = {};
  let email = null;
  for (const line of stdout.split("\n")) {
    const head = line.match(/^--- .+ \((.+)\) ---$/);
    if (head) email = head[1];
    const cookie = line.match(/^cookie: app_session_id=(.+)$/);
    if (cookie && email) accounts[email] = cookie[1].trim();
  }
  if (Object.keys(accounts).length < 3) throw new Error("the seeder printed fewer than three sessions");
  mkdirSync(dirname(SEED_FILE), { recursive: true });
  writeFileSync(SEED_FILE, JSON.stringify({ seededAt: new Date().toISOString(), accounts }, null, 2));
  log(`seeded ${Object.keys(accounts).length} accounts`);
}

/**
 * The suspended-notice fixture. `suspended@reviewer.skipwait.me` is documented as suspended on purpose, but nothing
 * ever set the flag and the notice needs a moderation decision plus a safety report carrying a call id, so the journey
 * could never render it. The database here is a throwaway MySQL container, which is exactly the place to write that
 * state: no production row is touched and no device run is spent.
 */
function seedSuspendedReviewer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "tsx", "scripts/seed-suspended-reviewer.ts", "--apply", "--provision"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let stdout = "";
    let stderr = "";
    let settled = false;
    // The fixture script keeps its database pool open after it finishes, exactly like seed-test-accounts, so waiting for
    // its exit waits forever and the webServer never comes up (run 52290881268: every shard timed out at 120s). The
    // completion line is the signal; the process group is stopped after it, as the account seeder already does.
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
      if (error) { reject(error); return; }
      resolve();
    };
    const timer = setTimeout(() => finish(new Error(`the suspended-reviewer fixture did not finish in 90s: ${stderr.slice(0, 300)}`)), 90_000);
    child.stdout.on("data", chunk => {
      stdout += chunk;
      if (/^(Seeded:|Already seeded:)/m.test(stdout)) finish();
    });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("exit", code => finish(code === 0 ? undefined : new Error(`the suspended-reviewer fixture failed: ${(stderr || stdout).slice(0, 500)}`)));
  });
}

/**
 * The two fixed demo accounts and their one labelled sandbox journey. The suspended fixture attaches its call to that
 * journey - it refuses to invent a request - so this has to run first. It exits on its own (process.exit(0)), so a plain
 * wait for exit is right here; the fixture below does not, which is why the two are handled differently.
 */
function resetDemoAccounts(env) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "tsx", "scripts/reset-demo-accounts.ts", "--reset"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { try { child.kill("SIGTERM"); } catch { /* already gone */ } reject(new Error(`the demo-account reset did not finish in 120s: ${(stderr || stdout).slice(0, 300)}`)); }, 120_000);
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("exit", code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`the demo-account reset failed: ${(stderr || stdout).slice(0, 500)}`)); });
  });
}

async function start() {
  database();
  const env = serverEnv();
  await seed(env);
  await resetDemoAccounts(env);
  await seedSuspendedReviewer(env);
  log("seeded the suspended reviewer fixture");
  const server = spawn("node", ["dist/index.js"], { cwd: root, env, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
  server.on("exit", code => process.exit(code ?? 0));
}

const mode = process.argv[2];
if (mode === "prepare") {
  prepare().then(() => log("database ready")).catch(error => { console.error(`[e2e-server] ${describeThrown(error)}`); process.exit(1); });
} else if (mode === "start") {
  start().catch(error => { console.error(`[e2e-server] ${error.message}`); process.exit(1); });
} else if (mode === "env") {
  // DEPLOY-journeys-gate (31 Dec 2026): the deploy gate runs the journeys against the container image the deploy will
  // serve, so the container has to get the same environment this harness gives the local server rather than a second
  // set invented in the workflow. `--out` names the file; docker --env-file reads this format.
  const at = process.argv.indexOf("--out");
  const out = at >= 0 ? process.argv[at + 1] ?? "" : "";
  if (!out) {
    console.error("usage: node scripts/e2e-server.mjs env --out FILE");
    process.exit(2);
  }
  const env = serverEnv();
  // The company SEO directory cache holds a 60-second copy in the server process and a journey seeds a row and reads
  // it on the next request, so the container gets the same zero lifetime the webServer block gives the local server.
  env.COMPANY_SEO_DIRECTORY_TTL_MS = "0";
  writeFileSync(out, `${Object.entries(env).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => `${key}=${value}`).join("\n")}\n`);
  log(`wrote the server environment to ${out}`);
} else if (mode === "seed") {
  // The seeder writes the session cookies the journeys sign in with. It runs against the same database the container
  // uses, and it must run before the journeys: `start` used to do both, and the gate runs the image instead of `start`.
  seed(serverEnv()).then(() => process.exit(0)).catch(error => { console.error(`[e2e-server] ${error.message}`); process.exit(1); });
} else if (mode) {
  console.error("usage: node scripts/e2e-server.mjs prepare|start|seed|env --out FILE");
  process.exit(2);
}
