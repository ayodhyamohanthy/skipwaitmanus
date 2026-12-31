// D-1406 (ADMIN-instrumentation-health-window): the three admin flow-health instrumentation
// counts are COUNT(*) queries over operationalActivityLogs restricted to the last 30 days, the
// same window the activation funnel in the same read uses. Aggregate counts only: the queries
// read no actor, metadata, email or request text.
// D-712 / D-393 (a) (ADMIN-instrumentation-sandbox-exclusion): rows acted by the two fixed sandbox
// accounts are excluded like every other count in the same flow-health read; a row with no actor
// still counts.
import { and, count, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { operationalActivityLogs, users } from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The window the flow-health instrumentation counts measure (DEFAULT_ACTIVATION_FUNNEL_DAYS). */
export const INSTRUMENTATION_WINDOW_DAYS = 30;

export type InstrumentationHealthCounts = {
  uploadedDocuments: number;
  recordedFailures: number;
  moneyRequestsDetected: number;
};

/** The two fixed sandbox account ids, the same rows server/db.ts loads for the funnel filter. */
async function sandboxAccountIds(db: Db): Promise<number[]> {
  const rows = await db.select({ id: users.id }).from(users)
    .where(inArray(users.email, [SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]));
  return Array.from(new Set(rows.map(row => row.id).filter(id => Number.isSafeInteger(id) && id > 0)));
}

/** Rows with no actor stay counted; rows whose actor is a sandbox account are excluded. */
function nonSandboxActorFilter(ids: readonly number[]) {
  if (ids.length === 0) return undefined;
  return or(
    isNull(operationalActivityLogs.actorUserId),
    and(...ids.map(id => ne(operationalActivityLogs.actorUserId, id))),
  );
}

/** Exact in-window counts with the panel's existing predicates; no row cap and no sample. */
export async function countInstrumentationHealth(db: Db, since: Date): Promise<InstrumentationHealthCounts> {
  const notSandboxActor = nonSandboxActorFilter(await sandboxAccountIds(db));
  const [uploads, failures, money] = await Promise.all([
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, "document.uploaded"), eq(operationalActivityLogs.outcome, "success"), gte(operationalActivityLogs.createdAt, since), notSandboxActor)),
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(inArray(operationalActivityLogs.outcome, ["failure", "denied"]), gte(operationalActivityLogs.createdAt, since), notSandboxActor)),
    // D-490 B4-5: a count only; no message text reaches admin flow health.
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, "chat.money_request_detected"), gte(operationalActivityLogs.createdAt, since), notSandboxActor)),
  ]);
  return {
    uploadedDocuments: Number(uploads[0]?.n ?? 0),
    recordedFailures: Number(failures[0]?.n ?? 0),
    moneyRequestsDetected: Number(money[0]?.n ?? 0),
  };
}
