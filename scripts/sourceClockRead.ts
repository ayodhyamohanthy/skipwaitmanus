#!/usr/bin/env node
/**
 * JOBS-source-clock (owner, 1 Jan 2027): which source is "past their own clock", and is it dead or is our read of it
 * broken?
 *
 * job-source-visibility failed two windows on 31 Dec with "1 source(s) past their own clock" and named no source in the
 * stored error, so the next question needs a read: the rows, the same classifier the job uses, and the names it prints.
 * The job's own summary lines are in jobRuns; this is the row-level view behind them.
 *
 * Read-only by construction, the same way scripts/funnelRead.mjs and scripts/jobRunsRead.mjs are:
 *   - one statement, asserted to start with SELECT before it is sent;
 *   - inside `START TRANSACTION READ ONLY`;
 *   - it selects companyJobSources columns only - source ids, providers, board tokens, statuses and timestamps. No
 *     account, person or job row is selected.
 *
 * The verdict is not re-implemented here: classifySourceVisibility and describeSourceVisibility come from the job
 * itself, so this cannot disagree with what the job decided.
 *
 *   DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=... pnpm tsx scripts/sourceClockRead.ts
 * or dispatch `.github/workflows/db-read.yml`, which runs it beside the funnel read and the search plans.
 */
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import { classifySourceVisibility, describeSourceVisibility } from "../server/jobSources/sourceVisibility";

export const SOURCES = `SELECT id, provider, boardToken, status, lastFetchedAt, updatedAt, lastCount FROM companyJobSources`;

export function connectionOptions(env = process.env) {
  if (env.DATABASE_URL) {
    const parsed = new URL(env.DATABASE_URL);
    return {
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, "") || undefined,
      ssl: /\.azure\.com$/.test(parsed.hostname) ? { rejectUnauthorized: true } : undefined,
      multipleStatements: false,
      connectTimeout: 10000,
    };
  }
  const { DB_HOST: host, DB_USER: user, DB_PASSWORD: password, DB_NAME: database, DB_PORT: port } = env;
  if (!host || !user || !password) throw new Error("sourceClockRead: set DATABASE_URL, or DB_HOST, DB_USER and DB_PASSWORD");
  return {
    host,
    port: Number(port || 3306),
    user,
    password,
    database: database || undefined,
    ssl: /\.azure\.com$/.test(host) ? { rejectUnauthorized: true } : undefined,
    multipleStatements: false,
    connectTimeout: 10000,
  };
}

export function assertReadOnly(sqlText: string) {
  if (!/^\s*(SELECT|WITH)\b/i.test(String(sqlText))) throw new Error(`sourceClockRead: refusing a statement that is not a read: ${String(sqlText).slice(0, 80)}`);
  return sqlText;
}

export async function main() {
  const connection = await mysql.createConnection(connectionOptions());
  const line = (key: string, value: unknown) => console.log(`${key} ${value}`);
  try {
    await connection.query("START TRANSACTION READ ONLY");
    const [meta] = await connection.query<any[]>("SELECT DATABASE() AS db, NOW() AS now, @@hostname AS host");
    console.log("== source-clock ==");
    line("run.host", meta[0].host);
    line("run.database", meta[0].db);
    line("run.at", new Date(meta[0].now).toISOString());
    line("run.readonly", "true");

    assertReadOnly(SOURCES);
    const [rows] = await connection.query<any[]>(SOURCES);
    const nowMs = Date.now();
    const report = classifySourceVisibility(rows as any, nowMs);

    line("sources.total", report.total);
    for (const [status, count] of Object.entries(report.byStatus)) line(`sources.${status}`, count);
    line("sources.empty", report.empty);
    line("sources.scheduled", report.scheduled);
    line("sources.retired", report.retired.length);
    line("sources.overdue", report.overdue.length);

    console.log("== retired (named, never late) ==");
    for (const entry of report.retired) line(`retired.${entry.provider}/${entry.boardToken}`, describeSourceVisibility(entry, nowMs));

    console.log("== overdue (past their own clock: the job fails on these) ==");
    for (const entry of report.overdue) {
      line(`overdue.${entry.provider}/${entry.boardToken}`, `id=${entry.id} status=${entry.status} ${describeSourceVisibility(entry, nowMs)}`);
    }
    if (report.overdue.length === 0) line("overdue.rows", 0);

    // JOBS-dead-reprobe-visibility (owner, 1 Jan 2027): every non-syncable row, named. A dead or unverified row is
    // never read by the sweep, so "how many are there and which" is the question a reader asks next and could not
    // answer from this printout: it listed only the ten nearest their clock. Whether a dead board still publishes is
    // a separate question, answered by reading the board itself.
    console.log("== non-syncable rows (never read by the sweep; dead rows wait a week for a re-probe) ==");
    const nonSyncable = report.entries.filter(entry => entry.status === "dead" || entry.status === "unverified");
    for (const entry of nonSyncable.sort((a, b) => (a.nextProbeAtMs ?? 0) - (b.nextProbeAtMs ?? 0))) {
      line(`nonsyncable.${entry.provider}/${entry.boardToken}`, `id=${entry.id} ${describeSourceVisibility(entry, nowMs)}`);
    }
    if (nonSyncable.length === 0) line("nonsyncable.rows", 0);

    // The rows nearest their clock, so a reader can see what is about to become the next failure rather than only the
    // one that already has.
    const upcoming = report.entries
      .filter(entry => !entry.overdue && !entry.retired && entry.nextProbeAtMs !== null)
      .sort((a, b) => (a.nextProbeAtMs ?? 0) - (b.nextProbeAtMs ?? 0))
      .slice(0, 10);
    console.log("== next due, ten nearest ==");
    for (const entry of upcoming) line(`due.${entry.provider}/${entry.boardToken}`, `status=${entry.status} ${describeSourceVisibility(entry, nowMs)}`);

    await connection.query("ROLLBACK");
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`sourceClockRead: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
