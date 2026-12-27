// Read side of the D-018 baseline: the SQL the aggregate is built from.
//
// Isolated from the maths (server/flowBaseline.ts) so the panel's numbers can
// be tested against a fixture source without a database. Every row here is an
// aggregate or a timestamp: no names, emails, domains-of-people or request text
// leave this layer.
import { and, count, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { isReferrerExclusionCode } from "../shared/passReasons";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { canonicalPeople, companies, companyDomains, jobs, profiles, referralAvailabilitySlots, referralRequests, referralRequestPasses, referralTransitionEvents, tokenBalances, users } from "../drizzle/schema";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type BaselineRequestRow = { id: number; companyDomain: string; status: string; referrerId: number | null; createdAt: Date | string; coverageVisibleAt?: Date | string | null; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null };
export type BaselineReferrerRow = { userId: number; accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null; workEmailBouncedAt?: Date | null; paused: boolean; referralCapacity: number | null; userSuspended: boolean; personSuspended: boolean | null };
export type BaselineTransitionRow = { requestId: number; actorUserId: number; action: string; createdAt: Date | string; resultingStatus?: string | null };
export type BaselineWalletRow = { plan: string; trialEndsAt: Date | null; subscriptionStatus: string | null; subscriptionCurrentTermStart: Date | null; subscriptionCurrentTermEnd: Date | null };

export type FlowBaselineSource = {
  loadRequests(): Promise<BaselineRequestRow[]>;
  loadPassedRequestIds(): Promise<number[]>;
  loadTransitionsSince(sinceMs: number): Promise<BaselineTransitionRow[]>;
  loadReferrerProfiles(): Promise<BaselineReferrerRow[]>;
  loadAllocatedSlotCounts(userIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
  loadCompanyDomains(): Promise<Array<{ companyId: number; domain: string; isPrimary?: boolean | null }>>;
  loadSubscriberWallets(): Promise<BaselineWalletRow[]>;
  countRequestsWithoutTransitions(sinceMs: number): Promise<number>;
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
    // An ask with no transition at all means the state machine never recorded it: a data-quality row, not a guess.
    // D-727: the count is cut to the baseline's own window and the D-393 (a) sandbox exclusion, matching loadRequests,
    // so the row means "asks in this window" rather than every request row ever written.
    countRequestsWithoutTransitions: async (sinceMs: number) => {
      const sandboxSeekerId = (await db.select({ id: users.id }).from(users).where(eq(users.email, SANDBOX_SEEKER_EMAIL)).limit(1))[0]?.id ?? null;
      const rows = await db.select({ id: referralRequests.id }).from(referralRequests)
        .leftJoin(referralTransitionEvents, eq(referralTransitionEvents.referralRequestId, referralRequests.id))
        .where(and(
          isNull(referralTransitionEvents.id),
          gte(referralRequests.createdAt, new Date(sinceMs)),
          ...(sandboxSeekerId === null ? [] : [ne(referralRequests.jobSeekerId, sandboxSeekerId)]),
        ));
      return rows.length;
    },
  };
}
