// D-1406 (ADMIN-instrumentation-health-window): the three admin flow-health instrumentation
// counts are COUNT(*) queries over operationalActivityLogs restricted to the last 30 days, the
// same window the activation funnel in the same read uses. Aggregate counts only: the queries
// read no metadata or request text and return no actor, email or name.
// D-712 / D-393 (a) (ADMIN-instrumentation-sandbox-exclusion): rows acted by the two fixed sandbox
// accounts are excluded like every other count in the same flow-health read; a row with no actor
// still counts.
// D-3000000000000000000000 (ADMIN-instrumentation-account-scope): the counts use the same market-account
// scope as every sibling count on /admin/flow-health — an actor that is admin-role, a suspended user
// or a suspended canonical person, or has an operator-domain email (skipwait.me, reviewer.skipwait.me
// or a subdomain, the exact-or-subdomain rule of shared isOperatorAccountEmail) is excluded; a row
// with no actor and a row whose actor has no users row still count.
import { and, count, eq, gte, inArray, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
import { operatorDomains } from "./flowBaseline";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The window the flow-health instrumentation counts measure (DEFAULT_ACTIVATION_FUNNEL_DAYS). */
export const INSTRUMENTATION_WINDOW_DAYS = 30;

export type InstrumentationHealthCounts = {
  uploadedDocuments: number;
  recordedFailures: number;
  moneyRequestsDetected: number;
};

/**
 * Actor scope: keep rows with no actor, rows whose actor has no users row, and actors that are not
 * admin-role, not a suspended user and not under a suspended canonical person. A NULL role or
 * suspension flag (legacy/missing column) is treated as eligible, as the sibling predicates do.
 */
function marketActorScope() {
  return or(
    isNull(operationalActivityLogs.actorUserId),
    isNull(users.id),
    and(
      or(isNull(users.role), ne(users.role, "admin")),
      or(isNull(users.suspended), eq(users.suspended, false)),
      or(
        isNull(users.canonicalPersonId),
        isNull(canonicalPeople.id),
        or(isNull(canonicalPeople.suspended), eq(canonicalPeople.suspended, false)),
      ),
    ),
  );
}

/**
 * Actor emails on an operator domain: exact or any subdomain, the same rule as
 * shared/companyDemand.ts isOperatorAccountEmail. Matched in SQL with LIKE under the default
 * case-insensitive collation; the matched rows are subtracted from the actor-scoped count.
 */
function operatorEmailScope(domains: readonly string[]): SQL | undefined {
  const patterns = Array.from(new Set(domains.map(domain => domain.trim().toLowerCase()).filter(Boolean)))
    .flatMap(domain => [`%@${domain}`, `%@%.${domain}`]);
  return patterns.length ? or(...patterns.map(pattern => like(users.email, sql.param(pattern)))) : undefined;
}

/** Exact in-window counts with the panel's existing predicates; no row cap and no sample. */
export async function countInstrumentationHealth(db: Db, since: Date): Promise<InstrumentationHealthCounts> {
  const actorScope = marketActorScope();
  const operatorEmails = operatorEmailScope(operatorDomains());
  const countMatching = async (predicate: SQL): Promise<number> => {
    const where = (extra?: SQL) => db.select({ n: count() }).from(operationalActivityLogs)
      .leftJoin(users, eq(operationalActivityLogs.actorUserId, users.id))
      .leftJoin(canonicalPeople, eq(users.canonicalPersonId, canonicalPeople.id))
      .where(and(predicate, gte(operationalActivityLogs.createdAt, since), actorScope, extra));
    const scoped = await where();
    const scopedCount = Number(scoped[0]?.n ?? 0);
    if (!operatorEmails) return scopedCount;
    const operator = await where(operatorEmails);
    // Rows whose actor carries an operator-domain email are excluded; the two counts run on the same
    // actor-scoped predicate, so the difference is the market-account count.
    return Math.max(0, scopedCount - Number(operator[0]?.n ?? 0));
  };
  const [uploadedDocuments, recordedFailures, moneyRequestsDetected] = await Promise.all([
    countMatching(and(eq(operationalActivityLogs.action, "document.uploaded"), eq(operationalActivityLogs.outcome, "success")) as SQL),
    countMatching(inArray(operationalActivityLogs.outcome, ["failure", "denied"]) as SQL),
    // D-490 B4-5: a count only; no message text reaches admin flow health.
    countMatching(eq(operationalActivityLogs.action, "chat.money_request_detected") as SQL),
  ]);
  return { uploadedDocuments, recordedFailures, moneyRequestsDetected };
}
