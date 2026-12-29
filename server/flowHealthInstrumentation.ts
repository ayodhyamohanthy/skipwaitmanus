// D-1406 (ADMIN-instrumentation-health-window): the three admin flow-health instrumentation
// counts are COUNT(*) queries over operationalActivityLogs restricted to the last 30 days, the
// same window the activation funnel in the same read uses. Aggregate counts only: the queries
// read no actor, metadata, email or request text.
import { and, count, eq, gte, inArray } from "drizzle-orm";
import { operationalActivityLogs } from "../drizzle/schema";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The window the flow-health instrumentation counts measure (DEFAULT_ACTIVATION_FUNNEL_DAYS). */
export const INSTRUMENTATION_WINDOW_DAYS = 30;

export type InstrumentationHealthCounts = {
  uploadedDocuments: number;
  recordedFailures: number;
  moneyRequestsDetected: number;
};

/** Exact in-window counts with the panel's existing predicates; no row cap and no sample. */
export async function countInstrumentationHealth(db: Db, since: Date): Promise<InstrumentationHealthCounts> {
  const [uploads, failures, money] = await Promise.all([
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, "document.uploaded"), eq(operationalActivityLogs.outcome, "success"), gte(operationalActivityLogs.createdAt, since))),
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(inArray(operationalActivityLogs.outcome, ["failure", "denied"]), gte(operationalActivityLogs.createdAt, since))),
    // D-490 B4-5: a count only; no message text reaches admin flow health.
    db.select({ n: count() }).from(operationalActivityLogs)
      .where(and(eq(operationalActivityLogs.action, "chat.money_request_detected"), gte(operationalActivityLogs.createdAt, since))),
  ]);
  return {
    uploadedDocuments: Number(uploads[0]?.n ?? 0),
    recordedFailures: Number(failures[0]?.n ?? 0),
    moneyRequestsDetected: Number(money[0]?.n ?? 0),
  };
}
