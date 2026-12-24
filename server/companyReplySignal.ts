// COMPANY-reply-signal (D-556): read side of the company page's banded, dated reply
// signal. Decisions and clocks only: no name, email, request text or deciding referrer
// identity leaves this file. The floor, bands and date live in shared/companyReplySignal.ts.
import { and, eq, inArray } from "drizzle-orm";
import { jobs, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import {
  COMPANY_REPLY_SIGNAL_ENABLED,
  computeCompanyReplySignal,
  type CompanyReplySignal,
} from "../shared/companyReplySignal";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { isOutcomeCountsExcludedAccount, outcomeOperatorDomains } from "./companyOutcomeCounts";
import { getDb } from "./db";
import type { OutcomeAccountFact } from "./referralOutcomeEligibility";

/** The voluntary answers a referrer gives: accept writes `approve` or `review`, decline writes `pass`. */
export const COMPANY_REPLY_SIGNAL_DECISION_ACTIONS = REFERRAL_DECISION_ACTIONS;

/** One-line rollback: COMPANY_REPLY_SIGNAL_ENABLED false answers 404 and renders nothing. */
export const companyReplySignalEnabled = () => COMPANY_REPLY_SIGNAL_ENABLED;

/**
 * The company's first approve or pass per request at its owned domains (`jobs.company` holds
 * the domain). No time filter here: the earliest decision over the whole event history is
 * found first, then the shared window and floor judge it. Sandbox, operator, admin and
 * suspended accounts never count (the same public-count exclusion as company outcomes and
 * public proof, D-086/D-153). Without a database this throws CompanyDirectoryUnavailableError
 * (a sanitised 503), never an insufficient answer.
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
    seekerId: referralRequests.jobSeekerId,
    actorId: referralTransitionEvents.actorUserId,
    decidedAt: referralTransitionEvents.createdAt,
  })
    .from(referralRequests)
    .innerJoin(jobs, eq(referralRequests.jobId, jobs.id))
    .innerJoin(referralTransitionEvents, and(
      eq(referralTransitionEvents.referralRequestId, referralRequests.id),
      inArray(referralTransitionEvents.action, [...COMPANY_REPLY_SIGNAL_DECISION_ACTIONS]),
    ))
    .where(inArray(jobs.company, owned));
  if (rows.length === 0) return computeCompanyReplySignal([], now);
  const accountIds = Array.from(new Set(rows.flatMap(row => [row.seekerId, row.actorId])));
  const accountRows = await db.select({
    id: users.id, email: users.email, role: users.role, suspended: users.suspended,
  }).from(users).where(inArray(users.id, accountIds));
  const accounts = new Map<number, OutcomeAccountFact>();
  for (const row of accountRows) {
    accounts.set(row.id, { id: row.id, canonicalPersonId: null, suspended: row.suspended, email: row.email, role: row.role });
  }
  const operatorDomains = outcomeOperatorDomains();
  const excluded = (id: number) => isOutcomeCountsExcludedAccount(accounts.get(id), operatorDomains);
  const firstByRequest = new Map<number, { visibleAt: Date | null; decidedAt: Date }>();
  for (const row of rows) {
    if (excluded(row.seekerId) || excluded(row.actorId)) continue;
    const decidedAt = new Date(row.decidedAt);
    const previous = firstByRequest.get(row.requestId);
    if (!previous || decidedAt.getTime() < previous.decidedAt.getTime()) {
      firstByRequest.set(row.requestId, { visibleAt: row.visibleAt, decidedAt });
    }
  }
  return computeCompanyReplySignal(Array.from(firstByRequest.values()), now);
}
