// P0-health-latency-db-ping (D-500000): the health ping and the hourly pool-facts tick read MySQL's connection
// counts through one path. MySQL 8 reads system variables with @@ (lower_case_table_names, max_connections), but
// Threads_connected and Max_used_connections are status variables: the old SELECT that read both status variables
// with the @@ system-variable prefix threw "Unknown system variable" (ERROR 1193), the route's catch turned it into
// dbRoundTripMs: null on every call and release-verify failed (incident #7081). The status variables now come from
// MySQL's own performance_schema.global_status table through the query builder (parameterized), and the status
// read is optional enrichment: a failed or empty read still returns the environment row with null connection
// counts, so the ping keeps recording its round-trip sample.
import { inArray, sql } from "drizzle-orm";
import { mysqlSchema, varchar } from "drizzle-orm/mysql-core";
import type { getDb } from "./db";

export type HealthDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const performanceSchema = mysqlSchema("performance_schema");
const globalStatus = performanceSchema.table("global_status", {
  variableName: varchar("VARIABLE_NAME", { length: 64 }).notNull(),
  variableValue: varchar("VARIABLE_VALUE", { length: 1024 }),
});

export type DbPingFacts = {
  v: number | string | null;
  maxConnections: number | string | null;
  threadsConnected: number | string | null;
  maxUsedConnections: number | string | null;
};

// performance_schema.global_status reports its variable names in server-version-dependent case, so each wanted
// status variable is matched in the three forms it takes; the shaping below compares case-insensitively as well.
const STATUS_NAMES = [
  "Threads_connected", "THREADS_CONNECTED", "threads_connected",
  "Max_used_connections", "MAX_USED_CONNECTIONS", "max_used_connections",
];

type StatusRow = { variableName: string | null; variableValue: string | null };

function factValue(value: unknown): number | string | null {
  return typeof value === "string" || typeof value === "number" ? value : null;
}

function statusValue(rows: StatusRow[], name: string): number | string | null {
  const wanted = name.toLowerCase();
  const row = rows.find(entry => String(entry.variableName ?? "").toLowerCase() === wanted);
  return factValue(row?.variableValue);
}

/**
 * Reads one ping: the two system variables from the database (a real round trip, `FROM dual` so the statement
 * stays a query-builder SELECT), then the optional status-variable read. Returns undefined when the environment
 * row is absent, so the route keeps its existing "no sample from this ping" behaviour; a failed or empty status
 * read still returns the environment row with null connection counts.
 */
export async function pingDb(db: HealthDb): Promise<DbPingFacts | undefined> {
  const env = await db.select({
    v: sql<number | string | null>`@@lower_case_table_names`,
    maxConnections: sql<number | string | null>`@@max_connections`,
  }).from(sql`dual`);
  const envRow = env[0];
  if (!envRow) return undefined;
  let statusRows: StatusRow[] = [];
  try {
    statusRows = await db.select({ variableName: globalStatus.variableName, variableValue: globalStatus.variableValue })
      .from(globalStatus)
      .where(inArray(globalStatus.variableName, STATUS_NAMES));
  } catch {
    statusRows = [];
  }
  return {
    v: factValue(envRow.v),
    maxConnections: factValue(envRow.maxConnections),
    threadsConnected: statusValue(statusRows, "Threads_connected"),
    maxUsedConnections: statusValue(statusRows, "Max_used_connections"),
  };
}
