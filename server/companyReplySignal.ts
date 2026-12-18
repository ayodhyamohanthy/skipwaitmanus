// COMPANY-reply-signal (D-556): read side of the company page's banded, dated reply
// signal. Decisions and clocks only: no name, email, request text or deciding referrer
// identity leaves this file. The floor, bands and date live in shared/companyReplySignal.ts.
import { and, eq, inArray, min } from "drizzle-orm";
import { jobs, referralRequests, referralTransitionEvents } from "../drizzle/schema";
import {
  COMPANY_REPLY_SIGNAL_ENABLED,
  computeCompanyReplySignal,
  type CompanyReplySignal,
} from "../shared/companyReplySignal";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { getDb } from "./db";

/** The voluntary answers a referrer gives: accept writes `approve`, decline writes `pass`. */
export const COMPANY_REPLY_SIGNAL_DECISION_ACTIONS = ["approve", "pass"] as const;

/** One-line rollback: COMPANY_REPLY_SIGNAL_ENABLED false answers 404 and renders nothing. */
export const companyReplySignalEnabled = () => COMPANY_REPLY_SIGNAL_ENABLED;

/**
 * The company's first approve or pass per request at its owned domains (`jobs.company` holds
 * the domain). No time filter here: the earliest decision over the whole event history is
 * found first, then the shared window and floor judge it. Without a database this throws
 * CompanyDirectoryUnavailableError (a sanitised 503), never an insufficient answer.
 */
export async function loadCompanyReplySignal(
  domains: readonly string[],
  now: Date = new Date(),
  dbOverride?: Awaited<ReturnType<typeof getDb>>,
): Promise<CompanyReplySignal> {
  const db = dbOverride ?? await getDb();
  if (!db) throw new CompanyDirectoryUnavailableError();
  const owned = Array.from(new Set(domains.map(domain => domain.trim().toLowerCase()).filter(Boolean)));
  if (owned.length === 0) return computeCompanyReplySignal([], now);
  const rows = await db.select({
    requestId: referralRequests.id,
    visibleAt: referralRequests.coverageVisibleAt,
    firstDecisionAt: min(referralTransitionEvents.createdAt),
  })
    .from(referralRequests)
    .innerJoin(jobs, eq(referralRequests.jobId, jobs.id))
    .innerJoin(referralTransitionEvents, and(
      eq(referralTransitionEvents.referralRequestId, referralRequests.id),
      inArray(referralTransitionEvents.action, [...COMPANY_REPLY_SIGNAL_DECISION_ACTIONS]),
    ))
    .where(inArray(jobs.company, owned))
    .groupBy(referralRequests.id, referralRequests.coverageVisibleAt);
  return computeCompanyReplySignal(
    rows.flatMap(row => row.firstDecisionAt === null ? [] : [{ visibleAt: row.visibleAt, decidedAt: new Date(row.firstDecisionAt) }]),
    now,
  );
}
