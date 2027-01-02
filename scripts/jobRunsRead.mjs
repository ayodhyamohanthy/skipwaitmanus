#!/usr/bin/env node
/**
 * JOBS-run-record (owner, 1 Jan 2027): has this scheduled job ever run, and what did it say?
 *
 * /api/health/jobs cannot answer that. isJobOverdue falls back to the container's process start when a job has no
 * success row, so a job that has never executed reads `overdue: false` for three windows after every container swap -
 * the fresh-container courtesy swallowing the fourth case. The rows that answer it are in jobRuns, and until now
 * nothing outside the app could read them.
 *
 * Read-only by construction, the same way scripts/funnelRead.mjs is:
 *   - the statements below are the only statements this file can send; there is no argument, no environment value
 *     and no dispatch input that becomes SQL;
 *   - every statement is asserted to start with SELECT before it is sent;
 *   - they run inside `START TRANSACTION READ ONLY`, so the server refuses a write even if one got past both guards.
 *
 * The output is job names, statuses, counts and timestamps. No account data is selected at all, and a stored error is
 * trimmed and printed as one line.
 */
import { pathToFileURL } from "node:url";

/** The job the row was opened for. Named here rather than passed in, so a dispatch cannot choose the statement. */
export const FOCUS_JOB = "company-seo-refresh";

/** How many of the focus job's recent windows to print. */
export const RECENT_ROWS = 24;

/** Columns this file depends on. A rename must fail loudly rather than print a quiet zero. */
export const REQUIRED_COLUMNS = { jobRuns: ["jobName", "windowKey", "status", "attempt", "startedAt", "finishedAt", "processedCount", "failedCount", "error"] };

/** Every statement this file can send. Asserted read-only before it is sent, and never built from input. */
export const STATEMENTS = {
  byJob: `SELECT jobName, COUNT(*) AS runs, SUM(status = 'succeeded') AS succeeded, SUM(status = 'failed') AS failed,
                 MAX(startedAt) AS lastStarted,
                 MAX(CASE WHEN status = 'succeeded' THEN finishedAt END) AS lastSucceeded,
                 MAX(CASE WHEN status = 'failed' THEN finishedAt END) AS lastFailed
          FROM jobRuns GROUP BY jobName ORDER BY jobName`,
  focus: `SELECT windowKey, status, attempt, startedAt, finishedAt, processedCount, failedCount,
                 LEFT(COALESCE(error, ''), 160) AS error
          FROM jobRuns WHERE jobName = '${FOCUS_JOB}' ORDER BY id DESC LIMIT ${RECENT_ROWS}`,
  diagCounts: `SELECT COUNT(*) AS rowsTotal, SUM(updatedAt <= NOW() - INTERVAL 50 MINUTE) AS due50,
                 SUM(updatedAt > NOW() - INTERVAL 50 MINUTE) AS recent50, SUM(expiresAt <= NOW()) AS expired
          FROM companySeoSnapshots`,
  diagMissing: `SELECT COUNT(*) AS missing FROM companyDomains d
          INNER JOIN companies c ON c.id = d.companyId
          LEFT JOIN companySeoSnapshots s ON s.domain = d.domain
          WHERE c.status = 'listed' AND d.isPrimary = 1 AND s.domain IS NULL`,
};

/** Refuse anything that is not a SELECT, before it reaches the server. */
export function assertReadOnly(sql) {
  if (!/^\s*(SELECT|WITH)\b/i.test(String(sql))) throw new Error(`jobRunsRead: refusing a statement that is not a read: ${String(sql).slice(0, 60)}`);
  return sql;
}

const line = (key, value) => console.log(`${key} ${value}`);
const stamp = value => (value ? new Date(value).toISOString() : "-");

/** Where to connect: DATABASE_URL, or the pieces the repo's DB workflows already keep. */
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
  if (!host || !user || !password) throw new Error("jobRunsRead: set DATABASE_URL, or DB_HOST, DB_USER and DB_PASSWORD");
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

export async function main() {
  const { default: mysql } = await import("mysql2/promise");
  const connection = await mysql.createConnection(connectionOptions());
  try {
    await connection.query("START TRANSACTION READ ONLY");
    const [meta] = await connection.query("SELECT DATABASE() AS db, NOW() AS now, @@hostname AS host");
    console.log("== job-runs-read ==");
    line("run.host", meta[0].host);
    line("run.database", meta[0].db);
    line("run.at", new Date(meta[0].now).toISOString());
    line("run.readonly", "true");
    line("run.focus_job", FOCUS_JOB);

    const [columns] = await connection.query(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobRuns'`,
    );
    const have = new Set(columns.map(row => String(row.c).toLowerCase()));
    const missing = REQUIRED_COLUMNS.jobRuns.filter(column => !have.has(column.toLowerCase()));
    line("schema.jobRuns", missing.length ? `missing:${missing.join(",")}` : "ok");
    if (missing.length) throw new Error(`jobRunsRead: jobRuns is missing ${missing.join(",")}`);

    console.log("== every job, all time ==");
    const [byJob] = await connection.query(assertReadOnly(STATEMENTS.byJob));
    if (!byJob.length) line("jobs", "(no rows)");
    for (const row of byJob) {
      line(
        `job.${row.jobName}`,
        `runs=${Number(row.runs)} succeeded=${Number(row.succeeded ?? 0)} failed=${Number(row.failed ?? 0)} lastStarted=${stamp(row.lastStarted)} lastSucceeded=${stamp(row.lastSucceeded)} lastFailed=${stamp(row.lastFailed)}`,
      );
    }

    console.log(`== ${FOCUS_JOB}, last ${RECENT_ROWS} windows ==`);
    const [focus] = await connection.query(assertReadOnly(STATEMENTS.focus));
    if (!focus.length) {
      line("focus.rows", 0);
      line("focus.verdict", `never ran: no window row exists for ${FOCUS_JOB}`);
    } else {
      for (const row of focus) {
        line(
          `window.${row.windowKey}`,
          `status=${row.status} attempt=${row.attempt} started=${stamp(row.startedAt)} finished=${stamp(row.finishedAt)} processed=${Number(row.processedCount)} failed=${Number(row.failedCount)}${row.error ? ` error=${String(row.error).replace(/\s+/g, " ")}` : ""}`,
        );
      }
    }
    console.log("== company SEO queue counts (read-only diagnostic) ==");
    const [counts] = await connection.query(assertReadOnly(STATEMENTS.diagCounts));
    line("snapshots.counts", JSON.stringify(counts[0]));
    const [missingRows] = await connection.query(assertReadOnly(STATEMENTS.diagMissing));
    line("snapshots.missing", JSON.stringify(missingRows[0]));
    await connection.query("COMMIT");
  } finally {
    await connection.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
