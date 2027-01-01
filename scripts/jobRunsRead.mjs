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
export const FOCUS_JOB = "job-source-visibility";

/** How many of the focus job's recent windows to print. */
export const RECENT_ROWS = 8;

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
                 LEFT(COALESCE(error, ''), 500) AS error
          FROM jobRuns WHERE jobName = '${FOCUS_JOB}' ORDER BY id DESC LIMIT ${RECENT_ROWS}`,
  // JOBS-source-failures (owner, 1 Jan 2027): job-catalog-sync has 63 failures on record and only the first 21 are
  // accounted for (seven seeded rows refused by the admission gate). The question is whether the rest are one or two
  // recurring causes or forty different ones, and that is a GROUP BY, not the first ten rows. The stored error is
  // read in full (JOB_RUN_ERROR_MAX is 500, so 500 is the column's own limit rather than a second cut) - a trim that
  // cuts mid-statement is a record that exists and cannot answer the question it was kept for.
  catalogFailures: `SELECT LEFT(COALESCE(error, ''), 500) AS error, COUNT(*) AS failures,
                 COUNT(DISTINCT windowKey) AS windows, MIN(startedAt) AS firstSeen, MAX(startedAt) AS lastSeen
          FROM jobRuns WHERE jobName = 'job-catalog-sync' AND status = 'failed'
          GROUP BY LEFT(COALESCE(error, ''), 500) ORDER BY failures DESC, lastSeen DESC LIMIT 60`,
  // POOL-ceiling: the server's own ceiling and the user, so a pool size is chosen against a reading rather than a doc.
  serverCeiling: `SELECT @@max_connections AS maxConnections, @@version AS version, CURRENT_USER() AS user, @@hostname AS host`,
  // SITEMAP-snapshot-identity (2 Jan 2027, coverage lane): 18 companies are state ready with a future validUntil and
  // still absent from the sitemap. verifiedPublicationFromSnapshot refuses a directory snapshot whose stored identity
  // domain no longer matches the live directory, so the discriminator is the stored domain against the current primary
  // domain for the same company. Both columns, one row per ready directory snapshot; the comparison is done in this
  // file rather than in SQL so an ISO timestamp's fractional seconds cannot decide it by string order.
  snapshotIdentity: `SELECT c.slug AS slug,
                 JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.identity.domain')) AS storedDomain,
                 (SELECT d.domain FROM companyDomains d WHERE d.companyId = c.id AND d.isPrimary = 1 ORDER BY d.id LIMIT 1) AS currentPrimary,
                 JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.state')) AS state,
                 JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.validUntil')) AS validUntil,
                 JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.generatedAt')) AS payloadGeneratedAt,
                 s.contentLastmod AS contentLastmod,
                 s.generatedAt AS generatedAt
          FROM companySeoSnapshots s JOIN companies c ON c.id = s.companyId
          WHERE JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.identity.kind')) = 'directory'
            AND JSON_UNQUOTE(JSON_EXTRACT(s.payload, '$.state')) = 'ready'
          ORDER BY c.slug`,
  // The rows behind those groups, so each string can be tied to the window it came from rather than counted blind.
  catalogFailureRows: `SELECT windowKey, startedAt, processedCount, failedCount, LEFT(COALESCE(error, ''), 500) AS error
          FROM jobRuns WHERE jobName = 'job-catalog-sync' AND status = 'failed' ORDER BY id DESC LIMIT 60`,
  // JOBS-abandoned-cause (1 Jan 2027): 47 of job-catalog-sync's 63 failures are "abandoned: lease expired" with
  // processed=0 and failed=0 - the run claimed its window and never recorded an outcome. A process that died takes
  // every job in that tick with it, and a job that hangs takes only itself. So the same windows, every job, is the
  // discriminator: other jobs succeeded in a window means the container was alive and the fault is this job.
  // JOBS-abandoned-progress (1 Jan 2027): the row cannot say what an abandoned run did, because its counters are only
  // written on completion. The source table can: if boards were fetched inside the window, the run was working and did
  // not finish; if nothing moved, it hung before its first write. lastAttemptAt (0196, added 31 Dec) is the better
  // column because it moves on a refusal too, so it is read alongside lastFetchedAt; windows before 31 Dec only have
  // the latter. Both are compared to the window's own start and the fifteen-minute lease the registry sets.
  abandonedProgress: `SELECT w.windowKey,
                 (SELECT COUNT(*) FROM companyJobSources s
                   WHERE s.lastAttemptAt >= w.startAt AND s.lastAttemptAt < DATE_ADD(w.startAt, INTERVAL 15 MINUTE)) AS attempted,
                 (SELECT COUNT(*) FROM companyJobSources s
                   WHERE s.lastFetchedAt >= w.startAt AND s.lastFetchedAt < DATE_ADD(w.startAt, INTERVAL 15 MINUTE)) AS fetched
          FROM (SELECT windowKey, STR_TO_DATE(REPLACE(windowKey, 'Z', ''), '%Y-%m-%dT%H:%i') AS startAt
                FROM jobRuns
                WHERE jobName = 'job-catalog-sync' AND status = 'failed' AND error LIKE 'abandoned%'
                ORDER BY windowKey DESC LIMIT 12) w
          ORDER BY w.windowKey DESC`,
  // POOL-headroom (1 Jan 2027): how many connections the server will give us and how many are open now, before a second
  // pool is added to the process. Read here rather than assumed: "13 of 500" and "13 of 20" are different decisions.
  connections: `SELECT @@max_connections AS maxConnections,
                 (SELECT COUNT(*) FROM information_schema.PROCESSLIST) AS openConnections,
                 (SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER = SUBSTRING_INDEX(CURRENT_USER(), '@', 1)) AS openForThisUser`,
  abandonedWindows: `SELECT windowKey, jobName, status, startedAt, finishedAt, processedCount, failedCount,
                 LEFT(COALESCE(error, ''), 120) AS error
          FROM jobRuns
          WHERE windowKey IN (SELECT windowKey FROM jobRuns WHERE jobName = 'job-catalog-sync' AND status = 'failed' AND error LIKE 'abandoned%')
          ORDER BY windowKey DESC, jobName LIMIT 400`,
};

/** Refuse anything that is not a SELECT, before it reaches the server. */
/**
 * POOL-ceiling (2 Jan 2027, owner): the pool resize depends entirely on the server's own connection ceiling, and the
 * difference between the Azure default and the smallest tier's cap is a config change versus a database upgrade. These
 * two are the only SHOW statements this file may send, and the name comes from a fixed list rather than from input.
 */
export const STATUS_READS = Object.freeze(["Threads_connected", "Max_used_connections"]);

export function statusRead(name) {
  if (!STATUS_READS.includes(name)) throw new Error(`jobRunsRead: refusing a status read outside the list: ${String(name).slice(0, 40)}`);
  return `SHOW GLOBAL STATUS LIKE '${name}'`;
}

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
    console.log("== connection ceiling ==");
    {
      const [ceiling] = await connection.query(assertReadOnly(STATEMENTS.serverCeiling));
      const row = ceiling[0] ?? {};
      line("server.maxConnections", row.maxConnections ?? "unreadable");
      line("server.version", row.version ?? "unreadable");
      line("server.user", row.user ?? "unreadable");
      for (const name of STATUS_READS) {
        try {
          const [rows] = await connection.query(statusRead(name));
          const value = Array.isArray(rows) && rows[0] ? rows[0].Value ?? rows[0].VARIABLE_VALUE : undefined;
          line(`server.${name}`, value ?? "unreadable");
        } catch (error) {
          // SHOW GLOBAL STATUS needs no extra privilege on MySQL, but if it is refused the schema view answers the same.
          try {
            const [rows] = await connection.query(
              assertReadOnly(`SELECT VARIABLE_VALUE AS value FROM performance_schema.global_status WHERE VARIABLE_NAME = '${name}'`),
            );
            line(`server.${name}`, rows?.[0]?.value ?? "unreadable");
          } catch (fallbackError) {
            line(`server.${name}`, `unreadable (${String(error?.message ?? error).slice(0, 80)}; ${String(fallbackError?.message ?? fallbackError).slice(0, 80)})`);
          }
        }
      }
    }

    console.log("== sitemap snapshot identity ==");
    {
      const [rows] = await connection.query(assertReadOnly(STATEMENTS.snapshotIdentity));
      const nowMs = Date.parse(new Date(meta[0].now).toISOString());
      const NAMED = ["avent", "diligencesquared", "hevo-data", "intuit", "lucid-motors", "makersite-gmbh"];
      const future = rows.filter(row => {
        const until = Date.parse(String(row.validUntil ?? ""));
        return Number.isFinite(until) && until > nowMs;
      });
      const mismatch = future.filter(row => String(row.storedDomain ?? "").toLowerCase() !== String(row.currentPrimary ?? "").toLowerCase());
      const missingPrimary = future.filter(row => row.currentPrimary === null);
      const lastmodAfter = future.filter(row => row.contentLastmod && row.payloadGeneratedAt && Date.parse(new Date(row.contentLastmod).toISOString()) > Date.parse(String(row.payloadGeneratedAt)));
      line("snapshot.readyDirectory", rows.length);
      line("snapshot.futureValidUntil", future.length);
      line("snapshot.domainMismatch", mismatch.length);
      line("snapshot.noPrimaryDomain", missingPrimary.length);
      line("snapshot.contentLastmodAfterGenerated", lastmodAfter.length);
      for (const row of mismatch) line(`mismatch.${row.slug}`, `stored=${row.storedDomain ?? "-"} currentPrimary=${row.currentPrimary ?? "-"} validUntil=${row.validUntil ?? "-"}`);
      for (const row of missingPrimary) line(`noPrimary.${row.slug}`, `stored=${row.storedDomain ?? "-"} validUntil=${row.validUntil ?? "-"}`);
      for (const slug of NAMED) {
        const row = rows.find(entry => entry.slug === slug);
        if (!row) { line(`named.${slug}`, "no ready directory snapshot"); continue; }
        const until = Date.parse(String(row.validUntil ?? ""));
        const isFuture = Number.isFinite(until) && until > nowMs;
        line(`named.${slug}`, `stored=${row.storedDomain ?? "-"} currentPrimary=${row.currentPrimary ?? "-"} same=${String(row.storedDomain ?? "").toLowerCase() === String(row.currentPrimary ?? "").toLowerCase()} future=${isFuture} validUntil=${row.validUntil ?? "-"} lastmod=${stamp(row.contentLastmod)} generatedAt=${row.payloadGeneratedAt ?? "-"}`);
      }
    }

    console.log("== job-catalog-sync failures, grouped by error ==");
    const [groups] = await connection.query(assertReadOnly(STATEMENTS.catalogFailures));
    if (!groups.length) line("catalog.groups", 0);
    for (const row of groups) {
      line(
        `catalog.group`,
        `failures=${Number(row.failures)} windows=${Number(row.windows)} first=${stamp(row.firstSeen)} last=${stamp(row.lastSeen)} error=${String(row.error ?? "").replace(/\s+/g, " ") || "(empty)"}`,
      );
    }
    console.log("== job-catalog-sync failed windows ==");
    const [failRows] = await connection.query(assertReadOnly(STATEMENTS.catalogFailureRows));
    if (!failRows.length) line("catalog.rows", 0);
    for (const row of failRows) {
      line(
        `catalog.window.${row.windowKey}`,
        `started=${stamp(row.startedAt)} processed=${Number(row.processedCount)} failed=${Number(row.failedCount)} error=${String(row.error ?? "").replace(/\s+/g, " ") || "(empty)"}`,
      );
    }
    console.log("== connection headroom ==");
    const [conn] = await connection.query(assertReadOnly(STATEMENTS.connections));
    for (const row of conn) {
      line("connections", `max=${Number(row.maxConnections)} open=${Number(row.openConnections)} openForThisUser=${Number(row.openForThisUser)}`);
    }
    console.log("== did any board move inside the abandoned windows ==");
    const [progress] = await connection.query(assertReadOnly(STATEMENTS.abandonedProgress));
    if (!progress.length) line("abandoned.progress", 0);
    for (const row of progress) {
      line(`progress.${row.windowKey}`, `attempted=${Number(row.attempted)} fetched=${Number(row.fetched)}`);
    }
    console.log("== every job in the windows job-catalog-sync abandoned ==");
    const [abandonedWindows] = await connection.query(assertReadOnly(STATEMENTS.abandonedWindows));
    if (!abandonedWindows.length) line("abandoned.windows", 0);
    let currentWindow = "";
    for (const row of abandonedWindows) {
      if (row.windowKey !== currentWindow) {
        currentWindow = String(row.windowKey);
        console.log(`-- window ${currentWindow}`);
      }
      line(
        `abandoned.${row.jobName}`,
        `status=${row.status} processed=${Number(row.processedCount)} failed=${Number(row.failedCount)}${row.error ? ` error=${String(row.error).replace(/\s+/g, " ")}` : ""}`,
      );
    }
    await connection.query("COMMIT");
  } finally {
    await connection.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
