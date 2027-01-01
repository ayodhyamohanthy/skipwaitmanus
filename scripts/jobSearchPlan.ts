#!/usr/bin/env node
/**
 * JOBS-search-plan (owner, 1 Jan 2027): why a search that matches nothing takes seven to eight times a search that
 * matches fifty, on the same build, in the same minute.
 *
 * The measurement that opened this: /api/jobs/results with a unique term matching nothing answered in 2,592-2,887 ms
 * (Server-Timing app/jobs both), while a term matching fifty answered in 339-354 ms warm. The store read is 99% of the
 * request and schema validation is one to two milliseconds, so the cost is inside the store - and the question is
 * whether the empty path scans and discards, or does something the matched path does not.
 *
 * Read-only by construction, the same way scripts/funnelRead.mjs and scripts/jobRunsRead.mjs are:
 *   - the statements are built by the application's own builder (buildJobExplorerQueries), so the plan is of the SQL the
 *     route really sends, not of a hand-written copy that can drift from it;
 *   - every rendered statement is asserted to start with SELECT or WITH before it is sent;
 *   - they run inside `START TRANSACTION READ ONLY`, and the only statement this file adds in front of one is EXPLAIN
 *     (or EXPLAIN ANALYZE), which does not write.
 *
 * The output is plans and timings. No account data is selected at all: the two query terms are fixed in this file, and
 * the rows the plans describe are job rows, not people.
 *
 *   DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=... pnpm tsx scripts/jobSearchPlan.ts
 * or dispatch `.github/workflows/db-read.yml`, which runs it beside the funnel read.
 */
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import { buildCombinedAggregateQuery, buildJobExplorerQueries } from "../server/jobExplorerStore";
import { jobsResultsQuerySchema } from "../shared/jobsResults";

/** The two shapes that matter: one that matches, one that cannot. */
export const CASES = [
  { label: "matched", q: "software engineer" },
  { label: "empty", q: "zzzzqqq nothingmatches" },
] as const;

/**
 * Statements to plan.
 *
 * `combined` is the statement the route actually sends: the five aggregate sets as one UNION ALL (the separate
 * builders beside it stay authoritative and are what the e2e compares it against). It is planned first and on its own
 * because a facet-cache miss pays that statement, not the five it replaced, and a plan of the parts cannot say what
 * the whole costs.
 */
export const STATEMENTS = ["combined", "summary", "locations", "companies", "industries", "facetUnion", "page"] as const;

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
  if (!host || !user || !password) throw new Error("jobSearchPlan: set DATABASE_URL, or DB_HOST, DB_USER and DB_PASSWORD");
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

/** Refuse anything that is not a read, before it reaches the server. */
export function assertReadOnly(sqlText: string) {
  if (!/^\s*(SELECT|WITH)\b/i.test(String(sqlText))) {
    throw new Error(`jobSearchPlan: refusing a statement that is not a read: ${String(sqlText).slice(0, 80)}`);
  }
  return sqlText;
}

export async function main() {
  const connection = await mysql.createConnection(connectionOptions());
  const { drizzle } = await import("drizzle-orm/mysql2");
  const db = drizzle(connection);
  const line = (key: string, value: unknown) => console.log(`${key} ${value}`);
  try {
    await connection.query("START TRANSACTION READ ONLY");
    const [meta] = await connection.query<any[]>("SELECT DATABASE() AS db, NOW() AS now, @@hostname AS host");
    console.log("== job-search-plan ==");
    line("run.host", meta[0].host);
    line("run.database", meta[0].db);
    line("run.at", new Date(meta[0].now).toISOString());
    line("run.readonly", "true");

    const [counts] = await connection.query<any[]>(
      "SELECT COUNT(*) AS jobs FROM catalogJobs",
    );
    line("catalog.jobs", Number(counts[0].jobs));

    for (const testCase of CASES) {
      const parsed = jobsResultsQuerySchema.parse({ q: testCase.q });
      const now = new Date();
      const plan = { ...buildJobExplorerQueries(parsed, now), combined: buildCombinedAggregateQuery(parsed, now) };
      console.log(`== case ${testCase.label}: q=${JSON.stringify(testCase.q)} ==`);
      for (const name of STATEMENTS) {
        const statement = plan[name];
        const rendered = db.dialect.sqlToQuery(statement);
        assertReadOnly(rendered.sql);
        const started = performance.now();
        let rows: any[];
        let mode = "EXPLAIN ANALYZE";
        try {
          [rows] = await connection.query(`EXPLAIN ANALYZE ${rendered.sql}`, rendered.params as any[]);
        } catch (error) {
          // EXPLAIN ANALYZE executes the statement; if the server refuses it here for any reason, the plain plan still
          // answers the question the row asks (which access path, which indexes), so it is taken rather than nothing.
          mode = `EXPLAIN (ANALYZE refused: ${error instanceof Error ? error.message.slice(0, 120) : String(error)})`;
          [rows] = await connection.query(`EXPLAIN ${rendered.sql}`, rendered.params as any[]);
        }
        const elapsed = Math.round(performance.now() - started);
        line(`plan.${testCase.label}.${name}.ms`, elapsed);
        line(`plan.${testCase.label}.${name}.mode`, mode);
        for (const row of rows as any[]) {
          const text = String(Object.values(row)[0] ?? "").trim();
          for (const planLine of text.split("\n")) line(`plan.${testCase.label}.${name}`, planLine.trim());
        }
      }
    }
    await connection.query("ROLLBACK");
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`jobSearchPlan: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
