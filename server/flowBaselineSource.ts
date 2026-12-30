// Read side of the D-018 baseline: the SQL the aggregate is built from.
//
// Isolated from the maths (server/flowBaseline.ts) so the panel's numbers can
// be tested against a fixture source without a database. Every row here is an
// aggregate or a timestamp: no names, emails, domains-of-people or request text
// leave this layer.
import { and, count, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { isReferrerExclusionCode } from "../shared/passReasons";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { canonicalPeople, companies, companyDomains, jobs, profiles, referralAvailabilitySlots, referralRequests, referralRequestPasses, referralTransitionEvents, tokenBalances, users } from "../drizzle/schema";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const PRIOR_DECISION_BATCH_SIZE = 500;

export type BaselineRequestRow = { id: number; companyDomain: string; status: string; referrerId: number | null; createdAt: Date | string; coverageVisibleAt?: Date | string | null; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null };
export type BaselineReferrerRow = { userId: number; accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null; workEmailBouncedAt?: Date | null; paused: boolean; referralCapacity: number | null; userSuspended: boolean; personSuspended: boolean | null };
export type BaselineTransitionRow = { requestId: number; actorUserId: number; action: string; createdAt: Date | string; resultingStatus?: string | null };
export type BaselineWalletRow = { plan: string; trialEndsAt: Date | null; subscriptionStatus: string | null; subscriptionCurrentTermStart: Date | null; subscriptionCurrentTermEnd: Date | null };

export type FlowBaselineSource = {
  loadRequests(): Promise<BaselineRequestRow[]>;
  loadPassedRequestIds(): Promise<number[]>;
  loadTransitionsSince(sinceMs: number): Promise<BaselineTransitionRow[]>;
  loadPriorDecisionRequestIds(requestIds: readonly number[], beforeMs: number): Promise<ReadonlySet<number>>;
  loadReferrerProfiles(): Promise<BaselineReferrerRow[]>;
  loadAllocatedSlotCounts(userIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
  loadCompanyDomains(): Promise<Array<{ companyId: number; domain: string; isPrimary?: boolean | null }>>;
  loadSubscriberWallets(): Promise<BaselineWalletRow[]>;
};

export function drizzleFlowBaselineSource(db: Db): FlowBaselineSource {
  return {
    // Statuses, timestamps and company domains only; a seeker's note never enters this query.
    // D-393 (a): a sandbox request is invisible to the weekly baseline's real totals.
    loadRequests: async () => {
      const sandboxSeekerId = (await db.select({ id: users.id }).from(users).where(eq(users.email, SANDBOX_SEEKER_EMAIL)).limit(1))[0]?.id ?? null;
      const base = db.select({ id: referralRequests.id, companyDomain: jobs.company, status: referralRequests.status, referrerId: referralRequests.referrerId, createdAt: referralRequests.createdAt, coverageVisibleAt: referralRequests.coverageVisibleAt, role: users.role, userSuspended: users.suspended, personSuspended: canonicalPeople.suspended })
        .from(referralRequests).innerJoin(jobs, eq(referralRequests.jobId, jobs.id)).leftJoin(users, eq(users.id, referralRequests.jobSeekerId)).leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId));
      return sandboxSeekerId === null ? base : base.where(ne(referralRequests.jobSeekerId, sandboxSeekerId));
    },
    // D-038-A/B (§4.2): a lapse writes a pass row so every exclusion applies, but it is not a pass the
    // referrer chose: counting it would credit the referrer with a decision they never made.
    loadPassedRequestIds: async () => (await db.select({ id: referralRequestPasses.referralRequestId, reasonCode: referralRequestPasses.reasonCode }).from(referralRequestPasses))
      .filter(row => !isReferrerExclusionCode(row.reasonCode))
      .map(row => row.id),
    // Accept is `approve` or `review` and pass is the voluntary decline; claim only marks activity.
    loadTransitionsSince: sinceMs => db.select({ requestId: referralTransitionEvents.referralRequestId, actorUserId: referralTransitionEvents.actorUserId, action: referralTransitionEvents.action, createdAt: referralTransitionEvents.createdAt, resultingStatus: referralTransitionEvents.resultingStatus })
      .from(referralTransitionEvents).where(gte(referralTransitionEvents.createdAt, new Date(sinceMs))),
    // D-50000001: only the existence of an earlier decision matters, not who made it or when.
    loadPriorDecisionRequestIds: async (requestIds, beforeMs) => {
      const ids = Array.from(new Set(requestIds));
      const prior = new Set<number>();
      const requestId = referralTransitionEvents.referralRequestId;
      for (let i = 0; i < ids.length; i += PRIOR_DECISION_BATCH_SIZE) {
        const rows = await db.select({ requestId }).from(referralTransitionEvents)
          .where(and(
            inArray(requestId, ids.slice(i, i + PRIOR_DECISION_BATCH_SIZE)),
            inArray(referralTransitionEvents.action, [...REFERRAL_DECISION_ACTIONS]),
            lt(referralTransitionEvents.createdAt, new Date(beforeMs)),
          ))
          .groupBy(requestId);
        for (const row of rows) prior.add(row.requestId);
      }
      return prior;
    },
    loadReferrerProfiles: () => db.select({ userId: profiles.userId, accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt, paused: profiles.paused, referralCapacity: profiles.referralCapacity, userSuspended: users.suspended, personSuspended: canonicalPeople.suspended })
      .from(profiles).innerJoin(users, eq(users.id, profiles.userId)).leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId)).where(eq(profiles.accountType, "referrer")),
    loadAllocatedSlotCounts: async userIds => {
      if (userIds.length === 0) return new Map<number, number>();
      const rows = await db.select({ referrerId: referralAvailabilitySlots.referrerId, allocated: count() }).from(referralAvailabilitySlots)
        .where(and(eq(referralAvailabilitySlots.status, "allocated"), inArray(referralAvailabilitySlots.referrerId, [...userIds])))
        .groupBy(referralAvailabilitySlots.referrerId);
      return new Map(rows.map(row => [row.referrerId, Number(row.allocated)]));
    },
    // D-828: listed companies' registered domains only, with their primary flag, matching
    // resolveListedCompanyDomainFamily (D-363). Unlisted or hidden domains stay exact singletons.
    loadCompanyDomains: () => db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary })
      .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId)).where(eq(companies.status, "listed")),
    // D-393 (4) / D-018: the two fixed sandbox accounts are never real paying subscribers. A wallet whose
    // user row has no email stays counted (null-safe filter), and everyone else is counted unchanged.
    loadSubscriberWallets: () => db.select({ plan: tokenBalances.plan, trialEndsAt: tokenBalances.trialEndsAt, subscriptionStatus: tokenBalances.subscriptionStatus, subscriptionCurrentTermStart: tokenBalances.subscriptionCurrentTermStart, subscriptionCurrentTermEnd: tokenBalances.subscriptionCurrentTermEnd }).from(tokenBalances)
      .leftJoin(users, eq(users.id, tokenBalances.userId))
      .where(or(isNull(users.email), and(ne(users.email, SANDBOX_SEEKER_EMAIL), ne(users.email, SANDBOX_REFERRER_EMAIL)))),
  };
}
